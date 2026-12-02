-- Ignore expired active/grace locks when checking for another live Wompi checkout.
-- Pending locks remain blocking because they represent a provider transaction still in flight.
BEGIN;
CREATE OR REPLACE FUNCTION public.verify_storefront_wompi_no_transaction(
  p_attempt_reference text,p_admin_user_id uuid,p_confirmed boolean
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
DECLARE v_attempt public.storefront_wompi_payment_attempts%ROWTYPE; v_lock public.storefront_wompi_checkout_locks%ROWTYPE;
  v_order public.orders%ROWTYPE; v_request public.storefront_wompi_checkout_requests%ROWTYPE;
  v_order_reference text; v_phone_hash text; v_latest integer; v_safe_after timestamptz;
BEGIN
  IF coalesce(p_attempt_reference,'') !~ '^SW-[A-F0-9]{32}$' OR p_admin_user_id IS NULL OR p_confirmed IS DISTINCT FROM true THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_ATTESTATION_REQUIRED');
  END IF;
  SELECT a.order_reference,a.customer_phone_hash INTO v_order_reference,v_phone_hash
    FROM public.storefront_wompi_payment_attempts a WHERE a.attempt_reference=p_attempt_reference;
  IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'code','WOMPI_ATTEMPT_NOT_FOUND'); END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-reference:'||v_order_reference));
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-phone:'||v_phone_hash));
  SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l WHERE l.reference=v_order_reference FOR UPDATE;
  SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=v_order_reference FOR UPDATE;
  SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a WHERE a.attempt_reference=p_attempt_reference FOR UPDATE;
  IF NOT FOUND OR v_attempt.order_reference<>v_order_reference OR v_attempt.customer_phone_hash<>v_phone_hash
     OR v_attempt.environment<>'prod' OR v_attempt.currency<>'COP' OR v_attempt.status<>'INITIATED'
     OR v_attempt.transaction_id IS NOT NULL OR v_attempt.amount_in_cents<>round(v_order.total::numeric*100)::bigint
     OR lower(coalesce(v_order.payment_method,''))<>'wompi' OR upper(coalesce(v_order.payment_status,''))<>'PENDING'
     OR v_order.transaction_id IS NOT NULL OR coalesce(v_order.wompi_reconciliation_required,false)
     OR coalesce(v_order.coupon_reconciliation_required,false)
     OR v_lock.reference IS NULL OR v_lock.customer_phone_hash<>v_phone_hash
     OR v_lock.transaction_id IS NOT NULL OR v_lock.reconciliation_required
     OR v_lock.status NOT IN ('active','expired','terminal_grace','released') THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RECOVERY_STATE_CONFLICT');
  END IF;
  SELECT max(a.attempt_number) INTO v_latest FROM public.storefront_wompi_payment_attempts a WHERE a.order_reference=v_order_reference;
  IF v_latest IS DISTINCT FROM v_attempt.attempt_number THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ATTEMPT_NOT_CURRENT');
  END IF;
  IF v_attempt.manual_disposition='NO_TRANSACTION_VERIFIED'
     AND EXISTS (SELECT 1 FROM public.storefront_wompi_recovery_audit x
       WHERE x.attempt_reference=p_attempt_reference AND x.action='NO_TRANSACTION_VERIFIED') THEN
    RETURN jsonb_build_object('success',true,'idempotent',true,'state','no_transaction_verified',
      'retry_after',v_attempt.manual_verified_at+interval '15 minutes');
  END IF;
  IF v_attempt.manual_disposition IS NOT NULL OR v_attempt.created_at+interval '25 minutes'>now() THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RECOVERY_WAIT',
      'retry_after',v_attempt.created_at+interval '25 minutes');
  END IF;
  IF v_attempt.checkout_request_id IS NOT NULL THEN
    SELECT r.* INTO v_request FROM public.storefront_wompi_checkout_requests r
     WHERE r.request_id=v_attempt.checkout_request_id FOR UPDATE;
    IF NOT FOUND OR v_request.reference<>v_order_reference
       OR v_request.state NOT IN ('attempt_issued','published','manual_recovery_required') THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_STATE_CONFLICT');
    END IF;
    v_safe_after:=greatest(v_attempt.created_at+interval '25 minutes',coalesce(v_request.expires_at+interval '15 minutes',v_attempt.created_at+interval '25 minutes'));
    IF v_safe_after>now() THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RECOVERY_WAIT','retry_after',v_safe_after);
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.storefront_wompi_checkout_locks l
      WHERE l.customer_phone_hash=v_phone_hash AND l.reference<>v_order_reference
        AND (l.status='pending' OR (l.status IN ('active','terminal_grace') AND l.expires_at>now()))) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ACTIVE_OTHER_CART');
  END IF;
  UPDATE public.storefront_wompi_payment_attempts SET manual_disposition='NO_TRANSACTION_VERIFIED',
    manual_verified_at=now(),updated_at=now()
   WHERE attempt_reference=p_attempt_reference AND status='INITIATED' AND transaction_id IS NULL AND manual_disposition IS NULL;
  IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RECOVERY_STATE_CONFLICT'); END IF;
  UPDATE public.storefront_wompi_checkout_locks SET status='terminal_grace',expires_at=now(),terminal_at=now(),
    checkout_claimed_at=NULL,updated_at=now()
   WHERE reference=v_order_reference AND transaction_id IS NULL AND reconciliation_required=false;
  IF v_attempt.checkout_request_id IS NOT NULL THEN
    UPDATE public.storefront_wompi_checkout_requests SET state='no_transaction_verified',manual_verified_at=now(),updated_at=now()
     WHERE request_id=v_attempt.checkout_request_id;
  END IF;
  INSERT INTO public.storefront_wompi_recovery_audit(
    request_id,order_reference,attempt_reference,admin_user_id,action,attestation_source
  ) VALUES (v_attempt.checkout_request_id,v_order_reference,p_attempt_reference,p_admin_user_id,
    'NO_TRANSACTION_VERIFIED','WOMPI_PRODUCTION_MERCHANT_DASHBOARD')
  ON CONFLICT (attempt_reference,action) WHERE attempt_reference IS NOT NULL DO NOTHING;
  RETURN jsonb_build_object('success',true,'state','no_transaction_verified','idempotent',false,
    'retry_after',now()+interval '15 minutes','order_preserved',true,'reservation_released',false,'payment_started',false);
END;
$function$;
REVOKE ALL ON FUNCTION public.verify_storefront_wompi_no_transaction(text,uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.verify_storefront_wompi_no_transaction(text,uuid,boolean) TO service_role;
COMMIT;