#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if ! command -v psql >/dev/null 2>&1; then
  echo "FAIL: se requiere psql; el test debe ejecutarse contra PostgreSQL 17 efímero." >&2
  exit 2
fi

DB="sirevya_return_state_${RANDOM}_$$_$(date +%s)"
if [[ -n "${SCRATCH_PGHOST:-}" ]]; then
  case "$SCRATCH_PGHOST" in
    127.0.0.1|localhost|::1) ;;
    *) echo "FAIL: SCRATCH_PGHOST solo puede ser loopback; se prohíben conexiones remotas/Supabase." >&2; exit 2 ;;
  esac
  PGHOST="$SCRATCH_PGHOST"
  PGPORT="${SCRATCH_PGPORT:-5432}"
  PGUSER="${SCRATCH_PGUSER:-postgres}"
  PGPASSWORD="${SCRATCH_PGPASSWORD:-}"
  export PGHOST PGPORT PGUSER PGPASSWORD
  db_psql() { psql -X -v ON_ERROR_STOP=1 "$@"; }
  db_create() { psql -X -v ON_ERROR_STOP=1 -d postgres -c "CREATE DATABASE \"$DB\"" >/dev/null; }
  db_drop() { psql -X -v ON_ERROR_STOP=1 -d postgres -c "DROP DATABASE IF EXISTS \"$DB\"" >/dev/null 2>&1 || true; }
else
  if ! command -v pg_lsclusters >/dev/null 2>&1; then
    echo "FAIL: configure un servicio PostgreSQL 17 local; no se intentará conectar a un host remoto." >&2
    exit 2
  fi
  port="$(pg_lsclusters --no-header | awk '$1==17 && $4=="online" { print $3; exit }')"
  if [[ -z "$port" ]]; then
    echo "FAIL: no hay clúster PostgreSQL 17 local en línea." >&2
    exit 2
  fi
  db_psql() { sudo -u postgres psql -X -v ON_ERROR_STOP=1 -p "$port" "$@"; }
  db_create() { sudo -u postgres createdb -p "$port" "$DB"; }
  db_drop() { sudo -u postgres dropdb -p "$port" --if-exists "$DB" >/dev/null 2>&1 || true; }
fi

cleanup() { db_drop; }
trap cleanup EXIT

db_create
major_version="$(db_psql -d postgres -A -t -c "SELECT current_setting('server_version_num')::integer / 10000;")"
if [[ "$major_version" != "17" ]]; then
  echo "FAIL: se requiere PostgreSQL 17; servidor detectado: $major_version." >&2
  exit 2
fi

run_sql() {
  local file="$1" log="$2"
  if ! db_psql -d "$DB" -f "$file" >"$log" 2>&1; then
    cat "$log" >&2
    exit 1
  fi
}

run_sql tests/fixtures/wompi_production_return_state_rpc_scratch_schema.sql /tmp/wompi_return_state_schema.log
# These candidate read RPCs are applied only to the disposable DB.
run_sql supabase/migrations/20261128204500_wompi_production_return_state_read_rpc.sql /tmp/wompi_return_state_candidate_migration.log
run_sql supabase/migrations/20261128235500_wompi_checkout_approved_guard.sql /tmp/wompi_checkout_approved_guard_migration.log
run_sql tests/fixtures/wompi_production_return_state_rpc_scratch_data.sql /tmp/wompi_return_state_data.log
run_sql supabase/migrations/20261201010000_wompi_resume_same_10m_reservation.sql /tmp/wompi_resume_same_10m_reservation.log
run_sql tests/wompi_production_return_state_rpc_scratch_assertions.sql /tmp/wompi_return_state_assertions.log

request_id="10000000-0000-4000-8000-000000000001"
reference="JMRES-SCRATCH-RETURN-STATE-0001"
attempt_reference="SW-10000000000040008000000000000001"
phone_hash="d073dd6208f76179423b603e44fd2f5e5cd82b8507dac3ba2ceb2b3de3300cff"
for role in anon authenticated; do
  log="$(mktemp)"
  if db_psql -d "$DB" >"$log" 2>&1 <<SQL
SET ROLE $role;
SELECT public.read_storefront_wompi_return_state(
  '$request_id'::uuid,'$reference','$attempt_reference','$phone_hash'
);
SQL
  then
    cat "$log" >&2
    rm -f "$log"
    echo "FAIL: $role ejecutó indebidamente la RPC." >&2
    exit 1
  fi
  if ! grep -Fq 'permission denied for function read_storefront_wompi_return_state' "$log"; then
    cat "$log" >&2
    rm -f "$log"
    echo "FAIL: la denegación para $role no fue por falta de EXECUTE." >&2
    exit 1
  fi
  rm -f "$log"
done

for role in anon authenticated; do
  log="$(mktemp)"
  if db_psql -d "$DB" >"$log" 2>&1 <<SQL
SET ROLE $role;
SELECT public.list_wompi_checkout_guard_orders_for_phone('0000000005');
SQL
  then
    cat "$log" >&2
    rm -f "$log"
    echo "FAIL: $role ejecutó indebidamente la RPC de guard APPROVED." >&2
    exit 1
  fi
  if ! grep -Fq 'permission denied for function list_wompi_checkout_guard_orders_for_phone' "$log"; then
    cat "$log" >&2
    rm -f "$log"
    echo "FAIL: la denegación del guard para $role no fue por falta de EXECUTE." >&2
    exit 1
  fi
  rm -f "$log"
done

cat /tmp/wompi_return_state_assertions.log | tail -3
printf 'PASS: ambas RPC de lectura se ejecutaron únicamente como service_role; anon y authenticated recibieron permission denied; PostgreSQL 17 temporal eliminado; sin conexión a Supabase/Wompi.\n'
