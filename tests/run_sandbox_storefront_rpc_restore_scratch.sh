#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
command -v psql >/dev/null 2>&1 || { echo "FAIL: se requiere psql." >&2; exit 2; }
if [[ -z "${SCRATCH_PGHOST:-}" ]]; then
  echo "FAIL: SCRATCH_PGHOST es obligatorio para PostgreSQL scratch aislado." >&2
  exit 2
fi
DB="sirevya_storefront_rpc_scratch_${RANDOM}_$(date +%s)"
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
db_psql -d postgres -c "CREATE DATABASE \"$DB\"" >/dev/null
db_psql -d "$DB" -f tests/fixtures/sandbox_storefront_rpc_restore_setup.sql >/dev/null
db_psql -d "$DB" -f supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261203175641_restore_storefront_rpcs_sandbox_20261203.sql >/dev/null
db_psql -d "$DB" -f supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261203175641_restore_storefront_rpcs_sandbox_20261203.sql >/dev/null
db_psql -d "$DB" -f supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261204000400_sandbox_restore_public_coupon_settings_rpc.sql >/dev/null
db_psql -d "$DB" -f supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261204000400_sandbox_restore_public_coupon_settings_rpc.sql >/dev/null
db_psql -d "$DB" -f supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261203194936_sandbox_storefront_quote_normalized_city_guard_20261203.sql >/dev/null
db_psql -d "$DB" -f supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261203194936_sandbox_storefront_quote_normalized_city_guard_20261203.sql >/dev/null
db_psql -d "$DB" -f tests/sandbox_storefront_cart_quote_city_guard_regression.sql >/dev/null
db_psql -d "$DB" -f tests/sandbox_storefront_rpc_restore_regression.sql >/dev/null
db_psql -d postgres -c "CREATE DATABASE \"$PREFLIGHT_DB\"" >/dev/null
if db_psql -d "$PREFLIGHT_DB" -f supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261203175641_restore_storefront_rpcs_sandbox_20261203.sql >/dev/null 2>"$PREFLIGHT_ERROR"; then
  echo "FAIL: storefront RPC migration accepted an empty schema." >&2
  exit 1
fi
grep -Fq "Faltan tablas o funciones base del storefront Sandbox; migración cancelada." "$PREFLIGHT_ERROR" || {
  echo "FAIL: storefront RPC migration rejected an empty schema for an unexpected reason." >&2
  cat "$PREFLIGHT_ERROR" >&2
  exit 1
}
TABLE_ABSENT="$(db_psql -d "$PREFLIGHT_DB" -At -c "SELECT to_regclass('public.storefront_promotion_settings') IS NULL")"
[[ "$TABLE_ABSENT" == "t" ]] || { echo "FAIL: preflight left partial DDL behind." >&2; exit 1; }
if db_psql -d "$PREFLIGHT_DB" -f supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261203194936_sandbox_storefront_quote_normalized_city_guard_20261203.sql >/dev/null 2>"$PREFLIGHT_ERROR"; then
  echo "FAIL: normalized-city quote migration accepted an empty schema." >&2
  exit 1
fi
grep -Fq "Falta la RPC de cotización Sandbox o su normalizador de ciudades; migración cancelada." "$PREFLIGHT_ERROR" || {
  echo "FAIL: normalized-city quote migration rejected the empty schema for an unexpected reason." >&2
  cat "$PREFLIGHT_ERROR" >&2
  exit 1
}
QUOTE_ABSENT="$(db_psql -d "$PREFLIGHT_DB" -At -c "SELECT to_regprocedure('public.get_storefront_cart_quote(jsonb,text)') IS NULL AND to_regprocedure('public._get_storefront_cart_quote_impl_sandbox_20261203(jsonb,text)') IS NULL")"
[[ "$QUOTE_ABSENT" == "t" ]] || { echo "FAIL: quote migration preflight left partial function DDL behind." >&2; exit 1; }
if db_psql -d "$PREFLIGHT_DB" -f supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261204000400_sandbox_restore_public_coupon_settings_rpc.sql >/dev/null 2>"$PREFLIGHT_ERROR"; then
  echo "FAIL: coupon-settings RPC migration accepted an empty schema." >&2
  exit 1
fi
grep -Fq "Falta public.store_settings.storefront_coupons_enabled en Sandbox; migración cancelada." "$PREFLIGHT_ERROR" || {
  echo "FAIL: coupon-settings RPC migration rejected the empty schema for an unexpected reason." >&2
  cat "$PREFLIGHT_ERROR" >&2
  exit 1
}
COUPON_RPC_ABSENT="$(db_psql -d "$PREFLIGHT_DB" -At -c "SELECT to_regprocedure('public.get_public_storefront_coupon_settings()') IS NULL")"
[[ "$COUPON_RPC_ABSENT" == "t" ]] || { echo "FAIL: coupon migration preflight left partial function DDL behind." >&2; exit 1; }
db_psql -d postgres -c "DROP DATABASE \"$DB\"" >/dev/null
db_psql -d postgres -c "DROP DATABASE \"$PREFLIGHT_DB\"" >/dev/null
rm -f "$PREFLIGHT_ERROR"
trap - EXIT
echo "PASS: Sandbox storefront RPC contracts including coupon settings, COD authorization, combo/promotions, normalized-city quote guard, migrations reapplied, and empty-schema preflights (PostgreSQL 17 scratch)."
