#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

source "$ROOT/tests/postgres17_ci_scratch_database.sh"
scratch_pg_initialize 17
scratch_pg_install_exit_trap

DB="sirevya_whatsapp_handoff_push_scratch"
scratch_pg_create_database "$DB"
scratch_pg_assert_identity "$DB"
printf 'PASS: PostgreSQL 17 scratch verified (%s).\n' "$SCRATCH_PG_VERSION"

psql --dbname="$DB" -f tests/fixtures/whatsapp_handoff_push_scratch_setup.sql
psql --dbname="$DB" -f supabase/migrations/20261227025915_20261226140000_whatsapp_ai_handoff_admin_push.sql
psql --dbname="$DB" -f tests/whatsapp_handoff_push_scratch_regression.sql

echo 'PASS: isolated WhatsApp handoff Push PostgreSQL 17 scratch; no order Push or payment contracts executed.'
