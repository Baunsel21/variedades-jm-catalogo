#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
source "$ROOT/tests/scratch_postgres_isolation.sh"
scratch_pg_reject_inherited_database_environment
scratch_pg_install_exit_trap

PG_LOCALE="$(locale -a 2>/dev/null | awk 'tolower($0)=="c.utf8" || tolower($0)=="c.utf-8" {print; exit}')"
[[ -n "$PG_LOCALE" ]] || { echo 'FAIL: no está instalada una locale UTF-8 C.UTF-8; no se inicia PostgreSQL.' >&2; exit 2; }
PG_LOCALE_CHARMAP="$(LC_ALL="$PG_LOCALE" locale charmap 2>/dev/null || true)"
[[ "$PG_LOCALE_CHARMAP" == 'UTF-8' || "$PG_LOCALE_CHARMAP" == 'UTF8' ]] || {
  echo "FAIL: la locale PG17 $PG_LOCALE no usa UTF-8 (charmap=$PG_LOCALE_CHARMAP)." >&2
  exit 2
}
scratch_pg_initialize 17 "$PG_LOCALE"

DB="sirevya_push_purge_pg17_scratch"
scratch_pg_create_database "$DB"
DB_PSQL=(psql --dbname "$DB")
printf 'SHOW server_version: %s; base: %s; locale: %s; socket: %s\n' "$SCRATCH_PG_VERSION" "$DB" "$PG_LOCALE" "$SCRATCH_PG_SOCKET"
echo 'SQL 1/5: fixture sintético'
"${DB_PSQL[@]}" -f tests/fixtures/admin_push_purge_scratch_setup.sql
echo 'SQL 2/5: migración de suscripciones cifradas'
"${DB_PSQL[@]}" -f supabase/migrations/20261227025833_20261225011000_admin_push_subscriptions_encrypted.sql
echo 'SQL 3/5: migración de outbox/dispatcher'
"${DB_PSQL[@]}" -f supabase/migrations/20261225013000_admin_push_dispatch.sql.local-only
echo 'SQL 4/5: migración de purga segura'
"${DB_PSQL[@]}" -f supabase/migrations/20261225014000_admin_push_expired_subscription_purge.sql.local-only
echo 'SQL 5/5: regresión de purga, leases y triggers'
"${DB_PSQL[@]}" -f tests/admin_push_purge_scratch_regression.sql

SCRATCH_BASE_FINAL="$SCRATCH_PG_BASE"
trap - EXIT
scratch_pg_cleanup
[[ ! -e "$SCRATCH_BASE_FINAL" ]] || { echo 'FAIL: quedaron archivos del cluster Push purge PG17 scratch.' >&2; exit 1; }
echo 'PASS: purga Push validada con datos sintéticos en PostgreSQL 17 nativo; cluster y temporales eliminados.'
