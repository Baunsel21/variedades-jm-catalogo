-- Sandbox-only: expose an expired, manually attested checkout as retryable only
-- after the original 600-second reservation and the full 15-minute grace expire.
-- This is a read-only wrapper; checkout preparation remains in the existing Edge/RPC path.
BEGIN;

DO $sandbox_preflight$
DECLARE
  v_source text;
BEGIN
  IF to_regclass('public.storefront_wompi_payment_attempts') IS NULL
     OR to_regclass('public.storefront_wompi_checkout_requests') IS NULL
     OR to_regclass('public.storefront_wompi_checkout_locks') IS NULL
     OR to_regclass('public.storefront_wompi_recovery_audit') IS NULL
     OR to_regclass('public.storefront_wompi_webhook_inbox') IS NULL
     OR to_regclass('public.storefront_wompi_manual_recovery_events') IS NULL
     OR to_regclass('public.inventory_reservations') IS NULL
     OR to_regclass('public.orders') IS NULL
     OR to_regprocedure('public.read_storefront_wompi_return_state(uuid,text,text,text)') IS NULL THEN
    RAISE EXCEPTION 'Sandbox manual-retry migration refused: required Wompi return-state objects are missing';
  END IF;
  IF to_regprocedure('public.read_storefront_wompi_return_state_pre_manual_retry(uuid,text,text,text)') IS NOT NULL THEN
    RAISE EXCEPTION 'Sandbox manual-retry migration refused: pre-manual wrapper already exists';
  END IF;
  SELECT p.prosrc INTO v_source
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='public' AND p.proname='read_storefront_wompi_return_state'
     AND p.pronargs=4
   LIMIT 1;
  IF v_source IS NULL OR position('safeToResume' IN v_source)=0 THEN
    RAISE EXCEPTION 'Sandbox manual-retry migration refused: reviewed safe-resume wrapper marker is absent';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.storefront_wompi_payment_attempts
     WHERE environment IS DISTINCT FROM 'test'
  ) THEN
    RAISE EXCEPTION 'Sandbox manual-retry migration refused: a non-test attempt exists';
  END IF;
END;
$sandbox_preflight$;

ALTER FUNCTION public.read_storefront_wompi_return_state(uuid,text,text,text)
  RENAME TO read_storefront_wompi_return_state_pre_manual_retry;
