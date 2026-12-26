#!/usr/bin/env bash
set -euo pipefail

TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$TESTS_DIR/scratch_postgres_isolation.sh"
scratch_pg_reject_inherited_database_environment
scratch_pg_install_exit_trap

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DB="sirevya_csv_import_local_${RANDOM}_$$"
FIXTURE="$ROOT/tests/fixtures/admin_csv_import_schema.sql"
MIGRATION="$ROOT/supabase/migrations/20261109213200_admin_csv_product_import_atomic.sql"
REGRESSION="$ROOT/tests/admin_csv_import_atomic_local_regression.sql"
MIGRATION_V2="$ROOT/supabase/migrations/20261113010000_admin_csv_product_import_images_variants_v2.sql"
REGRESSION_V2="$ROOT/tests/admin_csv_import_v2_local_regression.sql"

scratch_pg_initialize system
PG_VERSION="$SCRATCH_PG_VERSION"
scratch_pg_create_database "$DB"
printf 'PostgreSQL local version: %s, port %s\n' "$PG_VERSION" "$SCRATCH_PG_PORT"
run_sql() {
  local file="$1"
  psql -X -q -v ON_ERROR_STOP=1 -p "$SCRATCH_PG_PORT" -d "$DB" < "$file"
}

run_sql "$FIXTURE"
run_sql "$MIGRATION"
run_sql "$REGRESSION"
run_sql "$MIGRATION_V2"
run_sql "$REGRESSION_V2"
printf '%s\n' 'run_admin_csv_import_atomic_local: PASS (v1 + candidate v2; synthetic rows; no network; scratch database dropped)'
