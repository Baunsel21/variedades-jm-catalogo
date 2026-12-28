-- Regresión fase 2 de la plantilla del scheduler: idempotencia, rotación, activación y desactivación.
-- Ejecutada por tests/run_whatsapp_ai_scheduler_template_scratch.sh tras re-ejecutar la plantilla con :scenario.
DO $phase2$
DECLARE
  v_scenario text := current_setting('test.scenario');
  v_tokens jsonb := current_setting('test.tokens')::jsonb;
  v_jobs text[]; v_count integer; v_headers jsonb; v_updated timestamptz; v_secret text;
BEGIN
  SELECT count(*) INTO v_count FROM vault.secrets;
  IF v_count <> 3 THEN RAISE EXCEPTION '%: se esperaban 3 secretos, hay %', v_scenario, v_count; END IF;
  SELECT array_agg(jobname ORDER BY jobname) INTO v_jobs FROM cron.job;

  IF v_scenario = 'idempotent' THEN
    IF v_jobs IS DISTINCT FROM ARRAY['whatsapp-ai-purge','whatsapp-ai-worker'] THEN
      RAISE EXCEPTION 'idempotent: jobs %', v_jobs; END IF;
    -- Sin rotación no se tocan updated_at (los 3 conservan la marca de la fase 1).
    SELECT updated_at INTO v_updated FROM vault.secrets WHERE name='whatsapp_ai_worker_scheduler_token';
    IF v_updated > now() - interval '1 second' THEN
      RAISE EXCEPTION 'idempotent: el secreto worker se reescribió sin cambio de valor'; END IF;

  ELSIF v_scenario = 'rotated' THEN
    IF v_jobs IS DISTINCT FROM ARRAY['whatsapp-ai-purge','whatsapp-ai-worker'] THEN
      RAISE EXCEPTION 'rotated: jobs %', v_jobs; END IF;
    SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name='whatsapp_ai_worker_scheduler_token';
    IF v_secret IS DISTINCT FROM v_tokens->>'sirevya.worker_scheduler_token' THEN
      RAISE EXCEPTION 'rotated: el token worker no se actualizó'; END IF;
    IF v_secret = current_setting('test.previous_worker_token') THEN
      RAISE EXCEPTION 'rotated: sigue el token anterior'; END IF;
    IF (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='whatsapp_ai_push_scheduler_token')
       IS DISTINCT FROM v_tokens->>'sirevya.push_scheduler_token' THEN
      RAISE EXCEPTION 'rotated: se alteró un token ajeno'; END IF;
    EXECUTE (SELECT command FROM cron.job WHERE jobname='whatsapp-ai-worker');
    SELECT headers INTO v_headers FROM net.test_requests ORDER BY id DESC LIMIT 1;
    IF v_headers->>'Authorization' IS DISTINCT FROM 'Bearer ' || (v_tokens->>'sirevya.worker_scheduler_token') THEN
      RAISE EXCEPTION 'rotated: el job no usa el token rotado'; END IF;

  ELSIF v_scenario = 'enabled' THEN
    IF v_jobs IS DISTINCT FROM ARRAY['whatsapp-ai-dispatcher','whatsapp-ai-purge','whatsapp-ai-worker','whatsapp-handoff-push-dispatcher'] THEN
      RAISE EXCEPTION 'enabled: jobs %', v_jobs; END IF;
    EXECUTE (SELECT command FROM cron.job WHERE jobname='whatsapp-ai-dispatcher');
    SELECT headers INTO v_headers FROM net.test_requests ORDER BY id DESC LIMIT 1;
    IF v_headers->>'Authorization' IS DISTINCT FROM 'Bearer ' || (v_tokens->>'sirevya.dispatcher_scheduler_token') THEN
      RAISE EXCEPTION 'enabled: dispatcher con Authorization inesperado'; END IF;
    IF (SELECT url FROM net.test_requests ORDER BY id DESC LIMIT 1) !~ '/functions/v1/whatsapp-ai-dispatcher$' THEN
      RAISE EXCEPTION 'enabled: URL de dispatcher inesperada'; END IF;
    EXECUTE (SELECT command FROM cron.job WHERE jobname='whatsapp-handoff-push-dispatcher');
    SELECT headers INTO v_headers FROM net.test_requests ORDER BY id DESC LIMIT 1;
    IF v_headers->>'Authorization' IS DISTINCT FROM 'Bearer ' || (v_tokens->>'sirevya.push_scheduler_token') THEN
      RAISE EXCEPTION 'enabled: push con Authorization inesperado'; END IF;

  ELSIF v_scenario = 'disabled' THEN
    IF v_jobs IS DISTINCT FROM ARRAY['whatsapp-ai-purge','whatsapp-ai-worker'] THEN
      RAISE EXCEPTION 'disabled: dispatcher/push siguen programados: %', v_jobs; END IF;
  ELSE
    RAISE EXCEPTION 'scenario desconocido: %', v_scenario;
  END IF;
  RAISE NOTICE 'Fase 2 OK (%): 3 secretos y jobs esperados.', v_scenario;
END;
$phase2$;
