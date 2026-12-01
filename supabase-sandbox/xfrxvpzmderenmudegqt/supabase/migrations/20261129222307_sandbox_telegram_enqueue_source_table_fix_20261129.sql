-- Sandbox-only follow-up: correct the dispatcher enqueue helper after the initial
-- Sandbox application was submitted with a malformed helper body.
-- This migration changes no business data and does not enable notifications.
BEGIN;

CREATE OR REPLACE FUNCTION public._enqueue_sirevya_telegram_notification(
  p_dedupe_key text,
  p_event_type text,
  p_source_table text,
  p_source_id text,
  p_payload jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.sirevya_telegram_notification_settings
    WHERE id = 1 AND enabled IS TRUE
  ) THEN
    RETURN;
  END IF;

  INSERT INTO public.sirevya_telegram_outbox (
    dedupe_key, event_type, source_table, source_id, payload
  ) VALUES (
    left(p_dedupe_key, 300), p_event_type, p_source_table, left(p_source_id, 128), p_payload
  )
  ON CONFLICT (dedupe_key) DO NOTHING;
END;
$function$;
REVOKE ALL ON FUNCTION public._enqueue_sirevya_telegram_notification(text,text,text,text,jsonb) FROM PUBLIC, anon, authenticated;

COMMIT;
