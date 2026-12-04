#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
command -v psql >/dev/null 2>&1 || { echo "FAIL: se requiere psql." >&2; exit 2; }
[[ -n "${SCRATCH_PGHOST:-}" ]] || { echo "FAIL: SCRATCH_PGHOST es obligatorio para PostgreSQL scratch aislado." >&2; exit 2; }
case "$SCRATCH_PGHOST" in
  localhost|127.0.0.1|::1|/var/run/postgresql) ;;
  *) echo "FAIL: SCRATCH_PGHOST debe apuntar a loopback; se rechaza cualquier base remota." >&2; exit 2 ;;
esac
RUN_ID="$(date +%s)_${RANDOM}"
DB="sirevya_wompi_main_${RUN_ID}"
DB_BAD_COUPON="sirevya_coupon_bad_${RUN_ID}"
DB_BAD_WOMPI="sirevya_wompi_bad_${RUN_ID}"
DBS=("$DB" "$DB_BAD_COUPON" "$DB_BAD_WOMPI")
TMP="$(mktemp -d)"
PIDS=()
export PGHOST="$SCRATCH_PGHOST" PGPORT="${SCRATCH_PGPORT:-5432}" PGUSER="${SCRATCH_PGUSER:-postgres}" PGPASSWORD="${SCRATCH_PGPASSWORD:-}"
db_psql() { psql -X -v ON_ERROR_STOP=1 "$@"; }
cleanup() {
  local status=$?
  trap - EXIT
  for pid in "${PIDS[@]}"; do
    kill "$pid" >/dev/null 2>&1 || true
    wait "$pid" >/dev/null 2>&1 || true
  done
  for name in "${DBS[@]}"; do
    db_psql -d postgres -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='$name' AND pid<>pg_backend_pid();" >/dev/null 2>&1 || true
    db_psql -d postgres -c "DROP DATABASE IF EXISTS \"$name\"" >/dev/null 2>&1 || true
  done
  rm -rf "$TMP"
  return "$status"
}
trap cleanup EXIT
for name in "${DBS[@]}"; do db_psql -d postgres -c "CREATE DATABASE \"$name\"" >/dev/null; done

db_psql -d "$DB" -f tests/fixtures/sandbox_wompi_pending_reconciliation_schema.sql >/dev/null
COUPON_MIGRATION=supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261204000400_sandbox_restore_public_coupon_settings_rpc.sql
WOMPI_MIGRATION=supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261204010300_sandbox_wompi_pending_reconciliation_throttle.sql
db_psql -d "$DB" -f "$COUPON_MIGRATION" >/dev/null
db_psql -d "$DB" -f "$COUPON_MIGRATION" >/dev/null
db_psql -d "$DB" -f "$WOMPI_MIGRATION" >/dev/null
db_psql -d "$DB" -f "$WOMPI_MIGRATION" >/dev/null
db_psql -d "$DB" -f tests/sandbox_wompi_pending_reconciliation_scratch.sql >/dev/null
echo "PASS: migraciones de cupones y Wompi aplicadas dos veces en PostgreSQL 17 scratch compatible."

# Both coupon incompatibility cases must stop in the preflight before CREATE FUNCTION.
db_psql -d "$DB_BAD_COUPON" -c "CREATE TABLE public.store_settings(storefront_coupons_enabled boolean NOT NULL);" >/dev/null
if db_psql -d "$DB_BAD_COUPON" -f "$COUPON_MIGRATION" >"$TMP/coupon-missing-id.log" 2>&1; then
  echo "FAIL: el preflight de cupones aceptó store_settings sin id." >&2; exit 1
fi
grep -Fq 'public.store_settings.id' "$TMP/coupon-missing-id.log" || { cat "$TMP/coupon-missing-id.log" >&2; exit 1; }
[[ "$(db_psql -d "$DB_BAD_COUPON" -At -c "SELECT to_regprocedure('public.get_public_storefront_coupon_settings()') IS NULL")" == "t" ]] || { echo "FAIL: se creó la RPC pese al preflight de id ausente." >&2; exit 1; }
db_psql -d "$DB_BAD_COUPON" -c "DROP TABLE public.store_settings; CREATE TABLE public.store_settings(id text PRIMARY KEY, storefront_coupons_enabled boolean NOT NULL);" >/dev/null
if db_psql -d "$DB_BAD_COUPON" -f "$COUPON_MIGRATION" >"$TMP/coupon-wrong-id-type.log" 2>&1; then
  echo "FAIL: el preflight de cupones aceptó store_settings.id text." >&2; exit 1
