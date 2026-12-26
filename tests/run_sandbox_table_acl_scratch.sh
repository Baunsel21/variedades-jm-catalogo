#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
source "$ROOT/tests/postgres17_ci_scratch_database.sh"
scratch_pg_install_exit_trap
scratch_pg_initialize 17
DB="sirevya_sandbox_table_acl_${GITHUB_RUN_ID}_${GITHUB_RUN_ATTEMPT}_$$"
scratch_pg_create_database "$DB"
MIGRATION="$ROOT/supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261218192836_sandbox_restrict_direct_table_acl.sql"
FIXTURE="$ROOT/tests/fixtures/sandbox_table_acl_scratch_schema.sql"
ASSERTIONS="$ROOT/tests/fixtures/sandbox_table_acl_scratch_assertions.sql"
psql -X -v ON_ERROR_STOP=1 --dbname="$DB" \
  --file="$FIXTURE" \
  --file="$MIGRATION" \
  --file="$ASSERTIONS"
