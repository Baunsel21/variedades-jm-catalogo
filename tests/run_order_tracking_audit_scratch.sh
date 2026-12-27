#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
source "$ROOT/tests/postgres17_ci_scratch_database.sh"
scratch_pg_install_exit_trap
scratch_pg_initialize 17
DB="sirevya_order_tracking_scratch_${GITHUB_RUN_ID}_${GITHUB_RUN_ATTEMPT}_$$"
db_psql() { psql -X -v ON_ERROR_STOP=1 "$@"; }
db_psql -d postgres -c "CREATE DATABASE \"$DB\""
db_psql -d "$DB" -f tests/fixtures/order_tracking_audit_schema.sql
db_psql -d "$DB" -f supabase/migrations/20261112015220_20261114010000_web_order_tracking_and_change_log.sql
db_psql -d "$DB" -f tests/order_tracking_audit_local_regression.sql
echo "PASS: order tracking, append-only audit, RLS/admin RPC and idempotency (PostgreSQL scratch)."
