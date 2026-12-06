#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
MIGRATION="supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261204210357_sandbox_configurable_storefront_homepage.sql"
VIDEO_MIGRATION="supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261205033753_sandbox_homepage_video_section_order_20261204.sql"
SETUP="tests/fixtures/storefront_homepage_scratch_setup.sql"
REGRESSION="tests/storefront_homepage_config_scratch_regression.sql"
VIDEO_REGRESSION="tests/storefront_homepage_video_config_scratch_regression.sql"
SUFFIX="${RANDOM}_$(date +%s)_$$"
DB_EMPTY="sirevya_homepage_empty_${SUFFIX}"
DB_BAD="sirevya_homepage_bad_${SUFFIX}"
DB_OK="sirevya_homepage_valid_${SUFFIX}"
DB_ORDER_BAD="sirevya_homepage_order_bad_${SUFFIX}"
DBS_CREATED=()
BASE=""
PGDATA=""
SOCKET=""
USE_EXTERNAL=false

has_scratch_env=false
for name in SCRATCH_PGHOST SCRATCH_PGPORT SCRATCH_PGUSER SCRATCH_PGPASSWORD; do
  if [[ -n "${!name:-}" ]]; then has_scratch_env=true; fi
done
if [[ "$has_scratch_env" == true ]]; then
  for name in SCRATCH_PGHOST SCRATCH_PGUSER SCRATCH_PGPASSWORD; do
    [[ -n "${!name:-}" ]] || { echo "FAIL: set all SCRATCH_PGHOST/PGPORT/PGUSER/PGPASSWORD variables together." >&2; exit 2; }
  done
  host="$SCRATCH_PGHOST"
  case "$host" in
    localhost|127.*|::1|/*) ;;
    *) echo "FAIL: refusing non-local SCRATCH_PGHOST '$host'; this regression must never connect remotely." >&2; exit 2 ;;
  esac
  USE_EXTERNAL=true
  export PGHOST="$SCRATCH_PGHOST" PGPORT="${SCRATCH_PGPORT:-5432}" PGUSER="$SCRATCH_PGUSER" PGPASSWORD="$SCRATCH_PGPASSWORD"
else
  PG_BINDIR="$(pg_config --bindir 2>/dev/null || true)"
  [[ -n "$PG_BINDIR" ]] || { echo 'FAIL: PostgreSQL 17 tools not found and SCRATCH_PG* is not configured.' >&2; exit 2; }
  for bin in initdb pg_ctl; do
    [[ -x "$PG_BINDIR/$bin" ]] || { echo "FAIL: PostgreSQL 17 $bin not available and SCRATCH_PG* is not configured." >&2; exit 2; }
  done
  [[ "$(pg_config --version | awk '{print $2}' | cut -d. -f1)" == 17 ]] || { echo 'FAIL: local PostgreSQL tools must be major version 17.' >&2; exit 2; }
  BASE="$(mktemp -d /tmp/sirevya-homepage-scratch.XXXXXX)"
  PGDATA="$BASE/data"
  SOCKET="$BASE/socket"
  mkdir -p "$SOCKET"
  PGUSER_LOCAL="$(id -un)"
  PGPORT_LOCAL="$(python3 - <<'PY'
import socket
with socket.socket() as sock:
    sock.bind(('127.0.0.1',0))
    print(sock.getsockname()[1])
PY
)"
  "$PG_BINDIR/initdb" -D "$PGDATA" --no-locale --auth-local=trust --auth-host=reject --username="$PGUSER_LOCAL" >/dev/null
  "$PG_BINDIR/pg_ctl" -D "$PGDATA" -o "-F -h '' -k $SOCKET -p $PGPORT_LOCAL" -l "$BASE/postgres.log" -w start >/dev/null
  export PGHOST="$SOCKET" PGPORT="$PGPORT_LOCAL" PGUSER="$PGUSER_LOCAL"
fi

cleanup() {
  if [[ "$USE_EXTERNAL" == true ]]; then
    for db in "${DBS_CREATED[@]}"; do dropdb --if-exists "$db" >/dev/null 2>&1 || true; done
  else
    [[ -n "$PGDATA" ]] && "$(pg_config --bindir)/pg_ctl" -D "$PGDATA" -m fast -w stop >/dev/null 2>&1 || true
    [[ -n "$BASE" ]] && rm -rf "$BASE"
  fi
}
trap cleanup EXIT

server_major="$(psql -X -A -t -d postgres -c "SELECT current_setting('server_version_num')::integer/10000")"
[[ "$server_major" == 17 ]] || { echo "FAIL: scratch server must be PostgreSQL 17 (found major $server_major)." >&2; exit 2; }

create_db() {
  createdb "$1"
  DBS_CREATED+=("$1")
}
expect_migration_failure() {
  local database="$1" label="$2"
  if psql -X -v ON_ERROR_STOP=1 -d "$database" -f "$MIGRATION" >/dev/null 2>&1; then
    echo "FAIL: migration unexpectedly succeeded for $label." >&2
    exit 1
  fi
  echo "PASS: migration correctly rejected $label before schema changes."
}
expect_video_migration_failure() {
  local database="$1" label="$2"
  if psql -X -v ON_ERROR_STOP=1 -d "$database" -f "$VIDEO_MIGRATION" >/dev/null 2>&1; then
    echo "FAIL: video migration unexpectedly succeeded for $label." >&2
    exit 1
  fi
  echo "PASS: video migration correctly rejected $label before replacing the RPC."
}

create_db "$DB_EMPTY"
expect_migration_failure "$DB_EMPTY" 'an empty database'
empty_clean="$(psql -X -A -t -d "$DB_EMPTY" -c "SELECT to_regclass('public.store_settings') IS NULL AND to_regprocedure('public.get_public_homepage_config()') IS NULL")"
[[ "$empty_clean" == t ]] || { echo 'FAIL: empty-schema preflight left migration objects behind.' >&2; exit 1; }
expect_video_migration_failure "$DB_EMPTY" 'an empty database'

create_db "$DB_BAD"
psql -X -v ON_ERROR_STOP=1 -d "$DB_BAD" -f "$SETUP" >/dev/null
psql -X -v ON_ERROR_STOP=1 -d "$DB_BAD" -c "ALTER TABLE public.products ALTER COLUMN id TYPE text USING id::text" >/dev/null
expect_migration_failure "$DB_BAD" 'an incompatible products.id type'
expect_video_migration_failure "$DB_BAD" 'a schema without the installed homepage RPC'
bad_clean="$(psql -X -A -t -d "$DB_BAD" -c "SELECT NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='public.store_settings'::regclass AND attname='homepage_config' AND attnum>0 AND NOT attisdropped) AND to_regprocedure('public.get_public_homepage_config()') IS NULL AND NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid='storage.objects'::regclass)")"
[[ "$bad_clean" == t ]] || { echo 'FAIL: incompatible-schema preflight left partial DDL.' >&2; exit 1; }

create_db "$DB_OK"
psql -X -v ON_ERROR_STOP=1 -d "$DB_OK" -f "$SETUP" >/dev/null
psql -X -v ON_ERROR_STOP=1 -d "$DB_OK" -f "$MIGRATION"
psql -X -v ON_ERROR_STOP=1 -d "$DB_OK" -f "$MIGRATION"
echo 'PASS: migration applied twice idempotently.'
psql -X -v ON_ERROR_STOP=1 -d "$DB_OK" -f "$REGRESSION"
psql -X -v ON_ERROR_STOP=1 -d "$DB_OK" -f "$MIGRATION" >/dev/null
echo 'PASS: reapplication accepted a valid populated homepage_config.'

owner_before="$(psql -X -A -t -d "$DB_OK" -c "SELECT p.proowner::regrole::text FROM pg_proc p WHERE p.oid='public.admin_save_homepage_config(jsonb)'::regprocedure")"
psql -X -v ON_ERROR_STOP=1 -d "$DB_OK" -f "$VIDEO_MIGRATION" >/dev/null
owner_after="$(psql -X -A -t -d "$DB_OK" -c "SELECT p.proowner::regrole::text FROM pg_proc p WHERE p.oid='public.admin_save_homepage_config(jsonb)'::regprocedure")"
[[ "$owner_before" == "$owner_after" ]] || { echo 'FAIL: replacing the RPC changed its owner.' >&2; exit 1; }
echo 'PASS: admin RPC owner preserved by CREATE OR REPLACE.'
psql -X -v ON_ERROR_STOP=1 -d "$DB_OK" -f "$VIDEO_MIGRATION" >/dev/null
echo 'PASS: video migration applied twice idempotently.'
psql -X -v ON_ERROR_STOP=1 -d "$DB_OK" -f "$VIDEO_REGRESSION"

create_db "$DB_ORDER_BAD"
psql -X -v ON_ERROR_STOP=1 -d "$DB_ORDER_BAD" -f "$SETUP" >/dev/null
psql -X -v ON_ERROR_STOP=1 -d "$DB_ORDER_BAD" -f "$MIGRATION" >/dev/null
psql -X -v ON_ERROR_STOP=1 -d "$DB_ORDER_BAD" -c "UPDATE public.store_settings SET homepage_config=jsonb_set(homepage_config,'{sections,1,sort_order}','0'::jsonb) WHERE id=1" >/dev/null
owner_bad_before="$(psql -X -A -t -d "$DB_ORDER_BAD" -c "SELECT md5(pg_get_functiondef('public.admin_save_homepage_config(jsonb)'::regprocedure))")"
expect_video_migration_failure "$DB_ORDER_BAD" 'persisted duplicate section sort orders'
owner_bad_after="$(psql -X -A -t -d "$DB_ORDER_BAD" -c "SELECT md5(pg_get_functiondef('public.admin_save_homepage_config(jsonb)'::regprocedure))")"
[[ "$owner_bad_before" == "$owner_bad_after" ]] || { echo 'FAIL: preflight modified the RPC before rejecting duplicate section order.' >&2; exit 1; }
echo 'PASS: duplicate-order preflight left the existing RPC definition untouched.'

# A same-name policy with any different predicate must fail before migration DDL.
psql -X -v ON_ERROR_STOP=1 -d "$DB_OK" -c "DROP POLICY homepage_admin_webp_insert ON storage.objects; CREATE POLICY homepage_admin_webp_insert ON storage.objects FOR INSERT TO authenticated WITH CHECK (true)" >/dev/null
expect_migration_failure "$DB_OK" 'a same-name storage policy with a mismatched predicate'
policy_clean="$(psql -X -A -t -d "$DB_OK" -c "SELECT pg_get_expr(polwithcheck,polrelid)='true' FROM pg_policy WHERE polrelid='storage.objects'::regclass AND polname='homepage_admin_webp_insert'")"
[[ "$policy_clean" == t ]] || { echo 'FAIL: mismatched policy was modified during failed preflight.' >&2; exit 1; }

# Existing invalid JSONB is also rejected before any migration change.
psql -X -v ON_ERROR_STOP=1 -d "$DB_OK" -c "DROP POLICY homepage_admin_webp_insert ON storage.objects; UPDATE public.store_settings SET homepage_config='{}'::jsonb WHERE id=1" >/dev/null
expect_migration_failure "$DB_OK" 'invalid existing homepage_config JSONB'
invalid_clean="$(psql -X -A -t -d "$DB_OK" -c "SELECT homepage_config='{}'::jsonb FROM public.store_settings WHERE id=1")"
[[ "$invalid_clean" == t ]] || { echo 'FAIL: invalid existing config was changed during failed preflight.' >&2; exit 1; }

echo 'PASS: PostgreSQL 17 scratch regression completed; all temporary databases were scheduled for removal.'
