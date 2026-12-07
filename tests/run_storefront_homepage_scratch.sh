#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

command -v psql >/dev/null 2>&1 || { echo "FAIL: se requiere psql." >&2; exit 2; }
if [[ -z "${SCRATCH_PGHOST:-}" ]]; then
  echo "FAIL: SCRATCH_PGHOST es obligatorio para PostgreSQL scratch aislado." >&2
  exit 2
fi

SUFFIX="${RANDOM}_$(date +%s)"
DB_HOME="sirevya_homepage_config_scratch_${SUFFIX}"
DB_VIDEO="sirevya_homepage_video_scratch_${SUFFIX}"
PREFLIGHT_DB="sirevya_homepage_preflight_scratch_${SUFFIX}"
PREFLIGHT_ERROR="$(mktemp)"
export PGHOST="$SCRATCH_PGHOST"
export PGPORT="${SCRATCH_PGPORT:-5432}"
export PGUSER="${SCRATCH_PGUSER:-postgres}"
export PGPASSWORD="${SCRATCH_PGPASSWORD:-}"

db_psql() { psql -X -v ON_ERROR_STOP=1 "$@"; }

cleanup() {
  db_psql -d postgres -c "DROP DATABASE IF EXISTS \"$DB_HOME\"" >/dev/null 2>&1 || true
  db_psql -d postgres -c "DROP DATABASE IF EXISTS \"$DB_VIDEO\"" >/dev/null 2>&1 || true
  db_psql -d postgres -c "DROP DATABASE IF EXISTS \"$PREFLIGHT_DB\"" >/dev/null 2>&1 || true
  rm -f "$PREFLIGHT_ERROR"
}
trap cleanup EXIT

MIGRATION_CONFIG="supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261204210357_sandbox_configurable_storefront_homepage.sql"
MIGRATION_VIDEO_CONFIG="supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261205033753_sandbox_homepage_video_section_order_20261204.sql"
MIGRATION_VIDEO_BUCKET="supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261205052759_sandbox_homepage_video_upload_bucket_20261205.sql"

db_psql -d postgres -c "CREATE DATABASE \"$PREFLIGHT_DB\"" >/dev/null

expect_preflight_reject() {
  local migration="$1"
  local expected="$2"
  if db_psql -d "$PREFLIGHT_DB" -f "$migration" >/dev/null 2>"$PREFLIGHT_ERROR"; then
    echo "FAIL: migración aceptó un esquema vacío: $migration" >&2
    exit 1
  fi
  if ! grep -Fq "$expected" "$PREFLIGHT_ERROR"; then
    echo "FAIL: preflight rechazó el esquema vacío por una razón inesperada: $migration" >&2
    cat "$PREFLIGHT_ERROR" >&2
    exit 1
  fi
}

expect_preflight_reject "$MIGRATION_CONFIG" \
  "STOREFRONT_HOMEPAGE_PREFLIGHT_REQUIRED_RELATION_FUNCTION_OR_ROLE_MISSING"
expect_preflight_reject "$MIGRATION_VIDEO_CONFIG" \
  "STOREFRONT_VIDEO_PREFLIGHT_REQUIRED_OBJECT_OR_ROLE_MISSING"
expect_preflight_reject "$MIGRATION_VIDEO_BUCKET" \
  "HOMEPAGE_VIDEO_STORAGE_PREFLIGHT_REQUIRED_OBJECT_OR_ROLE_MISSING"

NO_PARTIAL_DDL="$(db_psql -d "$PREFLIGHT_DB" -At -c \
  "SELECT to_regclass('public.store_settings') IS NULL AND to_regclass('storage.buckets') IS NULL")"
[[ "$NO_PARTIAL_DDL" == "t" ]] || {
  echo "FAIL: un preflight dejó relaciones parciales en el esquema vacío." >&2
  exit 1
}
echo "PASS: las tres migraciones Sandbox rechazan el esquema vacío antes de cualquier DDL."

db_psql -d postgres -c "CREATE DATABASE \"$DB_HOME\"" >/dev/null
db_psql -d "$DB_HOME" -f tests/fixtures/storefront_homepage_scratch_setup.sql >/dev/null
db_psql -d "$DB_HOME" -f "$MIGRATION_CONFIG" >/dev/null
db_psql -d "$DB_HOME" -f tests/storefront_homepage_config_scratch_regression.sql >/dev/null
db_psql -d "$DB_HOME" -f "$MIGRATION_VIDEO_CONFIG" >/dev/null
db_psql -d "$DB_HOME" -f tests/storefront_homepage_video_config_scratch_regression.sql >/dev/null
# Re-applying the additive video-config migration must keep the 16-field config valid.
db_psql -d "$DB_HOME" -f "$MIGRATION_VIDEO_CONFIG" >/dev/null
db_psql -d "$DB_HOME" -c "DO \\$verify_video_reapply\\$ BEGIN IF jsonb_array_length((SELECT homepage_config->'banners' FROM public.store_settings WHERE id=1))<>3 THEN RAISE EXCEPTION 'TEST FAILED: video-config reapply changed persisted banners'; END IF; END \\$verify_video_reapply\\$;" >/dev/null

db_psql -d postgres -c "CREATE DATABASE \"$DB_VIDEO\"" >/dev/null
db_psql -d "$DB_VIDEO" -f tests/fixtures/homepage_video_storage_scratch_setup.sql >/dev/null
db_psql -d "$DB_VIDEO" -f "$MIGRATION_VIDEO_BUCKET" >/dev/null
db_psql -d "$DB_VIDEO" -f tests/homepage_video_storage_migration_scratch.sql >/dev/null
# Bucket/policy installation is additive and safe to run again against its own contract.
db_psql -d "$DB_VIDEO" -f "$MIGRATION_VIDEO_BUCKET" >/dev/null
db_psql -d "$DB_VIDEO" -f tests/homepage_video_storage_migration_scratch.sql >/dev/null

db_psql -d postgres -c "DROP DATABASE \"$DB_HOME\"" >/dev/null
db_psql -d postgres -c "DROP DATABASE \"$DB_VIDEO\"" >/dev/null
db_psql -d postgres -c "DROP DATABASE \"$PREFLIGHT_DB\"" >/dev/null
rm -f "$PREFLIGHT_ERROR"
trap - EXIT

echo "PASS: homepage Sandbox configuration, video banner contract, storage bucket, admin RPC ACL/RLS, rejected payloads, and migration preflights/reapplication (PostgreSQL 17 scratch only)."
