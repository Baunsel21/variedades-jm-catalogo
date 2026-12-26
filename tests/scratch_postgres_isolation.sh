#!/usr/bin/env bash
# Shared safety layer for disposable local PostgreSQL test clusters.
# Source this file from a runner, reject inherited connection settings, install
# the EXIT handler, then call scratch_pg_initialize and scratch_pg_create_database.

scratch_pg_reject_inherited_database_environment() {
  local name
  while IFS= read -r name; do
    case "$name" in
      PG*|DATABASE_URL|SUPABASE_DB_URL|SCRATCH_PG*)
        printf 'FAIL: variable de conexión heredada no permitida: %s\n' "$name" >&2
        return 2
        ;;
    esac
  done < <(compgen -e)
}

# A private cluster is the only local mode. Refuse inherited libpq and scratch
# endpoints at source time, before any runner can issue SQL or create files.
scratch_pg_reject_inherited_database_environment || exit 2

scratch_pg_install_exit_trap() {
  trap 'scratch_pg_on_exit "$?"' EXIT
}

scratch_pg_on_exit() {
  local original_status="$1"
  trap - EXIT
  if ! scratch_pg_cleanup; then
    [[ "$original_status" -ne 0 ]] || original_status=1
  fi
  exit "$original_status"
}

scratch_pg_version_major() {
  local output="$1"
  sed -nE 's/.*PostgreSQL[^0-9]*([0-9]+)(\.[0-9]+)?.*/\1/p' <<<"$output" | head -n 1
}

