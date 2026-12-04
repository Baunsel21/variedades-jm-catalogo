#!/usr/bin/env bash
set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
DB="sirevya_telegram_movement_scratch_${RANDOM}_$(date +%s)"
USE_EXTERNAL=false
DB_CREATED=false

if [[ -n "${SCRATCH_PGHOST:-}" || -n "${SCRATCH_PGUSER:-}" || -n "${SCRATCH_PGPASSWORD:-}" ]]; then
  if [[ -z "${SCRATCH_PGHOST:-}" || -z "${SCRATCH_PGUSER:-}" || -z "${SCRATCH_PGPASSWORD:-}" ]]; then
    echo 'FAIL: SCRATCH_PGHOST, SCRATCH_PGUSER y SCRATCH_PGPASSWORD deben estar definidos juntos.' >&2
    exit 2
  fi
  USE_EXTERNAL=true
  export PGHOST="$SCRATCH_PGHOST" PGPORT="${SCRATCH_PGPORT:-5432}" PGUSER="$SCRATCH_PGUSER" PGPASSWORD="$SCRATCH_PGPASSWORD"
  SERVER_VERSION_NUM="$(psql -X -A -t -v ON_ERROR_STOP=1 -d postgres -c 'SHOW server_version_num' | tr -d '[:space:]')"
  if [[ "${SERVER_VERSION_NUM:0:2}" != '17' ]]; then
    echo "FAIL: el runner requiere PostgreSQL 17; servidor ${SERVER_VERSION_NUM:-desconocido}." >&2
    exit 2
  fi
  createdb "$DB"
else
  PG_VERSION="$(pg_config --version | awk '{print $2}')"
  PG_MAJOR="${PG_VERSION%%.*}"
  if [[ "$PG_MAJOR" != '17' ]]; then
    echo "FAIL: el runner requiere PostgreSQL 17; pg_config reporta $PG_VERSION." >&2
    exit 2
  fi
  PGPORT="$(pg_lsclusters --no-header "$PG_MAJOR" | awk 'NR == 1 {print $3}')"
  if [[ -z "$PGPORT" ]]; then
    echo 'FAIL: no hay un cluster local PostgreSQL 17.' >&2
    exit 2
  fi
  sudo service postgresql start >/dev/null
  pg_isready -q -h /var/run/postgresql -p "$PGPORT"
  SERVER_VERSION_NUM="$(sudo -u postgres psql -X -A -t -v ON_ERROR_STOP=1 --port="$PGPORT" -d postgres -c 'SHOW server_version_num' | tr -d '[:space:]')"
  if [[ "${SERVER_VERSION_NUM:0:2}" != '17' ]]; then
    echo "FAIL: el runner requiere PostgreSQL 17; servidor ${SERVER_VERSION_NUM:-desconocido}." >&2
    exit 2
  fi
  sudo -u postgres createdb --port="$PGPORT" "$DB"
fi
DB_CREATED=true

cleanup() {
  if [[ "$DB_CREATED" == true ]]; then
    if [[ "$USE_EXTERNAL" == true ]]; then
      dropdb --if-exists "$DB" >/dev/null 2>&1 || true
    else
      sudo -u postgres dropdb --if-exists --port="$PGPORT" "$DB" >/dev/null 2>&1 || true
    fi
  fi
}
trap cleanup EXIT

run_sql_file() {
  local file="$1"
  if [[ "$USE_EXTERNAL" == true ]]; then
    psql -X -q -v ON_ERROR_STOP=1 -d "$DB" -f "$file"
  else
    sudo -u postgres psql -X -q -v ON_ERROR_STOP=1 --port="$PGPORT" -d "$DB" -f "$file"
  fi
}
run_sql() {
  if [[ "$USE_EXTERNAL" == true ]]; then
    psql -X -q -v ON_ERROR_STOP=1 -d "$DB" "$@"
  else
    sudo -u postgres psql -X -q -v ON_ERROR_STOP=1 --port="$PGPORT" -d "$DB" "$@"
  fi
}

run_sql_file tests/fixtures/telegram_outbox_schema.sql
run_sql -c 'DROP TABLE public.inventory_movements'
run_sql_file supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261129222134_telegram_notification_outbox_sandbox_base_20261129.sql
run_sql_file supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261129222307_sandbox_telegram_enqueue_source_table_fix_20261129.sql
run_sql_file tests/telegram_optional_inventory_movements_regression.sql
run_sql_file tests/telegram_inventory_movement_trigger_scratch_regression.sql

printf 'PASS: PostgreSQL 17 scratch temporal; outbox se aplicó antes de inventory_movements, el trigger tardío produjo un solo evento seguro; sin worker, scheduler, red ni mensajes reales; base descartable.\n'