ALTER FUNCTION public.read_storefront_wompi_return_state_pre_manual_retry(uuid,text,text,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.read_storefront_wompi_return_state_pre_manual_retry(uuid,text,text,text)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.read_storefront_wompi_return_state(
  p_request_id uuid,p_reference text,p_attempt_reference text,p_customer_phone_hash text
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
DECLARE
  v_result jsonb;
  v_request public.storefront_wompi_checkout_requests%ROWTYPE;
  v_attempt public.storefront_wompi_payment_attempts%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_lock public.storefront_wompi_checkout_locks%ROWTYPE;
  v_retry_after timestamptz;
  v_reservation_started_at timestamptz;
  v_reservation_expires_at timestamptz;
  v_last_attempt_number integer;
  v_now timestamptz:=now();
  v_has_request boolean:=false;
  v_has_attempt boolean:=false;
  v_has_order boolean:=false;
  v_has_lock boolean:=false;
  v_safe boolean:=false;
BEGIN
  v_result:=public.read_storefront_wompi_return_state_pre_manual_retry(
    p_request_id,p_reference,p_attempt_reference,p_customer_phone_hash
  );
  IF NOT coalesce((v_result->>'success')::boolean,false)
     OR v_result->>'reference' IS DISTINCT FROM p_reference
     OR v_result->>'checkoutRequestId' IS DISTINCT FROM p_request_id::text
     OR v_result->>'attemptReference' IS DISTINCT FROM p_attempt_reference THEN
    RETURN coalesce(v_result,'{}'::jsonb)||jsonb_build_object('safeToManualRetry',false,'manualRetryAfter',NULL);
  END IF;

  SELECT r.* INTO v_request FROM public.storefront_wompi_checkout_requests r
   WHERE r.request_id=p_request_id AND r.reference=p_reference
     AND r.attempt_reference=p_attempt_reference
     AND r.customer_phone_hash=lower(p_customer_phone_hash)
   LIMIT 1;
  v_has_request:=FOUND;
  SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
   WHERE a.attempt_reference=p_attempt_reference AND a.order_reference=p_reference
     AND a.checkout_request_id=p_request_id
   LIMIT 1;
  v_has_attempt:=FOUND;
  SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=p_reference LIMIT 1;
  v_has_order:=FOUND;
  SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l WHERE l.reference=p_reference LIMIT 1;
  v_has_lock:=FOUND;
  SELECT max(a.attempt_number) INTO v_last_attempt_number
    FROM public.storefront_wompi_payment_attempts a WHERE a.order_reference=p_reference;

  v_reservation_started_at:=nullif(v_result->'reservation'->>'startedAt','')::timestamptz;
  v_reservation_expires_at:=nullif(v_result->'reservation'->>'expiresAt','')::timestamptz;
  IF v_has_attempt AND v_has_lock AND v_attempt.manual_verified_at IS NOT NULL
     AND v_lock.terminal_at IS NOT NULL THEN
    v_retry_after:=greatest(v_attempt.manual_verified_at,v_lock.terminal_at)+interval '15 minutes';
  END IF;

  v_safe:=coalesce(
    v_has_request AND v_has_attempt AND v_has_order AND v_has_lock
    AND v_request.state='no_transaction_verified'
    AND v_request.order_created_by_request IS TRUE
    AND v_request.expires_at IS NOT NULL AND v_request.expires_at<=v_now
    AND v_request.published_at IS NOT NULL
    AND v_request.manual_verified_at IS NOT NULL
    AND v_attempt.manual_disposition='NO_TRANSACTION_VERIFIED'
    AND v_attempt.manual_verified_at IS NOT NULL
    AND v_request.manual_verified_at=v_attempt.manual_verified_at
    AND v_attempt.manual_verified_at>=v_attempt.created_at+interval '25 minutes'
    AND v_attempt.manual_verified_at>=v_request.expires_at+interval '15 minutes'
    AND v_retry_after IS NOT NULL AND v_retry_after<=v_now
    AND v_attempt.attempt_number=v_last_attempt_number
    AND v_attempt.status='INITIATED' AND v_attempt.transaction_id IS NULL
    AND v_attempt.environment='test' AND v_attempt.currency='COP'
    AND v_attempt.amount_in_cents=v_request.amount_in_cents
    AND v_attempt.wompi_reference=p_attempt_reference
    AND v_attempt.customer_phone_hash=v_request.customer_phone_hash
    AND v_attempt.cart_hash=v_request.cart_hash
    AND v_order.reference=p_reference
    AND lower(coalesce(v_order.payment_method,''))='wompi'
    AND upper(coalesce(v_order.payment_status,''))='PENDING'
    AND round(v_order.total::numeric*100)::bigint=v_attempt.amount_in_cents
    AND v_order.transaction_id IS NULL
    AND NOT coalesce(v_order.wompi_reconciliation_required,true)
    AND NOT coalesce(v_order.coupon_reconciliation_required,true)
    AND v_lock.customer_phone_hash=v_attempt.customer_phone_hash
    AND v_lock.cart_hash=v_attempt.cart_hash
    AND v_lock.checkout_request_id=p_request_id
    AND v_lock.status='terminal_grace'
    AND v_lock.expires_at<=v_now
    AND v_lock.terminal_at IS NOT NULL
    AND v_lock.transaction_id IS NULL
    AND NOT coalesce(v_lock.reconciliation_required,true)
    AND v_result->'reservation'->>'state'='EXPIRED'
    AND coalesce((v_result->'reservation'->>'matchesOrder')::boolean,false)
    AND v_reservation_started_at IS NOT NULL AND v_reservation_expires_at IS NOT NULL
    AND v_reservation_expires_at<=v_now
    AND abs(extract(epoch FROM (v_reservation_expires_at-v_reservation_started_at))-600)<=1
    AND abs(extract(epoch FROM (v_request.expires_at-v_reservation_expires_at)))<=1
    AND abs(extract(epoch FROM (v_lock.expires_at-v_reservation_expires_at)))<=1
    AND nullif(v_result->'attempt'->>'transactionId','') IS NULL
    AND nullif(v_result->'order'->>'transactionId','') IS NULL
    AND nullif(v_result->'lock'->>'transactionId','') IS NULL
    AND EXISTS (
      SELECT 1 FROM public.storefront_wompi_recovery_audit audit
       WHERE audit.request_id=p_request_id AND audit.order_reference=p_reference
         AND audit.attempt_reference=p_attempt_reference
         AND audit.action='NO_TRANSACTION_VERIFIED'
         AND audit.admin_user_id IS NOT NULL
         AND audit.attestation_source='WOMPI_TEST_MERCHANT_DASHBOARD'
         AND audit.project_id='xfrxvpzmderenmudegqt'
         AND audit.environment='test'
         AND audit.wompi_reference=v_attempt.wompi_reference
         AND audit.amount_in_cents=v_attempt.amount_in_cents
         AND audit.currency='COP'
         AND audit.verification_method='WOMPI_TEST_MERCHANT_DASHBOARD'
         AND audit.attestation_type='ADMIN_MANUAL_DASHBOARD_ATTESTATION'
         AND audit.admin_result='ADMIN_CONFIRMED_NO_TRANSACTION'
         AND audit.confirm_exact_search IS TRUE
         AND audit.confirm_no_transaction IS TRUE
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.storefront_wompi_webhook_inbox i
       WHERE i.attempt_reference=p_attempt_reference
          OR i.wompi_reference=v_attempt.wompi_reference
          OR i.order_reference=p_reference
          OR i.checkout_request_id=p_request_id
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.storefront_wompi_manual_recovery_events e
       WHERE e.attempt_reference=p_attempt_reference OR e.order_reference=p_reference
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.storefront_wompi_checkout_locks other_lock
       WHERE other_lock.customer_phone_hash=v_attempt.customer_phone_hash
         AND other_lock.reference<>p_reference
         AND (other_lock.status='pending'
           OR (other_lock.status IN ('active','terminal_grace') AND other_lock.expires_at>v_now))
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.storefront_wompi_payment_attempts other
       LEFT JOIN public.orders other_order ON other_order.reference=other.order_reference
       LEFT JOIN public.storefront_wompi_checkout_locks other_lock ON other_lock.reference=other.order_reference
       WHERE other.attempt_reference<>p_attempt_reference AND other.environment='test'
         AND (other.checkout_request_id=p_request_id OR other.order_reference=p_reference
           OR (other.cart_hash=v_attempt.cart_hash AND other.customer_phone_hash=v_attempt.customer_phone_hash))
         AND (other.status IN ('INITIATED','PENDING','APPROVED','APPROVED_LATE')
           OR other.manual_disposition IS NOT NULL
           OR coalesce(other_order.wompi_reconciliation_required,false)
           OR coalesce(other_order.coupon_reconciliation_required,false)
           OR coalesce(other_lock.reconciliation_required,false))
    ),false);

  v_result:=coalesce(v_result,'{}'::jsonb)||jsonb_build_object(
    'safeToManualRetry',v_safe,
    'manualRetryAfter',v_retry_after,
    'manualDisposition',CASE WHEN v_has_attempt THEN v_attempt.manual_disposition ELSE NULL END,
    'manualVerifiedAt',CASE WHEN v_has_attempt THEN v_attempt.manual_verified_at ELSE NULL END
  );
  IF v_safe THEN
    v_result:=v_result||jsonb_build_object('state','MANUAL_RETRY_READY');
  END IF;
  RETURN v_result;
END;
$function$;

ALTER FUNCTION public.read_storefront_wompi_return_state(uuid,text,text,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.read_storefront_wompi_return_state(uuid,text,text,text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.read_storefront_wompi_return_state(uuid,text,text,text) TO service_role;

COMMIT;