scratch_pg_select_bindir() {
  local required_major="$1" candidate utility output major
  local -a candidates=()
  if [[ "$required_major" == '17' ]]; then
    candidates+=(/usr/lib/postgresql/17/bin)
  elif [[ "$required_major" == '16' ]]; then
    candidates+=(/usr/lib/postgresql/16/bin)
  elif [[ "$required_major" == 'system' ]]; then
    candidates+=(/usr/lib/postgresql/16/bin)
  else
    printf 'FAIL: selector de versión PostgreSQL desconocido: %s\n' "$required_major" >&2
    return 2
  fi

  if command -v pg_config >/dev/null 2>&1; then
    candidate="$(pg_config --bindir 2>/dev/null || true)"
    [[ -z "$candidate" ]] || candidates+=("$candidate")
  fi
  for utility in initdb pg_ctl postgres pg_controldata; do
    if command -v "$utility" >/dev/null 2>&1; then
      candidates+=("$(dirname "$(command -v "$utility")")")
    fi
  done
  for candidate in /usr/lib/postgresql/*/bin; do
    [[ -d "$candidate" ]] && candidates+=("$candidate")
  done

  for candidate in "${candidates[@]}"; do
    [[ -d "$candidate" ]] || continue
    [[ -x "$candidate/initdb" && -x "$candidate/pg_ctl" && -x "$candidate/postgres" && -x "$candidate/pg_controldata" && -x "$candidate/psql" && -x "$candidate/createdb" && -x "$candidate/dropdb" ]] || continue
    output="$(LC_ALL=C "$candidate/postgres" --version 2>&1)" || continue
    major="$(scratch_pg_version_major "$output")"
    [[ -n "$major" ]] || continue
    [[ ! "$required_major" =~ ^[0-9]+$ || "$major" == "$required_major" ]] || continue
    local versions_match=true
    for utility in initdb pg_ctl postgres pg_controldata psql createdb dropdb; do
      output="$(LC_ALL=C "$candidate/$utility" --version 2>&1)" || { versions_match=false; break; }
      if [[ "$(scratch_pg_version_major "$output")" != "$major" ]]; then
        versions_match=false
        break
      fi
    done
    [[ "$versions_match" == true ]] || continue
    SCRATCH_PG_BINDIR="$(realpath -e -- "$candidate")"
    SCRATCH_PG_MAJOR="$major"
    SCRATCH_PG_VERSION="$(LC_ALL=C "$candidate/postgres" --version 2>&1)"
    return 0
  done

  if [[ "$required_major" == '17' ]]; then
    printf 'FAIL: se requieren binarios nativos PostgreSQL 17 completos (initdb, pg_ctl, postgres, pg_controldata y clientes); no se instalará nada.\n' >&2
  else
    printf 'FAIL: no hay un conjunto nativo compatible de initdb/pg_ctl/postgres/pg_controldata/clientes (se prefiere PostgreSQL 16).\n' >&2
  fi
  return 2
}

scratch_pg_read_system_identifier() {
  local data_dir="$1" output
  output="$(LC_ALL=C "$SCRATCH_PG_BINDIR/pg_controldata" "$data_dir" 2>/dev/null)" || return 1
  awk -F: '$1 ~ /Database system identifier/ {gsub(/^[[:space:]]+|[[:space:]]+$/, "", $2); print $2; exit}' <<<"$output"
}

scratch_pg_owned_layout_is_valid() {
  local real_base real_data recorded_base recorded_data recorded_system recorded_token actual_system
  [[ -n "${SCRATCH_PG_BASE:-}" && -n "${SCRATCH_PG_DATA:-}" && -n "${SCRATCH_PG_SOCKET:-}" && -n "${SCRATCH_PG_MARKER:-}" ]] || return 1
  [[ -n "${SCRATCH_PG_CANONICAL_BASE:-}" && -n "${SCRATCH_PG_CANONICAL_DATA:-}" && -n "${SCRATCH_PG_SYSTEM_ID:-}" && -n "${SCRATCH_PG_TOKEN:-}" ]] || return 1
  [[ ! -L "$SCRATCH_PG_BASE" && ! -L "$SCRATCH_PG_DATA" && ! -L "$SCRATCH_PG_SOCKET" && -d "$SCRATCH_PG_BASE" && -d "$SCRATCH_PG_DATA" && -d "$SCRATCH_PG_SOCKET" ]] || return 1
  real_base="$(realpath -e -- "$SCRATCH_PG_BASE" 2>/dev/null)" || return 1
  real_data="$(realpath -e -- "$SCRATCH_PG_DATA" 2>/dev/null)" || return 1
  [[ "$real_base" == "$SCRATCH_PG_CANONICAL_BASE" && "$real_data" == "$SCRATCH_PG_CANONICAL_DATA" && "$real_data" == "$real_base/data" ]] || return 1
  [[ "$real_base" == /tmp/sirevya-pg-scratch.* ]] || return 1
  [[ -f "$SCRATCH_PG_MARKER" && ! -L "$SCRATCH_PG_MARKER" ]] || return 1
  {
    IFS= read -r recorded_base || return 1
    IFS= read -r recorded_data || return 1
    IFS= read -r recorded_system || return 1
    IFS= read -r recorded_token || return 1
  } < "$SCRATCH_PG_MARKER"
  [[ "$recorded_base" == "$SCRATCH_PG_CANONICAL_BASE" && "$recorded_data" == "$SCRATCH_PG_CANONICAL_DATA" && "$recorded_system" == "$SCRATCH_PG_SYSTEM_ID" && "$recorded_token" == "$SCRATCH_PG_TOKEN" ]] || return 1
  actual_system="$(scratch_pg_read_system_identifier "$SCRATCH_PG_DATA")" || return 1
  [[ "$actual_system" == "$SCRATCH_PG_SYSTEM_ID" ]]
}

scratch_pg_assert_identity() {
  local expected_database="$1" output
  local -a observed=()
  [[ "${SCRATCH_PG_INITIALIZED:-false}" == true ]] || { printf 'FAIL: el clúster scratch no está inicializado.\n' >&2; return 1; }
  scratch_pg_owned_layout_is_valid || { printf 'FAIL: no se pudo confirmar la propiedad/identidad del PGDATA scratch.\n' >&2; return 1; }
  if ! output="$(LC_ALL=C "$SCRATCH_PG_BINDIR/psql" -X -A -t -v ON_ERROR_STOP=1 --no-password --host="$SCRATCH_PG_SOCKET" --port="$SCRATCH_PG_PORT" --username="$SCRATCH_PG_USERNAME" --dbname="$expected_database" \
    -c 'SHOW server_version' \
    -c 'SHOW data_directory' \
    -c 'SHOW unix_socket_directories' \
    -c 'SHOW listen_addresses' \
    -c 'SELECT current_database()' \
    -c 'SELECT system_identifier::text FROM pg_control_system()' 2>&1)"; then
    printf 'FAIL: no se pudo verificar el clúster scratch para la base %s: %s\n' "$expected_database" "$output" >&2
    return 1
  fi
  mapfile -t observed <<<"$output"
  if [[ "${#observed[@]}" -ne 6 || "${observed[0]:-}" != "$SCRATCH_PG_MAJOR"* || "${observed[1]:-}" != "$SCRATCH_PG_CANONICAL_DATA" || "${observed[2]:-}" != "$SCRATCH_PG_SOCKET" || "${observed[3]:-}" != '' || "${observed[4]:-}" != "$expected_database" || "${observed[5]:-}" != "$SCRATCH_PG_SYSTEM_ID" ]]; then
    printf 'FAIL: identidad PostgreSQL inesperada para %s (esperado major=%s data=%s socket=%s listen_addresses="" db=%s system_identifier=%s; observado=%q).\n' \
      "$expected_database" "$SCRATCH_PG_MAJOR" "$SCRATCH_PG_CANONICAL_DATA" "$SCRATCH_PG_SOCKET" "$expected_database" "$SCRATCH_PG_SYSTEM_ID" "${observed[*]-}" >&2
    return 1
  fi
}

scratch_pg_initialize() {
  local required_major="$1" requested_locale="${2:-}" port
  scratch_pg_reject_inherited_database_environment || return
  scratch_pg_select_bindir "$required_major" || return
  SCRATCH_PG_USERNAME="$(id -un)"
  SCRATCH_PG_BASE="$(mktemp -d /tmp/sirevya-pg-scratch.XXXXXX)" || return
  chmod 700 "$SCRATCH_PG_BASE"
  SCRATCH_PG_CANONICAL_BASE="$(realpath -e -- "$SCRATCH_PG_BASE")"
  SCRATCH_PG_DATA="$SCRATCH_PG_BASE/data"
  SCRATCH_PG_SOCKET="$SCRATCH_PG_BASE/socket"
  mkdir -m 700 "$SCRATCH_PG_DATA" "$SCRATCH_PG_SOCKET"
  SCRATCH_PG_CANONICAL_DATA="$(realpath -e -- "$SCRATCH_PG_DATA")"
  SCRATCH_PG_MARKER="$SCRATCH_PG_BASE/.sirevya-scratch-owner"
  SCRATCH_PG_TOKEN="$(od -An -N24 -tx1 /dev/urandom | tr -d '[:space:]')" || return
  [[ "$SCRATCH_PG_TOKEN" =~ ^[[:xdigit:]]{48}$ ]] || { printf 'FAIL: token aleatorio scratch inválido; no se inicializa PostgreSQL.\n' >&2; return 2; }
  SCRATCH_PG_INITIALIZED=false
  SCRATCH_PG_DATABASE=''
  SCRATCH_PG_SYSTEM_ID=''

  if [[ -n "$requested_locale" ]]; then
    if ! locale -a 2>/dev/null | awk -v wanted="${requested_locale,,}" 'tolower($0)==wanted {found=1} END{exit !found}'; then
      printf 'FAIL: la locale scratch solicitada no está instalada: %s\n' "$requested_locale" >&2
      return 2
    fi
    if ! "$SCRATCH_PG_BINDIR/initdb" -D "$SCRATCH_PG_DATA" --locale="$requested_locale" --encoding=UTF8 --auth-local=trust --auth-host=reject --username="$SCRATCH_PG_USERNAME" >/dev/null; then
      printf 'FAIL: initdb no pudo usar la locale local %s en el PGDATA privado.\n' "$requested_locale" >&2
      return 2
    fi
  elif ! "$SCRATCH_PG_BINDIR/initdb" -D "$SCRATCH_PG_DATA" --no-locale --encoding=UTF8 --auth-local=trust --auth-host=reject --username="$SCRATCH_PG_USERNAME" >/dev/null; then
    printf 'FAIL: initdb no pudo inicializar el PGDATA privado %s.\n' "$SCRATCH_PG_DATA" >&2
    return 2
  fi
  SCRATCH_PG_SYSTEM_ID="$(scratch_pg_read_system_identifier "$SCRATCH_PG_DATA")" || {
    printf 'FAIL: no se pudo leer el system identifier del PGDATA recién creado; se conservarán sus archivos.\n' >&2
    return 2
  }
  [[ -n "$SCRATCH_PG_SYSTEM_ID" ]] || { printf 'FAIL: system identifier vacío; se conservará el PGDATA.\n' >&2; return 2; }
  printf '%s\n%s\n%s\n%s\n' "$SCRATCH_PG_CANONICAL_BASE" "$SCRATCH_PG_CANONICAL_DATA" "$SCRATCH_PG_SYSTEM_ID" "$SCRATCH_PG_TOKEN" > "$SCRATCH_PG_MARKER"
  chmod 600 "$SCRATCH_PG_MARKER"
  SCRATCH_PG_INITIALIZED=true

  # listen_addresses='' disables TCP; the private per-run socket directory isolates the fixed local port.
  SCRATCH_PG_PORT=5432
  if ! "$SCRATCH_PG_BINDIR/pg_ctl" -D "$SCRATCH_PG_DATA" -o "-c listen_addresses='' -c unix_socket_directories='$SCRATCH_PG_SOCKET' -c port=$SCRATCH_PG_PORT" -l "$SCRATCH_PG_BASE/postgres.log" -w start >/dev/null; then
    printf 'FAIL: pg_ctl no pudo iniciar el clúster privado; se conservarán los archivos si no puede demostrarse su identidad.\n' >&2
    return 2
  fi
  scratch_pg_assert_identity postgres
}

scratch_pg_create_database() {
  local database="$1"
  scratch_pg_assert_identity postgres || return
  if ! "$SCRATCH_PG_BINDIR/createdb" --no-password --host="$SCRATCH_PG_SOCKET" --port="$SCRATCH_PG_PORT" --username="$SCRATCH_PG_USERNAME" "$database"; then
    return 1
  fi
  SCRATCH_PG_DATABASE="$database"
  scratch_pg_assert_identity "$database"
}

scratch_pg_validate_psql_endpoint_arg() {
  local option="$1" value="$2"
  case "$option" in
    -d|--dbname) [[ "$value" == postgres || "$value" == "${SCRATCH_PG_DATABASE:-}" ]] ;;
    -h|--host) [[ "$value" == "$SCRATCH_PG_SOCKET" ]] ;;
    -p|--port) [[ "$value" == "$SCRATCH_PG_PORT" ]] ;;
    -U|--username) [[ "$value" == "$SCRATCH_PG_USERNAME" ]] ;;
    *) return 1 ;;
  esac
}

psql() {
  local database="${SCRATCH_PG_DATABASE:-postgres}" option value
  local -a forwarded=()
  while (($#)); do
    option="$1"
    case "$option" in
      -d|--dbname|-h|--host|-p|--port|-U|--username)
        if (($# < 2)); then printf 'FAIL: falta valor para opción de conexión psql %s.\n' "$option" >&2; return 2; fi
        value="$2"
        if ! scratch_pg_validate_psql_endpoint_arg "$option" "$value"; then
          printf 'FAIL: opción de endpoint psql no permitida: %s %s\n' "$option" "$value" >&2
          return 2
        fi
        case "$option" in -d|--dbname) database="$value" ;; esac
        shift 2
        ;;
      --dbname=*|--host=*|--port=*|--username=*)
        option="${1%%=*}"
        value="${1#*=}"
        if ! scratch_pg_validate_psql_endpoint_arg "$option" "$value"; then
          printf 'FAIL: opción de endpoint psql no permitida: %s\n' "$1" >&2
          return 2
        fi
        case "$option" in --dbname) database="$value" ;; esac
        shift
        ;;
      -d*|-h*|-p*|-U*|--service|--service=*|--service-file|--service-file=*|--hostaddr|--hostaddr=*|--dbname*|--host*|--port*|--username*)
        printf 'FAIL: forma de endpoint psql no permitida: %s\n' "$1" >&2
        return 2
        ;;
      -w|--no-password) shift ;;
      -W|--password)
        printf 'FAIL: no se permite pedir contraseña en un runner scratch.\n' >&2
        return 2
        ;;
      -c|--command|-f|--file|-v|--set|-P|--pset|-o|--output|-L|--log-file|-F|--field-separator)
        if (($# < 2)); then printf 'FAIL: falta valor para opción psql %s.\n' "$option" >&2; return 2; fi
        forwarded+=("$1" "$2")
        shift 2
        ;;
      --command=*|--file=*|--set=*|--pset=*|--output=*|--log-file=*|--field-separator=*) forwarded+=("$1"); shift ;;
      -*) forwarded+=("$1"); shift ;;
      *)
        printf 'FAIL: argumento posicional psql no permitido (posible endpoint alternativo): %s\n' "$1" >&2
        return 2
        ;;
    esac
  done
  scratch_pg_assert_identity "$database" || return
  "$SCRATCH_PG_BINDIR/psql" -X -v ON_ERROR_STOP=1 --no-password --host="$SCRATCH_PG_SOCKET" --port="$SCRATCH_PG_PORT" --username="$SCRATCH_PG_USERNAME" --dbname="$database" "${forwarded[@]}"
}

scratch_pg_drop_database() {
  local database="$1"
  scratch_pg_assert_identity postgres || return
  "$SCRATCH_PG_BINDIR/dropdb" --if-exists --no-password --host="$SCRATCH_PG_SOCKET" --port="$SCRATCH_PG_PORT" --username="$SCRATCH_PG_USERNAME" "$database"
}

scratch_pg_cleanup() {
  local status running=false cleanup_error=false
  [[ -n "${SCRATCH_PG_BASE:-}" ]] || return 0
  if ! scratch_pg_owned_layout_is_valid; then
    printf 'ERROR: no se puede confirmar que %s pertenece a este runner; se conservan todos los archivos.\n' "$SCRATCH_PG_BASE" >&2
    return 1
  fi

  if [[ "${SCRATCH_PG_INITIALIZED:-false}" == true ]]; then
    if "$SCRATCH_PG_BINDIR/pg_ctl" -D "$SCRATCH_PG_DATA" status >/dev/null 2>&1; then
      running=true
    else
      status=$?
      if [[ "$status" -ne 3 ]]; then
        printf 'ERROR: pg_ctl status no permite confirmar si el clúster %s está detenido; se conservan sus archivos.\n' "$SCRATCH_PG_DATA" >&2
        return 1
      fi
    fi
  fi

  if [[ "$running" == true ]]; then
    if ! scratch_pg_assert_identity postgres; then
      printf 'ERROR: identidad del servidor no confirmada; no se ejecuta dropdb/pg_ctl stop ni se borran datos.\n' >&2
      return 1
    fi
    if [[ -n "${SCRATCH_PG_DATABASE:-}" ]]; then
      if ! scratch_pg_drop_database "$SCRATCH_PG_DATABASE"; then
        printf 'ERROR: no se pudo borrar la base scratch %s; se intentará parar solo el clúster privado validado.\n' "$SCRATCH_PG_DATABASE" >&2
        cleanup_error=true
      fi
    fi
    if ! scratch_pg_assert_identity postgres; then
      printf 'ERROR: identidad del servidor dejó de ser verificable; no se ejecuta pg_ctl stop ni se borran datos.\n' >&2
      return 1
    fi
    if ! "$SCRATCH_PG_BINDIR/pg_ctl" -D "$SCRATCH_PG_DATA" -m fast -w stop >/dev/null; then
      printf 'ERROR: pg_ctl no pudo detener el clúster %s; sus archivos se conservan.\n' "$SCRATCH_PG_DATA" >&2
      return 1
    fi
  fi

  if ! scratch_pg_owned_layout_is_valid; then
    printf 'ERROR: identidad offline no confirmada después de parar; se conservan los archivos.\n' >&2
    return 1
  fi
  if "$SCRATCH_PG_BINDIR/pg_ctl" -D "$SCRATCH_PG_DATA" status >/dev/null 2>&1; then
    printf 'ERROR: el clúster aún figura activo; se conservan los archivos.\n' >&2
    return 1
  else
    status=$?
    if [[ "$status" -ne 3 ]]; then
      printf 'ERROR: no se pudo confirmar estado detenido; se conservan los archivos.\n' >&2
      return 1
    fi
  fi
  if ! scratch_pg_owned_layout_is_valid; then
    printf 'ERROR: system identifier/marker no coinciden antes de rm; se conservan los archivos.\n' >&2
    return 1
  fi
  if ! rm -rf -- "$SCRATCH_PG_BASE"; then
    printf 'ERROR: no se pudieron quitar los archivos del clúster scratch validado: %s\n' "$SCRATCH_PG_BASE" >&2
    return 1
  fi
  [[ "$cleanup_error" == false ]]
}
