#!/usr/bin/env bash
# Fail-closed gate for the explicitly configured GitHub-hosted PostgreSQL 17
# service. A CI flag or caller-provided localhost endpoint is never sufficient.

sirevya_ci_fail() {
  printf 'FAIL: %s\n' "$*" >&2
  return 2
}

sirevya_ci_external_binary() {
  local name="$1" path
  case "$name" in
    psql|createdb|dropdb) ;;
    *) sirevya_ci_fail "cliente PostgreSQL externo no permitido: $name"; return 2 ;;
  esac
  path="$(type -P "$name" 2>/dev/null)" || path=''
  [[ "$path" == /* && -x "$path" && ! -d "$path" ]] || {
    sirevya_ci_fail "falta el binario externo verificado: $name"
    return 2
  }
  printf '%s\n' "$path"
}

sirevya_ci_database_name_is_valid() {
  [[ "${1:-}" =~ ^sirevya_[A-Za-z0-9_]+$ ]]
}

sirevya_ci_database_is_registered() {
  local wanted="$1" name
  for name in "${SCRATCH_PG_CI_DATABASES[@]:-}"; do
    [[ "$name" == "$wanted" ]] && return 0
  done
  return 1
}

sirevya_ci_query() {
  local database="$1" query="$2" psql_bin
  psql_bin="$(sirevya_ci_external_binary psql)" || return
  PGPASSWORD="$SCRATCH_PGPASSWORD" env \
    -u PGHOST -u PGHOSTADDR -u PGPORT -u PGDATABASE -u PGUSER \
    -u PGPASSFILE -u PGSERVICE -u PGSERVICEFILE -u PGOPTIONS \
    "$psql_bin" -X -A -t -F '|' -v ON_ERROR_STOP=1 --no-password \
      --host=127.0.0.1 --port=5432 --username=postgres --dbname="$database" \
      -c "$query"
}

sirevya_ci_read_target() {
  local database="${1:-postgres}"
  sirevya_ci_query "$database" \
    "SELECT current_setting('server_version_num'),current_setting('data_directory'),current_setting('listen_addresses'),current_database(),current_user,system_identifier::text,current_setting('port'),COALESCE(inet_server_addr()::text,'') FROM pg_control_system()"
}

sirevya_ci_validate_target_observation() {
  local observed="$1" expected_database="${2:-postgres}"
  local version data_directory listen_addresses database current_user system_identifier port server_address extra
  [[ "$observed" != *$'\n'* && "$observed" != *$'\r'* ]] || return 1
  IFS='|' read -r version data_directory listen_addresses database current_user system_identifier port server_address extra <<<"$observed"
  [[ -z "$extra" && "$version" == 17* \
     && ( "$data_directory" == '/var/lib/postgresql/data' || "$data_directory" == '/var/lib/postgresql/data/'* ) \
     && "$listen_addresses" == '*' \
     && "$database" == "$expected_database" \
     && "$current_user" == 'postgres' \
     && "$system_identifier" =~ ^[0-9]{10,}$ \
     && "$port" == '5432' \
     && "$server_address" =~ ^172\.(1[6-9]|2[0-9]|3[01])\.[0-9]{1,3}\.[0-9]{1,3}(/32)?$ ]]
}

sirevya_ci_assert_target() {
  local expected_database="${1:-postgres}" observed
  observed="$(sirevya_ci_read_target "$expected_database")" || {
    sirevya_ci_fail 'falló la revalidación del destino PostgreSQL efímero; no se ejecuta SQL de prueba.'
    return 2
  }
  sirevya_ci_validate_target_observation "$observed" "$expected_database" || {
    sirevya_ci_fail "destino PostgreSQL inesperado o cambiado (db=$expected_database, observación=$observed); no se ejecuta SQL de prueba."
    return 2
  }
  local observed_system_id
  IFS='|' read -r _ _ _ _ _ observed_system_id _ _ <<<"$observed"
  if [[ -n "${SCRATCH_PG_SYSTEM_ID:-}" && "$SCRATCH_PG_SYSTEM_ID" != "$observed_system_id" ]]; then
    sirevya_ci_fail 'cambió el system identifier del servicio PostgreSQL efímero.'
    return 2
  fi
}

sirevya_ci_create_database() {
  local database="$1" createdb_bin
  sirevya_ci_database_name_is_valid "$database" || { sirevya_ci_fail "nombre de base scratch no permitido: $database"; return 2; }
  sirevya_ci_database_is_registered "$database" && { sirevya_ci_fail "la base scratch ya pertenece a este runner: $database"; return 2; }
  createdb_bin="$(sirevya_ci_external_binary createdb)" || return
  sirevya_ci_assert_target postgres || return
  PGPASSWORD="$SCRATCH_PGPASSWORD" env \
    -u PGHOST -u PGHOSTADDR -u PGPORT -u PGDATABASE -u PGUSER \
    -u PGPASSFILE -u PGSERVICE -u PGSERVICEFILE -u PGOPTIONS \
    "$createdb_bin" --no-password --host=127.0.0.1 --port=5432 --username=postgres "$database" || return
  SCRATCH_PG_CI_DATABASES+=("$database")
  SCRATCH_PG_DATABASE="$database"
  sirevya_ci_assert_target "$database"
}

sirevya_ci_drop_database() {
  local database="$1" dropdb_bin
  sirevya_ci_database_is_registered "$database" || { sirevya_ci_fail "solo se elimina una base scratch creada por este runner: $database"; return 2; }
  dropdb_bin="$(sirevya_ci_external_binary dropdb)" || return
  sirevya_ci_assert_target postgres || return
  PGPASSWORD="$SCRATCH_PGPASSWORD" env \
    -u PGHOST -u PGHOSTADDR -u PGPORT -u PGDATABASE -u PGUSER \
    -u PGPASSFILE -u PGSERVICE -u PGSERVICEFILE -u PGOPTIONS \
    "$dropdb_bin" --if-exists --force --no-password \
      --host=127.0.0.1 --port=5432 --username=postgres "$database" || return
  local -a remaining=()
  local name
  for name in "${SCRATCH_PG_CI_DATABASES[@]}"; do
    [[ "$name" == "$database" ]] || remaining+=("$name")
  done
  SCRATCH_PG_CI_DATABASES=("${remaining[@]}")
  if [[ "${SCRATCH_PG_DATABASE:-}" == "$database" ]]; then
    SCRATCH_PG_DATABASE=''
  fi
  return 0
}

# These command wrappers prevent raw clients from using connection strings,
# positional database arguments, arbitrary endpoints, or non-scratch databases.
createdb() {
  local database option
  while (($#)); do
    option="$1"
    case "$option" in
      --no-password) shift ;;
      --) shift; break ;;
      -*) sirevya_ci_fail "opción createdb no permitida: $option"; return 2 ;;
      *) break ;;
    esac
  done
  (($# == 1)) || { sirevya_ci_fail 'createdb exige exactamente un nombre scratch.'; return 2; }
  database="$1"
  sirevya_ci_create_database "$database"
}

dropdb() {
  local database='' option
  while (($#)); do
    option="$1"
    case "$option" in
      --if-exists|--force|--no-password) shift ;;
      --) shift; break ;;
      -*) sirevya_ci_fail "opción dropdb no permitida: $option"; return 2 ;;
      *) [[ -z "$database" ]] || { sirevya_ci_fail 'dropdb recibió más de una base.'; return 2; }; database="$1"; shift ;;
    esac
  done
  [[ -n "$database" && $# -eq 0 ]] || { sirevya_ci_fail 'dropdb exige exactamente una base scratch.'; return 2; }
  sirevya_ci_drop_database "$database"
}

sirevya_ci_psql() {
  local database="${SCRATCH_PG_DATABASE:-postgres}" option value query='' query_count=0 file_requested=false
  local psql_bin
  local -a forwarded=() queries=()
  while (($#)); do
    option="$1"
    case "$option" in
      -d|--dbname)
        (($# >= 2)) || { sirevya_ci_fail "falta valor para $option"; return 2; }
        database="$2"; shift 2 ;;
      --dbname=*) database="${option#*=}"; shift ;;
      -h|--host)
        (($# >= 2)) || { sirevya_ci_fail "falta valor para $option"; return 2; }
        [[ "$2" == 127.0.0.1 ]] || { sirevya_ci_fail "host psql no permitido: $2"; return 2; }
        shift 2 ;;
      --host=*)
        value="${option#*=}"
        [[ "$value" == 127.0.0.1 ]] || { sirevya_ci_fail "host psql no permitido: $value"; return 2; }
        shift ;;
      -p|--port)
        (($# >= 2)) || { sirevya_ci_fail "falta valor para $option"; return 2; }
        [[ "$2" == 5432 ]] || { sirevya_ci_fail "puerto psql no permitido: $2"; return 2; }
        shift 2 ;;
      --port=*)
        [[ "${option#*=}" == 5432 ]] || { sirevya_ci_fail "puerto psql no permitido: ${option#*=}"; return 2; }
        shift ;;
      -U|--username)
        (($# >= 2)) || { sirevya_ci_fail "falta valor para $option"; return 2; }
        [[ "$2" == postgres ]] || { sirevya_ci_fail "usuario psql no permitido: $2"; return 2; }
        shift 2 ;;
      --username=*)
        [[ "${option#*=}" == postgres ]] || { sirevya_ci_fail "usuario psql no permitido: ${option#*=}"; return 2; }
        shift ;;
      -d*|-h*|-p*|-U*|--service|--service=*|--service-file|--service-file=*|--hostaddr|--hostaddr=*|--dbname*|--host*|--port*|--username*)
        sirevya_ci_fail "forma de endpoint psql no permitida: $option"; return 2 ;;
      -W|--password)
        sirevya_ci_fail 'no se permite solicitar contraseña interactivamente.'; return 2 ;;
      -c|--command)
        (($# >= 2)) || { sirevya_ci_fail "falta valor para $option"; return 2; }
        queries+=("$2"); ((query_count+=1)); forwarded+=("$1" "$2"); shift 2 ;;
      --command=*)
        queries+=("${option#*=}"); ((query_count+=1)); forwarded+=("$option"); shift ;;
      -f|--file)
        (($# >= 2)) || { sirevya_ci_fail "falta valor para $option"; return 2; }
        file_requested=true; forwarded+=("$1" "$2"); shift 2 ;;
      --file=*) file_requested=true; forwarded+=("$option"); shift ;;
      -v|--set|-P|--pset|-o|--output|-L|--log-file|-F|--field-separator)
        (($# >= 2)) || { sirevya_ci_fail "falta valor para $option"; return 2; }
        forwarded+=("$1" "$2"); shift 2 ;;
      --set=*|--pset=*|--output=*|--log-file=*|--field-separator=*) forwarded+=("$option"); shift ;;
      -w|--no-password) shift ;;
      -*) forwarded+=("$option"); shift ;;
      *) sirevya_ci_fail "argumento posicional psql no permitido: $option"; return 2 ;;
    esac
  done

  [[ "$database" == postgres ]] || sirevya_ci_database_name_is_valid "$database" || {
    sirevya_ci_fail "base psql no permitida: $database"; return 2;
  }
  if [[ "$database" != postgres ]] && ! sirevya_ci_database_is_registered "$database"; then
    sirevya_ci_fail "la base psql no fue creada por este runner: $database"; return 2
  fi

  if [[ "$database" == postgres ]]; then
    [[ "$file_requested" == false ]] || { sirevya_ci_fail 'no se aceptan archivos SQL conectados a postgres; use una base scratch registrada.'; return 2; }
    ((query_count == 1)) || { sirevya_ci_fail 'en postgres solo se permite una operación controlada por llamada.'; return 2; }
    query="${queries[0]}"
    if [[ "$query" == *';'* ]]; then
      [[ "$query" =~ ^[^\;]*\;[[:space:]]*$ ]] || { sirevya_ci_fail 'se rechazaron múltiples sentencias en postgres.'; return 2; }
      query="${query%%;*}"
    fi
    if [[ "$query" =~ ^[[:space:]]*CREATE[[:space:]]+DATABASE[[:space:]]+\"?(sirevya_[A-Za-z0-9_]+)\"?[[:space:]]*$ ]]; then
      sirevya_ci_create_database "${BASH_REMATCH[1]}"
      return $?
    elif [[ "$query" =~ ^[[:space:]]*DROP[[:space:]]+DATABASE[[:space:]]+(IF[[:space:]]+EXISTS[[:space:]]+)?\"?(sirevya_[A-Za-z0-9_]+)\"?[[:space:]]*$ ]]; then
      sirevya_ci_drop_database "${BASH_REMATCH[2]}"
      return $?
    elif [[ ! "$query" =~ ^[[:space:]]*(SELECT|SHOW)[[:space:]] ]]; then
      sirevya_ci_fail 'se rechazó DDL o SQL no-lectura dirigido a postgres.'; return 2
    fi
    if [[ "$query" =~ pg_([A-Za-z0-9_]+)[[:space:]]*\( ]]; then
      case "${BASH_REMATCH[1]}" in
        terminate_backend|backend_pid) ;;
        *) sirevya_ci_fail 'se rechazó una función pg_* fuera de la lista de control desde postgres.'; return 2 ;;
      esac
    fi
    if [[ "$query" =~ pg_terminate_backend ]]; then
      if [[ "$query" =~ datname[[:space:]]*=[[:space:]]*\'(sirevya_[A-Za-z0-9_]+)\' ]]; then
        sirevya_ci_database_is_registered "${BASH_REMATCH[1]}" || { sirevya_ci_fail 'pg_terminate_backend solo puede referirse a una DB scratch propia.'; return 2; }
      else
        sirevya_ci_fail 'pg_terminate_backend requiere un filtro datname scratch propio.'; return 2
      fi
    fi
  fi

  psql_bin="$(sirevya_ci_external_binary psql)" || return
  sirevya_ci_assert_target "$database" || return
  PGPASSWORD="$SCRATCH_PGPASSWORD" env \
    -u PGHOST -u PGHOSTADDR -u PGPORT -u PGDATABASE -u PGUSER \
    -u PGPASSFILE -u PGSERVICE -u PGSERVICEFILE -u PGOPTIONS \
    "$psql_bin" -X -v ON_ERROR_STOP=1 --no-password \
      --host=127.0.0.1 --port=5432 --username=postgres --dbname="$database" "${forwarded[@]}"
}

psql() {
  sirevya_ci_psql "$@"
}

sirevya_require_postgres17_ci_scratch() {
  local name expected_root workspace temp output
  local -a allowed_scratch_vars=(SCRATCH_PGHOST SCRATCH_PGPORT SCRATCH_PGUSER SCRATCH_PGPASSWORD)
  [[ "${GITHUB_ACTIONS:-}" == true && "${CI:-}" == true \
     && "${RUNNER_ENVIRONMENT:-}" == github-hosted && "${RUNNER_OS:-}" == Linux ]] || {
    sirevya_ci_fail 'GitHub Actions/CI variables alone are insufficient; this runner requires the hosted Linux runner identity.'
    exit 2
  }
  [[ "$(id -un 2>/dev/null || true)" == runner && "$(id -u 2>/dev/null || true)" == 1001 \
     && "${HOME:-}" == /home/runner && -d /opt/hostedtoolcache && -d /home/runner/work ]] || {
    sirevya_ci_fail 'no se reconoció la identidad de ejecución hosted Linux; se aborta antes de abrir PostgreSQL.'
    exit 2
  }
  [[ "${GITHUB_RUN_ID:-}" =~ ^[0-9]+$ && "${GITHUB_RUN_ATTEMPT:-}" =~ ^[0-9]+$ \
     && "${GITHUB_JOB:-}" =~ ^[A-Za-z0-9_-]+$ && -n "${GITHUB_WORKSPACE:-}" \
     && "${RUNNER_TEMP:-}" == /home/runner/work/_temp && -d "$RUNNER_TEMP" ]] || {
    sirevya_ci_fail 'faltan señales runtime de Actions o RUNNER_TEMP no coincide con el host Linux esperado.'
    exit 2
  }
  expected_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
  workspace="$(realpath -e -- "$GITHUB_WORKSPACE" 2>/dev/null || true)"
  temp="$(realpath -e -- "$RUNNER_TEMP" 2>/dev/null || true)"
  [[ "$workspace" == "$expected_root" && "$temp" == /home/runner/work/_temp ]] || {
    sirevya_ci_fail 'workspace o directorio temporal no coincide con el checkout esperado.'
    exit 2
  }

  while IFS= read -r name; do
    case "$name" in
      PG*|DATABASE_URL|SUPABASE_DB_URL)
        sirevya_ci_fail "variable de conexión heredada no permitida: $name"
        exit 2
        ;;
      SCRATCH_PG*)
        local permitted=false candidate
        for candidate in "${allowed_scratch_vars[@]}"; do [[ "$name" == "$candidate" ]] && permitted=true; done
        [[ "$permitted" == true ]] || { sirevya_ci_fail "variable scratch desconocida o endpoint heredado no permitido: $name"; exit 2; }
        ;;
    esac
  done < <(compgen -e)

  case "${SCRATCH_PGPASSWORD:-}" in
    sirevya_scratch_only|sandbox_acl_scratch_only) ;;
    *) sirevya_ci_fail 'SCRATCH_PGPASSWORD no coincide con una credencial local sintética aprobada.'; exit 2 ;;
  esac
  [[ "${SCRATCH_PGHOST:-}" == 127.0.0.1 && "${SCRATCH_PGPORT:-}" == 5432 \
     && "${SCRATCH_PGUSER:-}" == postgres ]] || {
    sirevya_ci_fail 'endpoint scratch debe ser exactamente 127.0.0.1:5432/postgres.'
    exit 2
  }
  sirevya_ci_external_binary psql >/dev/null || exit 2

  output="$(sirevya_ci_read_target 2>&1)" || {
    sirevya_ci_fail "no se pudo probar el servicio PostgreSQL 17 efímero: $output"
    exit 2
  }
  if ! sirevya_ci_validate_target_observation "$output" postgres; then
    sirevya_ci_fail "la identidad/destino no corresponde a un servicio PostgreSQL 17 efímero (observación=$output); no se ejecutará SQL de prueba."
    exit 2
  fi

  IFS='|' read -r _ _ _ _ _ SCRATCH_PG_SYSTEM_ID _ _ <<<"$output"
  SCRATCH_PG_CI_SERVICE=true
  SCRATCH_PG_INITIALIZED=true
  SCRATCH_PG_MAJOR=17
  SCRATCH_PG_VERSION="$(sirevya_ci_query postgres 'SHOW server_version')" || {
    sirevya_ci_fail 'no se pudo confirmar la versión del servicio scratch.'
    exit 2
  }
  SCRATCH_PG_SOCKET='127.0.0.1:5432 (servicio CI verificado por el destino)'
  SCRATCH_PG_BASE=''
  SCRATCH_PG_DATA='/var/lib/postgresql/data'
  SCRATCH_PG_DATABASE=''
  SCRATCH_PG_CI_DATABASES=()
  printf 'PASS: runner hosted Linux y servicio PostgreSQL 17 de solo scratch verificados (system_identifier=%s).\n' "$SCRATCH_PG_SYSTEM_ID"
}
