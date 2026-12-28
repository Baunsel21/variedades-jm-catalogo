-- Plantilla de scheduler WhatsApp AI / Push para Supabase (NO aplicar sin aprobación expresa del propietario).
--
-- Ubicación intencional: docs/deployment/ (NO supabase/migrations/) para que `supabase db push` no la aplique.
-- Modelo: supabase/migrations/20261213194739_wompi_production_inbox_reconciler.sql (pg_cron + net.http_post + Supabase Vault).
-- Estado verificado en Producción (2026-12-27, solo lectura): 0 jobs pg_cron de WhatsApp/Push; las tablas
-- whatsapp_ai_inbox/outbox/human_handoff_queue existen y tienen 0 filas. Sin estos jobs nada procesa la cola
-- automáticamente; con Meta conectado, la primera respuesta superaría la ventana de 24 h sin respuesta.
-- Validación automatizada: tests/whatsapp_ai_scheduler_template_scratch_regression.sql (PostgreSQL 17 aislado,
-- cron/vault/net simulados). Ejecutar: bash tests/run_whatsapp_ai_scheduler_template_scratch.sh
--
-- Instalación (el propietario la ejecuta en el editor SQL, en una sola sesión):
--   -- 1) Valores de la sesión (is_local = false: deben sobrevivir fuera de un BEGIN). No se escriben en el repo.
--   SELECT set_config('sirevya.worker_scheduler_token',     '<openssl rand -hex 32>', false);
--   SELECT set_config('sirevya.dispatcher_scheduler_token', '<openssl rand -hex 32>', false);
--   SELECT set_config('sirevya.push_scheduler_token',       '<openssl rand -hex 32>', false);
--   -- Fase 1 (envío desactivado): dejar sin definir o 'false'.
--   SELECT set_config('sirevya.enable_dispatcher', 'false', false);
--   SELECT set_config('sirevya.enable_push',       'false', false);
--   -- 2) Pegar este archivo completo (BEGIN ... COMMIT) y ejecutarlo.
--   -- 3) Limpiar la sesión y cerrarla:
--   SELECT set_config(k, '', false) FROM (VALUES ('sirevya.worker_scheduler_token'),
--     ('sirevya.dispatcher_scheduler_token'), ('sirevya.push_scheduler_token')) AS t(k);
--   La plantilla lee los valores con current_setting(..., true): si falta alguno falla y revierte todo.
--
-- Precondiciones (todas las hace el propietario, ninguna este archivo):
--   1. WHATSAPP_WORKER_TOKEN, WHATSAPP_DISPATCHER_TOKEN y ADMIN_PUSH_WORKER_TOKEN en Edge Function Secrets deben tener
--      EXACTAMENTE el mismo valor que se guarde en Vault (paso 1). Rotar: cambiar ambos lados y re-ejecutar (paso 1
--      actualiza el secreto existente, no lo duplica).
--   2. Primera fase: WHATSAPP_SENDER_ENABLED=false y ADMIN_PUSH_ENABLED=false. Worker y purgas se programan siempre;
--      dispatcher y Push SOLO con sirevya.enable_dispatcher/enable_push = 'true' (re-ejecutar el archivo para activar
--      o desactivar). Así no hay despachos reales mientras los interruptores estén desactivados.
--   3. Los leases tienen TTL (worker 1800 s; outbox/dispatch con renovación), por lo que una ejecución fallida no
--      deja filas bloqueadas para siempre: expiran y la siguiente ejecución las reclama.
--   4. Las RPC de purga (migraciones whatsapp_ai_*) y pg_cron/pg_net/Vault deben existir. El script falla (y revierte
--      la transacción) si falta algo, sin dejar instalación parcial.
--
-- Rollback (en cualquier momento; idempotente, se puede repetir):
--   SELECT cron.unschedule(jobname) FROM cron.job
--    WHERE jobname LIKE 'whatsapp-ai-%' OR jobname = 'whatsapp-handoff-push-dispatcher';
--   -- Desactivar sin borrar: set_config('sirevya.enable_dispatcher','false',true) / ('sirevya.enable_push','false',true)
--   -- y re-ejecutar el archivo (desprograma dispatcher y Push; worker y purgas siguen).
--   -- Los secretos de Vault pueden eliminarse después de retirar los jobs:
--   DELETE FROM vault.secrets WHERE name IN ('whatsapp_ai_worker_scheduler_token',
--     'whatsapp_ai_dispatcher_scheduler_token','whatsapp_ai_push_scheduler_token');
--
-- Nota pg_cron: cron.job.command es SQL plano. No admite PERFORM ni DO (son PL/pgSQL). Cada paso usa solo SELECT
-- de funciones; la lógica y las validaciones van en bloques DO que programan o fallan antes de dejar el job.

BEGIN;

