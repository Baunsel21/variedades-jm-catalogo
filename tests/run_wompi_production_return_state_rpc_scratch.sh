#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
source "$ROOT/tests/postgres17_ci_scratch_database.sh"
scratch_pg_install_exit_trap
scratch_pg_initialize 17
DB="sirevya_return_state_${GITHUB_RUN_ID}_${GITHUB_RUN_ATTEMPT}_$$"
scratch_pg_create_database "$DB"
db_psql() { psql -X -v ON_ERROR_STOP=1 "$@"; }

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
