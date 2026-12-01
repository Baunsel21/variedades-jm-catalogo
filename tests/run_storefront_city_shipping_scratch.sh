#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
command -v psql >/dev/null 2>&1 || { echo "FAIL: se requiere psql." >&2; exit 2; }
if [[ -z "${SCRATCH_PGHOST:-}" ]]; then
  echo "FAIL: SCRATCH_PGHOST is required for isolated CI PostgreSQL." >&2
  exit 2
fi
DB="sirevya_city_shipping_scratch_${RANDOM}_$(date +%s)"
PREFLIGHT_DB="${DB}_preflight"
PREFLIGHT_ERROR="$(mktemp)"
export PGHOST="$SCRATCH_PGHOST" PGPORT="${SCRATCH_PGPORT:-5432}" PGUSER="${SCRATCH_PGUSER:-postgres}" PGPASSWORD="${SCRATCH_PGPASSWORD:-}"
db_psql() { psql -X -v ON_ERROR_STOP=1 "$@"; }
cleanup() {
  db_psql -d postgres -c "DROP DATABASE IF EXISTS \"$DB\"" >/dev/null 2>&1 || true
  db_psql -d postgres -c "DROP DATABASE IF EXISTS \"$PREFLIGHT_DB\"" >/dev/null 2>&1 || true
  rm -f "$PREFLIGHT_ERROR"
}
trap cleanup EXIT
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
[[ "$TABLES_ABSENT" == "t" ]] || { echo "FAIL: preflight left partial DDL behind." >&2; exit 1; }
db_psql -d postgres -c "DROP DATABASE \"$DB\"" >/dev/null
db_psql -d postgres -c "DROP DATABASE \"$PREFLIGHT_DB\"" >/dev/null
rm -f "$PREFLIGHT_ERROR"
trap - EXIT
echo "PASS: city shipping rules, quote resolution, COD idempotency, permissions, repeat migration and empty-schema preflight (PostgreSQL scratch)."
