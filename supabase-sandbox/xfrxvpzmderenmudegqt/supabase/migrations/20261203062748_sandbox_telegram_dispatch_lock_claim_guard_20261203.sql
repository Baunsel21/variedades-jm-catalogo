BEGIN;

-- Dispatch must prove ownership of the active scheduler lock before it can claim any rows.
-- The old two-argument RPC is removed so no service_role caller can bypass this guard.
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

  -- Lock and verify the exact, unexpired token atomically before touching the queue.
  PERFORM 1
    FROM public.sirevya_telegram_notification_settings AS settings
   WHERE settings.id = 1
     AND settings.enabled IS TRUE
     AND settings.dispatcher_ready IS TRUE
     AND settings.dispatch_lock_token = p_dispatch_lock_token
     AND settings.dispatch_lock_until > clock_timestamp()
   FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  -- A lease can expire after Telegram accepted a message but before DB confirmation.
  -- Quarantine such rows rather than making them eligible for an automatic resend.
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

REVOKE ALL ON FUNCTION public.claim_sirevya_telegram_notifications(integer, integer, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_sirevya_telegram_notifications(integer, integer, uuid) TO service_role;

COMMIT;
