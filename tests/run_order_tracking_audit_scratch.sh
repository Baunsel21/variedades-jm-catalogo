#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
command -v psql >/dev/null 2>&1 || { echo "FAIL: se requiere psql." >&2; exit 2; }
if [[ -z "${SCRATCH_PGHOST:-}" ]]; then
  echo "FAIL: SCRATCH_PGHOST is required for isolated CI PostgreSQL." >&2
  exit 2
fi
DB="sirevya_order_tracking_scratch_${RANDOM}_$(date +%s)"
export PGHOST="$SCRATCH_PGHOST" PGPORT="${SCRATCH_PGPORT:-5432}" PGUSER="${SCRATCH_PGUSER:-postgres}" PGPASSWORD="${SCRATCH_PGPASSWORD:-}"
db_psql() { psql -X -v ON_ERROR_STOP=1 "$@"; }
cleanup() { db_psql -d postgres -c "DROP DATABASE IF EXISTS \"$DB\"" >/dev/null 2>&1 || true; }
trap cleanup EXIT
db_psql -d postgres -c "CREATE DATABASE \"$DB\""
db_psql -d "$DB" -f tests/fixtures/order_tracking_audit_schema.sql
db_psql -d "$DB" -f supabase/migrations/20261114010000_web_order_tracking_and_change_log.sql
db_psql -d "$DB" -f tests/order_tracking_audit_local_regression.sql
db_psql -d postgres -c "DROP DATABASE IF EXISTS \"$DB\"" >/dev/null
trap - EXIT
echo "PASS: order tracking, append-only audit, RLS/admin RPC and idempotency (PostgreSQL scratch)."
