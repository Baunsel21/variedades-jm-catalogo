#!/usr/bin/env bash
set -euo pipefail

TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$TESTS_DIR/scratch_postgres_isolation.sh"
scratch_pg_reject_inherited_database_environment
scratch_pg_install_exit_trap

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DB="sirevya_cedula_regression_$(date +%s)_$$"

scratch_pg_initialize system
scratch_pg_create_database "$DB"

psql_local_file() {
  local file="$1"
  psql -X -v ON_ERROR_STOP=1 -d "$DB" < "$file"
}
psql_local_file "$ROOT/tests/fixtures/checkout_cedula_schema.sql"
psql_local_file "$ROOT/supabase/migrations/20261109090000_require_customer_cedula.sql"
psql_local_file "$ROOT/tests/checkout_cedula_local_regression.sql"
