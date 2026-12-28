-- Plantilla de scheduler WhatsApp AI / Push para Supabase (NO aplicar sin aprobación expresa del propietario).
--
-- Ubicación intencional: docs/deployment/ (NO supabase/migrations/) para que `supabase db push` no la aplique.
-- Modelo: supabase/migrations/20261213194739_wompi_production_inbox_reconciler.sql (pg_cron + net.http_post + Supabase Vault).
-- Estado verificado en Producción (2026-12-27, solo lectura): 0 jobs pg_cron de WhatsApp/Push; las tablas
-- whatsapp_ai_inbox/outbox/human_handoff_queue existen y tienen 0 filas. Sin estos jobs nada procesa la cola
-- automáticamente; con Meta conectado, la primera respuesta superaría la ventana de 24 h sin respuesta.
--
-- Precondiciones (todas las hace el propietario, ninguna este archivo):
--   1. Los secretos WHATSAPP_WORKER_TOKEN, WHATSAPP_DISPATCHER_TOKEN y ADMIN_PUSH_WORKER_TOKEN deben existir en
--      Edge Function Secrets con EXACTAMENTE el mismo valor que se guarde en Vault (pasos 1-3).
--   2. Primera fase: WHATSAPP_SENDER_ENABLED=false y ADMIN_PUSH_ENABLED=false. Los jobs de worker y purgas pueden
--      activarse; los de dispatcher de envío y Push se programan solo cuando se decida activar el envío real.
--   3. Los leases tienen TTL (worker 1800 s; outbox/dispatch con renovación), por lo que una ejecución fallida no
--      deja filas bloqueadas para siempre: expiran y la siguiente ejecución las reclama.
--
-- Rollback (en cualquier momento):
--   SELECT cron.unschedule(jobname) FROM cron.job WHERE jobname LIKE 'whatsapp-ai-%' OR jobname = 'whatsapp-handoff-push-dispatcher';
--   -- Los secretos de Vault whatsapp_ai_*_scheduler_token pueden eliminarse luego:
--   DELETE FROM vault.secrets WHERE name IN ('whatsapp_ai_worker_scheduler_token','whatsapp_ai_dispatcher_scheduler_token','whatsapp_ai_push_scheduler_token');

BEGIN;

-- Paso 1. Crear los secretos en Vault (valores generados por el propietario con: openssl rand -hex 32).
-- Repetir el MISMO valor en Edge Function Secrets (WHATSAPP_WORKER_TOKEN, WHATSAPP_DISPATCHER_TOKEN,
-- ADMIN_PUSH_WORKER_TOKEN). No ejecutar con valores vacíos: el bloque no crea nada si el secreto ya existe.
DO $secrets$
DECLARE v_value text := nullif(current_setting('sirevya.worker_scheduler_token', true), '');
BEGIN
  IF v_value IS NOT NULL AND NOT EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name='whatsapp_ai_worker_scheduler_token') THEN
    PERFORM vault.create_secret(v_value, 'whatsapp_ai_worker_scheduler_token',
      'pg_cron -> whatsapp-ai-worker (igual a WHATSAPP_WORKER_TOKEN en Edge Secrets).');
  END IF;
END;
$secrets$;
-- Repetir el mismo bloque para:
--   sirevya.dispatcher_scheduler_token -> whatsapp_ai_dispatcher_scheduler_token (WHATSAPP_DISPATCHER_TOKEN)
--   sirevya.push_scheduler_token       -> whatsapp_ai_push_scheduler_token       (ADMIN_PUSH_WORKER_TOKEN)
-- Uso: SELECT set_config('sirevya.worker_scheduler_token','<valor>',true); en la misma transacción, o
-- sustituir v_value por el valor literal dentro de un editor SQL controlado (no dejar el valor en el repo).

-- Paso 2. Worker: consume inbox (consentimiento, opt-out, IA, acuse) cada minuto.
DO $schedule_worker$
DECLARE v_job_id bigint;
BEGIN
  FOR v_job_id IN SELECT jobid FROM cron.job WHERE jobname='whatsapp-ai-worker' LOOP
    PERFORM cron.unschedule(v_job_id);
  END LOOP;
  PERFORM cron.schedule('whatsapp-ai-worker', '* * * * *', $job$
    SELECT net.http_post(
      url := 'https://hnlbbtnfmbnbkcgegufa.supabase.co/functions/v1/whatsapp-ai-worker',
      body := '{}'::jsonb,
      params := '{}'::jsonb,
      headers := jsonb_build_object(
        'Content-Type','application/json',
        'Authorization','Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='whatsapp_ai_worker_scheduler_token' LIMIT 1)
      ),
      timeout_milliseconds := 50000
    );
  $job$);
