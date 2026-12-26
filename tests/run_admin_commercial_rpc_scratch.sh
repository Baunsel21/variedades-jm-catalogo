#!/usr/bin/env bash
set -Eeuo pipefail
TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
DB="sirevya_admin_rpc_scratch_${RANDOM}_$(date +%s)"
if [[ "${GITHUB_ACTIONS:-}" == 'true' && "${CI:-}" == 'true' ]]; then
  source "$TESTS_DIR/postgres17_ci_scratch_database.sh"
else
  source "$TESTS_DIR/scratch_postgres_isolation.sh"
  scratch_pg_reject_inherited_database_environment
fi
scratch_pg_install_exit_trap
scratch_pg_initialize 17
scratch_pg_create_database "$DB"
psql -X -v ON_ERROR_STOP=1 -d "$DB" -f tests/fixtures/admin_commercial_rpc_scratch_setup.sql
psql -X -v ON_ERROR_STOP=1 -d "$DB" -f supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261203202314_sandbox_admin_commercial_rpc_repair.sql
psql -X -v ON_ERROR_STOP=1 -d "$DB" -f tests/admin_commercial_rpc_acl_scratch_regression.sql
printf 'PASS: migración Sandbox de categorías/envíos/cupones validada en PostgreSQL 17 temporal; base descartable eliminada.\n'
