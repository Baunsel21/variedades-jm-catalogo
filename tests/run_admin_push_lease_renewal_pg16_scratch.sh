#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
source "$ROOT/tests/scratch_postgres_isolation.sh"
scratch_pg_reject_inherited_database_environment
scratch_pg_install_exit_trap
scratch_pg_initialize 16

DB="sirevya_push_lease_scratch"
scratch_pg_create_database "$DB"
DB_PSQL=(psql --dbname "$DB")
printf 'Scratch PostgreSQL: %s; base: %s; socket: %s\n' "$SCRATCH_PG_VERSION" "$DB" "$SCRATCH_PG_SOCKET"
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

RACE_ID="$("${DB_PSQL[@]}" -Atq -c "INSERT INTO private.admin_push_outbox(subscription_id,event_key,payload,expires_at) SELECT id,'synthetic-generation-race',jsonb_build_object('type','sirevya-admin-order'),clock_timestamp()+interval '1 day' FROM private.admin_push_subscriptions WHERE subscription_hash=repeat('a',64) RETURNING id")"
[[ "$RACE_ID" =~ ^[0-9]+$ ]] || { echo 'FAIL: no se creó la fila sintética para la carrera de generación.' >&2; exit 1; }
RACE_CLAIM="$("${DB_PSQL[@]}" -Atq -F '|' -c "SELECT id::text,lease_token::text,subscription_generation::text FROM public.admin_push_claim_outbox(1,60) WHERE id=$RACE_ID")"
IFS='|' read -r RACE_TEST_ID RACE_TOKEN RACE_GENERATION <<< "$RACE_CLAIM"
[[ "$RACE_TEST_ID" == "$RACE_ID" && "$RACE_TOKEN" =~ ^[0-9a-fA-F-]{36}$ && "$RACE_GENERATION" =~ ^[0-9a-fA-F-]{36}$ ]] || { echo 'FAIL: claim concurrente sin id/token/generación válidos.' >&2; exit 1; }

ROTATION_LOG="$SCRATCH_PG_BASE/generation-rotation.log"
ROTATION_APP='sirevya_push_generation_rotation'
(
  "${DB_PSQL[@]}" -Atq >"$ROTATION_LOG" 2>&1 <<SQL
BEGIN;
SET LOCAL application_name='$ROTATION_APP';
SELECT public.admin_push_upsert_subscription(
  '10000000-0000-0000-0000-000000000001',repeat('a',64),
  '{"iv":"synthetic-raced","ciphertext":"synthetic-raced"}'::jsonb,1,
  clock_timestamp()+interval '1 day'
);
SELECT pg_sleep(5);
COMMIT;
SQL
) &
ROTATION_PID=$!
ROTATION_LOCK_CONFIRMED=false
for _ in {1..100}; do
  ROTATION_WAIT_STATE="$("${DB_PSQL[@]}" -Atq -c "SELECT coalesce(wait_event,'') FROM pg_stat_activity WHERE application_name='$ROTATION_APP' AND state='active' LIMIT 1")"
  if [[ "$ROTATION_WAIT_STATE" == 'PgSleep' ]]; then ROTATION_LOCK_CONFIRMED=true; break; fi
  if ! kill -0 "$ROTATION_PID" 2>/dev/null; then break; fi
  sleep 0.05
done
if [[ "$ROTATION_LOCK_CONFIRMED" != true ]]; then
  wait "$ROTATION_PID" || true
  cat "$ROTATION_LOG" >&2 || true
  echo 'FAIL: no se observó la transacción de rotación reteniendo el lock de la suscripción.' >&2
  exit 1
fi

FINISH_RESULT_FILE="$SCRATCH_PG_BASE/old-generation-finish.txt"
FINISH_ERROR_FILE="$SCRATCH_PG_BASE/old-generation-finish.err"
FINISH_APP='sirevya_push_old_generation_finish'
"${DB_PSQL[@]}" -Atq -c "SET application_name='$FINISH_APP'; SELECT public.admin_push_finish_outbox($RACE_ID,'$RACE_TOKEN'::uuid,'$RACE_GENERATION'::uuid)" \
  >"$FINISH_RESULT_FILE" 2>"$FINISH_ERROR_FILE" &
OLD_FINISH_PID=$!
LOCK_WAIT_CONFIRMED=false
for _ in {1..40}; do
  WAIT_STATE="$("${DB_PSQL[@]}" -Atq -c "SELECT coalesce(wait_event_type,'') FROM pg_stat_activity WHERE application_name='$FINISH_APP' AND state='active' LIMIT 1")"
  if [[ "$WAIT_STATE" == 'Lock' ]]; then LOCK_WAIT_CONFIRMED=true; break; fi
  if ! kill -0 "$OLD_FINISH_PID" 2>/dev/null; then break; fi
  sleep 0.05
done
if [[ "$LOCK_WAIT_CONFIRMED" != true ]]; then
  wait "$ROTATION_PID" || true
  wait "$OLD_FINISH_PID" || true
  cat "$ROTATION_LOG" "$FINISH_ERROR_FILE" >&2 || true
  echo 'FAIL: el finish antiguo no quedó esperando el lock de la generación durante la rotación concurrente.' >&2
  exit 1
fi
wait "$ROTATION_PID"
wait "$OLD_FINISH_PID"
OLD_FINISH_RESULT="$(cat "$FINISH_RESULT_FILE")"
[[ "$OLD_FINISH_RESULT" == 'f' ]] || { echo "FAIL: finish con generación obsoleta terminó con $OLD_FINISH_RESULT" >&2; exit 1; }
RACE_CURRENT_GENERATION="$("${DB_PSQL[@]}" -Atq -c "SELECT subscription_generation::text FROM private.admin_push_subscriptions WHERE subscription_hash=repeat('a',64)")"
CURRENT_FINISH_RESULT="$("${DB_PSQL[@]}" -Atq -c "SELECT public.admin_push_finish_outbox($RACE_ID,'$RACE_TOKEN'::uuid,'$RACE_CURRENT_GENERATION'::uuid)")"
[[ "$CURRENT_FINISH_RESULT" == 't' ]] || { echo 'FAIL: el worker no pudo finalizar con la generación vigente después de la rotación.' >&2; exit 1; }
RACE_FINAL_STATE="$("${DB_PSQL[@]}" -Atq -c "SELECT status||':'||(payload='{}'::jsonb)::text FROM private.admin_push_outbox WHERE id=$RACE_ID")"
[[ "$RACE_FINAL_STATE" == 'accepted:true' ]] || { echo "FAIL: estado final de la carrera inesperado: $RACE_FINAL_STATE" >&2; exit 1; }
echo 'PASS: carrera real en dos sesiones PG16 scratch: la rotación bloqueó el finish antiguo, que fue rechazado; el token con generación vigente sí finalizó. No se invocó web-push.'

SCRATCH_PG_BASE_FINAL="$SCRATCH_PG_BASE"
trap - EXIT
scratch_pg_cleanup
[[ ! -e "$SCRATCH_PG_BASE_FINAL" ]] || { echo 'FAIL: quedaron archivos del clúster Push scratch.' >&2; exit 1; }
echo 'PASS: cluster, base y archivos temporales Push scratch eliminados.'
