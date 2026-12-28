-- Regresión de la plantilla docs/deployment/whatsapp-ai-scheduler-template-20261227.sql (PostgreSQL scratch).
-- Requiere tests/fixtures/whatsapp_ai_scheduler_scratch_setup.sql cargado. Escenarios secuenciales: cada uno
-- deja la base en el estado que el siguiente espera. Falla con RAISE EXCEPTION en la primera aserción rota.
DO $regression$
DECLARE
  v_tokens jsonb := current_setting('test.tokens')::jsonb;
  v_jobs text[]; v_count integer; v_cmd text; v_headers jsonb; v_secret text;
BEGIN
  ------------------------------------------------------------------ Escenario 2: fase 1 (tokens válidos, envío desactivado)
  PERFORM set_config(k, v, true) FROM jsonb_each_text(v_tokens) AS t(k, v);
  IF current_setting('sirevya.enable_dispatcher', true) IS NOT NULL
     OR current_setting('sirevya.enable_push', true) IS NOT NULL THEN
    RAISE EXCEPTION '2: los interruptores deberían estar sin definir en fase 1';
  END IF;
  SELECT count(*) INTO v_count FROM vault.secrets WHERE name LIKE 'whatsapp_ai_%_scheduler_token';
  IF v_count <> 3 THEN RAISE EXCEPTION '2: se esperaban 3 secretos, hay %', v_count; END IF;
  IF (SELECT count(*) FROM vault.secrets WHERE secret IN (
        v_tokens->>'sirevya.worker_scheduler_token', v_tokens->>'sirevya.dispatcher_scheduler_token',
        v_tokens->>'sirevya.push_scheduler_token')) <> 3 THEN
    RAISE EXCEPTION '2: Vault no contiene exactamente los 3 tokens'; END IF;

  SELECT array_agg(jobname ORDER BY jobname) INTO v_jobs FROM cron.job;
  IF v_jobs IS DISTINCT FROM ARRAY['whatsapp-ai-purge','whatsapp-ai-worker'] THEN
    RAISE EXCEPTION '2: jobs de fase 1 inesperados: %', v_jobs; END IF;
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname='whatsapp-ai-worker' AND schedule='* * * * *') THEN
    RAISE EXCEPTION '2: worker sin cron por minuto'; END IF;
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname='whatsapp-ai-purge' AND schedule='*/15 * * * *') THEN
    RAISE EXCEPTION '2: purga sin cron cada 15 minutos'; END IF;

  ------------------------------------------------------------------ Escenario 3: compatibilidad pg_cron de TODOS los comandos
  FOR v_cmd IN SELECT command FROM cron.job LOOP
    IF v_cmd ~* '\m(PERFORM|DO|BEGIN|COMMIT|RETURN)\M' THEN
      RAISE EXCEPTION '3: comando pg_cron con PL/pgSQL/control: %', v_cmd; END IF;
    IF v_cmd !~* '^\s*SELECT\s' THEN RAISE EXCEPTION '3: comando no empieza por SELECT: %', v_cmd; END IF;
  END LOOP;
  -- Ejecutar cada comando como lo haría pg_cron (protocolo simple) y verificar efectos.
  EXECUTE (SELECT command FROM cron.job WHERE jobname='whatsapp-ai-worker');
  SELECT headers INTO v_headers FROM net.test_requests ORDER BY id DESC LIMIT 1;
  IF v_headers->>'Authorization' IS DISTINCT FROM 'Bearer ' || (v_tokens->>'sirevya.worker_scheduler_token') THEN
    RAISE EXCEPTION '3: worker con Authorization inesperado: %', v_headers; END IF;
  IF (SELECT url FROM net.test_requests ORDER BY id DESC LIMIT 1) !~ '/functions/v1/whatsapp-ai-worker$' THEN
    RAISE EXCEPTION '3: URL del worker inesperada'; END IF;

  EXECUTE (SELECT command FROM cron.job WHERE jobname='whatsapp-ai-purge');
  SELECT string_agg(fn, ',' ORDER BY fn) INTO v_cmd FROM public.test_purge_calls;
  IF v_cmd IS DISTINCT FROM 'whatsapp_ai_purge_expired,whatsapp_ai_purge_handoff_queue,whatsapp_ai_purge_provider_status_receipts,whatsapp_ai_purge_sender_leases' THEN
    RAISE EXCEPTION '3: purga no llamó a las 4 RPC: %', v_cmd; END IF;
  IF (SELECT array_agg(batch ORDER BY batch) FROM public.test_purge_calls) IS DISTINCT FROM ARRAY[200,200,500,500] THEN
    RAISE EXCEPTION '3: batches de purga inesperadas'; END IF;

  RAISE NOTICE 'Fase 1 OK: instalación, fase 1 sin despachos y comandos compatibles con pg_cron.';
END;
$regression$;
