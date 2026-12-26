#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
DB="sirevya_telegram_movement_scratch"
if [[ "${GITHUB_ACTIONS:-}" == 'true' && "${CI:-}" == 'true' ]]; then
  source "$ROOT/tests/postgres17_ci_scratch_database.sh"
else
  source "$ROOT/tests/scratch_postgres_isolation.sh"
  scratch_pg_reject_inherited_database_environment
fi
scratch_pg_install_exit_trap
scratch_pg_initialize 17
scratch_pg_create_database "$DB"
PSQL=(psql --dbname "$DB")
printf 'Scratch PostgreSQL: %s; base: %s; socket privado: %s\n' "$SCRATCH_PG_VERSION" "$DB" "$SCRATCH_PG_SOCKET"
"${PSQL[@]}" -f tests/fixtures/telegram_outbox_schema.sql
"${PSQL[@]}" -c 'DROP TABLE public.inventory_movements'
"${PSQL[@]}" -f supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261129222134_telegram_notification_outbox_sandbox_base_20261129.sql
"${PSQL[@]}" -f supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261129222307_sandbox_telegram_enqueue_source_table_fix_20261129.sql
"${PSQL[@]}" -f tests/telegram_optional_inventory_movements_regression.sql
"${PSQL[@]}" -f tests/telegram_inventory_movement_trigger_scratch_regression.sql
printf 'PASS: PostgreSQL 17 scratch privado; outbox antes de inventory_movements y trigger tardío con un solo evento; sin worker, scheduler, red ni mensajes reales.\n'

SCRATCH_BASE_FINAL="$SCRATCH_PG_BASE"
trap - EXIT
scratch_pg_cleanup
[[ ! -e "$SCRATCH_BASE_FINAL" ]] || { echo 'FAIL: quedaron archivos del cluster Telegram movement scratch.' >&2; exit 1; }
echo 'PASS: cluster, base y archivos Telegram movement scratch eliminados.'
