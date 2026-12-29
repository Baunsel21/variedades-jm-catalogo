#!/usr/bin/env bash
# Migración de coexistencia Meta sobre PostgreSQL 17 desechable.
# La migración se aplica DOS veces para comprobar idempotencia.
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
source "$ROOT/tests/postgres17_ci_scratch_database.sh"
scratch_pg_initialize 17
scratch_pg_install_exit_trap
DB="sirevya_whatsapp_meta_scratch"
scratch_pg_create_database "$DB"
scratch_pg_assert_identity "$DB"
printf 'PASS: PostgreSQL 17 scratch verified (%s).\n' "$SCRATCH_PG_VERSION"
psql --dbname="$DB" -q -f tests/fixtures/whatsapp_ai_meta_scratch_setup.sql
psql --dbname="$DB" -q -f supabase/migrations/20261229080000_whatsapp_ai_meta_coexistence.sql
psql --dbname="$DB" -q -f supabase/migrations/20261229080000_whatsapp_ai_meta_coexistence.sql
psql --dbname="$DB" -q -tA -c "select count(*) from vault.secrets where name in ('WHATSAPP_VERIFY_TOKEN','WHATSAPP_PSEUDONYM_KEY')" | grep -qx 2 \
  || { echo 'FAIL: secretos duplicados al reaplicar'; exit 1; }
psql --dbname="$DB" -q -f tests/whatsapp_ai_meta_coexistence_scratch_regression.sql
echo 'PASS: WhatsApp Meta coexistence migration scratch OK.'