-- Paso 0. Precondiciones: extensiones/esquemas y RPC de purga presentes (falla seguro, sin instalación parcial).
DO $preflight$
DECLARE v_missing text[];
BEGIN
  SELECT array_agg(required) INTO v_missing FROM (VALUES
    ('cron.schedule(text,text,text)'),
    ('cron.unschedule(bigint)'),
    ('net.http_post(text,jsonb,jsonb,jsonb,integer)'),
    ('public.whatsapp_ai_purge_expired(integer)'),
    ('public.whatsapp_ai_purge_handoff_queue(integer)'),
    ('public.whatsapp_ai_purge_sender_leases(integer)'),
    ('public.whatsapp_ai_purge_provider_status_receipts(integer)')
  ) AS req(required) WHERE to_regprocedure(required) IS NULL;
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'Preflight: faltan cron/net/RPC de purga: %', array_to_string(v_missing, ', ');
  END IF;
  IF to_regclass('vault.secrets') IS NULL OR to_regclass('vault.decrypted_secrets') IS NULL THEN
    RAISE EXCEPTION 'Preflight: Supabase Vault (vault.secrets / vault.decrypted_secrets) no disponible.';
  END IF;
END;
$preflight$;

-- Paso 1. Secretos de Vault: worker, dispatcher y Push (todos obligatorios, uno por paso).
-- Crea si no existe; si existe con otro valor lo ROTA (update_secret) para que Vault y Edge Secrets no divergan.
-- Valores aceptados: 32-256 caracteres visibles (sin espacios), p. ej. `openssl rand -hex 32`.
DO $secrets$
DECLARE
  v_required text[] := ARRAY[
    ['sirevya.worker_scheduler_token','whatsapp_ai_worker_scheduler_token',
     'pg_cron -> whatsapp-ai-worker (igual a WHATSAPP_WORKER_TOKEN en Edge Secrets).'],
    ['sirevya.dispatcher_scheduler_token','whatsapp_ai_dispatcher_scheduler_token',
     'pg_cron -> whatsapp-ai-dispatcher (igual a WHATSAPP_DISPATCHER_TOKEN en Edge Secrets).'],
    ['sirevya.push_scheduler_token','whatsapp_ai_push_scheduler_token',
     'pg_cron -> whatsapp-handoff-push-dispatcher (igual a ADMIN_PUSH_WORKER_TOKEN en Edge Secrets).']];
  v_setting text; v_name text; v_description text; v_value text; v_id uuid; v_current text; i integer;
BEGIN
  FOR i IN 1..array_length(v_required, 1) LOOP
    v_setting := v_required[i][1]; v_name := v_required[i][2]; v_description := v_required[i][3];
    v_value := nullif(current_setting(v_setting, true), '');
    IF v_value IS NULL THEN
      RAISE EXCEPTION 'Falta %: ejecutar SELECT set_config(%, ''<valor>'', false) en esta sesión antes de la plantilla.', v_setting, quote_literal(v_setting);
    END IF;
    IF length(v_value) NOT BETWEEN 32 AND 256 OR v_value ~ '[^!-~]' THEN
      RAISE EXCEPTION '% inválido: se requieren 32-256 caracteres visibles sin espacios (openssl rand -hex 32).', v_setting;
    END IF;
    SELECT id, decrypted_secret INTO v_id, v_current FROM vault.decrypted_secrets WHERE name = v_name LIMIT 1;
    IF v_id IS NULL THEN
      PERFORM vault.create_secret(v_value, v_name, v_description);
      RAISE NOTICE 'Secreto % creado.', v_name;
    ELSIF v_current IS DISTINCT FROM v_value THEN
      PERFORM vault.update_secret(v_id, v_value, NULL, v_description);
      RAISE NOTICE 'Secreto % rotado.', v_name;
    ELSE
      RAISE NOTICE 'Secreto % ya vigente (sin cambios).', v_name;
    END IF;
  END LOOP;
END;
$secrets$;

-- Paso 2. Worker: consume inbox (consentimiento, opt-out, IA, acuse) cada minuto. Sin envío saliente.
DO $schedule_worker$
DECLARE v_job_id bigint;
BEGIN
  FOR v_job_id IN SELECT jobid FROM cron.job WHERE jobname = 'whatsapp-ai-worker' LOOP
    PERFORM cron.unschedule(v_job_id);
  END LOOP;
  PERFORM cron.schedule('whatsapp-ai-worker', '* * * * *', $job$
    SELECT net.http_post(
      url := 'https://hnlbbtnfmbnbkcgegufa.supabase.co/functions/v1/whatsapp-ai-worker',
      body := '{}'::jsonb,
      params := '{}'::jsonb,
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'whatsapp_ai_worker_scheduler_token' LIMIT 1)
      ),
      timeout_milliseconds := 50000
    );
  $job$);
END;
$schedule_worker$;