fi
grep -Fq 'public.store_settings.id debe ser' "$TMP/coupon-wrong-id-type.log" || { cat "$TMP/coupon-wrong-id-type.log" >&2; exit 1; }
echo "PASS: preflight de cupones rechaza id ausente y tipo incompatible antes de crear la RPC."

# This schema is otherwise compatible, but a pre-existing throttle column has the wrong type.
db_psql -d "$DB_BAD_WOMPI" <<'SQL' >/dev/null
CREATE TABLE public.storefront_wompi_payment_attempts(
  attempt_reference text PRIMARY KEY,
  wompi_reference text NOT NULL,
  is_legacy boolean NOT NULL DEFAULT false,
  order_reference text NOT NULL,
  attempt_number integer NOT NULL,
  environment text NOT NULL DEFAULT 'test',
  amount_in_cents bigint NOT NULL,
  currency text NOT NULL DEFAULT 'COP',
  status text NOT NULL DEFAULT 'INITIATED',
  transaction_id text,
  manual_disposition text,
  created_at timestamptz NOT NULL DEFAULT now(),
  verified_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_reconciliation_check_at text
);
ALTER TABLE public.storefront_wompi_payment_attempts
  ADD CONSTRAINT bad_wompi_amount_ck CHECK(amount_in_cents>0),
  ADD CONSTRAINT bad_wompi_number_ck CHECK(attempt_number>0),
  ADD CONSTRAINT bad_wompi_reference_ck CHECK(attempt_reference ~ '^SW-[A-F0-9]{32}$'),
  ADD CONSTRAINT bad_wompi_external_ck CHECK(wompi_reference ~ '^[A-Za-z0-9_-]{1,120}$'),
  ADD CONSTRAINT bad_wompi_order_ck CHECK(length(btrim(order_reference))>=1 AND length(btrim(order_reference))<=120),
  ADD CONSTRAINT bad_wompi_currency_ck CHECK(currency='COP'),
  ADD CONSTRAINT bad_wompi_environment_ck CHECK(environment IN ('prod','test')),
  ADD CONSTRAINT bad_wompi_status_ck CHECK(status IN ('INITIATED','PENDING','APPROVED','DECLINED','VOIDED','ERROR','APPROVED_LATE'));
SQL
if db_psql -d "$DB_BAD_WOMPI" -f "$WOMPI_MIGRATION" >"$TMP/wompi-bad-last-column.log" 2>&1; then
  echo "FAIL: el preflight Wompi aceptó last_reconciliation_check_at text." >&2; exit 1
fi
grep -Fq 'last_reconciliation_check_at existe con tipo incompatible' "$TMP/wompi-bad-last-column.log" || { cat "$TMP/wompi-bad-last-column.log" >&2; exit 1; }
[[ "$(db_psql -d "$DB_BAD_WOMPI" -At -c "SELECT to_regprocedure('public.claim_storefront_wompi_reconciliation_poll(text,text,text,text,bigint,text,text)') IS NULL AND to_regclass('public.storefront_wompi_attempts_reconciliation_due_test_idx') IS NULL AND (SELECT data_type='text' FROM information_schema.columns WHERE table_schema='public' AND table_name='storefront_wompi_payment_attempts' AND column_name='last_reconciliation_check_at')")" == "t" ]] || { echo "FAIL: el preflight Wompi dejó efectos antes de rechazar el esquema." >&2; exit 1; }
echo "PASS: preflight Wompi rechaza tipo incompatible antes de ALTER, índice o RPC."

