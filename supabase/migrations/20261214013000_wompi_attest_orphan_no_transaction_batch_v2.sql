BEGIN;

DO $preflight$
BEGIN
  IF to_regclass('public.storefront_wompi_payment_attempts') IS NULL
     OR to_regclass('public.storefront_wompi_checkout_requests') IS NULL
     OR to_regclass('public.storefront_wompi_checkout_locks') IS NULL
     OR to_regclass('public.inventory_reservations') IS NULL
     OR to_regclass('public.storefront_wompi_recovery_audit') IS NULL
     OR to_regclass('public.storefront_wompi_webhook_inbox') IS NULL THEN
    RAISE EXCEPTION 'Wompi orphan attestation requires all payment, reservation, audit and inbox tables.';
  END IF;
END;
$preflight$;

CREATE OR REPLACE FUNCTION public.attest_storefront_wompi_orphan_no_transaction_once_v2(
  p_attempt_reference text,
  p_admin_user_id uuid,
  p_confirmed boolean
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_attempt public.storefront_wompi_payment_attempts%ROWTYPE;
  v_request public.storefront_wompi_checkout_requests%ROWTYPE;
  v_lock public.storefront_wompi_checkout_locks%ROWTYPE;
  v_reservation_count integer;
  v_matching_reservation_count integer;
  v_audit_count integer;
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_RECOVERY_SERVICE_ROLE_REQUIRED');
  END IF;

  IF p_attempt_reference NOT IN (
      'SW-2814CA5CEB514C24A2183669A515BC69',
      'SW-0960DB1AA8E248C69CA3679143862038',
      'SW-135C8EE785944B7DA5EC5F0B09957F0B',
      'SW-043E6288A49F411BAC088155FFF47A7D'
    )
     OR p_admin_user_id IS NULL
     OR p_confirmed IS DISTINCT FROM true
     OR NOT EXISTS (
       SELECT 1 FROM public.store_settings s
        WHERE s.id=1 AND s.admin_user_id=p_admin_user_id
     ) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_ATTESTATION_REQUIRED');
  END IF;

  SELECT * INTO v_attempt
    FROM public.storefront_wompi_payment_attempts
   WHERE attempt_reference=p_attempt_reference;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ATTEMPT_NOT_FOUND');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-reference:' || v_attempt.order_reference));
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-phone:' || v_attempt.customer_phone_hash));

  SELECT * INTO v_attempt
    FROM public.storefront_wompi_payment_attempts
   WHERE attempt_reference=p_attempt_reference
   FOR UPDATE;
  IF NOT FOUND
     OR v_attempt.wompi_reference IS DISTINCT FROM v_attempt.attempt_reference
     OR v_attempt.environment IS DISTINCT FROM 'prod'
     OR v_attempt.currency IS DISTINCT FROM 'COP'
     OR v_attempt.status IS DISTINCT FROM 'INITIATED'
     OR v_attempt.transaction_id IS NOT NULL
     OR v_attempt.order_reference IS NULL
     OR v_attempt.checkout_request_id IS NULL
     OR v_attempt.amount_in_cents <= 0
     OR v_attempt.manual_disposition NOT IN ('NO_TRANSACTION_VERIFIED')
       AND v_attempt.manual_disposition IS NOT NULL THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ORPHAN_ATTEMPT_STATE_CONFLICT');
  END IF;

  SELECT count(*) INTO v_audit_count
    FROM public.storefront_wompi_recovery_audit x
   WHERE x.attempt_reference=p_attempt_reference
     AND x.action='NO_TRANSACTION_VERIFIED';
  IF v_attempt.manual_disposition='NO_TRANSACTION_VERIFIED' AND v_audit_count=1 THEN
    RETURN jsonb_build_object(
      'success',true,'state','no_transaction_verified','idempotent',true,
      'retry_after',v_attempt.manual_verified_at+interval '15 minutes',
      'order_preserved',true,'reservation_released',false,'payment_started',false
    );
  END IF;
  IF v_attempt.manual_disposition IS NOT NULL OR v_audit_count<>0 THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ORPHAN_ATTEMPT_ALREADY_DISPOSED');
  END IF;

  SELECT * INTO v_request
    FROM public.storefront_wompi_checkout_requests
   WHERE request_id=v_attempt.checkout_request_id
     AND reference=v_attempt.order_reference
     AND state='published'
     AND attempt_reference=p_attempt_reference
     AND order_created_by_request IS TRUE
     AND amount_in_cents=v_attempt.amount_in_cents
     AND cart_hash=v_attempt.cart_hash
     AND customer_phone_hash=v_attempt.customer_phone_hash
   FOR UPDATE;
  IF NOT FOUND OR v_request.published_at IS NULL
     OR v_request.expires_at IS NULL
     OR v_request.expires_at+interval '15 minutes'>now()
     OR v_attempt.created_at+interval '25 minutes'>now() THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ORPHAN_REQUEST_NOT_EXPIRED');
  END IF;

  SELECT * INTO v_lock
    FROM public.storefront_wompi_checkout_locks
   WHERE reference=v_attempt.order_reference
     AND checkout_request_id=v_attempt.checkout_request_id
     AND status IN ('active','expired')
     AND expires_at<=now()
     AND transaction_id IS NULL
     AND reconciliation_required IS FALSE
     AND customer_phone_hash=v_attempt.customer_phone_hash
     AND cart_hash=v_attempt.cart_hash
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ORPHAN_LOCK_NOT_EXPIRED');
  END IF;

  SELECT count(*) INTO v_reservation_count
    FROM public.inventory_reservations
   WHERE reference=v_attempt.order_reference;
  SELECT count(*) INTO v_matching_reservation_count
    FROM public.inventory_reservations
   WHERE reference=v_attempt.order_reference
     AND quantity>0
     AND upper(status)='EXPIRED'
     AND created_at<=v_attempt.created_at
     AND expires_at>v_attempt.created_at;
  IF v_reservation_count<>1 OR v_matching_reservation_count<>1
     OR EXISTS (
       SELECT 1 FROM public.inventory_reservations ir
        WHERE ir.reference=v_attempt.order_reference
          AND lower(coalesce(ir.status,'')) IN ('active','reserved','pending')
          AND ir.expires_at>now()
     ) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ORPHAN_RESERVATION_CONFLICT');
  END IF;

  IF EXISTS (SELECT 1 FROM public.orders o WHERE o.reference=v_attempt.order_reference)
     OR EXISTS (SELECT 1 FROM public.web_orders w
                 WHERE w.client_reference=v_attempt.order_reference
                    OR w.inventory_reference=v_attempt.order_reference)
     OR EXISTS (SELECT 1 FROM public.storefront_wompi_webhook_inbox i
                 WHERE i.attempt_reference=p_attempt_reference
                    OR i.wompi_reference=v_attempt.wompi_reference
                    OR i.order_reference=v_attempt.order_reference)
     OR EXISTS (SELECT 1 FROM public.storefront_wompi_checkout_locks l
                 WHERE l.customer_phone_hash=v_attempt.customer_phone_hash
                   AND l.reference<>v_attempt.order_reference
                   AND l.status IN ('pending','active','terminal_grace')
                   AND l.expires_at>now()) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ORPHAN_CONFLICTING_PAYMENT_EVIDENCE');
  END IF;

  UPDATE public.storefront_wompi_payment_attempts
     SET manual_disposition='NO_TRANSACTION_VERIFIED',
         manual_verified_at=now(),
         terminal_at=now(),
         updated_at=now()
   WHERE attempt_reference=p_attempt_reference
     AND status='INITIATED'
     AND transaction_id IS NULL
     AND manual_disposition IS NULL;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ORPHAN_ATTEMPT_UPDATE_CONFLICT');
  END IF;

  UPDATE public.storefront_wompi_checkout_requests
     SET state='no_transaction_verified',
         manual_verified_at=now(),
         updated_at=now()
   WHERE request_id=v_attempt.checkout_request_id
     AND state='published'
     AND attempt_reference=p_attempt_reference;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'WOMPI_ORPHAN_REQUEST_UPDATE_FAILED';
  END IF;

  UPDATE public.storefront_wompi_checkout_locks
     SET status='terminal_grace',
         expires_at=now(),
         terminal_at=now(),
         checkout_claimed_at=NULL,
         updated_at=now()
   WHERE reference=v_attempt.order_reference
     AND checkout_request_id=v_attempt.checkout_request_id
     AND transaction_id IS NULL
     AND reconciliation_required IS FALSE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'WOMPI_ORPHAN_LOCK_UPDATE_FAILED';
  END IF;

  INSERT INTO public.storefront_wompi_recovery_audit(
    request_id,order_reference,attempt_reference,admin_user_id,action,attestation_source
  ) VALUES (
    v_attempt.checkout_request_id,v_attempt.order_reference,p_attempt_reference,
    p_admin_user_id,'NO_TRANSACTION_VERIFIED','WOMPI_PRODUCTION_MERCHANT_DASHBOARD'
  ) ON CONFLICT (attempt_reference,action) WHERE attempt_reference IS NOT NULL DO NOTHING;

  RETURN jsonb_build_object(
    'success',true,'state','no_transaction_verified','idempotent',false,
    'retry_after',now()+interval '15 minutes',
    'order_preserved',true,'reservation_released',false,'payment_started',false
  );
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object(
    'success',false,'code','WOMPI_ORPHAN_ATTESTATION_ROLLED_BACK',
    'message','No se cambió el intento porque la atestación no pudo completarse.'
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.attest_storefront_wompi_orphan_no_transaction_once_v2(text,uuid,boolean)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.attest_storefront_wompi_orphan_no_transaction_once_v2(text,uuid,boolean)
  TO service_role;

COMMIT;
