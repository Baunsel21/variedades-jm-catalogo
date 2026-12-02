-- Sandbox: continue only the same published checkout, attempt and original 600-second reservation.
-- Existing business RPC bodies remain intact behind service-role-only wrappers.
BEGIN;

DO $environment_guard$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.storefront_wompi_payment_attempts
     WHERE environment IS DISTINCT FROM 'test'
  ) THEN
    RAISE EXCEPTION 'Sandbox-only Wompi resume migration refused: another environment has attempts.';
  END IF;
END;
$environment_guard$;

ALTER FUNCTION public.read_storefront_wompi_return_state(uuid,text,text,text)
  RENAME TO read_storefront_wompi_return_state_base;
ALTER FUNCTION public.read_storefront_wompi_return_state_base(uuid,text,text,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.read_storefront_wompi_return_state_base(uuid,text,text,text)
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
  v_safe boolean:=false;
  v_req_exp timestamptz;
  v_lock_exp timestamptz;
  v_res_exp timestamptz;
  v_res_start timestamptz;
  v_now timestamptz:=now();
BEGIN
  v_result:=public.read_storefront_wompi_return_state_base(
    p_request_id,p_reference,p_attempt_reference,p_customer_phone_hash
  );
  SELECT r.* INTO v_request
    FROM public.storefront_wompi_checkout_requests r
   WHERE r.request_id=p_request_id
     AND r.reference=p_reference
     AND r.attempt_reference=p_attempt_reference
     AND r.customer_phone_hash=lower(p_customer_phone_hash);

  IF FOUND AND coalesce((v_result->>'success')::boolean,false)
     AND v_result->>'reference'=p_reference
     AND v_result->>'checkoutRequestId'=p_request_id::text
     AND v_result->>'attemptReference'=p_attempt_reference THEN
    v_req_exp:=nullif(v_result->>'requestExpiresAt','')::timestamptz;
    v_lock_exp:=nullif(v_result->'lock'->>'expiresAt','')::timestamptz;
    v_res_exp:=nullif(v_result->'reservation'->>'expiresAt','')::timestamptz;
    v_res_start:=nullif(v_result->'reservation'->>'startedAt','')::timestamptz;

    v_safe:=v_request.state='published'
      AND v_request.cart_hash ~ '^[0-9a-f]{64}$'
      AND v_request.customer_phone_hash=lower(p_customer_phone_hash)
      AND v_result->>'requestState'='published'
      AND v_result->'attempt'->>'status'='INITIATED'
      AND v_result->'attempt'->>'environment'='test'
      AND v_result->'attempt'->>'currency'='COP'
      AND nullif(v_result->'attempt'->>'transactionId','') IS NULL
      AND v_result->'order'->>'paymentStatus'='PENDING'
      AND nullif(v_result->'order'->>'transactionId','') IS NULL
      AND nullif(v_result->'lock'->>'transactionId','') IS NULL
      AND v_result->'lock'->>'status'='ACTIVE'
      AND coalesce((v_result->'lock'->>'reconciliationRequired')::boolean,true)=false
      AND coalesce((v_result->'order'->>'wompiReconciliationRequired')::boolean,true)=false
      AND coalesce((v_result->'order'->>'couponReconciliationRequired')::boolean,true)=false
      AND nullif(v_result->'attempt'->>'manualDisposition','') IS NULL
      AND v_result->'reservation'->>'state'='ACTIVE'
      AND coalesce((v_result->'reservation'->>'matchesOrder')::boolean,false)=true
      AND v_req_exp>v_now AND v_lock_exp>v_now AND v_res_exp>v_now
      AND v_res_start IS NOT NULL AND v_res_exp IS NOT NULL
      AND abs(extract(epoch FROM (v_res_exp-v_res_start))-600)<=1
      AND abs(extract(epoch FROM (v_req_exp-v_res_exp)))<=1
      AND abs(extract(epoch FROM (v_lock_exp-v_res_exp)))<=1
      AND NOT EXISTS (
        SELECT 1
          FROM public.storefront_wompi_payment_attempts other
          LEFT JOIN public.orders other_order ON other_order.reference=other.order_reference
          LEFT JOIN public.storefront_wompi_checkout_locks other_lock ON other_lock.reference=other.order_reference
         WHERE other.attempt_reference<>p_attempt_reference
           AND other.environment='test'
           AND (
             other.checkout_request_id=p_request_id
             OR other.order_reference=p_reference
             OR (other.cart_hash=v_request.cart_hash
                 AND other.customer_phone_hash=v_request.customer_phone_hash)
           )
           AND (
             other.status IN ('INITIATED','PENDING','APPROVED','APPROVED_LATE')
             OR other.manual_disposition IS NOT NULL
             OR coalesce(other_order.wompi_reconciliation_required,false)
             OR coalesce(other_order.coupon_reconciliation_required,false)
             OR coalesce(other_lock.reconciliation_required,false)
           )
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.storefront_wompi_webhook_inbox i
         WHERE i.environment='test'
           AND (i.attempt_reference=p_attempt_reference
             OR i.checkout_request_id=p_request_id
             OR i.order_reference=p_reference)
           AND nullif(btrim(coalesce(i.transaction_id,'')),'') IS NOT NULL
      );
  END IF;

  RETURN coalesce(v_result,'{}'::jsonb)||jsonb_build_object('safeToResume',v_safe);
END;
$function$;

ALTER FUNCTION public.read_storefront_wompi_return_state(uuid,text,text,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.read_storefront_wompi_return_state(uuid,text,text,text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.read_storefront_wompi_return_state(uuid,text,text,text)
  TO service_role;

ALTER FUNCTION public.publish_storefront_wompi_checkout_request(uuid,text,text,bigint,timestamptz)
  RENAME TO publish_storefront_wompi_checkout_request_base;
ALTER FUNCTION public.publish_storefront_wompi_checkout_request_base(uuid,text,text,bigint,timestamptz) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.publish_storefront_wompi_checkout_request_base(uuid,text,text,bigint,timestamptz)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.publish_storefront_wompi_checkout_request(
  p_request_id uuid,p_snapshot_hash text,p_attempt_reference text,
  p_amount_in_cents bigint,p_expiration_time timestamptz
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
DECLARE
  v_request public.storefront_wompi_checkout_requests%ROWTYPE;
BEGIN
  SELECT r.* INTO v_request FROM public.storefront_wompi_checkout_requests r
   WHERE r.request_id=p_request_id FOR UPDATE;
  IF FOUND AND v_request.state='published' THEN
    IF v_request.snapshot_hash IS NOT DISTINCT FROM p_snapshot_hash
       AND v_request.attempt_reference IS NOT DISTINCT FROM p_attempt_reference
       AND v_request.amount_in_cents IS NOT DISTINCT FROM p_amount_in_cents
       AND v_request.expires_at IS NOT DISTINCT FROM p_expiration_time
       AND v_request.expires_at>now()
       AND coalesce((public.read_storefront_wompi_return_state(
         p_request_id,v_request.reference,p_attempt_reference,v_request.customer_phone_hash
       )->>'safeToResume')::boolean,false) THEN
      RETURN jsonb_build_object('success',true,'idempotent',true,'state','published',
        'reference',v_request.reference,'attempt_reference',p_attempt_reference,
        'expires_at',v_request.expires_at,'amount_in_cents',v_request.amount_in_cents);
    END IF;
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_ALREADY_PUBLISHED');
  END IF;
  RETURN public.publish_storefront_wompi_checkout_request_base(
    p_request_id,p_snapshot_hash,p_attempt_reference,p_amount_in_cents,p_expiration_time
  );
END;
$function$;

ALTER FUNCTION public.publish_storefront_wompi_checkout_request(uuid,text,text,bigint,timestamptz) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.publish_storefront_wompi_checkout_request(uuid,text,text,bigint,timestamptz)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.publish_storefront_wompi_checkout_request(uuid,text,text,bigint,timestamptz)
  TO service_role;

ALTER FUNCTION public.advance_storefront_wompi_checkout_request(uuid,text,text,jsonb)
  RENAME TO advance_storefront_wompi_checkout_request_base;
ALTER FUNCTION public.advance_storefront_wompi_checkout_request_base(uuid,text,text,jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.advance_storefront_wompi_checkout_request_base(uuid,text,text,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.advance_storefront_wompi_checkout_request(
  p_request_id uuid,p_snapshot_hash text,p_step text,p_args jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
DECLARE
  v_result jsonb;
  v_reference text;
  v_exp timestamptz;
BEGIN
  v_result:=public.advance_storefront_wompi_checkout_request_base(
    p_request_id,p_snapshot_hash,p_step,p_args
  );
  IF p_step='prepare' AND coalesce((v_result->>'success')::boolean,false) THEN
    v_exp:=nullif(v_result->>'expires_at','')::timestamptz;
    IF v_exp IS NULL OR v_exp<=now() OR v_exp>now()+interval '10 minutes'+interval '1 second' THEN
      RAISE EXCEPTION 'WOMPI_RESERVATION_EXPIRY_INVALID: prepare did not return a valid 600-second expiry.';
    END IF;
    SELECT r.reference INTO v_reference
      FROM public.storefront_wompi_checkout_requests r
     WHERE r.request_id=p_request_id AND r.snapshot_hash=p_snapshot_hash;
    IF NOT FOUND THEN RAISE EXCEPTION 'WOMPI_REQUEST_NOT_FOUND_AFTER_PREPARE'; END IF;
    UPDATE public.storefront_wompi_checkout_locks
       SET expires_at=v_exp,updated_at=now()
     WHERE reference=v_reference AND checkout_request_id=p_request_id
       AND status='active' AND transaction_id IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'WOMPI_RESERVATION_LOCK_SYNC_FAILED'; END IF;
  END IF;
  RETURN v_result;
END;
$function$;

ALTER FUNCTION public.advance_storefront_wompi_checkout_request(uuid,text,text,jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.advance_storefront_wompi_checkout_request(uuid,text,text,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.advance_storefront_wompi_checkout_request(uuid,text,text,jsonb)
  TO service_role;

ALTER FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text)
  RENAME TO start_storefront_wompi_checkout_request_base;
ALTER FUNCTION public.start_storefront_wompi_checkout_request_base(uuid,text,text,text,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.start_storefront_wompi_checkout_request_base(uuid,text,text,text,text)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.start_storefront_wompi_checkout_request(
  p_request_id uuid,p_reference text,p_snapshot_hash text,p_cart_hash text,p_customer_phone_hash text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
DECLARE
  v_request public.storefront_wompi_checkout_requests%ROWTYPE;
BEGIN
  SELECT r.* INTO v_request FROM public.storefront_wompi_checkout_requests r
   WHERE r.request_id=p_request_id FOR UPDATE;
  IF FOUND AND v_request.state='published' THEN
    IF v_request.reference IS DISTINCT FROM p_reference
       OR v_request.snapshot_hash IS DISTINCT FROM p_snapshot_hash
       OR v_request.cart_hash IS DISTINCT FROM p_cart_hash
       OR v_request.customer_phone_hash IS DISTINCT FROM p_customer_phone_hash THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_SNAPSHOT_MISMATCH');
    END IF;
    IF v_request.expires_at>now()
       AND coalesce((public.read_storefront_wompi_return_state(
         p_request_id,v_request.reference,v_request.attempt_reference,v_request.customer_phone_hash
       )->>'safeToResume')::boolean,false) THEN
      RETURN jsonb_build_object('success',true,'request_state','published','replay_ready',true,
        'reference',v_request.reference,'attempt_reference',v_request.attempt_reference,
        'amount_in_cents',v_request.amount_in_cents,'expires_at',v_request.expires_at,
        'order_created_by_request',v_request.order_created_by_request);
    END IF;
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_REPLAYABLE');
  END IF;
  RETURN public.start_storefront_wompi_checkout_request_base(
    p_request_id,p_reference,p_snapshot_hash,p_cart_hash,p_customer_phone_hash
  );
END;
$function$;

ALTER FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text)
  TO service_role;

COMMIT;
