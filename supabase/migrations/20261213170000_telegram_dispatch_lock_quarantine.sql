BEGIN;

-- Match the durable dispatcher semantics already used by the validated Sandbox worker.
ALTER TABLE public.sirevya_telegram_outbox
  DROP CONSTRAINT IF EXISTS sirevya_telegram_outbox_status_check;
ALTER TABLE public.sirevya_telegram_outbox
  ADD CONSTRAINT sirevya_telegram_outbox_status_check
  CHECK (status IN ('pending','processing','sent','dead','uncertain'));

ALTER TABLE public.sirevya_telegram_outbox
  DROP CONSTRAINT IF EXISTS sirevya_telegram_outbox_last_error_code_check;
ALTER TABLE public.sirevya_telegram_outbox
  ADD CONSTRAINT sirevya_telegram_outbox_last_error_code_check
  CHECK (last_error_code IS NULL OR last_error_code IN (
    'network','timeout','telegram_rate_limited','telegram_server_error',
    'telegram_rejected','telegram_auth','telegram_invalid_payload','worker_internal',
    'db_completion','reservation_unlinked','delivery_uncertain'
  ));

CREATE OR REPLACE FUNCTION public.quarantine_sirevya_telegram_notification(
  p_id uuid,
  p_claim_token uuid,
  p_message_id text DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_rows integer;
BEGIN
  UPDATE public.sirevya_telegram_outbox
     SET status = 'uncertain',
         lease_until = NULL,
         claim_token = NULL,
         telegram_message_id = CASE
           WHEN COALESCE(p_message_id, '') ~ '^[0-9]{1,30}$' THEN p_message_id
           ELSE telegram_message_id
         END,
         last_error_code = 'delivery_uncertain',
         last_error_at = now()
   WHERE id = p_id
     AND status = 'processing'
     AND claim_token = p_claim_token
     AND lease_until > now();
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN CASE WHEN v_rows = 1 THEN 'uncertain' ELSE 'not_processing' END;
END;
$function$;
REVOKE ALL ON FUNCTION public.quarantine_sirevya_telegram_notification(uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quarantine_sirevya_telegram_notification(uuid,uuid,text) TO service_role;

-- Remove the legacy two-argument claim path: it cannot prove ownership of the
-- cron-held dispatch lock and would otherwise let an older worker bypass it.
DROP FUNCTION IF EXISTS public.claim_sirevya_telegram_notifications(integer, integer);

CREATE OR REPLACE FUNCTION public.claim_sirevya_telegram_notifications(
  p_limit integer,
  p_lease_seconds integer,
  p_dispatch_lock_token uuid
)
RETURNS TABLE(id uuid, event_type text, payload jsonb, attempt_count integer, claim_token uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
BEGIN
  IF p_dispatch_lock_token IS NULL OR NOT public._sirevya_telegram_scheduler_ready() THEN
    RETURN;
  END IF;

  -- Verify the exact active scheduler token atomically before touching the queue.
  PERFORM 1
    FROM public.sirevya_telegram_notification_settings AS settings
   WHERE settings.id = 1
     AND settings.enabled IS TRUE
     AND settings.dispatcher_ready IS TRUE
     AND settings.dispatch_lock_token = p_dispatch_lock_token
     AND settings.dispatch_lock_until > clock_timestamp()
   FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  -- Telegram may have accepted a message before the process timed out.
  -- Expired processing leases are quarantined, never automatically resent.
  UPDATE public.sirevya_telegram_outbox AS stranded
     SET status = 'uncertain',
         lease_until = NULL,
         claim_token = NULL,
         last_error_code = 'delivery_uncertain',
         last_error_at = now()
   WHERE stranded.status = 'processing'
     AND stranded.lease_until <= now();

  RETURN QUERY
  WITH candidates AS (
    SELECT o.id
      FROM public.sirevya_telegram_outbox AS o
     WHERE o.status = 'pending'
       AND o.next_attempt_at <= now()
       AND o.attempt_count < 7
     ORDER BY o.next_attempt_at, o.created_at
     FOR UPDATE SKIP LOCKED
      LIMIT LEAST(GREATEST(COALESCE(p_limit, 5), 1), 5)
  )
  UPDATE public.sirevya_telegram_outbox AS o
     SET status = 'processing',
         attempt_count = LEAST(o.attempt_count + 1, 10),
         lease_until = now() + make_interval(secs => LEAST(GREATEST(COALESCE(p_lease_seconds, 600), 30), 600)),
         claim_token = gen_random_uuid()
    FROM candidates AS c
   WHERE o.id = c.id
  RETURNING o.id, o.event_type, o.payload, o.attempt_count::integer, o.claim_token;
END;
$function$;
REVOKE ALL ON FUNCTION public.claim_sirevya_telegram_notifications(integer,integer,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_sirevya_telegram_notifications(integer,integer,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.get_sirevya_telegram_notification_status()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_enabled boolean;
  v_dispatcher_ready boolean;
  v_pending bigint;
  v_processing bigint;
  v_sent_24h bigint;
  v_dead bigint;
  v_uncertain bigint;
  v_last_error_at timestamptz;
  v_last_error_code text;
BEGIN
  IF NOT public.is_store_admin() THEN
    RAISE EXCEPTION 'No tienes autorización para consultar Telegram.' USING ERRCODE = '42501';
  END IF;
  SELECT enabled, dispatcher_ready INTO v_enabled, v_dispatcher_ready
    FROM public.sirevya_telegram_notification_settings WHERE id = 1;
  SELECT count(*) FILTER (WHERE status = 'pending'),
         count(*) FILTER (WHERE status = 'processing'),
         count(*) FILTER (WHERE status = 'sent' AND sent_at >= now() - interval '24 hours'),
         count(*) FILTER (WHERE status = 'dead'),
         count(*) FILTER (WHERE status = 'uncertain'),
         max(last_error_at)
    INTO v_pending, v_processing, v_sent_24h, v_dead, v_uncertain, v_last_error_at
    FROM public.sirevya_telegram_outbox;
  SELECT last_error_code INTO v_last_error_code
    FROM public.sirevya_telegram_outbox
   WHERE last_error_at IS NOT NULL
   ORDER BY last_error_at DESC
   LIMIT 1;
  RETURN jsonb_build_object(
    'enabled', COALESCE(v_enabled, false),
    'scheduler_ready', public._sirevya_telegram_scheduler_ready(),
    'dispatcher_ready', COALESCE(v_dispatcher_ready, false),
    'dispatch_in_flight', EXISTS (
      SELECT 1 FROM public.sirevya_telegram_notification_settings
       WHERE id = 1 AND dispatch_lock_until > now()
    ),
    'dispatch_lock_until', (
      SELECT dispatch_lock_until FROM public.sirevya_telegram_notification_settings WHERE id = 1
    ),
    'pending_count', COALESCE(v_pending, 0),
    'processing_count', COALESCE(v_processing, 0),
    'sent_last_24h', COALESCE(v_sent_24h, 0),
    'dead_count', COALESCE(v_dead, 0),
    'uncertain_count', COALESCE(v_uncertain, 0),
    'last_error_at', v_last_error_at,
    'last_error_code', v_last_error_code
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.get_sirevya_telegram_notification_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_sirevya_telegram_notification_status() TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
