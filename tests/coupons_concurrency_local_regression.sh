#!/usr/bin/env bash
set -euo pipefail

DB="${SIREVYA_LOCAL_TEST_DB:-}"
PGHOST="${PGHOST:-}"
PGPORT="${PGPORT:-}"
if [[ ! "$DB" =~ ^sirevya_checkout_coupon_cedula_local_ ]]; then
  echo "FAIL: la prueba solo acepta la base scratch del runner local de cupones." >&2
  exit 2
fi
if [[ "$PGHOST" != "/var/run/postgresql" || ! "$PGPORT" =~ ^[0-9]+$ ]]; then
  echo "FAIL: la prueba requiere el socket Unix y el puerto del PostgreSQL local." >&2
  exit 2
fi

actual_db="$(sudo -u postgres env PGHOST="$PGHOST" PGPORT="$PGPORT" psql -X -qAt -d "$DB" -c 'SELECT current_database()')"
if [[ "$actual_db" != "$DB" ]]; then
  echo "FAIL: current_database() no coincide con el scratch autorizado." >&2
  exit 2
fi

tmpdir="$(mktemp -d)"
first_pid=""
cleanup() {
  if [[ -n "$first_pid" ]] && kill -0 "$first_pid" 2>/dev/null; then
    kill "$first_pid" 2>/dev/null || true
    wait "$first_pid" 2>/dev/null || true
  fi
  rm -rf "$tmpdir"
}
trap cleanup EXIT

psql_local() {
  local app="$1"
  shift
  sudo -u postgres env PGHOST="$PGHOST" PGPORT="$PGPORT" PGAPPNAME="$app" \
    psql -X -q -A -t -v ON_ERROR_STOP=1 -d "$DB" "$@"
}

run_race() {
  local label="$1" coupon="$2" second_ref="$3" first_email="$4" first_phone="$5"
  local second_email="$6" second_phone="$7" expected_code="$8"
  local first_app="issue179_${label}_first"
  local first_output="$tmpdir/${label}-first.txt"
  local first_sql second_sql probe=""
  first_sql="BEGIN;
WITH reserved AS (
  SELECT public.reserve_storefront_coupon_redemption(
    '$coupon','wompi','ISSUE179_${label}_FIRST','$first_email','$first_phone',5000
  ) AS result
)
SELECT (result->>'success') || '|' || coalesce(result->>'code','OK') FROM reserved;
SELECT pg_sleep(2);
COMMIT;"
  second_sql="WITH reserved AS (
  SELECT public.reserve_storefront_coupon_redemption(
    '$coupon','wompi','$second_ref','$second_email','$second_phone',5000
  ) AS result
)
SELECT (result->>'success') || '|' || coalesce(result->>'code','OK') FROM reserved;"

  psql_local "$first_app" -c "$first_sql" >"$first_output" &
  first_pid=$!
  for _ in $(seq 1 100); do
    probe="$(psql_local issue179_coupon_race_probe -c "SELECT count(*) FROM pg_stat_activity WHERE application_name='$first_app' AND state='active' AND position('pg_sleep(2)' IN query)>0;")"
    if [[ "$probe" == "1" ]]; then break; fi
    if ! kill -0 "$first_pid" 2>/dev/null; then
      wait "$first_pid" || true
      cat "$first_output" >&2
      echo "FAIL: la primera sesión terminó antes de sostener la reserva de $label." >&2
      exit 1
    fi
    sleep 0.03
  done
  if [[ "$probe" != "1" ]]; then
    echo "FAIL: no se observó la primera sesión con el lock de $label retenido." >&2
    exit 1
  fi

  local second_result
  second_result="$(psql_local "issue179_${label}_second" -c "$second_sql")"
  wait "$first_pid"
  first_pid=""
  if ! grep -Fxq 'true|OK' "$first_output"; then
    cat "$first_output" >&2
    echo "FAIL: la primera reserva concurrente de $label no se confirmó." >&2
    exit 1
  fi
  if [[ "$second_result" != "false|$expected_code" ]]; then
    echo "FAIL: resultado inesperado para la segunda reserva de $label: $second_result" >&2
    exit 1
  fi
}

run_race global ISSUE179_GLOBAL_RACE ISSUE179-GLOBAL-SECOND global-a@example.test 3001234501 global-b@example.test 3001234502 COUPON_GLOBAL_LIMIT
run_race customer ISSUE179_CUSTOMER_RACE ISSUE179-CUSTOMER-SECOND same-customer@example.test 3001234503 same-customer@example.test 3001234503 COUPON_CUSTOMER_LIMIT
printf '%s\n' 'PASS coupons_concurrency_local_regression: dos sesiones serializadas por cupón; los límites global y por cliente aceptan una sola reserva.'
