#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
if ! command -v psql >/dev/null 2>&1; then
  echo "FAIL: psql is required for the PostgreSQL 17 legacy-audit regression." >&2; exit 2
fi
DB="sirevya_sbx_legacy_audit_${RANDOM}_$$_$(date +%s)"
EMPTY_DB="${DB}_empty"
MIGRATION="supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261202061458_20261202120000_sandbox_wompi_admin_recovery_attestation.sql"
if [[ -n "${SCRATCH_PGHOST:-}" ]]; then
  case "$SCRATCH_PGHOST" in 127.0.0.1|localhost|::1) ;; *) echo "FAIL: SCRATCH_PGHOST must be loopback; remote hosts are prohibited." >&2; exit 2 ;; esac
  PGHOST="$SCRATCH_PGHOST"; PGPORT="${SCRATCH_PGPORT:-5432}"; PGUSER="${SCRATCH_PGUSER:-postgres}"; PGPASSWORD="${SCRATCH_PGPASSWORD:-}"
  export PGHOST PGPORT PGUSER PGPASSWORD
  db_psql(){ psql -X -v ON_ERROR_STOP=1 "$@"; }
  db_create(){ psql -X -v ON_ERROR_STOP=1 -d postgres -c "CREATE DATABASE \"$DB\"" >/dev/null; psql -X -v ON_ERROR_STOP=1 -d postgres -c "CREATE DATABASE \"$EMPTY_DB\"" >/dev/null; }
  db_drop(){ psql -X -v ON_ERROR_STOP=1 -d postgres -c "DROP DATABASE IF EXISTS \"$DB\"" >/dev/null 2>&1 || true; psql -X -v ON_ERROR_STOP=1 -d postgres -c "DROP DATABASE IF EXISTS \"$EMPTY_DB\"" >/dev/null 2>&1 || true; }
else
  if ! command -v pg_lsclusters >/dev/null 2>&1; then echo "FAIL: configure a local PostgreSQL 17 cluster or SCRATCH_PGHOST loopback." >&2; exit 2; fi
  port="$(pg_lsclusters --no-header | awk '$1==17 && $4=="online" { print $3; exit }')"
  if [[ -z "$port" ]]; then echo "FAIL: no local PostgreSQL 17 cluster is online." >&2; exit 2; fi
  db_psql(){ sudo -u postgres psql -X -v ON_ERROR_STOP=1 -p "$port" "$@"; }
  db_create(){ sudo -u postgres createdb -p "$port" "$DB"; sudo -u postgres createdb -p "$port" "$EMPTY_DB"; }
  db_drop(){ sudo -u postgres dropdb -p "$port" --if-exists "$DB" >/dev/null 2>&1 || true; sudo -u postgres dropdb -p "$port" --if-exists "$EMPTY_DB" >/dev/null 2>&1 || true; }
fi
cleanup(){ db_drop; }
trap cleanup EXIT
db_create
major="$(db_psql -d postgres -A -t -c "SELECT current_setting('server_version_num')::integer / 10000;")"
if [[ "$major" != 17 ]]; then echo "FAIL: PostgreSQL 17 required; detected $major." >&2; exit 2; fi
if [[ ! -f "$MIGRATION" ]]; then echo "FAIL: registered Sandbox migration path does not exist: $MIGRATION" >&2; exit 2; fi
run_sql(){ local file="$1" log; log="$(mktemp)"; if ! db_psql -d "$DB" -f "$file" >"$log" 2>&1; then cat "$log" >&2; rm -f "$log"; exit 1; fi; if grep -E 'NOTICE:  PASS:' "$log"; then :; fi; rm -f "$log"; }

preflight_log="$(mktemp)"
if db_psql -d "$EMPTY_DB" -f "$MIGRATION" >"$preflight_log" 2>&1; then
  echo "FAIL: Sandbox migration unexpectedly succeeded against an empty schema." >&2; cat "$preflight_log" >&2; rm -f "$preflight_log"; exit 1
fi
if ! grep -Fq 'Sandbox-only migration refused: expected existing Wompi recovery objects are missing' "$preflight_log"; then
  echo "FAIL: empty-schema migration failed for an unexpected reason." >&2; cat "$preflight_log" >&2; rm -f "$preflight_log"; exit 1
fi
rm -f "$preflight_log"
untouched="$(db_psql -d "$EMPTY_DB" -A -t -c "SELECT to_regclass('public.storefront_wompi_recovery_audit') IS NULL;")"
if [[ "$untouched" != "t" ]]; then echo "FAIL: empty-schema preflight left migration objects behind." >&2; exit 1; fi
echo "PASS: empty-schema preflight refused safely before creating migration objects."

run_sql tests/fixtures/wompi_sandbox_pr136_scratch_schema.sql
run_sql tests/fixtures/wompi_sandbox_pr136_request_fencing_baseline.sql
run_sql tests/fixtures/wompi_sandbox_admin_recovery_legacy_audit.sql
run_sql "$MIGRATION"
run_sql "$MIGRATION"
run_sql tests/wompi_sandbox_admin_recovery_legacy_audit_regression.sql
printf 'PASS: PostgreSQL 17 isolated migration applied twice; historical Sandbox expiry audit preserved; empty-schema preflight passed; scratch databases dropped.\n'
