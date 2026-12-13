BEGIN;

ALTER TABLE public.storefront_wompi_webhook_inbox
  ADD COLUMN IF NOT EXISTS reconciliation_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS reconciliation_next_attempt_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS reconciliation_claimed_until timestamptz,
  ADD COLUMN IF NOT EXISTS reconciliation_last_attempt_at timestamptz;

CREATE INDEX IF NOT EXISTS storefront_wompi_webhook_inbox_reconcile_due_idx
  ON public.storefront_wompi_webhook_inbox(reconciliation_next_attempt_at, received_at)
  WHERE environment='prod'
    AND processing_state IN ('captured','retryable','provider_verified','bound');

CREATE OR REPLACE FUNCTION public.verify_wompi_production_reconciler_scheduler_secret(p_secret text)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
BEGIN
  IF coalesce(p_secret,'') !~ '^[0-9a-f]{64}$' THEN RETURN false; END IF;
  RETURN EXISTS (
    SELECT 1 FROM vault.decrypted_secrets s
    WHERE s.name='wompi_production_reconciler_scheduler_secret'
      AND s.decrypted_secret=p_secret
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.claim_storefront_wompi_webhook_inbox_batch(p_limit integer DEFAULT 15)
RETURNS TABLE(
  event_key text, transaction_id text, wompi_reference text, attempt_reference text,
  order_reference text, checkout_request_id uuid, amount_in_cents bigint,
  currency text, environment text, processing_state text, reconciliation_attempts integer
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
BEGIN
  RETURN QUERY
  WITH candidates AS (
    SELECT i.event_key
    FROM public.storefront_wompi_webhook_inbox i
    WHERE i.environment='prod'
      AND i.processing_state IN ('captured','retryable','provider_verified','bound')
      AND i.received_at <= now()-interval '45 seconds'
      AND i.reconciliation_next_attempt_at <= now()
      AND (i.reconciliation_claimed_until IS NULL OR i.reconciliation_claimed_until <= now())
      AND i.reconciliation_attempts < 10
    ORDER BY i.reconciliation_next_attempt_at ASC, i.received_at ASC
    LIMIT greatest(1,least(coalesce(p_limit,15),25))
    FOR UPDATE SKIP LOCKED
  ), claimed AS (
    UPDATE public.storefront_wompi_webhook_inbox i
       SET reconciliation_claimed_until=now()+interval '2 minutes',
           reconciliation_attempts=i.reconciliation_attempts+1,
           reconciliation_last_attempt_at=now(),
           updated_at=now()
      FROM candidates c
     WHERE i.event_key=c.event_key
    RETURNING i.event_key,i.transaction_id,i.wompi_reference,i.attempt_reference,
              i.order_reference,i.checkout_request_id,i.amount_in_cents,i.currency,
              i.environment,i.processing_state,i.reconciliation_attempts
  )
  SELECT c.event_key,c.transaction_id,c.wompi_reference,c.attempt_reference,
         c.order_reference,c.checkout_request_id,c.amount_in_cents,c.currency,
         c.environment,c.processing_state,c.reconciliation_attempts
    FROM claimed c ORDER BY c.event_key;
END;
$function$;

REVOKE ALL ON FUNCTION public.verify_wompi_production_reconciler_scheduler_secret(text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.verify_wompi_production_reconciler_scheduler_secret(text) TO service_role;
REVOKE ALL ON FUNCTION public.claim_storefront_wompi_webhook_inbox_batch(integer)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.claim_storefront_wompi_webhook_inbox_batch(integer) TO service_role;

DO $scheduler_secret$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM vault.decrypted_secrets
    WHERE name='wompi_production_reconciler_scheduler_secret'
  ) THEN
    PERFORM vault.create_secret(
      encode(extensions.gen_random_bytes(32),'hex'),
      'wompi_production_reconciler_scheduler_secret',
      'Internal authentication for the Production Wompi inbox reconciler.'
    );
  END IF;
END;
$scheduler_secret$;

DO $schedule$
DECLARE v_job_id bigint;
BEGIN
  FOR v_job_id IN SELECT jobid FROM cron.job WHERE jobname='wompi-production-inbox-reconciler'
  LOOP
    PERFORM cron.unschedule(v_job_id);
  END LOOP;

  PERFORM cron.schedule(
    'wompi-production-inbox-reconciler',
    '* * * * *',
    $job$
      SELECT net.http_post(
        url := 'https://hnlbbtnfmbnbkcgegufa.supabase.co/functions/v1/wompi-production-reconciler',
        body := '{}'::jsonb,
        params := '{}'::jsonb,
        headers := jsonb_build_object(
          'Content-Type','application/json',
          'x-wompi-scheduler-secret',
          (SELECT decrypted_secret FROM vault.decrypted_secrets
             WHERE name='wompi_production_reconciler_scheduler_secret' LIMIT 1)
        ),
        timeout_milliseconds := 25000
      );
    $job$
  );
END;
$schedule$;

COMMENT ON FUNCTION public.claim_storefront_wompi_webhook_inbox_batch(integer) IS
  'Atomically claims a bounded batch of stale Production-only Wompi inbox events; the claim does not change orders, reservations or stock.';
COMMENT ON FUNCTION public.verify_wompi_production_reconciler_scheduler_secret(text) IS
  'Checks the pg_cron-to-Edge-Function shared secret against Supabase Vault without disclosing it.';

COMMIT;
