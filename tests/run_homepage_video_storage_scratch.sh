#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
PG_BINDIR="$(pg_config --bindir 2>/dev/null || true)"
[[ -n "$PG_BINDIR" ]] || { echo 'FAIL: PostgreSQL 17 tools are unavailable.' >&2; exit 2; }
for bin in initdb pg_ctl; do [[ -x "$PG_BINDIR/$bin" ]] || { echo "FAIL: PostgreSQL 17 $bin is unavailable." >&2; exit 2; }; done
[[ "$(pg_config --version | awk '{print $2}' | cut -d. -f1)" == 17 ]] || { echo 'FAIL: local tools must be PostgreSQL 17.' >&2; exit 2; }
BASE="$(mktemp -d /tmp/sirevya-homepage-video-scratch.XXXXXX)"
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
cleanup() {
  "$PG_BINDIR/pg_ctl" -D "$PGDATA" -m fast -w stop >/dev/null 2>&1 || true
  rm -rf "$BASE"
}
trap cleanup EXIT

MIGRATION='supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261205052759_sandbox_homepage_video_upload_bucket_20261205.sql'
SETUP='tests/fixtures/homepage_video_storage_scratch_setup.sql'
REGRESSION='tests/homepage_video_storage_migration_scratch.sql'

createdb video_ok
psql -X -v ON_ERROR_STOP=1 -d video_ok -f "$SETUP" >/dev/null
webp_before="$(psql -X -A -t -d video_ok -c "SELECT md5(pg_get_expr(polwithcheck,polrelid)) FROM pg_policy WHERE polrelid='storage.objects'::regclass AND polname='homepage_admin_webp_insert'")"
psql -X -v ON_ERROR_STOP=1 -d video_ok -f "$MIGRATION" >/dev/null
psql -X -v ON_ERROR_STOP=1 -d video_ok -f "$MIGRATION" >/dev/null
webp_after="$(psql -X -A -t -d video_ok -c "SELECT md5(pg_get_expr(polwithcheck,polrelid)) FROM pg_policy WHERE polrelid='storage.objects'::regclass AND polname='homepage_admin_webp_insert'")"
[[ "$webp_before" == "$webp_after" ]] || { echo 'FAIL: WebP policy changed.' >&2; exit 1; }
echo 'PASS: migration applied twice and existing WebP policy hash remained identical.'
psql -X -v ON_ERROR_STOP=1 -d video_ok -f "$REGRESSION"

expect_preflight_failure() {
  local database="$1" label="$2"
  if psql -X -v ON_ERROR_STOP=1 -d "$database" -f "$MIGRATION" >/dev/null 2>&1; then
    echo "FAIL: migration unexpectedly succeeded for $label." >&2
    exit 1
  fi
  echo "PASS: preflight rejected $label before creating the video bucket/policy."
}

createdb video_bad_type
psql -X -v ON_ERROR_STOP=1 -d video_bad_type -f "$SETUP" >/dev/null
psql -X -v ON_ERROR_STOP=1 -d video_bad_type -c "ALTER TABLE storage.buckets ALTER COLUMN allowed_mime_types TYPE jsonb USING to_jsonb(allowed_mime_types)" >/dev/null
expect_preflight_failure video_bad_type 'an incompatible allowed_mime_types type'
clean="$(psql -X -A -t -d video_bad_type -c "SELECT NOT EXISTS(SELECT 1 FROM storage.buckets WHERE id='sirevya-sandbox-homepage-video') AND NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='storage.objects'::regclass AND polname='homepage_video_admin_insert')")"
[[ "$clean" == t ]] || { echo 'FAIL: incompatible schema preflight left DDL behind.' >&2; exit 1; }

createdb video_bucket_collision
psql -X -v ON_ERROR_STOP=1 -d video_bucket_collision -f "$SETUP" >/dev/null
psql -X -v ON_ERROR_STOP=1 -d video_bucket_collision -c "INSERT INTO storage.buckets VALUES ('sirevya-sandbox-homepage-video','sirevya-sandbox-homepage-video',true,1024,ARRAY['video/mp4','video/webm']::text[])" >/dev/null
expect_preflight_failure video_bucket_collision 'a video bucket with the wrong size limit'
clean="$(psql -X -A -t -d video_bucket_collision -c "SELECT count(*)=1 AND min(file_size_limit)=1024 AND NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='storage.objects'::regclass AND polname='homepage_video_admin_insert') FROM storage.buckets WHERE id='sirevya-sandbox-homepage-video'")"
[[ "$clean" == t ]] || { echo 'FAIL: bucket collision preflight modified the existing bucket or created policy.' >&2; exit 1; }

createdb video_policy_collision
psql -X -v ON_ERROR_STOP=1 -d video_policy_collision -f "$SETUP" >/dev/null
psql -X -v ON_ERROR_STOP=1 -d video_policy_collision -c "CREATE POLICY homepage_video_admin_insert ON storage.objects FOR INSERT TO authenticated WITH CHECK (true)" >/dev/null
expect_preflight_failure video_policy_collision 'a same-name permissive policy'
clean="$(psql -X -A -t -d video_policy_collision -c "SELECT NOT EXISTS(SELECT 1 FROM storage.buckets WHERE id='sirevya-sandbox-homepage-video') AND pg_get_expr(polwithcheck,polrelid)='true' FROM pg_policy WHERE polrelid='storage.objects'::regclass AND polname='homepage_video_admin_insert'")"
[[ "$clean" == t ]] || { echo 'FAIL: policy collision preflight altered the conflicting policy or created the bucket.' >&2; exit 1; }

echo 'PASS: PostgreSQL 17 scratch migration, idempotence, compatible policy, upload RLS, and fail-closed schema/bucket/policy preflights.'
