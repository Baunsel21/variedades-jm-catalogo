INSERT INTO public.storefront_wompi_webhook_inbox(
  event_key,transaction_id,wompi_reference,provider_status,amount_in_cents,currency,environment,
  event_timestamp,signature_checksum,processing_state,received_at
) VALUES (
  repeat('a',64),'TX-RECON-SCRATCH-01','SW-'||repeat('A',32),'PENDING',200000,'COP','prod',
  now()::text,repeat('b',64),'captured',now()-interval '2 minutes'
);

DO $assertions$
DECLARE
  v_first integer;
  v_second integer;
  v_third integer;
  v_attempts integer;
  v_jobs integer;
  v_secrets integer;
BEGIN
  SELECT count(*) INTO v_first
    FROM public.claim_storefront_wompi_webhook_inbox_batch(10);
  SELECT count(*) INTO v_second
    FROM public.claim_storefront_wompi_webhook_inbox_batch(10);

  UPDATE public.storefront_wompi_webhook_inbox
     SET reconciliation_claimed_until=now()-interval '1 second'
   WHERE event_key=repeat('a',64);

  SELECT count(*) INTO v_third
    FROM public.claim_storefront_wompi_webhook_inbox_batch(10);
  SELECT reconciliation_attempts INTO v_attempts
    FROM public.storefront_wompi_webhook_inbox
   WHERE event_key=repeat('a',64);
  SELECT count(*) INTO v_jobs
    FROM cron.job WHERE jobname='wompi-production-inbox-reconciler';
  SELECT count(*) INTO v_secrets
    FROM vault.decrypted_secrets WHERE name='wompi_production_reconciler_scheduler_secret';

  IF v_first<>1 OR v_second<>0 OR v_third<>1 OR v_attempts<>2 OR v_jobs<>1 OR v_secrets<>1 THEN
    RAISE EXCEPTION 'Production reconciler scratch assertion failed: first %, second %, third %, attempts %, jobs %, secrets %',
      v_first,v_second,v_third,v_attempts,v_jobs,v_secrets;
  END IF;
END;
$assertions$;
