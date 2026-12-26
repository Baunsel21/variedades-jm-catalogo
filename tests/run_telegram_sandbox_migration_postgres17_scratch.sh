#!/usr/bin/env bash
# Disposable PostgreSQL 17 test for the Sandbox-only Telegram corrective migration.
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
source "$ROOT/tests/scratch_postgres_isolation.sh"
scratch_pg_reject_inherited_database_environment
scratch_pg_install_exit_trap

PG_LOCALE="$(locale -a 2>/dev/null | awk 'tolower($0)=="c.utf8" || tolower($0)=="c.utf-8" {print; exit}')"
[[ -n "$PG_LOCALE" ]] || { echo 'FAIL: no está instalada una locale C.UTF-8 para PostgreSQL 17.' >&2; exit 2; }
PG_LOCALE_CHARMAP="$(LC_ALL="$PG_LOCALE" locale charmap 2>/dev/null || true)"
[[ "$PG_LOCALE_CHARMAP" == 'UTF-8' || "$PG_LOCALE_CHARMAP" == 'UTF8' ]] || {
  echo "FAIL: la locale PostgreSQL 17 $PG_LOCALE no usa UTF-8 (charmap=$PG_LOCALE_CHARMAP)." >&2
  exit 2
}

BASE_MIGRATION="$ROOT/supabase/migrations/20261109055000_telegram_notification_outbox.sql"
SANDBOX_MIGRATION="$ROOT/supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261129222307_sandbox_telegram_enqueue_source_table_fix_20261129.sql"
UNCERTAIN_MIGRATION="$ROOT/supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261203060243_sandbox_telegram_uncertain_delivery_quarantine_20261203.sql"
LOCK_MIGRATION="$ROOT/supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261203062748_sandbox_telegram_dispatch_lock_claim_guard_20261203.sql"
UNCERTAIN_REGRESSION="$ROOT/tests/telegram_notification_uncertain_quarantine_regression.sql"
for file in "$BASE_MIGRATION" "$SANDBOX_MIGRATION" "$UNCERTAIN_MIGRATION" "$LOCK_MIGRATION" "$UNCERTAIN_REGRESSION" "$ROOT/tests/fixtures/telegram_outbox_schema.sql" "$ROOT/tests/telegram_sandbox_migration_isolation_regression.sql"; do
  [[ -f "$file" ]] || { echo "FAIL: archivo requerido ausente: ${file#"$ROOT/"}" >&2; exit 2; }
done

scratch_pg_initialize 17 "$PG_LOCALE"
DB="sirevya_telegram_sandbox_migration_scratch"
scratch_pg_create_database "$DB"
PSQL=(psql --dbname "$DB")
printf 'Scratch PostgreSQL: %s; locale: %s; base: %s; socket: %s\n' "$SCRATCH_PG_VERSION" "$PG_LOCALE" "$DB" "$SCRATCH_PG_SOCKET"
"${PSQL[@]}" -f "$ROOT/tests/fixtures/telegram_outbox_schema.sql"
"${PSQL[@]}" -f "$BASE_MIGRATION"
"${PSQL[@]}" -f "$SANDBOX_MIGRATION"
"${PSQL[@]}" -f "$SANDBOX_MIGRATION"
"${PSQL[@]}" -f "$UNCERTAIN_MIGRATION"
"${PSQL[@]}" -f "$UNCERTAIN_MIGRATION"
"${PSQL[@]}" -f "$LOCK_MIGRATION"
"${PSQL[@]}" -f "$LOCK_MIGRATION"
"${PSQL[@]}" -f "$ROOT/tests/telegram_sandbox_migration_isolation_regression.sql"
"${PSQL[@]}" -f "$UNCERTAIN_REGRESSION"
printf 'PASS: migraciones Telegram Sandbox-only y regresiones aplicadas dos veces en PostgreSQL 17 scratch; sin clúster preexistente, conexión externa ni servicios.\n'

SCRATCH_BASE_FINAL="$SCRATCH_PG_BASE"
trap - EXIT
scratch_pg_cleanup
[[ ! -e "$SCRATCH_BASE_FINAL" ]] || { echo 'FAIL: quedaron archivos del cluster Telegram migration PG17 scratch.' >&2; exit 1; }
echo 'PASS: cluster, base y temporales Telegram migration eliminados.'
