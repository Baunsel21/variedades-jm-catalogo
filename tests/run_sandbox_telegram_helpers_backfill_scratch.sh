#!/usr/bin/env bash
# Prueba aislada: PostgreSQL 17 en CI y clúster privado local para la migración Sandbox de helpers de Telegram:
# preflight, idempotencia (doble aplicación), igualdad md5 con Producción y comportamiento.
set -euo pipefail
TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$TESTS_DIR/.." && pwd)"
if [[ "${GITHUB_ACTIONS:-}" == true ]]; then
  # CI: servicio PostgreSQL 17 efímero (job wompi-scratch de sandbox-regressions.yml).
  cd "$ROOT"
  source "$TESTS_DIR/postgres17_ci_scratch_database.sh"
  scratch_pg_install_exit_trap
  scratch_pg_initialize 17
  DB="sirevya_telegram_helpers_${GITHUB_RUN_ID:-0}_${GITHUB_RUN_ATTEMPT:-0}_$$"
else
  # Local: clúster PostgreSQL privado; se rechazan endpoints heredados.
  source "$TESTS_DIR/scratch_postgres_isolation.sh"
  scratch_pg_reject_inherited_database_environment
  scratch_pg_install_exit_trap
  scratch_pg_initialize system
  DB="sirevya_telegram_helpers_$(date +%s)_$$"
fi
MIG="$ROOT/supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261228190000_sandbox_telegram_notification_helpers_backfill_20261228.sql"
[ -f "$MIG" ] || { echo "Falta la migración Sandbox de helpers"; exit 1; }
grep -q "20261228190000_sandbox_telegram_notification_helpers_backfill_20261228.sql" "$ROOT/tests/fixtures/sandbox_pending_migrations.manifest" \
  || { echo "La migración debe estar en sandbox_pending_migrations.manifest"; exit 1; }
[ ! -e "$ROOT/supabase/migrations/$(basename "$MIG")" ] || { echo "La migración Sandbox no puede estar en supabase/migrations"; exit 1; }
scratch_pg_create_database "$DB"
run() { psql -X -v ON_ERROR_STOP=1 -d "$DB" "$@" >/dev/null; }
run -f "$ROOT/tests/fixtures/sandbox_telegram_helpers_schema.sql"
# Preflight: sin safe_numeric debe fallar con código explícito antes de crear helpers.
psql -X -q -d "$DB" -c 'ALTER FUNCTION public._sirevya_telegram_safe_numeric(text) RENAME TO _sirevya_telegram_safe_numeric_off;' >/dev/null
if output="$(psql -X -q -v ON_ERROR_STOP=1 -d "$DB" -f "$MIG" 2>&1)"; then
  echo "El preflight no detectó _sirevya_telegram_safe_numeric ausente" >&2
  exit 1
fi
grep -Fq "TELEGRAM_HELPERS_PREFLIGHT_SAFE_NUMERIC_MISSING" <<<"$output" || {
  echo "El preflight rechazó safe_numeric por una razón inesperada: $output" >&2
  exit 1
}
psql -X -q -d "$DB" -c 'ALTER FUNCTION public._sirevya_telegram_safe_numeric_off(text) RENAME TO _sirevya_telegram_safe_numeric;' >/dev/null

# Preflight: sin inventory_reservations debe fallar con código explícito.
psql -X -q -d "$DB" -c 'ALTER TABLE public.inventory_reservations RENAME TO inventory_reservations_off;' >/dev/null
if psql -X -q -v ON_ERROR_STOP=1 -d "$DB" -f "$MIG" >/dev/null 2>&1; then echo "El preflight no detectó inventory_reservations ausente"; exit 1; fi
psql -X -q -d "$DB" -c 'ALTER TABLE public.inventory_reservations_off RENAME TO inventory_reservations;' >/dev/null
# Aplicación dos veces (idempotente) y verificación.
run -f "$MIG"
run -f "$MIG"
run -f "$ROOT/tests/sandbox_telegram_helpers_backfill_regression.sql"
echo "PASS sandbox_telegram_helpers_backfill: preflight, idempotencia, md5 idéntico a Producción y comportamiento verificados en PostgreSQL $(psql -X -tA -d "$DB" -c 'show server_version' | cut -d. -f1)."
