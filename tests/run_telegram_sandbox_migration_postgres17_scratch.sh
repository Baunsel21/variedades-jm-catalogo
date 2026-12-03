#!/usr/bin/env bash
# Disposable PostgreSQL 17 test for the Sandbox-only Telegram corrective migration.
# Uses loopback only; never connects to Supabase, Telegram, or Wompi.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
BASE_MIGRATION="$ROOT/supabase/migrations/20261109055000_telegram_notification_outbox.sql"
SANDBOX_MIGRATION="$ROOT/supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261129222307_sandbox_telegram_enqueue_source_table_fix_20261129.sql"
UNCERTAIN_MIGRATION="$ROOT/supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261203060243_sandbox_telegram_uncertain_delivery_quarantine_20261203.sql"
LOCK_MIGRATION="$ROOT/supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261203062748_sandbox_telegram_dispatch_lock_claim_guard_20261203.sql"
UNCERTAIN_REGRESSION="$ROOT/tests/telegram_notification_uncertain_quarantine_regression.sql"
DB="sirevya_telegram_sandbox_migration_${RANDOM}_$$_$(date +%s)"

if ! command -v psql >/dev/null 2>&1; then echo "FAIL: se requiere psql para PostgreSQL 17 aislado." >&2; exit 2; fi
if [[ -n "${SCRATCH_PGHOST:-}" ]]; then
  case "$SCRATCH_PGHOST" in 127.0.0.1|localhost|::1) ;; *) echo "FAIL: SCRATCH_PGHOST solo puede ser loopback; se prohíben hosts remotos." >&2; exit 2 ;; esac
  PGHOST="$SCRATCH_PGHOST"
  PGPORT="${SCRATCH_PGPORT:-5432}"
  PGUSER="${SCRATCH_PGUSER:-postgres}"
  PGPASSWORD="${SCRATCH_PGPASSWORD:-}"
  export PGHOST PGPORT PGUSER PGPASSWORD
  db_psql(){ psql -X -v ON_ERROR_STOP=1 "$@"; }
  db_create(){ psql -X -v ON_ERROR_STOP=1 -d postgres -c "CREATE DATABASE \"$DB\"" >/dev/null; }
  db_drop(){ psql -X -v ON_ERROR_STOP=1 -d postgres -c "DROP DATABASE IF EXISTS \"$DB\"" >/dev/null; }
else
  if ! command -v pg_lsclusters >/dev/null 2>&1; then echo "FAIL: configure PostgreSQL 17 local o SCRATCH_PGHOST loopback." >&2; exit 2; fi
  port="$(pg_lsclusters --no-header | awk '$1 == 17 && $4 == "online" { print $3; exit }')"
  if [[ -z "$port" ]]; then echo "FAIL: no hay un clúster PostgreSQL 17 local en línea." >&2; exit 2; fi
  db_psql(){ sudo -u postgres psql -X -v ON_ERROR_STOP=1 -p "$port" "$@"; }
  db_create(){ sudo -u postgres createdb -p "$port" "$DB"; }
  db_drop(){ sudo -u postgres dropdb -p "$port" --if-exists "$DB" >/dev/null; }
fi
cleanup(){ db_drop; }
trap cleanup EXIT
for f in "$BASE_MIGRATION" "$SANDBOX_MIGRATION" "$UNCERTAIN_MIGRATION" "$LOCK_MIGRATION" "$UNCERTAIN_REGRESSION" "$ROOT/tests/fixtures/telegram_outbox_schema.sql" "$ROOT/tests/telegram_sandbox_migration_isolation_regression.sql"; do
  [[ -f "$f" ]] || { echo "FAIL: archivo requerido ausente: ${f#"$ROOT/"}" >&2; exit 2; }
done
db_create
major="$(db_psql -d postgres -A -t -c "SELECT current_setting('server_version_num')::integer / 10000;")"
if [[ "$major" != 17 ]]; then echo "FAIL: PostgreSQL 17 requerido; detectado $major." >&2; exit 2; fi
run_sql(){ db_psql -d "$DB" -f "$1"; }
run_sql "$ROOT/tests/fixtures/telegram_outbox_schema.sql"
run_sql "$BASE_MIGRATION"
run_sql "$SANDBOX_MIGRATION"
run_sql "$SANDBOX_MIGRATION"
run_sql "$UNCERTAIN_MIGRATION"
run_sql "$UNCERTAIN_MIGRATION"
run_sql "$LOCK_MIGRATION"
run_sql "$LOCK_MIGRATION"
run_sql "$ROOT/tests/telegram_sandbox_migration_isolation_regression.sql"
run_sql "$UNCERTAIN_REGRESSION"
db_drop
trap - EXIT
printf 'PASS: Telegram Sandbox-only migration applied twice on disposable PostgreSQL 17; source table and dedupe verified; DB dropped; no external connections.\n'
