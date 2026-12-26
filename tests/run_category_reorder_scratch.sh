#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
source "$ROOT/tests/postgres17_ci_scratch_database.sh"
scratch_pg_install_exit_trap
scratch_pg_initialize 17
DB="sirevya_category_reorder_scratch_${GITHUB_RUN_ID}_${GITHUB_RUN_ATTEMPT}_$$"
PREFLIGHT_DB="${DB}_preflight"
PREFLIGHT_ERROR="$SCRATCH_PG_BASE/preflight.err"
scratch_pg_create_database "$PREFLIGHT_DB"

# A partial environment must reject the migration before creating the RPC.
if db_psql -d "$PREFLIGHT_DB" -f supabase/migrations/20261128190000_admin_reorder_categories_atomic.sql >/dev/null 2>"$PREFLIGHT_ERROR"; then
  echo "FAIL: category reorder migration accepted a database without public.categories." >&2
  exit 1
fi
grep -Fq "Category reorder prerequisites are missing: public.categories does not exist." "$PREFLIGHT_ERROR" || {
  echo "FAIL: category reorder migration rejected the empty schema for an unexpected reason." >&2
  cat "$PREFLIGHT_ERROR" >&2
  exit 1
}
FUNCTION_ABSENT="$(db_psql -d "$PREFLIGHT_DB" -At -c "SELECT to_regprocedure('public.admin_reorder_categories(bigint[])') IS NULL")"
[[ "$FUNCTION_ABSENT" == "t" ]] || { echo "FAIL: preflight left the category RPC behind." >&2; exit 1; }

db_psql -d postgres -c "CREATE DATABASE \"$DB\""
db_psql -d "$DB" -f tests/category_reorder_scratch_setup.sql
db_psql -d "$DB" -f supabase/migrations/20261128190000_admin_reorder_categories_atomic.sql
db_psql -d "$DB" -f tests/category_reorder_scratch_regression.sql
db_psql -d postgres -c "DROP DATABASE \"$DB\"" >/dev/null
db_psql -d postgres -c "DROP DATABASE \"$PREFLIGHT_DB\"" >/dev/null
rm -f "$PREFLIGHT_ERROR"
echo "PASS: category reorder preflight, migration, authorization, ACL, SECURITY DEFINER/search_path, invalid-list no-op guarantees and atomic permutation (PostgreSQL scratch)."
