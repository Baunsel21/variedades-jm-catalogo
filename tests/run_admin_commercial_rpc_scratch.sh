#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
DB="sirevya_admin_rpc_scratch_${RANDOM}_$(date +%s)"
BASE=""
PGDATA=""
SOCKET=""
USE_EXTERNAL=false
if [[ -n "${SCRATCH_PGHOST:-}" && -n "${SCRATCH_PGUSER:-}" && -n "${SCRATCH_PGPASSWORD:-}" ]]; then
  USE_EXTERNAL=true
  export PGHOST="$SCRATCH_PGHOST" PGPORT="${SCRATCH_PGPORT:-5432}" PGUSER="$SCRATCH_PGUSER" PGPASSWORD="$SCRATCH_PGPASSWORD"
else
  PG_BINDIR="$(pg_config --bindir 2>/dev/null || true)"
  for bin in initdb pg_ctl; do
    [[ -x "$PG_BINDIR/$bin" ]] || { echo "FAIL: PostgreSQL 17 $bin no está disponible." >&2; exit 2; }
  done
  BASE="$(mktemp -d /tmp/sirevya-admin-rpc-scratch.XXXXXX)"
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
DB_CREATED=false
cleanup(){
  if [[ "$USE_EXTERNAL" == true ]]; then
    if [[ "$DB_CREATED" == true ]]; then dropdb --if-exists "$DB" >/dev/null 2>&1 || true; fi
  else
    [[ -n "$PGDATA" ]] && "$(pg_config --bindir)/pg_ctl" -D "$PGDATA" -m fast -w stop >/dev/null 2>&1 || true
    [[ -n "$BASE" ]] && rm -rf "$BASE"
  fi
}
trap cleanup EXIT
createdb "$DB"
DB_CREATED=true
psql -X -v ON_ERROR_STOP=1 -d "$DB" -f tests/fixtures/admin_commercial_rpc_scratch_setup.sql
psql -X -v ON_ERROR_STOP=1 -d "$DB" -f supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261203202314_sandbox_admin_commercial_rpc_repair.sql
psql -X -v ON_ERROR_STOP=1 -d "$DB" -f tests/admin_commercial_rpc_acl_scratch_regression.sql
printf 'PASS: migración Sandbox de categorías/envíos/cupones validada en PostgreSQL 17 temporal; base descartable eliminada.\n'