# Seed isolated rows and capture a before-image for the independent-session race.
db_psql -d "$DB" <<'SQL' >/dev/null
BEGIN;
INSERT INTO public.products(id,quantity) VALUES ('sandbox-concurrent-stock',11);
INSERT INTO public.orders(reference,payment_method,payment_status,total,transaction_id,updated_at)
VALUES ('SBX-DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD','wompi','PENDING',6000.00,'tx-concurrent-001','2026-12-04 00:00:00+00');
INSERT INTO public.storefront_wompi_checkout_locks(reference,status,expires_at,transaction_id,reconciliation_required,customer_phone_hash)
VALUES ('SBX-DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD','pending',clock_timestamp()+interval '10 minutes','tx-concurrent-001',true,repeat('b',64));
INSERT INTO public.inventory_reservations(reference,status,expires_at,quantity)
VALUES ('SBX-DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD','ACTIVE',clock_timestamp()+interval '10 minutes',2);
INSERT INTO public.storefront_wompi_payment_attempts(
  attempt_reference,wompi_reference,order_reference,attempt_number,environment,amount_in_cents,currency,
  cart_hash,customer_phone_hash,status,transaction_id,created_at
) VALUES (
  'SW-DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD','SW-DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD',
  'SBX-DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD',999,'test',600000,'COP',repeat('c',64),repeat('b',64),
  'PENDING','tx-concurrent-001',clock_timestamp()
);
CREATE TABLE public.wompi_concurrency_snapshot(
  attempt_row jsonb NOT NULL, order_row jsonb NOT NULL, lock_row jsonb NOT NULL,
  reservation_row jsonb NOT NULL, product_row jsonb NOT NULL
);
INSERT INTO public.wompi_concurrency_snapshot
SELECT to_jsonb(a),to_jsonb(o),to_jsonb(l),to_jsonb(r),to_jsonb(p)
  FROM public.storefront_wompi_payment_attempts a
  JOIN public.orders o ON o.reference=a.order_reference
  JOIN public.storefront_wompi_checkout_locks l ON l.reference=o.reference
  JOIN public.inventory_reservations r ON r.reference=o.reference
  JOIN public.products p ON p.id='sandbox-concurrent-stock'
 WHERE a.attempt_reference='SW-DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD';
COMMIT;
SQL

ATTEMPT=SW-DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD
ORDER=SBX-DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD
TX=tx-concurrent-001
A_SQL="BEGIN; SET LOCAL request.jwt.claim.role='service_role'; SELECT 'A_PID='||pg_backend_pid(); SELECT attempt_reference FROM public.storefront_wompi_payment_attempts WHERE attempt_reference='$ATTEMPT' FOR UPDATE; SELECT pg_sleep(3.0); SELECT public.claim_storefront_wompi_reconciliation_poll('$ATTEMPT','$ORDER','$ATTEMPT','$TX',600000,'COP','test'); COMMIT;"
B_SQL="SET request.jwt.claim.role='service_role'; SELECT 'B_PID='||pg_backend_pid(); SELECT public.claim_storefront_wompi_reconciliation_poll('$ATTEMPT','$ORDER','$ATTEMPT','$TX',600000,'COP','test');"
PGAPPNAME=sirevya_reconcile_session_a psql -X -qAt -v ON_ERROR_STOP=1 -d "$DB" -c "$A_SQL" >"$TMP/session-a.out" 2>&1 &
PID_A=$!
PIDS+=("$PID_A")
a_ready=0
for _ in $(seq 1 80); do
  if [[ "$(db_psql -d "$DB" -At -c "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND application_name='sirevya_reconcile_session_a' AND state='active' AND wait_event='PgSleep' LIMIT 1")" == "1" ]]; then a_ready=1; break; fi
  sleep 0.05
done
[[ "$a_ready" == "1" ]] || { cat "$TMP/session-a.out" >&2; echo "FAIL: la sesión A no alcanzó la barrera con la fila bloqueada." >&2; exit 1; }
PGAPPNAME=sirevya_reconcile_session_b psql -X -qAt -v ON_ERROR_STOP=1 -d "$DB" -c "$B_SQL" >"$TMP/session-b.out" 2>&1 &
PID_B=$!
PIDS+=("$PID_B")
b_waiting=0
for _ in $(seq 1 80); do
  if [[ "$(db_psql -d "$DB" -At -c "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND application_name='sirevya_reconcile_session_b' AND state='active' AND wait_event_type='Lock' LIMIT 1")" == "1" ]]; then b_waiting=1; break; fi
  sleep 0.05
