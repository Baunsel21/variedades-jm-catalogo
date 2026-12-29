#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
SANDBOX_MIGRATION="$ROOT/supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261229013206_sandbox_telegram_fail_open_minimal_payload_20261229.sql"
PRODUCTION_MIGRATION="$ROOT/supabase/migrations/20261225020000_telegram_notifications_fail_open_minimal_payload.sql"
test -s "$SANDBOX_MIGRATION"
cmp --silent "$PRODUCTION_MIGRATION" "$SANDBOX_MIGRATION" || { echo "La copia Sandbox del fail-open debe coincidir byte a byte con la migración probada de Producción." >&2; exit 1; }
DB="sirevya_telegram_scratch"
if [[ "${GITHUB_ACTIONS:-}" == 'true' && "${CI:-}" == 'true' ]]; then
  source "$ROOT/tests/postgres17_ci_scratch_database.sh"
else
  source "$ROOT/tests/scratch_postgres_isolation.sh"
  scratch_pg_reject_inherited_database_environment
fi
scratch_pg_install_exit_trap
if [[ "${GITHUB_ACTIONS:-}" == 'true' && "${CI:-}" == 'true' ]]; then
  scratch_pg_initialize 17
else
  scratch_pg_initialize 16
fi
scratch_pg_create_database "$DB"
PSQL=(psql --dbname "$DB")
printf 'Scratch PostgreSQL: %s; base: %s; socket privado: %s\n' "$SCRATCH_PG_VERSION" "$DB" "$SCRATCH_PG_SOCKET"
"${PSQL[@]}" -f "$ROOT/tests/fixtures/telegram_outbox_schema.sql"
"${PSQL[@]}" -f "$ROOT/supabase/migrations/20261109055000_telegram_notification_outbox.sql"
"${PSQL[@]}" -f "$ROOT/supabase/migrations/20261111010000_telegram_notifications_professional_payload.sql"
"${PSQL[@]}" -f "$ROOT/supabase/migrations/20261112015220_20261114010000_web_order_tracking_and_change_log.sql"
"${PSQL[@]}" -f "$ROOT/supabase/migrations/20261211190000_disable_telegram_reservation_noise.sql"
"${PSQL[@]}" -f "$ROOT/tests/fixtures/telegram_fail_open_legacy_payload.sql"
"${PSQL[@]}" -f "$ROOT/supabase/migrations/20261213170000_telegram_dispatch_lock_quarantine.sql"
"${PSQL[@]}" -f "$ROOT/supabase/migrations/20261225020000_telegram_notifications_fail_open_minimal_payload.sql"
"${PSQL[@]}" -f "$ROOT/tests/telegram_notifications_fail_open_scratch_regression.sql"
echo 'PASS: Telegram fail-open, payload PII-minimal y señal agregada; no scheduler, red ni servicio real.'

SCRATCH_BASE_FINAL="$SCRATCH_PG_BASE"
trap - EXIT
scratch_pg_cleanup
[[ ! -e "$SCRATCH_BASE_FINAL" ]] || { echo 'FAIL: quedaron archivos del cluster Telegram scratch.' >&2; exit 1; }
echo 'PASS: cluster, base y archivos Telegram scratch eliminados.'
