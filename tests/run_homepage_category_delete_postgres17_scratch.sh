#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
MIGRATION="supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261209030000_sandbox_homepage_category_delete_cleanup_20261209.sql"
SETUP="tests/fixtures/homepage_category_delete_cleanup_scratch_setup.sql"
REGRESSION="tests/homepage_category_delete_cleanup_scratch_regression.sql"
PG_BINDIR="$(pg_config --bindir 2>/dev/null || true)"
[[ -n "$PG_BINDIR" && -x "$PG_BINDIR/initdb" && -x "$PG_BINDIR/pg_ctl" ]] || { echo 'FAIL: PostgreSQL tools unavailable; this test requires a local PostgreSQL 17 scratch server.' >&2; exit 2; }
[[ "$(pg_config --version | awk '{print $2}' | cut -d. -f1)" == 17 ]] || { echo 'FAIL: this test requires local PostgreSQL 17.' >&2; exit 2; }
BASE="$(mktemp -d /tmp/sirevya-homepage-delete-scratch.XXXXXX)"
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
DB="sirevya_homepage_delete_${$}_$(date +%s)"
cleanup() {
  if [[ -n "${PGDATA:-}" ]]; then "$PG_BINDIR/pg_ctl" -D "$PGDATA" -m fast -w stop >/dev/null 2>&1 || true; fi
  [[ -n "${BASE:-}" ]] && rm -rf "$BASE"
}
trap cleanup EXIT
"$PG_BINDIR/initdb" -D "$PGDATA" --no-locale --auth-local=trust --auth-host=reject --username="$PGUSER_LOCAL" >/dev/null
"$PG_BINDIR/pg_ctl" -D "$PGDATA" -o "-F -h '' -k $SOCKET -p $PGPORT_LOCAL" -l "$BASE/postgres.log" -w start >/dev/null
export PGHOST="$SOCKET" PGPORT="$PGPORT_LOCAL" PGUSER="$PGUSER_LOCAL"
createdb "$DB"
psql -X -v ON_ERROR_STOP=1 -d "$DB" -f "$SETUP" >/dev/null
psql -X -v ON_ERROR_STOP=1 -d "$DB" -f "$MIGRATION" >/dev/null
psql -X -v ON_ERROR_STOP=1 -d "$DB" -f "$MIGRATION" >/dev/null
psql -X -v ON_ERROR_STOP=1 -d "$DB" -f "$REGRESSION"
