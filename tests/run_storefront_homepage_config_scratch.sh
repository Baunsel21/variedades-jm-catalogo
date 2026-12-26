#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
source "$ROOT/tests/scratch_postgres_isolation.sh"
scratch_pg_reject_inherited_database_environment
scratch_pg_install_exit_trap

MIGRATION='supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261204210357_sandbox_configurable_storefront_homepage.sql'
ORDER_MIGRATION='supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261205033753_sandbox_homepage_video_section_order_20261204.sql'
COMPAT_MIGRATION='supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261209090000_sandbox_homepage_favorites_order_compat.sql'
SETUP='tests/fixtures/storefront_homepage_scratch_setup.sql'
REGRESSION='tests/storefront_homepage_config_scratch_regression.sql'

scratch_pg_initialize 17

create_db() {
  local database="$1"
  scratch_pg_assert_identity postgres || return
  "$SCRATCH_PG_BINDIR/createdb" --no-password --host="$SCRATCH_PG_SOCKET" --port="$SCRATCH_PG_PORT" --username="$SCRATCH_PG_USERNAME" "$database" || return
  SCRATCH_PG_DATABASE="$database"
  scratch_pg_assert_identity "$database"
}

db_psql() {
  local database="$1"
  shift
  scratch_pg_assert_identity "$database" || return
  "$SCRATCH_PG_BINDIR/psql" -X -v ON_ERROR_STOP=1 --no-password --host="$SCRATCH_PG_SOCKET" --port="$SCRATCH_PG_PORT" --username="$SCRATCH_PG_USERNAME" --dbname="$database" "$@"
}

printf 'Scratch PostgreSQL: %s; socket privado: %s\n' "$SCRATCH_PG_VERSION" "$SCRATCH_PG_SOCKET"
server_major="$(db_psql postgres -A -t -c "SELECT current_setting('server_version_num')::integer/10000")"
[[ "$server_major" == 17 ]] || { echo "FAIL: se esperaba PostgreSQL 17; se recibió $server_major." >&2; exit 2; }

expect_failure() {
  local database="$1" label="$2"
  if db_psql "$database" -f "$MIGRATION" >/dev/null 2>&1; then
    echo "FAIL: la migración aceptó inesperadamente $label." >&2
    exit 1
  fi
  echo "PASS: migración rechaza $label antes de cambios de esquema."
}

create_db homepage_empty
expect_failure homepage_empty 'un esquema vacío'
empty_clean="$(db_psql homepage_empty -A -t -c "SELECT to_regclass('public.store_settings') IS NULL AND to_regprocedure('public.get_public_homepage_config()') IS NULL")"
[[ "$empty_clean" == t ]] || { echo 'FAIL: preflight de esquema vacío dejó objetos.' >&2; exit 1; }

create_db homepage_missing_bucket
db_psql homepage_missing_bucket -f "$SETUP" >/dev/null
db_psql homepage_missing_bucket -c "DELETE FROM storage.buckets WHERE id='sirevya-sandbox-admin'" >/dev/null
expect_failure homepage_missing_bucket 'la ausencia del bucket de imágenes Sandbox requerido'
missing_bucket_clean="$(db_psql homepage_missing_bucket -A -t -c "SELECT NOT EXISTS(SELECT 1 FROM storage.buckets WHERE id='sirevya-sandbox-admin') AND NOT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public.store_settings'::regclass AND attname='homepage_config' AND attnum>0 AND NOT attisdropped) AND NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='storage.objects'::regclass)")"
[[ "$missing_bucket_clean" == t ]] || { echo 'FAIL: preflight sin bucket dejó DDL parcial.' >&2; exit 1; }

create_db homepage_ok
db_psql homepage_ok -f "$SETUP" >/dev/null
db_psql homepage_ok -f "$MIGRATION" >/dev/null
db_psql homepage_ok -f "$MIGRATION" >/dev/null
echo 'PASS: migración base de homepage aplicada dos veces idempotentemente.'
db_psql homepage_ok -f "$ORDER_MIGRATION" >/dev/null
db_psql homepage_ok -f "$COMPAT_MIGRATION" >/dev/null
db_psql homepage_ok -f "$COMPAT_MIGRATION" >/dev/null
echo 'PASS: RPC de orden y migración de compatibilidad aplicadas idempotentemente.'
db_psql homepage_ok -f "$REGRESSION"
db_psql homepage_ok -f "$COMPAT_MIGRATION" >/dev/null
echo 'PASS: re-aplicar compatibilidad conserva configuración válida y bucket WebP sintético.'

create_db homepage_bad_type
db_psql homepage_bad_type -f "$SETUP" >/dev/null
db_psql homepage_bad_type -c 'ALTER TABLE public.products ALTER COLUMN id TYPE text USING id::text' >/dev/null
expect_failure homepage_bad_type 'tipo incompatible de products.id'
bad_type_clean="$(db_psql homepage_bad_type -A -t -c "SELECT NOT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public.store_settings'::regclass AND attname='homepage_config' AND attnum>0 AND NOT attisdropped) AND to_regprocedure('public.get_public_homepage_config()') IS NULL AND NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='storage.objects'::regclass)")"
[[ "$bad_type_clean" == t ]] || { echo 'FAIL: preflight de tipo incompatible dejó DDL parcial.' >&2; exit 1; }

create_db homepage_policy_collision
db_psql homepage_policy_collision -f "$SETUP" >/dev/null
db_psql homepage_policy_collision -c 'CREATE POLICY homepage_admin_webp_insert ON storage.objects FOR INSERT TO authenticated WITH CHECK (true)' >/dev/null
expect_failure homepage_policy_collision 'una policy Storage homónima con definición distinta'
policy_clean="$(db_psql homepage_policy_collision -A -t -c "SELECT pg_catalog.pg_get_expr(polwithcheck,polrelid)='true' FROM pg_policy WHERE polrelid='storage.objects'::regclass AND polname='homepage_admin_webp_insert'")"
[[ "$policy_clean" == t ]] || { echo 'FAIL: preflight de conflicto modificó la policy existente.' >&2; exit 1; }

create_db homepage_invalid_existing
db_psql homepage_invalid_existing -f "$SETUP" >/dev/null
db_psql homepage_invalid_existing -f "$MIGRATION" >/dev/null
db_psql homepage_invalid_existing -c "UPDATE public.store_settings SET homepage_config='{}'::jsonb WHERE id=1" >/dev/null
expect_failure homepage_invalid_existing 'homepage_config JSONB existente no válido'
invalid_unchanged="$(db_psql homepage_invalid_existing -A -t -c "SELECT homepage_config='{}'::jsonb FROM public.store_settings WHERE id=1")"
[[ "$invalid_unchanged" == t ]] || { echo 'FAIL: re-aplicar migración cambió configuración JSONB inválida existente.' >&2; exit 1; }

echo 'PASS: scratch PostgreSQL 17 desechable completado; la limpieza del cluster se verifica al salir.'

SCRATCH_BASE_FINAL="$SCRATCH_PG_BASE"
trap - EXIT
scratch_pg_cleanup
[[ ! -e "$SCRATCH_BASE_FINAL" ]] || { echo 'FAIL: quedaron archivos del cluster homepage scratch.' >&2; exit 1; }
echo 'PASS: cluster, todas las bases de prueba y archivos temporales eliminados.'
