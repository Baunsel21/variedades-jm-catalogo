#!/usr/bin/env bash
source "$(dirname "${BASH_SOURCE[0]}")/postgres17_ci_scratch_guard.sh"
sirevya_require_postgres17_ci_scratch
set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
DB='sirevya_homepage_editor_scratch'

cleanup() {
  local original_status="$?"
  trap - EXIT
  set +e
  if sirevya_ci_database_is_registered "$DB"; then
    dropdb --if-exists --force --no-password "$DB" >/dev/null
    local cleanup_status="$?"
    if [[ "$cleanup_status" -ne 0 ]]; then
      echo 'FAIL: no se pudo eliminar la base sintética registrada de esta tarea.' >&2
      [[ "$original_status" -ne 0 ]] || original_status=1
    fi
  fi
  exit "$original_status"
}
trap cleanup EXIT

createdb "$DB"

run_file() {
  local file="$1"
  printf '\n=== %s ===\n' "$file"
  psql --dbname="$DB" --file="$file"
}

version_major="$(psql --dbname=postgres -A -t -c "SELECT current_setting('server_version_num')::integer/10000")"
server_version="$(psql --dbname=postgres -A -t -c 'SHOW server_version')"
[[ "$version_major" == '17' ]] || { echo "FAIL: se requiere PostgreSQL 17 nativo; servidor recibido: ${server_version}." >&2; exit 2; }
printf 'PostgreSQL nativo confirmado: %s\n' "$server_version"

run_file tests/fixtures/storefront_homepage_production_editor_scratch_setup.sql
run_file supabase/migrations/20261210120000_production_configurable_storefront_homepage.sql
run_file supabase/migrations/20261210190000_homepage_discounts_block.sql
run_file supabase/migrations/20261210200000_homepage_video_and_promo_compare_prices.sql
run_file supabase/migrations/20261210210000_homepage_editable_copy_and_empty_states.sql
run_file supabase/migrations/20261210230000_homepage_ticker_copy_settings.sql
run_file supabase/migrations/20261210235430_allow_more_homepage_categories.sql
run_file supabase/migrations/20261211024733_homepage_admin_legacy_contract_compat_20261211.sql
run_file tests/storefront_homepage_production_editor_scratch_regression.sql

printf '\nPASS: RPC de Producción probadas con datos sintéticos en PostgreSQL 17; base scratch eliminada al salir.\n'
