#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

source "$ROOT/tests/postgres17_ci_scratch_database.sh"
scratch_pg_initialize 17
scratch_pg_install_exit_trap

DB="sirevya_whatsapp_scratch"
scratch_pg_create_database "$DB"
scratch_pg_assert_identity "$DB"
printf 'PASS: PostgreSQL 17 scratch verified (%s).\n' "$SCRATCH_PG_VERSION"

psql --dbname="$DB" -f tests/fixtures/whatsapp_ai_sender_lease_scratch_setup.sql
psql --dbname="$DB" -f supabase/migrations/20261227025830_20261225010000_whatsapp_ai_inbox_outbox_base.sql
psql --dbname="$DB" -f supabase/migrations/20261227025836_20261225012000_whatsapp_ai_handoff_dispatch.sql
psql --dbname="$DB" -f supabase/migrations/20261227025846_20261225012500_whatsapp_sender_hash_processing_lease.sql
psql --dbname="$DB" -f supabase/migrations/20261227025851_20261225021000_whatsapp_sender_lease_fencing.sql
psql --dbname="$DB" -f supabase/migrations/20261227025854_20261226090000_whatsapp_provider_status_receipts.sql
psql --dbname="$DB" -f supabase/migrations/20261227025857_20261226100000_whatsapp_ai_handoff_resume.sql
psql --dbname="$DB" -f supabase/migrations/20261227025902_20261226110000_whatsapp_ai_human_manual_reply.sql
psql --dbname="$DB" -f supabase/migrations/20261227025905_20261226120000_whatsapp_ai_customer_opt_out.sql
psql --dbname="$DB" -f supabase/migrations/20261227025912_20261226130000_whatsapp_ai_inbox_enqueue_ordering.sql
psql --dbname="$DB" -f tests/whatsapp_ai_opt_out_scratch_regression.sql
psql --dbname="$DB" -f tests/whatsapp_ai_human_manual_reply_scratch_regression.sql

echo 'PASS: WhatsApp opt-out/consent ordering and manual human reply contracts validated on disposable PostgreSQL 17.'
