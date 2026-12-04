BEGIN;

-- This test runs only in a disposable local PostgreSQL database.
-- Stub scheduler readiness so it can exercise the claim RPC without pg_cron or Vault secrets.
CREATE OR REPLACE FUNCTION public._sirevya_telegram_scheduler_ready()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$ SELECT true $function$;

-- The prior migration-isolation regression deliberately leaves a pending scratch row.
-- Keep this test deterministic by clearing scratch queue state inside the rollback transaction.
DELETE FROM public.sirevya_telegram_outbox WHERE status IN ('pending', 'processing');

UPDATE public.sirevya_telegram_notification_settings
   SET enabled = true,
       dispatcher_ready = true,
       dispatch_lock_token = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
       dispatch_lock_until = now() + interval '3 minutes'
 WHERE id = 1;

INSERT INTO public.sirevya_telegram_outbox (
  id, dedupe_key, event_type, source_table, source_id, payload, status,
  attempt_count, next_attempt_at, lease_until, claim_token
) VALUES (
  '11111111-1111-4111-8111-111111111111',
  'uncertain-test:expired-lease', 'payment.approved', 'orders', 'synthetic-order-1',
  '{"reference":"SBX-SYNTHETIC-1","payment_method":"PSE","payment_status":"APPROVED","total_cop":2000}'::jsonb,
  'processing', 1, now() - interval '1 minute', now() - interval '1 second',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
);

DO $assert_expired_lease$
DECLARE
  v_claimed integer;
  v_status text;
  v_error text;
  v_lease timestamptz;
  v_claim_token uuid;
BEGIN
  SELECT count(*) INTO v_claimed FROM public.claim_sirevya_telegram_notifications(
    5, 600, 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
  );
  IF v_claimed <> 0 THEN RAISE EXCEPTION 'claim with an unowned lock token returned rows'; END IF;
  SELECT status, last_error_code, lease_until, claim_token
    INTO v_status, v_error, v_lease, v_claim_token
    FROM public.sirevya_telegram_outbox
   WHERE id = '11111111-1111-4111-8111-111111111111';
  IF v_status <> 'processing' OR v_lease > now() OR v_claim_token <> 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' THEN
    RAISE EXCEPTION 'an invalid scheduler token modified the expired lease';
  END IF;

  INSERT INTO public.sirevya_telegram_outbox (
    id, dedupe_key, event_type, source_table, source_id, payload, status,
    attempt_count, next_attempt_at, lease_until, claim_token
  ) VALUES (
    '33333333-3333-4333-8333-333333333333',
    'uncertain-test:active-lock-claim', 'payment.approved', 'orders', 'synthetic-order-3',
    '{"reference":"SBX-SYNTHETIC-3","payment_method":"PSE","payment_status":"APPROVED","total_cop":2000}'::jsonb,
    'pending', 0, now() - interval '1 second', NULL, NULL
  );

  SELECT count(*) INTO v_claimed FROM public.claim_sirevya_telegram_notifications(
    5, 600, 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
  );
  IF v_claimed <> 1 THEN RAISE EXCEPTION 'active scheduler lock did not claim the pending row'; END IF;
  SELECT status, last_error_code, lease_until, claim_token
    INTO v_status, v_error, v_lease, v_claim_token
    FROM public.sirevya_telegram_outbox
   WHERE id = '11111111-1111-4111-8111-111111111111';
  IF v_status <> 'uncertain' OR v_error <> 'delivery_uncertain' OR v_lease IS NOT NULL OR v_claim_token IS NOT NULL THEN
    RAISE EXCEPTION 'expired lease was not quarantined consistently';
  END IF;
  SELECT status, lease_until, claim_token
    INTO v_status, v_lease, v_claim_token
    FROM public.sirevya_telegram_outbox
   WHERE id = '33333333-3333-4333-8333-333333333333';
  IF v_status <> 'processing' OR v_lease <= now() OR v_claim_token IS NULL THEN
    RAISE EXCEPTION 'active scheduler lock did not create a leased claim';
  END IF;
END
$assert_expired_lease$;

INSERT INTO public.sirevya_telegram_outbox (
  id, dedupe_key, event_type, source_table, source_id, payload, status,
  attempt_count, next_attempt_at, lease_until, claim_token
) VALUES (
  '22222222-2222-4222-8222-222222222222',
  'uncertain-test:db-confirmation-failed', 'payment.approved', 'orders', 'synthetic-order-2',
  '{"reference":"SBX-SYNTHETIC-2","payment_method":"PSE","payment_status":"APPROVED","total_cop":2000}'::jsonb,
  'processing', 1, now(), now() + interval '5 minutes',
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
);

DO $assert_manual_quarantine$
DECLARE
  v_state text;
  v_status text;
  v_message_id text;
  v_lease timestamptz;
  v_claim_token uuid;
  v_status_payload jsonb;
BEGIN
  v_state := public.quarantine_sirevya_telegram_notification(
    '22222222-2222-4222-8222-222222222222',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    '987654'
  );
  IF v_state <> 'uncertain' THEN RAISE EXCEPTION 'active claim was not quarantined'; END IF;
  SELECT status, telegram_message_id, lease_until, claim_token
    INTO v_status, v_message_id, v_lease, v_claim_token
    FROM public.sirevya_telegram_outbox
   WHERE id = '22222222-2222-4222-8222-222222222222';
  IF v_status <> 'uncertain' OR v_message_id <> '987654' OR v_lease IS NOT NULL OR v_claim_token IS NOT NULL THEN
    RAISE EXCEPTION 'manual quarantine did not preserve provider receipt safely';
  END IF;
  PERFORM set_config('test.is_admin', 'true', true);
  v_status_payload := public.get_sirevya_telegram_notification_status();
  IF (v_status_payload->>'uncertain_count')::integer <> 2 THEN
    RAISE EXCEPTION 'admin status does not report quarantined rows';
  END IF;
END
$assert_manual_quarantine$;

DO $assert_privileges$
BEGIN
  IF to_regprocedure('public.claim_sirevya_telegram_notifications(integer,integer)') IS NOT NULL THEN
    RAISE EXCEPTION 'the unguarded two-argument claim RPC must be removed';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.claim_sirevya_telegram_notifications(integer,integer,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'service_role must execute the lock-guarded claim RPC';
  END IF;
  IF has_function_privilege('anon', 'public.claim_sirevya_telegram_notifications(integer,integer,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon must not execute the lock-guarded claim RPC';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.quarantine_sirevya_telegram_notification(uuid,uuid,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'service_role must execute quarantine RPC';
  END IF;
  IF has_function_privilege('anon', 'public.quarantine_sirevya_telegram_notification(uuid,uuid,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon must not execute quarantine RPC';
  END IF;
END
$assert_privileges$;

ROLLBACK;
