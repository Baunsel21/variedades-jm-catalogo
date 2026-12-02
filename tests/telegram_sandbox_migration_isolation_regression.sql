DO $sandbox_migration_isolation$
DECLARE
  v_body text;
  v_count integer;
  v_source text;
  v_source_id text;
BEGIN
  SELECT p.prosrc INTO v_body
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND p.proname = '_enqueue_sirevya_telegram_notification'
     AND p.pronargs = 5
   LIMIT 1;
  IF v_body IS NULL OR position('p_source_table' IN v_body) = 0 THEN
    RAISE EXCEPTION 'Sandbox Telegram enqueue helper is not using p_source_table';
  END IF;

  UPDATE public.sirevya_telegram_notification_settings SET enabled = false WHERE id = 1;
  PERFORM public._enqueue_sirevya_telegram_notification(
    'sandbox-isolation-disabled', 'order.created', 'orders', 'scratch-disabled', '{"reference":"disabled"}'::jsonb
  );
  IF EXISTS (SELECT 1 FROM public.sirevya_telegram_outbox WHERE dedupe_key = 'sandbox-isolation-disabled') THEN
    RAISE EXCEPTION 'disabled Sandbox toggle enqueued a notification';
  END IF;

  UPDATE public.sirevya_telegram_notification_settings SET enabled = true WHERE id = 1;
  PERFORM public._enqueue_sirevya_telegram_notification(
    'sandbox-isolation-source', 'order.created', 'orders', 'scratch-source', '{"reference":"scratch-ref"}'::jsonb
  );
  PERFORM public._enqueue_sirevya_telegram_notification(
    'sandbox-isolation-source', 'order.created', 'web_orders', 'scratch-second', '{"reference":"duplicate"}'::jsonb
  );
  SELECT count(*), min(source_table), min(source_id)
    INTO v_count, v_source, v_source_id
    FROM public.sirevya_telegram_outbox
   WHERE dedupe_key = 'sandbox-isolation-source';
  IF v_count <> 1 OR v_source <> 'orders' OR v_source_id <> 'scratch-source' THEN
    RAISE EXCEPTION 'source_table/deduplication regression: count %, source %, source_id %', v_count, v_source, v_source_id;
  END IF;
END;
$sandbox_migration_isolation$;
