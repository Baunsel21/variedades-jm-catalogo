#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

: "${PGHOST:?PGHOST is required for disposable PostgreSQL 17}"
: "${PGPORT:?PGPORT is required for disposable PostgreSQL 17}"
: "${PGUSER:?PGUSER is required for disposable PostgreSQL 17}"
: "${PGPASSWORD:?PGPASSWORD is required for disposable PostgreSQL 17}"

DB="sirevya_whatsapp_handoff_push_scratch"
PSQL=(psql -X -v ON_ERROR_STOP=1 -h "$PGHOST" -p "$PGPORT" -U "$PGUSER")
CREATEDB=(createdb -h "$PGHOST" -p "$PGPORT" -U "$PGUSER")
DROPDB=(dropdb -h "$PGHOST" -p "$PGPORT" -U "$PGUSER")

version="$("${PSQL[@]}" --dbname=postgres -Atq -c 'SHOW server_version')"
case "$version" in
  17.*) printf 'PASS: PostgreSQL 17 server_version=%s\n' "$version" ;;
  *) printf 'FAIL: expected PostgreSQL 17, got %s\n' "$version" >&2; exit 2 ;;
esac

cleanup() { "${DROPDB[@]}" --if-exists "$DB" >/dev/null 2>&1 || true; }
trap cleanup EXIT
cleanup
"${CREATEDB[@]}" "$DB"
"${PSQL[@]}" --dbname="$DB" -f tests/fixtures/whatsapp_handoff_push_scratch_setup.sql
"${PSQL[@]}" --dbname="$DB" -f supabase/migrations/20261226140000_whatsapp_ai_handoff_admin_push.sql
"${PSQL[@]}" --dbname="$DB" -f tests/whatsapp_handoff_push_scratch_regression.sql

echo 'PASS: isolated WhatsApp handoff Push PostgreSQL 17 scratch; no order Push or payment contracts executed.'
