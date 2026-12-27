#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DB_USER="$(id -un)"

# No heredar endpoints, credenciales ni selección de bases externas.
unset PGHOST PGPORT PGDATABASE PGUSER PGSERVICE PGSERVICEFILE PGPASSWORD || true

BIN_DIR=""
for major in 17 16 15; do
  candidate="/usr/lib/postgresql/${major}/bin"
  if [[ -x "${candidate}/initdb" && -x "${candidate}/pg_ctl" && -x "${candidate}/createdb" ]]; then
    BIN_DIR="$candidate"
    break
  fi
done
if [[ -z "$BIN_DIR" ]]; then
  echo "SKIP: no hay binarios nativos initdb/pg_ctl/createdb instalados; no se usa ningún clúster existente." >&2
  exit 77
fi

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/sirevya-analytics-pg-scratch.XXXXXX")"
PG_DATA="${TMP_DIR}/data"
PORT=""
if command -v python3 >/dev/null 2>&1; then
  PORT="$(python3 - <<'PY'
import socket
sock = socket.socket()
sock.bind(('127.0.0.1', 0))
print(sock.getsockname()[1])
sock.close()
PY
)"
fi
if [[ -z "$PORT" ]]; then
  # Respaldos sin Python (p. ej. imagen postgres:17); puerto efímero alto en localhost.
  PORT=$((20000 + (RANDOM % 40000)))
fi
cleanup() {
  if [[ -n "${PG_DATA:-}" && -f "${PG_DATA}/postmaster.pid" ]]; then
    "${BIN_DIR}/pg_ctl" -D "$PG_DATA" -m immediate -w stop >/dev/null 2>&1 || true
  fi
  rm -rf -- "$TMP_DIR"
  echo "Scratch aislado detenido y directorio temporal eliminado."
}
trap cleanup EXIT

mkdir -p "${TMP_DIR}/socket"
"${BIN_DIR}/initdb" -D "$PG_DATA" -U "$DB_USER" --no-locale --encoding=UTF8 --auth-local=trust --auth-host=trust
"${BIN_DIR}/pg_ctl" -D "$PG_DATA" -l "${TMP_DIR}/postgres.log" \
  -o "-h 127.0.0.1 -p ${PORT} -k ${TMP_DIR}/socket -c listen_addresses=127.0.0.1" -w start

PSQL_BIN="$(command -v psql)"
PSQL=("$PSQL_BIN" --no-password --host=127.0.0.1 --port="$PORT" --username="$DB_USER" --dbname=postgres --set=ON_ERROR_STOP=1)
"${BIN_DIR}/createdb" --host=127.0.0.1 --port="$PORT" --username="$DB_USER" sirevya_analytics_scratch
PSQL+=(--dbname=sirevya_analytics_scratch)

"${PSQL[@]}" --file="${ROOT}/tests/fixtures/storefront_marketing_analytics_scratch_setup.sql"
"${PSQL[@]}" --file="${ROOT}/supabase/migrations/20261227040000_storefront_marketing_analytics.sql"
# Reaplicación idempotente: simula un entorno donde la tabla ya existe (Production/Sandbox).
"${PSQL[@]}" --file="${ROOT}/supabase/migrations/20261227040000_storefront_marketing_analytics.sql"
"${PSQL[@]}" --file="${ROOT}/tests/storefront_marketing_analytics_scratch_regression.sql"
