#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
source "$ROOT/tests/postgres17_ci_scratch_database.sh"
scratch_pg_install_exit_trap
scratch_pg_initialize 17

DB="sirevya_cod_cedula_type_${GITHUB_RUN_ID}_${GITHUB_RUN_ATTEMPT}_$$"
scratch_pg_create_database "$DB"
CREATED_ROLES=()

ensure_role() {
  local role="$1" exists
  exists="$(psql -X -A -t -d "$DB" -c "SELECT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = '$role')")"
  if [[ "$exists" != t ]]; then
    psql -X -v ON_ERROR_STOP=1 -d "$DB" -c "CREATE ROLE $role NOLOGIN" >/dev/null
    CREATED_ROLES+=("$role")
  fi
}

cleanup_cod_scratch() {
  local status="$?" role
  trap - EXIT
  if [[ "${#CREATED_ROLES[@]}" -gt 0 && -n "${SCRATCH_PG_DATABASE:-}" ]]; then
    for role in "${CREATED_ROLES[@]}"; do
      psql -X -v ON_ERROR_STOP=1 -d "$DB" -c "DROP ROLE IF EXISTS $role" >/dev/null 2>&1 || {
        echo "ERROR: no se pudo quitar el rol scratch creado por este runner: $role" >&2
        [[ "$status" -ne 0 ]] || status=1
      }
    done
  fi
  if ! scratch_pg_cleanup; then [[ "$status" -ne 0 ]] || status=1; fi
  exit "$status"
}
trap cleanup_cod_scratch EXIT

ensure_role anon
ensure_role authenticated
ensure_role service_role
psql -X -v ON_ERROR_STOP=1 -d "$DB" -f "$ROOT/tests/fixtures/cod_cedula_type_rpc_scratch.sql"
psql -X -v ON_ERROR_STOP=1 -d "$DB" -f "$ROOT/supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261203194910_sandbox_cod_customer_cedula_type_20261203.sql"
psql -X -v ON_ERROR_STOP=1 -d "$DB" -f "$ROOT/tests/cod_cedula_type_rpc_scratch_regression.sql"
printf '%s\n' 'PASS: PostgreSQL 17 CI scratch con destino verificado; roles y base sintéticos limpiados por identidad de propietario.'
