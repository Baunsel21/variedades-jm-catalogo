#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

MIGRATION='supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261204210357_sandbox_configurable_storefront_homepage.sql'
ORDER_MIGRATION='supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261205033753_sandbox_homepage_video_section_order_20261204.sql'
COMPAT_MIGRATION='supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261209090000_sandbox_homepage_favorites_order_compat.sql'
SETUP='tests/fixtures/storefront_homepage_scratch_setup.sql'
REGRESSION='tests/storefront_homepage_config_scratch_regression.sql'
PG_BINDIR="$(pg_config --bindir 2>/dev/null || true)"
[[ -n "$PG_BINDIR" ]] || { echo 'FAIL: PostgreSQL tools unavailable.' >&2; exit 2; }
for bin in initdb pg_ctl postgres; do [[ -x "$PG_BINDIR/$bin" ]] || { echo "FAIL: $bin unavailable." >&2; exit 2; }; done
[[ "$(pg_config --version | awk '{print $2}' | cut -d. -f1)" == 17 ]] || { echo 'FAIL: local scratch requires PostgreSQL 17.' >&2; exit 2; }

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
# Do not inherit a user's libpq service, remote host, password, or database settings.
unset PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE PGSERVICE PGSERVICEFILE PGOPTIONS
export PGHOST="$SOCKET" PGPORT="$PGPORT_LOCAL" PGUSER="$PGUSER_LOCAL"
cleanup() {
  "$PG_BINDIR/pg_ctl" -D "$PGDATA" -m fast -w stop >/dev/null 2>&1 || true
  rm -rf "$BASE"
}
trap cleanup EXIT

server_major="$(psql -X -A -t -d postgres -c "SELECT current_setting('server_version_num')::integer/10000")"
[[ "$server_major" == 17 ]] || { echo "FAIL: expected PostgreSQL 17, found $server_major." >&2; exit 2; }

create_db() { createdb "$1"; }
expect_failure() {
  local database="$1" label="$2"
  if psql -X -v ON_ERROR_STOP=1 -d "$database" -f "$MIGRATION" >/dev/null 2>&1; then
    echo "FAIL: migration unexpectedly accepted $label." >&2
    exit 1
  fi
  echo "PASS: migration rejected $label before schema changes."
}

create_db homepage_empty
expect_failure homepage_empty 'an empty schema'
empty_clean="$(psql -X -A -t -d homepage_empty -c "SELECT to_regclass('public.store_settings') IS NULL AND to_regprocedure('public.get_public_homepage_config()') IS NULL")"
[[ "$empty_clean" == t ]] || { echo 'FAIL: empty-schema preflight left objects behind.' >&2; exit 1; }

create_db homepage_missing_bucket
psql -X -v ON_ERROR_STOP=1 -d homepage_missing_bucket -f "$SETUP" >/dev/null
psql -X -v ON_ERROR_STOP=1 -d homepage_missing_bucket -c "DELETE FROM storage.buckets WHERE id='sirevya-sandbox-admin'" >/dev/null
expect_failure homepage_missing_bucket 'a missing required Sandbox image bucket'
missing_bucket_clean="$(psql -X -A -t -d homepage_missing_bucket -c "SELECT NOT EXISTS(SELECT 1 FROM storage.buckets WHERE id='sirevya-sandbox-admin') AND NOT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public.store_settings'::regclass AND attname='homepage_config' AND attnum>0 AND NOT attisdropped) AND NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='storage.objects'::regclass)")"
[[ "$missing_bucket_clean" == t ]] || { echo 'FAIL: missing-bucket preflight left partial DDL.' >&2; exit 1; }

create_db homepage_ok
psql -X -v ON_ERROR_STOP=1 -d homepage_ok -f "$SETUP" >/dev/null
psql -X -v ON_ERROR_STOP=1 -d homepage_ok -f "$MIGRATION" >/dev/null
psql -X -v ON_ERROR_STOP=1 -d homepage_ok -f "$MIGRATION" >/dev/null
echo 'PASS: base homepage migration applied twice idempotently.'
psql -X -v ON_ERROR_STOP=1 -d homepage_ok -f "$ORDER_MIGRATION" >/dev/null
psql -X -v ON_ERROR_STOP=1 -d homepage_ok -f "$COMPAT_MIGRATION" >/dev/null
psql -X -v ON_ERROR_STOP=1 -d homepage_ok -f "$COMPAT_MIGRATION" >/dev/null
echo 'PASS: applied banner/order RPC contract and favorites-compat migration reapply cleanly.'
psql -X -v ON_ERROR_STOP=1 -d homepage_ok -f "$REGRESSION"
psql -X -v ON_ERROR_STOP=1 -d homepage_ok -f "$COMPAT_MIGRATION" >/dev/null
echo 'PASS: favorites compatibility reapplication accepted valid saved config and existing WebP bucket.'

create_db homepage_bad_type
psql -X -v ON_ERROR_STOP=1 -d homepage_bad_type -f "$SETUP" >/dev/null
psql -X -v ON_ERROR_STOP=1 -d homepage_bad_type -c "ALTER TABLE public.products ALTER COLUMN id TYPE text USING id::text" >/dev/null
expect_failure homepage_bad_type 'an incompatible products.id type'
bad_type_clean="$(psql -X -A -t -d homepage_bad_type -c "SELECT NOT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public.store_settings'::regclass AND attname='homepage_config' AND attnum>0 AND NOT attisdropped) AND to_regprocedure('public.get_public_homepage_config()') IS NULL AND NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='storage.objects'::regclass)")"
[[ "$bad_type_clean" == t ]] || { echo 'FAIL: incompatible-schema preflight left partial DDL.' >&2; exit 1; }

create_db homepage_policy_collision
psql -X -v ON_ERROR_STOP=1 -d homepage_policy_collision -f "$SETUP" >/dev/null
psql -X -v ON_ERROR_STOP=1 -d homepage_policy_collision -c "CREATE POLICY homepage_admin_webp_insert ON storage.objects FOR INSERT TO authenticated WITH CHECK (true)" >/dev/null
expect_failure homepage_policy_collision 'a same-name mismatched Storage policy'
policy_clean="$(psql -X -A -t -d homepage_policy_collision -c "SELECT NOT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public.store_settings'::regclass AND attname='homepage_config' AND attnum>0 AND NOT attisdropped) AND pg_catalog.pg_get_expr(polwithcheck,polrelid)='true' FROM pg_policy WHERE polrelid='storage.objects'::regclass AND polname='homepage_admin_webp_insert'")"
[[ "$policy_clean" == t ]] || { echo 'FAIL: policy-collision preflight changed the conflicting policy.' >&2; exit 1; }

create_db homepage_invalid_existing
psql -X -v ON_ERROR_STOP=1 -d homepage_invalid_existing -f "$SETUP" >/dev/null
psql -X -v ON_ERROR_STOP=1 -d homepage_invalid_existing -f "$MIGRATION" >/dev/null
psql -X -v ON_ERROR_STOP=1 -d homepage_invalid_existing -c "UPDATE public.store_settings SET homepage_config='{}'::jsonb WHERE id=1" >/dev/null
expect_failure homepage_invalid_existing 'invalid existing homepage_config JSONB'
invalid_unchanged="$(psql -X -A -t -d homepage_invalid_existing -c "SELECT homepage_config='{}'::jsonb FROM public.store_settings WHERE id=1")"
[[ "$invalid_unchanged" == t ]] || { echo 'FAIL: invalid existing config changed during rejected reapplication.' >&2; exit 1; }

echo 'PASS: disposable local PostgreSQL 17 scratch completed; all temporary state is removed on exit.'
