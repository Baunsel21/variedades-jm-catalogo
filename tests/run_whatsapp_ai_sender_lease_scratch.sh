#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

# No aceptar endpoints ni binarios heredados desde la sesión del usuario.
source "$ROOT/tests/scratch_postgres_isolation.sh"
scratch_pg_reject_inherited_database_environment
scratch_pg_install_exit_trap
scratch_pg_initialize system
[[ "$SCRATCH_PG_MAJOR" == '16' ]] || {
  echo "FAIL: esta regresión exige PostgreSQL 16 nativo; detectado $SCRATCH_PG_VERSION" >&2
  exit 2
}

DB="sirevya_whatsapp_scratch"
scratch_pg_create_database "$DB"
printf 'Scratch PostgreSQL: %s; base: %s; socket: %s\n' "$SCRATCH_PG_VERSION" "$DB" "$SCRATCH_PG_SOCKET"
psql --dbname "$DB" -f "$ROOT/tests/fixtures/whatsapp_ai_sender_lease_scratch_setup.sql"
psql --dbname "$DB" -f "$ROOT/supabase/migrations/20261227025830_20261225010000_whatsapp_ai_inbox_outbox_base.sql"
psql --dbname "$DB" -f "$ROOT/supabase/migrations/20261227025836_20261225012000_whatsapp_ai_handoff_dispatch.sql"
psql --dbname "$DB" -f "$ROOT/tests/whatsapp_ai_human_queue_pagination_regression.sql"

# Preflight de la migración inicial: un índice requerido ausente debe detenerla
# antes de añadir columnas/tablas o reemplazar los RPCs heredados.
psql --dbname "$DB" -c 'DROP INDEX public.whatsapp_ai_inbox_dispatch_idx'
if psql --dbname "$DB" -f "$ROOT/supabase/migrations/20261227025846_20261225012500_whatsapp_sender_hash_processing_lease.sql" >"$SCRATCH_PG_BASE/lease_preflight.log" 2>&1; then
  echo 'FAIL: la migración sender lease pasó el preflight con un índice requerido ausente.' >&2
  exit 1
fi
if ! grep -Fq 'WhatsApp lease preflight missing/invalid/mismatched index: public.whatsapp_ai_inbox_dispatch_idx' "$SCRATCH_PG_BASE/lease_preflight.log"; then
  cat "$SCRATCH_PG_BASE/lease_preflight.log" >&2
  echo 'FAIL: la migración sender lease falló por una causa distinta al índice retirado intencionalmente.' >&2
  exit 1
fi
psql --dbname "$DB" <<'SQL'
DO $assert_lease_preflight_no_mutation$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema='public' AND table_name='whatsapp_ai_inbox'
                AND column_name='sender_lease_token')
     OR to_regclass('public.whatsapp_ai_sender_leases') IS NOT NULL
     OR to_regprocedure('public.whatsapp_ai_renew_sender_lease(text,uuid,integer)') IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL: sender lease preflight failure mutated schema before aborting';
  END IF;
  IF to_regprocedure('public.whatsapp_ai_claim_inbox(integer,integer)') IS NULL
     OR to_regprocedure('public.whatsapp_ai_purge_expired(integer)') IS NULL THEN
    RAISE EXCEPTION 'FAIL: sender lease preflight failure removed a predecessor RPC';
  END IF;
END;
$assert_lease_preflight_no_mutation$;
SQL
echo 'PASS: sender lease preflight fail-closed verified before any migration DDL.'
psql --dbname "$DB" -c 'CREATE INDEX whatsapp_ai_inbox_dispatch_idx ON public.whatsapp_ai_inbox(status, available_at, created_at)'
psql --dbname "$DB" -f "$ROOT/supabase/migrations/20261227025846_20261225012500_whatsapp_sender_hash_processing_lease.sql"

# Provoca un prerequisite roto y comprueba que el preflight detiene la migración
# antes de sus DROP/REVOKE/FUNCTION DDL. El fallo esperado queda capturado en el
# log scratch, y el índice se restaura únicamente en esta base sintética.
psql --dbname "$DB" -c 'DROP INDEX public.whatsapp_ai_inbox_dispatch_idx'
if psql --dbname "$DB" -f "$ROOT/supabase/migrations/20261227025851_20261225021000_whatsapp_sender_lease_fencing.sql" >"$SCRATCH_PG_BASE/preflight.log" 2>&1; then
  echo 'FAIL: WhatsApp migration pasó el preflight con un índice requerido ausente.' >&2
  exit 1
fi
if ! grep -Fq 'WhatsApp fencing preflight missing/invalid index: public.whatsapp_ai_inbox_dispatch_idx' "$SCRATCH_PG_BASE/preflight.log"; then
  cat "$SCRATCH_PG_BASE/preflight.log" >&2
  echo 'FAIL: la migración falló por una causa distinta al índice retirado intencionalmente.' >&2
  exit 1
fi
psql --dbname "$DB" <<'SQL'
DO $assert_fencing_preflight_no_mutation$
BEGIN
  IF to_regprocedure('public.whatsapp_ai_finish_inbox(bigint,text)') IS NULL
     OR to_regprocedure('public.whatsapp_ai_retry_inbox(bigint,integer,boolean)') IS NULL
     OR to_regprocedure('public.whatsapp_ai_complete_inbox(bigint,text,uuid,text,jsonb,jsonb,jsonb)') IS NOT NULL
     OR to_regprocedure('public.whatsapp_ai_retry_inbox(bigint,text,uuid,integer,boolean)') IS NOT NULL
     OR NOT has_table_privilege('service_role','public.whatsapp_ai_inbox','UPDATE')
     OR NOT has_table_privilege('service_role','public.whatsapp_ai_inbox','DELETE') THEN
    RAISE EXCEPTION 'FAIL: fencing preflight failure performed DROP/CREATE/REVOKE before aborting';
  END IF;
END;
$assert_fencing_preflight_no_mutation$;
SQL
echo 'PASS: preflight fail-closed verificado antes de DROP/REVOKE con una dependencia ausente.'
psql --dbname "$DB" -c 'CREATE INDEX whatsapp_ai_inbox_dispatch_idx ON public.whatsapp_ai_inbox(status, available_at, created_at)'

psql --dbname "$DB" -f "$ROOT/supabase/migrations/20261227025851_20261225021000_whatsapp_sender_lease_fencing.sql"
psql --dbname "$DB" -f "$ROOT/supabase/migrations/20261227025854_20261226090000_whatsapp_provider_status_receipts.sql"
psql --dbname "$DB" -f "$ROOT/tests/whatsapp_ai_provider_status_receipts_regression.sql"
psql --dbname "$DB" -f "$ROOT/tests/whatsapp_ai_sender_lease_regression.sql"
psql --dbname "$DB" -f "$ROOT/supabase/migrations/20261227025857_20261226100000_whatsapp_ai_handoff_resume.sql"
psql --dbname "$DB" -f "$ROOT/tests/whatsapp_ai_human_queue_resume_regression.sql"
echo 'PASS: migraciones WhatsApp, recibos Meta sintéticos, lease, reanudación atómica y preflight fail-closed en PostgreSQL scratch aislado; sin proveedores externos.'
