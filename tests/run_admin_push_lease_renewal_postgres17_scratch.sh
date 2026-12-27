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

DB="sirevya_push_lease_pg17_scratch"
scratch_pg_create_database "$DB"
DB_PSQL=(psql --dbname "$DB")
printf 'SHOW server_version: %s; base: %s; locale: %s; socket: %s\n' "$SCRATCH_PG_VERSION" "$DB" "$PG_LOCALE" "$SCRATCH_PG_SOCKET"
"${DB_PSQL[@]}" -f tests/fixtures/admin_push_purge_scratch_setup.sql
"${DB_PSQL[@]}" -f supabase/migrations/20261227025833_20261225011000_admin_push_subscriptions_encrypted.sql
"${DB_PSQL[@]}" -f supabase/migrations/20261225013000_admin_push_dispatch.sql.local-only
"${DB_PSQL[@]}" -f supabase/migrations/20261225014000_admin_push_expired_subscription_purge.sql.local-only
"${DB_PSQL[@]}" -f supabase/migrations/20261225015000_admin_push_lease_fencing.sql.local-only
"${DB_PSQL[@]}" -f tests/admin_push_lease_renewal_scratch_setup.sql

CLAIM_LINE="$("${DB_PSQL[@]}" -Atq -F '|' -c 'SELECT id::text,lease_token::text,subscription_generation::text FROM public.admin_push_claim_outbox(1,60)')"
[[ -n "$CLAIM_LINE" ]] || { echo 'FAIL: worker A no reclamó la fila sintética.' >&2; exit 1; }
IFS='|' read -r TEST_ID TEST_TOKEN TEST_GENERATION <<< "$CLAIM_LINE"
[[ "$TEST_ID" =~ ^[0-9]+$ && "$TEST_TOKEN" =~ ^[0-9a-fA-F-]{36}$ && "$TEST_GENERATION" =~ ^[0-9a-fA-F-]{36}$ ]] || { echo 'FAIL: claim sin id/token/generación válidos.' >&2; exit 1; }
echo "Worker A reclamó una fila sintética (id=$TEST_ID); renovaciones cada 15 s durante 75 s."
SECOND_WORKER_RESULT="$SCRATCH_PG_BASE/second-worker-result.txt"
(
  sleep 70
  "${DB_PSQL[@]}" -Atq -c 'SELECT id FROM public.admin_push_claim_outbox(1,60)' > "$SECOND_WORKER_RESULT"
) &
SECOND_WORKER_PID=$!
for cycle in 1 2 3 4 5; do
  sleep 15
  RENEWED="$("${DB_PSQL[@]}" -Atq -c "SELECT public.admin_push_renew_outbox_lease($TEST_ID,'$TEST_TOKEN'::uuid,60)")"
  [[ "$RENEWED" == 't' ]] || { echo "FAIL: worker A no pudo renovar en el ciclo $cycle." >&2; wait "$SECOND_WORKER_PID" || true; exit 1; }
  printf 'Lease Push sintético renovado (%s/5).\n' "$cycle"
done
wait "$SECOND_WORKER_PID"
SECOND_WORKER_CLAIM="$(cat "$SECOND_WORKER_RESULT")"
[[ -z "$SECOND_WORKER_CLAIM" ]] || { echo "FAIL: segundo worker reclamó la fila mientras A mantenía el lease: $SECOND_WORKER_CLAIM" >&2; exit 1; }
echo 'PASS: segundo worker no pudo reclamar la misma notificación mientras A trabajaba >60 s.'
"${DB_PSQL[@]}" -v test_id="$TEST_ID" -v test_token="$TEST_TOKEN" -v test_generation="$TEST_GENERATION" -f tests/admin_push_lease_renewal_regression.sql

SCRATCH_BASE_FINAL="$SCRATCH_PG_BASE"
trap - EXIT
scratch_pg_cleanup
[[ ! -e "$SCRATCH_BASE_FINAL" ]] || { echo 'FAIL: quedaron archivos del cluster Push PG17 scratch.' >&2; exit 1; }
echo 'PASS: Push fencing, lease >60 s, suscripción-generation y limpieza verificados en PostgreSQL 17 scratch; no se invocó web-push.'