-- Paso 3. Dispatcher de envío: SOLO con sirevya.enable_dispatcher='true' (Meta conectado, número aprobado y
-- WHATSAPP_SENDER_ENABLED=true). Por defecto no se programa y, si existía, se desprograma.
DO $schedule_dispatcher$
DECLARE v_job_id bigint; v_enabled boolean := coalesce(nullif(current_setting('sirevya.enable_dispatcher', true), '')::boolean, false);
BEGIN
  FOR v_job_id IN SELECT jobid FROM cron.job WHERE jobname = 'whatsapp-ai-dispatcher' LOOP
    PERFORM cron.unschedule(v_job_id);
  END LOOP;
  IF NOT v_enabled THEN
    RAISE NOTICE 'Dispatcher de envío NO programado (sirevya.enable_dispatcher <> true).';
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'whatsapp_ai_dispatcher_scheduler_token') THEN
    RAISE EXCEPTION 'Dispatcher: falta el secreto whatsapp_ai_dispatcher_scheduler_token.';
  END IF;
  PERFORM cron.schedule('whatsapp-ai-dispatcher', '* * * * *', $job$
    SELECT net.http_post(
      url := 'https://hnlbbtnfmbnbkcgegufa.supabase.co/functions/v1/whatsapp-ai-dispatcher',
      body := '{}'::jsonb,
      params := '{}'::jsonb,
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'whatsapp_ai_dispatcher_scheduler_token' LIMIT 1)
      ),
      timeout_milliseconds := 50000
    );
  $job$);
  RAISE NOTICE 'Dispatcher de envío programado (cada minuto).';
END;
$schedule_dispatcher$;

-- Paso 4. Dispatcher Push de handoff: SOLO con sirevya.enable_push='true' (ADMIN_PUSH_ENABLED=true).
DO $schedule_push$
DECLARE v_job_id bigint; v_enabled boolean := coalesce(nullif(current_setting('sirevya.enable_push', true), '')::boolean, false);
BEGIN
  FOR v_job_id IN SELECT jobid FROM cron.job WHERE jobname = 'whatsapp-handoff-push-dispatcher' LOOP
    PERFORM cron.unschedule(v_job_id);
  END LOOP;
  IF NOT v_enabled THEN
    RAISE NOTICE 'Push de handoff NO programado (sirevya.enable_push <> true).';
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'whatsapp_ai_push_scheduler_token') THEN
    RAISE EXCEPTION 'Push: falta el secreto whatsapp_ai_push_scheduler_token.';
  END IF;
  PERFORM cron.schedule('whatsapp-handoff-push-dispatcher', '* * * * *', $job$
    SELECT net.http_post(
      url := 'https://hnlbbtnfmbnbkcgegufa.supabase.co/functions/v1/whatsapp-handoff-push-dispatcher',
      body := '{}'::jsonb,
      params := '{}'::jsonb,
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'whatsapp_ai_push_scheduler_token' LIMIT 1)
      ),
      timeout_milliseconds := 30000
    );
  $job$);
  RAISE NOTICE 'Push de handoff programado (cada minuto).';
END;
$schedule_push$;

-- Paso 5. Purgas de retención (RPC SECURITY DEFINER, solo service_role; pg_cron ejecuta como owner del job).
-- No requiere secretos ni HTTP. Batches acotadas por RPC (500 / 200 / 200 / 500); SQL puro, compatible con pg_cron.
DO $schedule_purge$
DECLARE v_job_id bigint;
BEGIN
  FOR v_job_id IN SELECT jobid FROM cron.job WHERE jobname = 'whatsapp-ai-purge' LOOP
    PERFORM cron.unschedule(v_job_id);
  END LOOP;
  PERFORM cron.schedule('whatsapp-ai-purge', '*/15 * * * *', $job$
    SELECT public.whatsapp_ai_purge_expired(500);
    SELECT public.whatsapp_ai_purge_handoff_queue(200);
    SELECT public.whatsapp_ai_purge_sender_leases(200);
    SELECT public.whatsapp_ai_purge_provider_status_receipts(500);
  $job$);
END;
$schedule_purge$;

COMMIT;

-- Verificación posterior (solo lectura):
--   -- 3 secretos presentes, sin mostrar valores:
--   SELECT name, length(decrypted_secret) >= 32 AS ok FROM vault.decrypted_secrets
--    WHERE name LIKE 'whatsapp_ai_%_scheduler_token' ORDER BY 1;                 -- esperar 3 filas, ok = t
--   -- Jobs esperados en fase 1: whatsapp-ai-worker (* * * * *) y whatsapp-ai-purge (*/15 * * * *).
--   SELECT jobname, schedule, active FROM cron.job WHERE jobname LIKE 'whatsapp%' OR jobname = 'whatsapp-handoff-push-dispatcher';
--   SELECT jobname, status, return_message, start_time FROM cron.job_run_details
--    WHERE jobname LIKE 'whatsapp%' ORDER BY start_time DESC LIMIT 20;          -- status = succeeded
--   SELECT status_code, count(*) FROM net._http_response
--    WHERE created > now() - interval '1 hour' GROUP BY 1;                      -- esperar 200
--   SELECT status, count(*) FROM public.whatsapp_ai_inbox  WHERE status IN ('pending','processing','retryable','quarantined') GROUP BY 1; -- backlog
--   SELECT status, count(*) FROM public.whatsapp_ai_outbox WHERE status IN ('pending','processing','sending','retryable','quarantined') GROUP BY 1; -- envíos en espera (0 con envío desactivado)
--   SELECT status, count(*) FROM public.whatsapp_ai_human_handoff_queue WHERE status IN ('open','assigned') GROUP BY 1; -- atención humana pendiente
