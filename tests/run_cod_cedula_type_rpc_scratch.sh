#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DB="sirevya_cod_cedula_type_scratch_$(date +%s)_$$"
CREATED_ROLES=()

if [[ -n "${SCRATCH_PGHOST:-}" ]]; then
  case "$SCRATCH_PGHOST" in
    127.0.0.1|localhost|::1) ;;
    *) printf 'SCRATCH_PGHOST debe ser loopback; se rechaza el host externo.\n' >&2; exit 2 ;;
  esac
  PGPORT="${SCRATCH_PGPORT:-5432}"
  export PGHOST="$SCRATCH_PGHOST" PGPORT
  export PGUSER="${SCRATCH_PGUSER:-postgres}" PGPASSWORD="${SCRATCH_PGPASSWORD:-}"
  local_psql() { psql -X -q -v ON_ERROR_STOP=1 "$@"; }
else
  PG_VERSION="$(pg_config --version | awk '{print $2}')"
  PG_MAJOR="${PG_VERSION%%.*}"
  PGPORT="$(pg_lsclusters --no-header "$PG_MAJOR" | awk '$4 == "online" {print $3; exit}')"
  PGSOCKET="/var/run/postgresql"
  if [[ -z "$PGPORT" ]]; then
    printf 'No se encontró un clúster PostgreSQL local online para major %s.\n' "$PG_MAJOR" >&2
    exit 1
  fi
  sudo service postgresql start >/dev/null
  pg_isready -q -h "$PGSOCKET" -p "$PGPORT"
  local_psql() {
    sudo -u postgres env PGHOST="$PGSOCKET" PGPORT="$PGPORT" \
      psql -X -q -v ON_ERROR_STOP=1 "$@"
  }
fi

PG_SERVER_MAJOR="$(local_psql -d postgres -At -c "SELECT current_setting('server_version_num')::integer / 10000")"
if [[ "$PG_SERVER_MAJOR" != "17" ]]; then
  printf 'PostgreSQL 17 es obligatorio; el servidor detectado es major %s.\n' "$PG_SERVER_MAJOR" >&2
  exit 1
fi

ensure_role() {
  local role="$1"
  local exists
  exists="$(local_psql -d postgres -At -c "SELECT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = '$role')")"
  if [[ "$exists" != "t" ]]; then
    local_psql -d postgres -c "CREATE ROLE $role NOLOGIN" >/dev/null
    CREATED_ROLES+=("$role")
  fi
}

cleanup() {
  local_psql -d postgres -c "DROP DATABASE IF EXISTS \"$DB\"" >/dev/null 2>&1 || true
  local role
  for role in "${CREATED_ROLES[@]}"; do
    local_psql -d postgres -c "DROP ROLE IF EXISTS $role" >/dev/null 2>&1 || true
  done
}
trap cleanup EXIT

ensure_role anon
ensure_role authenticated
ensure_role service_role
local_psql -d postgres -c "CREATE DATABASE \"$DB\"" >/dev/null
run_sql() { local_psql -d "$DB" -f "$1"; }

run_sql "$ROOT/tests/fixtures/cod_cedula_type_rpc_scratch.sql"
run_sql "$ROOT/supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261203194910_sandbox_cod_customer_cedula_type_20261203.sql"
run_sql "$ROOT/supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261209020000_sandbox_cod_legacy_rpc_acl_20261209.sql"
run_sql "$ROOT/tests/cod_cedula_type_rpc_scratch_regression.sql"

local_psql -d postgres -c "DROP DATABASE \"$DB\"" >/dev/null
for role in "${CREATED_ROLES[@]}"; do
  local_psql -d postgres -c "DROP ROLE IF EXISTS $role" >/dev/null
 done
CREATED_ROLES=()
trap - EXIT
printf '%s\n' 'run_cod_cedula_type_rpc_scratch: PASS (PostgreSQL scratch local; RPC stubs sintéticos; sin red ni filas persistentes)'
