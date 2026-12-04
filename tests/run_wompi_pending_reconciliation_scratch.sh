#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
command -v psql >/dev/null 2>&1 || { echo "FAIL: se requiere psql." >&2; exit 2; }
if [[ -z "${SCRATCH_PGHOST:-}" ]]; then
  echo "FAIL: SCRATCH_PGHOST es obligatorio para PostgreSQL scratch aislado." >&2
  exit 2
fi
DB="sirevya_wompi_pending_scratch_${RANDOM}_$(date +%s)"
export PGHOST="$SCRATCH_PGHOST" PGPORT="${SCRATCH_PGPORT:-5432}" PGUSER="${SCRATCH_PGUSER:-postgres}" PGPASSWORD="${SCRATCH_PGPASSWORD:-}"
db_psql() { psql -X -v ON_ERROR_STOP=1 "$@"; }
cleanup() {
  db_psql -d postgres -c "DROP DATABASE IF EXISTS \"$DB\"" >/dev/null 2>&1 || true
}
trap cleanup EXIT
db_psql -d postgres -c "CREATE DATABASE \"$DB\"" >/dev/null
db_psql -d "$DB" -f tests/fixtures/sandbox_wompi_pending_reconciliation_schema.sql >/dev/null
db_psql -d "$DB" -f supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261204010300_sandbox_wompi_pending_reconciliation_throttle.sql >/dev/null
db_psql -d "$DB" -f supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261204010300_sandbox_wompi_pending_reconciliation_throttle.sql >/dev/null
db_psql -d "$DB" -f tests/sandbox_wompi_pending_reconciliation_scratch.sql >/dev/null
cleanup
trap - EXIT
if db_psql -d postgres -At -c "SELECT 1 FROM pg_database WHERE datname='$DB'" | grep -q 1; then
  echo "FAIL: el runner no limpió su base scratch $DB." >&2
  exit 1
fi
echo "PASS: Wompi Sandbox PENDING polling cooldown, identity guards, reservation/inventory preservation and fair batches (PostgreSQL 17 scratch)."
