#!/usr/bin/env bash
# Scratch PostgreSQL 17 verification of the homepage cta_style migration (PR #411).
#   * Production chain: repository migrations up to 20261211024733 must reproduce the
#     exact Production definition (md5 637013403c20e505f5a89f4118f1ef25), then
#     supabase/migrations/20261229043000_homepage_cta_style.sql is applied.
#   * Sandbox chain: repository Sandbox migrations must reproduce the installed
#     Sandbox definition (md5 af72948ceaef082d05cc5a5bdb7c0f5f), then
#     supabase-sandbox/.../20261229054914_sandbox_homepage_cta_style_20261229050000.sql is applied.
# Nothing here talks to Supabase; only disposable PostgreSQL 17 databases.
source "$(dirname "${BASH_SOURCE[0]}")/postgres17_ci_scratch_guard.sh"
sirevya_require_postgres17_ci_scratch
set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

PROD_DB='sirevya_homepage_cta_style_scratch'
SANDBOX_DB='sirevya_homepage_cta_style_sandbox_scratch'
SANDBOX_MIGRATIONS='supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations'

cleanup() {
  local original_status="$?" db
  trap - EXIT
  set +e
  for db in "$SANDBOX_DB" "$PROD_DB"; do
    if sirevya_ci_database_is_registered "$db"; then
      dropdb --if-exists --force --no-password "$db" >/dev/null || { echo "FAIL: no se eliminó $db" >&2; original_status=1; }
    fi
  done
  exit "$original_status"
}
trap cleanup EXIT

version_major="$(psql --dbname=postgres -A -t -c "SELECT current_setting('server_version_num')::integer/10000")"
[[ "$version_major" == '17' ]] || { echo "FAIL: se requiere PostgreSQL 17; recibido $(psql --dbname=postgres -A -t -c 'SHOW server_version')." >&2; exit 2; }

run_file() { local db="$1" file="$2"; printf '\n=== %s :: %s ===\n' "$db" "$file"; psql --dbname="$db" --file="$file" >/dev/null; }
digest() { psql --dbname="$1" -A -t -c "SELECT pg_catalog.md5(pg_get_functiondef('public.admin_save_homepage_config(jsonb)'::regprocedure))"; }
acl() {
  psql --dbname="$1" -A -t -c "SELECT string_agg(p.oid::regprocedure::text||':'||p.proowner::text||':'||p.prosecdef::text||':'||coalesce(array_to_string(p.proconfig,','),'')||':'||coalesce(p.proacl::text,'<default>') ,'@@' ORDER BY p.oid::regprocedure::text) FROM pg_catalog.pg_proc p WHERE p.oid IN ('public.admin_save_homepage_config(jsonb)'::regprocedure,'public.get_public_homepage_config()'::regprocedure)"
}
capture_acl() {
  local db="$1" value
  value="$(acl "$db")"
  local acl_re='^[][0-9A-Za-z_:{},=<>/@().+-]+$'
  [[ "$value" =~ $acl_re ]] || { echo 'FAIL: unexpected ACL characters' >&2; exit 1; }
  psql --dbname="$db" -X -q -v ON_ERROR_STOP=1 -v db="$db" \
    -c "CREATE TABLE IF NOT EXISTS public.cta_style_scratch_acl (id integer PRIMARY KEY, value text NOT NULL)" \
    -c "TRUNCATE public.cta_style_scratch_acl" \
    -c "INSERT INTO public.cta_style_scratch_acl (id, value) VALUES (1, '$value')" \
    -c "REVOKE ALL ON public.cta_style_scratch_acl FROM PUBLIC, anon, authenticated, service_role"
}
regression() {
  local db="$1" phase="$2" label="$3" baseline="$4"
  psql --dbname="$db" -X -v ON_ERROR_STOP=1 \
    -v phase="$phase" -v label="$label" -v baseline="$baseline" \
    -f tests/homepage_cta_style_scratch_regression.sql
}

# ---------- Production chain ----------
createdb "$PROD_DB"
run_file "$PROD_DB" tests/fixtures/storefront_homepage_production_editor_scratch_setup.sql
for m in 20261210120000_production_configurable_storefront_homepage \
         20261210190000_homepage_discounts_block \
         20261210200000_homepage_video_and_promo_compare_prices \
         20261210210000_homepage_editable_copy_and_empty_states \
         20261210230000_homepage_ticker_copy_settings \
         20261210235430_allow_more_homepage_categories \
         20261211024733_homepage_admin_legacy_contract_compat; do
  run_file "$PROD_DB" "supabase/migrations/$m.sql"
done
PROD_BASELINE='637013403c20e505f5a89f4118f1ef25'
capture_acl "$PROD_DB"
regression "$PROD_DB" before production "$PROD_BASELINE"
run_file "$PROD_DB" supabase/migrations/20261229043000_homepage_cta_style.sql
regression "$PROD_DB" after production "$PROD_BASELINE"
PROD_AFTER="$(digest "$PROD_DB")"
run_file "$PROD_DB" supabase/migrations/20261229043000_homepage_cta_style.sql
[[ "$(digest "$PROD_DB")" == "$PROD_AFTER" ]] || { echo 'FAIL: Production migration is not idempotent' >&2; exit 1; }
echo "PASS: Production cta_style migration applied on $PROD_BASELINE -> $PROD_AFTER and is idempotent"

# ---------- Sandbox chain ----------
createdb "$SANDBOX_DB"
run_file "$SANDBOX_DB" tests/fixtures/storefront_homepage_scratch_setup.sql
for m in 20261204210357_sandbox_configurable_storefront_homepage \
         20261205033753_sandbox_homepage_video_section_order_20261204 \
         20261209203734_sandbox_homepage_presentation_20261209 \
         20261210235405_sandbox_allow_more_homepage_categories; do
  run_file "$SANDBOX_DB" "$SANDBOX_MIGRATIONS/$m.sql"
done
SANDBOX_BASELINE='af72948ceaef082d05cc5a5bdb7c0f5f'
capture_acl "$SANDBOX_DB"
regression "$SANDBOX_DB" before sandbox "$SANDBOX_BASELINE"
run_file "$SANDBOX_DB" "$SANDBOX_MIGRATIONS/20261229054914_sandbox_homepage_cta_style_20261229050000.sql"
regression "$SANDBOX_DB" after sandbox "$SANDBOX_BASELINE"
SANDBOX_AFTER="$(digest "$SANDBOX_DB")"
run_file "$SANDBOX_DB" "$SANDBOX_MIGRATIONS/20261229054914_sandbox_homepage_cta_style_20261229050000.sql"
[[ "$(digest "$SANDBOX_DB")" == "$SANDBOX_AFTER" ]] || { echo 'FAIL: Sandbox migration is not idempotent' >&2; exit 1; }
echo "PASS: Sandbox cta_style migration applied on $SANDBOX_BASELINE -> $SANDBOX_AFTER and is idempotent"
echo 'PASS: homepage cta_style SQL verified on disposable PostgreSQL 17 (Production and Sandbox chains).'
