#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

: "${PGHOST:?PGHOST is required for the disposable PostgreSQL 17 service}"
: "${PGPORT:?PGPORT is required for the disposable PostgreSQL 17 service}"
: "${PGUSER:?PGUSER is required for the disposable PostgreSQL 17 service}"
: "${PGPASSWORD:?PGPASSWORD is required for the disposable PostgreSQL 17 service}"

DB="sirevya_whatsapp_scratch"
PSQL=(psql -X -v ON_ERROR_STOP=1 -h "$PGHOST" -p "$PGPORT" -U "$PGUSER")
CREATEDB=(createdb -h "$PGHOST" -p "$PGPORT" -U "$PGUSER")
DROPDB=(dropdb -h "$PGHOST" -p "$PGPORT" -U "$PGUSER")

version="$("${PSQL[@]}" --dbname=postgres -Atq -c 'SHOW server_version')"
case "$version" in
  17.*) printf 'PASS: PostgreSQL 17 server_version=%s\n' "$version" ;;
  *) printf 'FAIL: this scratch regression requires PostgreSQL 17, got %s\n' "$version" >&2; exit 2 ;;
esac

cleanup() {
  "${DROPDB[@]}" --if-exists "$DB" >/dev/null 2>&1 || true
}
trap cleanup EXIT
cleanup
"${CREATEDB[@]}" "$DB"

"${PSQL[@]}" --dbname="$DB" -f tests/fixtures/whatsapp_ai_sender_lease_scratch_setup.sql
"${PSQL[@]}" --dbname="$DB" -f supabase/migrations/20261225010000_whatsapp_ai_inbox_outbox_base.sql
"${PSQL[@]}" --dbname="$DB" -f supabase/migrations/20261225012000_whatsapp_ai_handoff_dispatch.sql
"${PSQL[@]}" --dbname="$DB" -f supabase/migrations/20261225012500_whatsapp_sender_hash_processing_lease.sql
"${PSQL[@]}" --dbname="$DB" -f supabase/migrations/20261225021000_whatsapp_sender_lease_fencing.sql
"${PSQL[@]}" --dbname="$DB" -f supabase/migrations/20261226090000_whatsapp_provider_status_receipts.sql
"${PSQL[@]}" --dbname="$DB" -f supabase/migrations/20261226100000_whatsapp_ai_handoff_resume.sql
"${PSQL[@]}" --dbname="$DB" -f supabase/migrations/20261226110000_whatsapp_ai_human_manual_reply.sql
"${PSQL[@]}" --dbname="$DB" -f supabase/migrations/20261226120000_whatsapp_ai_customer_opt_out.sql
"${PSQL[@]}" --dbname="$DB" -f supabase/migrations/20261226130000_whatsapp_ai_inbox_enqueue_ordering.sql
"${PSQL[@]}" --dbname="$DB" -f tests/whatsapp_ai_opt_out_scratch_regression.sql
"${PSQL[@]}" --dbname="$DB" -f tests/whatsapp_ai_human_manual_reply_scratch_regression.sql

echo 'PASS: WhatsApp opt-out/consent ordering and manual human reply contracts validated on disposable PostgreSQL 17.'
