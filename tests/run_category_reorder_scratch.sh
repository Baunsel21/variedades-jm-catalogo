#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
command -v psql >/dev/null 2>&1 || { echo "FAIL: se requiere psql." >&2; exit 2; }
DB="sirevya_category_reorder_scratch_${RANDOM}_$(date +%s)"
PREFLIGHT_DB="${DB}_preflight"
PREFLIGHT_ERROR="$(mktemp)"
if [[ -z "${SCRATCH_PGHOST:-}" ]]; then
  echo "FAIL: SCRATCH_PGHOST is required for isolated CI PostgreSQL." >&2
  exit 2
fi
export PGHOST="$SCRATCH_PGHOST" PGPORT="${SCRATCH_PGPORT:-5432}" PGUSER="${SCRATCH_PGUSER:-postgres}" PGPASSWORD="${SCRATCH_PGPASSWORD:-}"
db_psql() { psql -X -v ON_ERROR_STOP=1 "$@"; }
cleanup() {
  db_psql -d postgres -c "DROP DATABASE IF EXISTS \"$DB\"" >/dev/null 2>&1 || true
  db_psql -d postgres -c "DROP DATABASE IF EXISTS \"$PREFLIGHT_DB\"" >/dev/null 2>&1 || true
  rm -f "$PREFLIGHT_ERROR"
}
trap cleanup EXIT

# A partial environment must reject the migration before creating the RPC.
db_psql -d postgres -c "CREATE DATABASE \"$PREFLIGHT_DB\""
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
trap - EXIT
echo "PASS: category reorder preflight, migration, authorization, ACL, SECURITY DEFINER/search_path, invalid-list no-op guarantees and atomic permutation (PostgreSQL scratch)."
