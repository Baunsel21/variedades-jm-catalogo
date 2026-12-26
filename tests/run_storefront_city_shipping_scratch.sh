#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
source "$ROOT/tests/postgres17_ci_scratch_database.sh"
scratch_pg_install_exit_trap
scratch_pg_initialize 17
DB="sirevya_city_shipping_scratch_${GITHUB_RUN_ID}_${GITHUB_RUN_ATTEMPT}_$$"
PREFLIGHT_DB="${DB}_preflight"
PREFLIGHT_ERROR="$SCRATCH_PG_BASE/preflight.err"
db_psql() { psql -X -v ON_ERROR_STOP=1 "$@"; }
db_psql -d postgres -c "CREATE DATABASE \"$DB\""
db_psql -d "$DB" -f tests/fixtures/storefront_city_shipping_local_setup.sql
db_psql -d "$DB" -f supabase/migrations/20261108070000_storefront_city_shipping_rules.sql
db_psql -d "$DB" -f supabase/migrations/20261108070000_storefront_city_shipping_rules.sql
db_psql -d "$DB" -f tests/storefront_city_shipping_local_regression.sql
db_psql -d postgres -c "CREATE DATABASE \"$PREFLIGHT_DB\""
if db_psql -d "$PREFLIGHT_DB" -f supabase/migrations/20261108070000_storefront_city_shipping_rules.sql >/dev/null 2>"$PREFLIGHT_ERROR"; then
  echo "FAIL: migration accepted an empty schema." >&2
  exit 1
fi
grep -Fq "Storefront city shipping prerequisites are missing or incompatible." "$PREFLIGHT_ERROR" || {
  echo "FAIL: migration rejected the empty schema for an unexpected reason." >&2
  cat "$PREFLIGHT_ERROR" >&2
  exit 1
}
TABLES_ABSENT="$(db_psql -d "$PREFLIGHT_DB" -At -c "SELECT to_regclass('public.storefront_shipping_rules') IS NULL AND to_regclass('public.storefront_shipping_rule_destinations') IS NULL")"
[[ "$TABLES_ABSENT" == t ]] || { echo "FAIL: preflight left partial DDL behind." >&2; exit 1; }
echo "PASS: city shipping rules, quote resolution, COD idempotency, permissions, repeat migration and empty-schema preflight (PostgreSQL scratch)."
