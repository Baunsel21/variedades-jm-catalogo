#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
for var in PGHOST PGHOSTADDR PGPORT PGUSER PGPASSWORD PGDATABASE PGSERVICE PGSERVICEFILE PGOPTIONS DATABASE_URL SUPABASE_DB_URL; do
  if [[ -n "${!var:-}" ]]; then
    echo "FAIL: $var está definido; este runner solo admite un scratch PostgreSQL local y no se conectará a una base externa." >&2
    exit 2
  fi
done
for bin in pg_config psql createdb dropdb; do
  command -v "$bin" >/dev/null 2>&1 || { echo "SKIP/FAIL: falta $bin; no se instalarán paquetes ni se iniciarán servicios automáticamente." >&2; exit 2; }
done
PG_BINDIR="$(pg_config --bindir)"
for bin in initdb pg_ctl; do
  [[ -x "$PG_BINDIR/$bin" ]] || { echo "SKIP/FAIL: falta PostgreSQL local ($bin); scratch no iniciado." >&2; exit 2; }
done
BASE="$(mktemp -d /tmp/sirevya-sales-history-rpc.XXXXXX)"
PGDATA="$BASE/data"
SOCKET="$BASE/socket"
mkdir -p "$SOCKET"
DB="sirevya_sales_history_scratch_${RANDOM}_$(date +%s)"
PGUSER_LOCAL="$(id -un)"
PGPORT_LOCAL="$(python3 - <<'PY'
import socket
with socket.socket() as sock:
    sock.bind(('127.0.0.1',0))
    print(sock.getsockname()[1])
PY
)"
DB_CREATED=false
cleanup(){
  if [[ "$DB_CREATED" == true ]]; then dropdb --if-exists --host="$SOCKET" --port="$PGPORT_LOCAL" --username="$PGUSER_LOCAL" "$DB" >/dev/null 2>&1 || true; fi
  if [[ -d "$PGDATA" ]]; then "$PG_BINDIR/pg_ctl" -D "$PGDATA" -m fast -w stop >/dev/null 2>&1 || true; fi
  rm -rf "$BASE"
}
trap cleanup EXIT
"$PG_BINDIR/initdb" -D "$PGDATA" --no-locale --encoding=UTF8 --auth-local=trust --auth-host=reject --username="$PGUSER_LOCAL" >/dev/null
"$PG_BINDIR/pg_ctl" -D "$PGDATA" -o "-F -h '' -k $SOCKET -p $PGPORT_LOCAL" -l "$BASE/postgres.log" -w start >/dev/null
createdb --host="$SOCKET" --port="$PGPORT_LOCAL" --username="$PGUSER_LOCAL" "$DB"
DB_CREATED=true
psql -X -v ON_ERROR_STOP=1 --host="$SOCKET" --port="$PGPORT_LOCAL" --username="$PGUSER_LOCAL" --dbname="$DB" -f tests/fixtures/admin_sales_history_rpc_scratch_setup.sql
psql -X -v ON_ERROR_STOP=1 --host="$SOCKET" --port="$PGPORT_LOCAL" --username="$PGUSER_LOCAL" --dbname="$DB" -f supabase/migrations/20261224143300_admin_list_sales_history_paged.sql
psql -X -v ON_ERROR_STOP=1 --host="$SOCKET" --port="$PGPORT_LOCAL" --username="$PGUSER_LOCAL" --dbname="$DB" -f tests/admin_sales_history_rpc_scratch_regression.sql
printf 'PASS: RPC del historial verificada con fixtures sintéticos en PostgreSQL local temporal; base y archivos scratch eliminados.\n'
