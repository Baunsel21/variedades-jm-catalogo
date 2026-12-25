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
if [[ "$(id -u)" -eq 0 ]]; then
  echo 'FAIL: ejecuta el scratch como usuario no root; initdb no debe iniciarse como root.' >&2
  exit 2
fi
for bin in pg_config psql createdb dropdb; do
  command -v "$bin" >/dev/null 2>&1 || { echo "SKIP/FAIL: falta $bin; no se instalarán paquetes ni se iniciarán servicios automáticamente." >&2; exit 2; }
done
PG_VERSION="$(pg_config --version)"
if [[ "$PG_VERSION" != 'PostgreSQL 17'* ]]; then
  echo "FAIL: se requiere PostgreSQL 17 nativo; pg_config informa: $PG_VERSION" >&2
  exit 2
fi
PG_BINDIR="$(pg_config --bindir)"
for bin in initdb pg_ctl; do
  [[ -x "$PG_BINDIR/$bin" ]] || { echo "SKIP/FAIL: falta PostgreSQL local ($bin); scratch no iniciado." >&2; exit 2; }
done

# --no-locale deja LC_CTYPE=C y no realiza lower() Unicode de letras españolas mayúsculas.
# Preferimos una locale UTF-8 completa; C.UTF-8 es el fallback reproducible si en_US no está instalada.
AVAILABLE_LOCALES="$(locale -a 2>/dev/null || true)"
PG_LOCALE="${PG_SCRATCH_LOCALE:-}"
if [[ -n "$PG_LOCALE" ]]; then
  grep -Fxqi -- "$PG_LOCALE" <<<"$AVAILABLE_LOCALES" || {
    echo "FAIL: PG_SCRATCH_LOCALE='$PG_LOCALE' no está instalada." >&2
    exit 2
  }
else
  while IFS= read -r candidate; do
    case "${candidate,,}" in
      en_us.utf8|en_us.utf-8) PG_LOCALE="$candidate"; break ;;
    esac
  done <<<"$AVAILABLE_LOCALES"
  if [[ -z "$PG_LOCALE" ]]; then
    while IFS= read -r candidate; do
      case "${candidate,,}" in
        c.utf8|c.utf-8) PG_LOCALE="$candidate"; break ;;
      esac
    done <<<"$AVAILABLE_LOCALES"
  fi
fi
if [[ -z "$PG_LOCALE" ]]; then
  echo 'FAIL: se requiere una locale UTF-8 instalada (en_US.UTF-8 o C.UTF-8); no se usará --no-locale.' >&2
  exit 2
fi

BASE="$(mktemp -d /tmp/sirevya-sales-history-rpc.XXXXXX)"
PGDATA="$BASE/data"
SOCKET="$BASE/socket"
mkdir -p "$SOCKET"
DB="sirevya_sales_history_scratch_${RANDOM}_$(date +%s)"
PGUSER_LOCAL="$(id -un)"
# El host TCP queda desactivado y cada cluster tiene su propio socket; este puerto solo nombra el socket.
PGPORT_LOCAL=5432
DB_CREATED=false
cleanup(){
  local exit_code=$?
  trap - EXIT
  if [[ "$DB_CREATED" == true ]]; then
    dropdb --if-exists --host="$SOCKET" --port="$PGPORT_LOCAL" --username="$PGUSER_LOCAL" "$DB" >/dev/null 2>&1 || {
      echo 'FAIL: no se pudo eliminar la base scratch.' >&2
      exit_code=1
    }
  fi
  if [[ -d "$PGDATA" ]] && "$PG_BINDIR/pg_ctl" -D "$PGDATA" status >/dev/null 2>&1; then
    "$PG_BINDIR/pg_ctl" -D "$PGDATA" -m fast -w stop >/dev/null 2>&1 || {
      echo 'FAIL: no se pudo detener el cluster scratch.' >&2
      exit_code=1
    }
  fi
  rm -rf "$BASE" || {
    echo 'FAIL: no se pudieron eliminar los archivos scratch.' >&2
    exit_code=1
  }
  if [[ -e "$BASE" ]]; then
    echo "FAIL: quedaron archivos scratch en $BASE" >&2
    exit_code=1
  else
    echo 'PASS: cluster, base de datos y archivos temporales scratch eliminados.'
  fi
  return "$exit_code"
}
trap cleanup EXIT
"$PG_BINDIR/initdb" -D "$PGDATA" --locale="$PG_LOCALE" --encoding=UTF8 --auth-local=trust --auth-host=reject --username="$PGUSER_LOCAL" >/dev/null
"$PG_BINDIR/pg_ctl" -D "$PGDATA" -o "-F -h '' -k $SOCKET -p $PGPORT_LOCAL" -l "$BASE/postgres.log" -w start >/dev/null
SERVER_VERSION="$(psql -X -Atq --host="$SOCKET" --port="$PGPORT_LOCAL" --username="$PGUSER_LOCAL" --dbname=postgres -c 'SHOW server_version')"
printf 'SHOW server_version: %s (pg_config: %s; locale: %s)\n' "$SERVER_VERSION" "$PG_VERSION" "$PG_LOCALE"
[[ "$SERVER_VERSION" == 17.* ]] || { echo "FAIL: se esperaba server_version 17.x, se recibió $SERVER_VERSION" >&2; exit 2; }
createdb --host="$SOCKET" --port="$PGPORT_LOCAL" --username="$PGUSER_LOCAL" "$DB"
DB_CREATED=true
printf 'SQL 1/3: tests/fixtures/admin_sales_history_rpc_scratch_setup.sql\n'
psql -X -v ON_ERROR_STOP=1 --host="$SOCKET" --port="$PGPORT_LOCAL" --username="$PGUSER_LOCAL" --dbname="$DB" -f tests/fixtures/admin_sales_history_rpc_scratch_setup.sql
printf 'SQL 2/3: supabase/migrations/20261224143300_admin_list_sales_history_paged.sql\n'
psql -X -v ON_ERROR_STOP=1 --host="$SOCKET" --port="$PGPORT_LOCAL" --username="$PGUSER_LOCAL" --dbname="$DB" -f supabase/migrations/20261224143300_admin_list_sales_history_paged.sql
printf 'SQL 3/3: tests/admin_sales_history_rpc_scratch_regression.sql\n'
psql -X -v ON_ERROR_STOP=1 --host="$SOCKET" --port="$PGPORT_LOCAL" --username="$PGUSER_LOCAL" --dbname="$DB" -f tests/admin_sales_history_rpc_scratch_regression.sql
if cleanup; then
  trap - EXIT
else
  cleanup_status=$?
  trap - EXIT
  exit "$cleanup_status"
fi
printf 'PASS: RPC del historial verificada con fixtures sintéticos en PostgreSQL 17 nativo temporal.\n'
