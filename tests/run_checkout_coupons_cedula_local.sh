#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DB="sirevya_checkout_coupon_cedula_local_${RANDOM}_$$"
PG_VERSION="$(pg_config --version | awk '{print $2}')"
PG_MAJOR="${PG_VERSION%%.*}"
PGPORT="${PGPORT:-$(pg_lsclusters --no-header "$PG_MAJOR" | awk '$4 == "online" {print $3; exit}')}"
if [[ -z "$PGPORT" ]]; then
  printf 'No se encontró un clúster PostgreSQL local online para major %s.\n' "$PG_MAJOR" >&2
  exit 1
fi
PGSOCKET="/var/run/postgresql"

cleanup() {
  sudo -u postgres env PGHOST="$PGSOCKET" PGPORT="$PGPORT" dropdb --if-exists "$DB" >/dev/null 2>&1 || true
}
trap cleanup EXIT

sudo service postgresql start >/dev/null
pg_isready -q -h "$PGSOCKET" -p "$PGPORT"
sudo -u postgres env PGHOST="$PGSOCKET" PGPORT="$PGPORT" createdb "$DB"
run_sql() {
  sudo -u postgres env PGHOST="$PGSOCKET" PGPORT="$PGPORT" \
    psql -X -q -v ON_ERROR_STOP=1 -d "$DB" < "$1"
}

run_sql "$ROOT/tests/fixtures/checkout_coupons_cedula_local_prereqs.sql"
run_sql "$ROOT/tests/fixtures/promotion_calendar_local_setup.sql"
run_sql "$ROOT/tests/fixtures/checkout_coupons_cedula_local_schema.sql"
run_sql "$ROOT/supabase/migrations/20261108070000_storefront_city_shipping_rules.sql"
run_sql "$ROOT/supabase/migrations/20261108090000_storefront_combo_calendar_priority.sql"
run_sql "$ROOT/supabase/migrations/20261109090000_require_customer_cedula.sql"
run_sql "$ROOT/tests/fixtures/checkout_coupons_cedula_local_rpcs.sql"
run_sql "$ROOT/supabase/migrations/20261109120000_storefront_coupons.sql"
run_sql "$ROOT/supabase/migrations/20261110010000_storefront_coupon_feature_toggle.sql"
run_sql "$ROOT/supabase/migrations/20261110010000_storefront_coupon_feature_toggle.sql"
run_sql "$ROOT/tests/coupons_regression.sql"
run_sql "$ROOT/tests/storefront_coupon_feature_toggle_regression.sql"
run_sql "$ROOT/tests/checkout_cedula_local_regression.sql"

ROLLED_BACK_FIXTURES="$(sudo -u postgres env PGHOST="$PGSOCKET" PGPORT="$PGPORT" \
  psql -X -qAt -d "$DB" -c "SELECT (SELECT count(*) FROM public.products)||'|'||
    (SELECT count(*) FROM public.storefront_product_combos)||'|'||
    (SELECT count(*) FROM public.storefront_coupons)||'|'||
    (SELECT count(*) FROM public.storefront_coupon_redemptions)")"
if [[ "$ROLLED_BACK_FIXTURES" != "0|0|0|0" ]]; then
  printf 'FAIL: fixtures locales sobrevivieron a ROLLBACK: %s\n' "$ROLLED_BACK_FIXTURES" >&2
  exit 1
fi

run_sql "$ROOT/tests/fixtures/issue179_coupon_concurrency_local_setup.sql"
SIREVYA_LOCAL_TEST_DB="$DB" PGHOST="$PGSOCKET" PGPORT="$PGPORT" \
  bash "$ROOT/tests/coupons_concurrency_local_regression.sh"
node "$ROOT/tests/issue179_discounts_local_fixtures_regression.mjs"

# El runner solo anuncia éxito después de confirmar que el scratch se eliminó.
sudo -u postgres env PGHOST="$PGSOCKET" PGPORT="$PGPORT" dropdb --if-exists "$DB" >/dev/null
trap - EXIT
printf '%s\n' 'run_checkout_coupons_cedula_local: PASS (scratch local; límites concurrentes, fixtures sintéticos, catálogo vacío; sin red ni filas persistentes)'
