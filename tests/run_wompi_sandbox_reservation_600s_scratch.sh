#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
source "$ROOT/tests/postgres17_ci_scratch_database.sh"
scratch_pg_install_exit_trap
scratch_pg_initialize 17
DB="sirevya_wompi_ttl_${GITHUB_RUN_ID}_${GITHUB_RUN_ATTEMPT}_$$"
scratch_pg_create_database "$DB"
db_psql() { psql -X -v ON_ERROR_STOP=1 "$@"; }

major="$(db_psql -d postgres -A -t -c "SELECT current_setting('server_version_num')::integer / 10000;")"
if [[ "$major" != 17 ]]; then
  echo "FAIL: PostgreSQL 17 requerido; detectado $major." >&2
  exit 2
fi
run_sql(){
  local file="$1" log="$2"
  if ! db_psql -d "$DB" -f "$file" >"$log" 2>&1; then
    cat "$log" >&2
    exit 1
  fi
}
run_sql tests/fixtures/wompi_sandbox_pr136_scratch_schema.sql /tmp/wompi_ttl_schema.log
run_sql tests/fixtures/wompi_sandbox_pr136_request_fencing_baseline.sql /tmp/wompi_ttl_fencing.log
run_sql supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261129015108_20261129100000_sandbox_wompi_return_state_read_rpc.sql /tmp/wompi_ttl_return_migration.log
run_sql supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261129015111_20261129100100_sandbox_wompi_checkout_approved_guard.sql /tmp/wompi_ttl_approved_guard.log
run_sql supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261129015113_20261129100200_sandbox_wompi_terminal_retry_original_reservation.sql /tmp/wompi_ttl_retry_migration.log
run_sql tests/fixtures/wompi_sandbox_pr136_scratch_data.sql /tmp/wompi_ttl_seed.log
run_sql supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261201011707_20261201010100_sandbox_wompi_resume_same_10m_reservation.sql /tmp/wompi_ttl_resume_migration.log
run_sql supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261201055911_20261201055000_sandbox_wompi_enforce_original_600s_reservation.sql /tmp/wompi_ttl_candidate_migration.log
run_sql tests/wompi_sandbox_reservation_600s_regression.sql /tmp/wompi_ttl_assertions.log
cat /tmp/wompi_ttl_assertions.log
printf 'PASS: new reservation TTL/lock SQL regressions only; PostgreSQL 17 disposable DB dropped; no Supabase/Wompi connection.\n'