END;
$schedule_worker$;

-- Paso 3. Dispatcher de envío: solo cuando WHATSAPP_SENDER_ENABLED=true (Meta conectado y número aprobado).
-- Sin el secreto, el dispatcher responde 401 y no envía nada; es seguro programarlo, pero se recomienda
-- dejarlo para la fase de activación real.
DO $schedule_dispatcher$
DECLARE v_job_id bigint;
BEGIN
  FOR v_job_id IN SELECT jobid FROM cron.job WHERE jobname='whatsapp-ai-dispatcher' LOOP
    PERFORM cron.unschedule(v_job_id);
  END LOOP;
  PERFORM cron.schedule('whatsapp-ai-dispatcher', '* * * * *', $job$
    SELECT net.http_post(
      url := 'https://hnlbbtnfmbnbkcgegufa.supabase.co/functions/v1/whatsapp-ai-dispatcher',
      body := '{}'::jsonb,
      params := '{}'::jsonb,
      headers := jsonb_build_object(
        'Content-Type','application/json',
        'Authorization','Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='whatsapp_ai_dispatcher_scheduler_token' LIMIT 1)
      ),
      timeout_milliseconds := 50000
    );
  $job$);
END;
$schedule_dispatcher$;

-- Paso 4. Dispatcher Push de handoff: solo si el propietario activa Push (ADMIN_PUSH_ENABLED=true).
DO $schedule_push$
DECLARE v_job_id bigint;
BEGIN
  FOR v_job_id IN SELECT jobid FROM cron.job WHERE jobname='whatsapp-handoff-push-dispatcher' LOOP
    PERFORM cron.unschedule(v_job_id);
  END LOOP;
  PERFORM cron.schedule('whatsapp-handoff-push-dispatcher', '* * * * *', $job$
    SELECT net.http_post(
      url := 'https://hnlbbtnfmbnbkcgegufa.supabase.co/functions/v1/whatsapp-handoff-push-dispatcher',
      body := '{}'::jsonb,
      params := '{}'::jsonb,
      headers := jsonb_build_object(
        'Content-Type','application/json',
        'Authorization','Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='whatsapp_ai_push_scheduler_token' LIMIT 1)
      ),
      timeout_milliseconds := 30000
    );
  $job$);
END;
$schedule_push$;

-- Paso 5. Purgas de retención (RPC SECURITY DEFINER, solo service_role; pg_cron se ejecuta como postgres).
-- No requiere secretos ni HTTP. Batches acotadas por RPC (500 / 200 / 200 / 500); repetir no es necesario.
DO $schedule_purge$
DECLARE v_job_id bigint;
BEGIN
  FOR v_job_id IN SELECT jobid FROM cron.job WHERE jobname='whatsapp-ai-purge' LOOP
    PERFORM cron.unschedule(v_job_id);
  END LOOP;
  PERFORM cron.schedule('whatsapp-ai-purge', '*/15 * * * *', $job$
    SELECT public.whatsapp_ai_purge_expired(500);
    SELECT public.whatsapp_ai_purge_handoff_queue(200);
    PERFORM public.whatsapp_ai_purge_sender_leases(200);
    SELECT public.whatsapp_ai_purge_provider_status_receipts(500);
  $job$);
END;
$schedule_purge$;

COMMIT;

-- Verificación posterior (solo lectura):
--   SELECT jobname, schedule, active FROM cron.job WHERE jobname LIKE 'whatsapp%';
--   SELECT jobname, status, return_message, start_time FROM cron.job_run_details
--    WHERE jobname LIKE 'whatsapp%' ORDER BY start_time DESC LIMIT 20;
--   SELECT status_code, count(*) FROM net._http_response WHERE created > now() - interval '1 hour' GROUP BY 1; -- esperar 200
--   SELECT status, count(*) FROM public.whatsapp_ai_inbox  WHERE status IN ('pending','processing','retryable','quarantined') GROUP BY 1; -- backlog
--   SELECT status, count(*) FROM public.whatsapp_ai_outbox WHERE status IN ('pending','processing','sending','retryable','quarantined') GROUP BY 1; -- envíos en espera
--   SELECT status, count(*) FROM public.whatsapp_ai_human_handoff_queue WHERE status IN ('open','assigned') GROUP BY 1; -- atención humana pendiente
