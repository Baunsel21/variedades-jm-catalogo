#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
if ! command -v psql >/dev/null 2>&1; then
  echo "FAIL: se requiere psql para PostgreSQL 17 aislado." >&2
  exit 2
fi
DB="sirevya_wompi_ttl_${RANDOM}_$$_$(date +%s)"
if [[ -n "${SCRATCH_PGHOST:-}" ]]; then
  case "$SCRATCH_PGHOST" in
    127.0.0.1|localhost|::1) ;;
    *) echo "FAIL: SCRATCH_PGHOST solo puede ser loopback; se prohíben Supabase/hosts remotos." >&2; exit 2 ;;
  esac
  PGHOST="$SCRATCH_PGHOST"
  PGPORT="${SCRATCH_PGPORT:-5432}"
  PGUSER="${SCRATCH_PGUSER:-postgres}"
  PGPASSWORD="${SCRATCH_PGPASSWORD:-}"
  export PGHOST PGPORT PGUSER PGPASSWORD
  db_psql(){ psql -X -v ON_ERROR_STOP=1 "$@"; }
  db_create(){ psql -X -v ON_ERROR_STOP=1 -d postgres -c "CREATE DATABASE \"$DB\"" >/dev/null; }
  db_drop(){ psql -X -v ON_ERROR_STOP=1 -d postgres -c "DROP DATABASE IF EXISTS \"$DB\"" >/dev/null 2>&1 || true; }
else
  if ! command -v pg_lsclusters >/dev/null 2>&1; then
    echo "FAIL: configure un PostgreSQL 17 local o SCRATCH_PGHOST loopback." >&2
    exit 2
  fi
  port="$(pg_lsclusters --no-header | awk '$1==17 && $4=="online" { print $3; exit }')"
  if [[ -z "$port" ]]; then
    echo "FAIL: no hay un clúster PostgreSQL 17 local en línea." >&2
    exit 2
  fi
  db_psql(){ sudo -u postgres psql -X -v ON_ERROR_STOP=1 -p "$port" "$@"; }
  db_create(){ sudo -u postgres createdb -p "$port" "$DB"; }
  db_drop(){ sudo -u postgres dropdb -p "$port" --if-exists "$DB" >/dev/null 2>&1 || true; }
fi
cleanup(){ db_drop; }
trap cleanup EXIT
db_create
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
run_sql supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261209070001_sandbox_wompi_historical_checkout_request_start_guard.sql /tmp/wompi_ttl_historical_request_guard.log
run_sql tests/wompi_sandbox_reservation_600s_regression.sql /tmp/wompi_ttl_assertions.log
cat /tmp/wompi_ttl_assertions.log
run_sql tests/wompi_historical_checkout_request_lifecycle_regression.sql /tmp/wompi_ttl_historical_request_assertions.log
cat /tmp/wompi_ttl_historical_request_assertions.log
printf 'PASS: new reservation TTL/lock SQL regressions only; PostgreSQL 17 disposable DB dropped; no Supabase/Wompi connection.\n'