done
[[ "$b_waiting" == "1" ]] || { cat "$TMP/session-b.out" >&2; echo "FAIL: no se observó la segunda sesión esperando el lock de la reclamación." >&2; exit 1; }
echo "PASS: dos conexiones PostgreSQL independientes; la sesión B quedó observada esperando Lock mientras A retenía la fila."
wait "$PID_A" || { rc=$?; cat "$TMP/session-a.out" >&2; exit "$rc"; }
wait "$PID_B" || { rc=$?; cat "$TMP/session-b.out" >&2; exit "$rc"; }
PIDS=()
python3 - "$TMP/session-a.out" "$TMP/session-b.out" <<'PY'
import json
import sys

def result(path, prefix):
    lines = open(path, encoding="utf-8").read().splitlines()
    pid_line = next(line for line in lines if line.startswith(prefix + "_PID="))
    payload = next(line for line in reversed(lines) if line.startswith("{"))
    return pid_line.split("=", 1)[1], json.loads(payload)

pid_a, result_a = result(sys.argv[1], "A")
pid_b, result_b = result(sys.argv[2], "B")
assert pid_a != pid_b, "las reclamaciones deben provenir de dos backends distintos"
assert result_a.get("claimed") is True, result_a
assert result_b.get("claimed") is False, result_b
assert result_b.get("code") == "WOMPI_RECONCILIATION_INTERVAL_NOT_ELAPSED", result_b
print(f"PASS: sesiones independientes pid={pid_a} y pid={pid_b}; una claimed=true y la otra WOMPI_RECONCILIATION_INTERVAL_NOT_ELAPSED.")
PY
db_psql -d "$DB" <<'SQL' >/dev/null
DO $concurrency_assert$
DECLARE v_before record;
BEGIN
  SELECT * INTO v_before FROM public.wompi_concurrency_snapshot;
  IF (SELECT to_jsonb(o) FROM public.orders o WHERE o.reference='SBX-DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD') IS DISTINCT FROM v_before.order_row
     OR (SELECT to_jsonb(l) FROM public.storefront_wompi_checkout_locks l WHERE l.reference='SBX-DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD') IS DISTINCT FROM v_before.lock_row
     OR (SELECT to_jsonb(r) FROM public.inventory_reservations r WHERE r.reference='SBX-DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD') IS DISTINCT FROM v_before.reservation_row
     OR (SELECT to_jsonb(p) FROM public.products p WHERE p.id='sandbox-concurrent-stock') IS DISTINCT FROM v_before.product_row THEN
    RAISE EXCEPTION 'La reclamación concurrente alteró pedido, lock, reserva o inventario.';
  END IF;
  IF (SELECT to_jsonb(a)-'last_reconciliation_check_at' FROM public.storefront_wompi_payment_attempts a WHERE a.attempt_reference='SW-DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD')
       IS DISTINCT FROM v_before.attempt_row-'last_reconciliation_check_at'
     OR NOT EXISTS (SELECT 1 FROM public.storefront_wompi_payment_attempts WHERE attempt_reference='SW-DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD' AND last_reconciliation_check_at IS NOT NULL)
     OR (SELECT count(*) FROM public.orders WHERE reference='SBX-DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD')<>1
     OR (SELECT count(*) FROM public.storefront_wompi_checkout_locks WHERE reference='SBX-DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD')<>1
     OR (SELECT count(*) FROM public.inventory_reservations WHERE reference='SBX-DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD')<>1 THEN
    RAISE EXCEPTION 'La contienda dejó duplicados o cambios no esperados fuera de last_reconciliation_check_at.';
  END IF;
END
$concurrency_assert$;
SQL
echo "PASS: la reclamación concurrente solo cambió last_reconciliation_check_at; pedido, reserva, lock e inventario siguen idénticos."

cleanup
trap - EXIT
remaining="$(db_psql -d postgres -At -c "SELECT count(*) FROM pg_database WHERE datname IN ('$DB','$DB_BAD_COUPON','$DB_BAD_WOMPI');")"
[[ "$remaining" == "0" ]] || { echo "FAIL: quedaron $remaining bases scratch tras cleanup." >&2; exit 1; }
echo "PASS: cleanup de las tres bases scratch, incluidos fallos esperados de preflight."
if db_psql -d postgres -At -c "SELECT 1 FROM pg_database WHERE datname='$DB'" | grep -q 1; then
  echo "FAIL: el runner no limpió su base scratch $DB." >&2
  exit 1
fi
echo "PASS: Wompi Sandbox PENDING polling cooldown, identity guards, reservation/inventory preservation and fair batches (PostgreSQL 17 scratch)."
