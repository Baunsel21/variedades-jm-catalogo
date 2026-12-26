#!/usr/bin/env bash
# Scratch databases on the explicitly verified, disposable PostgreSQL 17 CI
# service. This file never starts, stops, or alters a host PostgreSQL cluster.

_POSTGRES17_CI_DB_HELPER_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$_POSTGRES17_CI_DB_HELPER_DIR/postgres17_ci_scratch_guard.sh"
sirevya_require_postgres17_ci_scratch

for _required_command in psql createdb dropdb; do
  command -v "$_required_command" >/dev/null 2>&1 || {
    printf 'FAIL: falta %s para la base CI scratch; no se intenta otro endpoint.\n' "$_required_command" >&2
    exit 2
  }
done

scratch_pg_install_exit_trap() {
  trap 'scratch_pg_on_exit "$?"' EXIT
}

scratch_pg_initialize() {
  local required_major="${1:-17}"
  [[ "$SCRATCH_PG_CI_SERVICE" == true && "$SCRATCH_PG_INITIALIZED" == true ]] || {
    echo 'FAIL: el servicio PostgreSQL CI no pasó el gate de entorno y destino.' >&2
    return 2
  }
  [[ "$required_major" == 17 ]] || {
    printf 'FAIL: el servicio CI es PostgreSQL 17 y no satisface la versión solicitada %s.\n' "$required_major" >&2
    return 2
  }
  sirevya_ci_assert_target postgres || return
  SCRATCH_PG_BASE="$(mktemp -d /tmp/sirevya-pg-ci-scratch.XXXXXX)" || return 1
  chmod 700 "$SCRATCH_PG_BASE"
  SCRATCH_PG_CI_BASE_CANONICAL="$(realpath -e -- "$SCRATCH_PG_BASE")" || return 1
}

scratch_pg_assert_identity() {
  local expected_database="${1:-postgres}"
  [[ "$SCRATCH_PG_CI_SERVICE" == true && "$SCRATCH_PG_INITIALIZED" == true ]] || {
    echo 'FAIL: servicio PostgreSQL CI no inicializado.' >&2
    return 1
  }
  if [[ "$expected_database" != postgres ]] && ! sirevya_ci_database_is_registered "$expected_database"; then
    printf 'FAIL: base CI scratch no registrada: %s\n' "$expected_database" >&2
    return 1
  fi
  sirevya_ci_assert_target "$expected_database"
}

scratch_pg_create_database() {
  local database="$1"
  scratch_pg_assert_identity postgres || return
  sirevya_ci_create_database "$database"
}

scratch_pg_drop_database() {
  local database="$1"
  sirevya_ci_drop_database "$database"
}

scratch_pg_cleanup() {
  local cleanup_error=false database base="${SCRATCH_PG_BASE:-}" index
  [[ "${SCRATCH_PG_CI_SERVICE:-false}" == true ]] || return 0
  local -a databases=()
  if ((${#SCRATCH_PG_CI_DATABASES[@]})); then databases=("${SCRATCH_PG_CI_DATABASES[@]}"); fi
  for ((index=${#databases[@]}-1; index>=0; index--)); do
    database="${databases[index]}"
    if ! scratch_pg_drop_database "$database"; then
      printf 'ERROR: no se limpió la base scratch registrada %s; se conserva el estado no verificado.\n' "$database" >&2
      cleanup_error=true
    fi
  done
  if [[ -n "$base" ]]; then
    if [[ "$base" == /tmp/sirevya-pg-ci-scratch.* && ! -L "$base" \
       && -d "$base" && "$(realpath -e -- "$base" 2>/dev/null || true)" == "${SCRATCH_PG_CI_BASE_CANONICAL:-}" ]]; then
      rm -rf -- "$base" || { echo 'ERROR: no se pudo limpiar el directorio temporal scratch.' >&2; cleanup_error=true; }
    else
      printf 'ERROR: directorio scratch inesperado; no se elimina: %s\n' "$base" >&2
      cleanup_error=true
    fi
  fi
  [[ "$cleanup_error" == false ]]
}

scratch_pg_on_exit() {
  local original_status="$1"
  trap - EXIT
  if ! scratch_pg_cleanup; then
    [[ "$original_status" -ne 0 ]] || original_status=1
  fi
  exit "$original_status"
}
