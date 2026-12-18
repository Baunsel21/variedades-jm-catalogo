#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MIGRATION="$ROOT/supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261218192836_sandbox_restrict_direct_table_acl.sql"
FIXTURE="$ROOT/tests/fixtures/sandbox_table_acl_scratch_schema.sql"
ASSERTIONS="$ROOT/tests/fixtures/sandbox_table_acl_scratch_assertions.sql"

: "${SCRATCH_PGHOST:?SCRATCH_PGHOST is required}"
: "${SCRATCH_PGPORT:?SCRATCH_PGPORT is required}"
: "${SCRATCH_PGUSER:?SCRATCH_PGUSER is required}"
: "${SCRATCH_PGPASSWORD:?SCRATCH_PGPASSWORD is required}"

export PGPASSWORD="$SCRATCH_PGPASSWORD"
psql -X -v ON_ERROR_STOP=1 \
  --host="$SCRATCH_PGHOST" \
  --port="$SCRATCH_PGPORT" \
  --username="$SCRATCH_PGUSER" \
  --dbname="${SCRATCH_PGDATABASE:-postgres}" \
  --file="$FIXTURE" \
  --file="$MIGRATION" \
  --file="$ASSERTIONS"
