-- Strictly authorize continuation of the exact published attempt only while its
-- original inventory/coupon reservation remains active for the original 600 seconds.
BEGIN;
-- Sandbox-only: never install the Sandbox continuation contract in Production.
DO $environment_guard$
BEGIN
  IF EXISTS (SELECT 1 FROM public.storefront_wompi_payment_attempts WHERE environment IS DISTINCT FROM 'test') THEN
    RAISE EXCEPTION 'Sandbox-only migration refused: non-Sandbox Wompi attempts exist.';
  END IF;
END;
$environment_guard$;

ALTER FUNCTION public.read_storefront_wompi_return_state(uuid,text,text,text)
  RENAME TO read_storefront_wompi_return_state_base;
ALTER FUNCTION public.read_storefront_wompi_return_state_base(uuid,text,text,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.read_storefront_wompi_return_state_base(uuid,text,text,text)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.read_storefront_wompi_return_state(
  p_request_id uuid,p_reference text,p_attempt_reference text,p_customer_phone_hash text
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
DECLARE
  v_result jsonb;
  v_safe boolean:=false;
  v_cart_hash text;
  v_phone_hash text;
  v_req_exp timestamptz;
  v_lock_exp timestamptz;
  v_res_exp timestamptz;
  v_res_start timestamptz;
  v_now timestamptz:=now();
BEGIN
  v_result:=public.read_storefront_wompi_return_state_base(
    p_request_id,p_reference,p_attempt_reference,p_customer_phone_hash
  );
  IF coalesce((v_result->>'success')::boolean,false)
     AND v_result->>'reference'=p_reference
     AND v_result->>'checkoutRequestId'=p_request_id::text
     AND v_result->>'attemptReference'=p_attempt_reference THEN
    SELECT r.cart_hash,r.customer_phone_hash
      INTO v_cart_hash,v_phone_hash
      FROM public.storefront_wompi_checkout_requests r
     WHERE r.request_id=p_request_id AND r.reference=p_reference
       AND r.attempt_reference=p_attempt_reference
       AND r.customer_phone_hash=lower(p_customer_phone_hash);

    v_req_exp:=nullif(v_result->>'requestExpiresAt','')::timestamptz;
    v_lock_exp:=nullif(v_result->'lock'->>'expiresAt','')::timestamptz;
    v_res_exp:=nullif(v_result->'reservation'->>'expiresAt','')::timestamptz;
    v_res_start:=nullif(v_result->'reservation'->>'startedAt','')::timestamptz;

    v_safe:=v_cart_hash ~ '^[0-9a-f]{64}$'
      AND v_phone_hash=lower(p_customer_phone_hash)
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
             OR (other.cart_hash=v_cart_hash AND other.customer_phone_hash=v_phone_hash)
           )
           AND (
             other.status IN ('INITIATED','PENDING','APPROVED','APPROVED_LATE')
             OR other.manual_disposition IS NOT NULL
             OR coalesce(other_order.wompi_reconciliation_required,false)
             OR coalesce(other_order.coupon_reconciliation_required,false)
             OR coalesce(other_lock.reconciliation_required,false)
           )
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


CREATE OR REPLACE FUNCTION public.publish_storefront_wompi_checkout_request(p_request_id uuid, p_snapshot_hash text, p_attempt_reference text, p_amount_in_cents bigint, p_expiration_time timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE v_req public.storefront_wompi_checkout_requests%ROWTYPE; v_attempt public.storefront_wompi_payment_attempts%ROWTYPE;
  v_order public.orders%ROWTYPE; v_lock public.storefront_wompi_checkout_locks%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-request:'||p_request_id::text));
  SELECT r.* INTO v_req FROM public.storefront_wompi_checkout_requests r WHERE r.request_id=p_request_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_FOUND'); END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-reference:'||v_req.reference));
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-phone:'||v_req.customer_phone_hash));
  SELECT r.* INTO v_req FROM public.storefront_wompi_checkout_requests r WHERE r.request_id=p_request_id FOR UPDATE;
  IF v_req.state='published' THEN
    IF v_req.snapshot_hash IS NOT DISTINCT FROM p_snapshot_hash
       AND v_req.attempt_reference IS NOT DISTINCT FROM p_attempt_reference
       AND v_req.amount_in_cents IS NOT DISTINCT FROM p_amount_in_cents
       AND v_req.expires_at IS NOT DISTINCT FROM p_expiration_time
       AND v_req.expires_at>now()
       AND coalesce((public.read_storefront_wompi_return_state(
         p_request_id,v_req.reference,p_attempt_reference,v_req.customer_phone_hash
       )->>'safeToResume')::boolean,false) THEN
      RETURN jsonb_build_object('success',true,'idempotent',true,'state','published',
        'reference',v_req.reference,'attempt_reference',p_attempt_reference,
        'expires_at',v_req.expires_at,'amount_in_cents',v_req.amount_in_cents);
    END IF;
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_ALREADY_PUBLISHED');
  END IF;
  IF v_req.snapshot_hash<>p_snapshot_hash OR v_req.attempt_reference IS DISTINCT FROM p_attempt_reference
     OR v_req.amount_in_cents IS DISTINCT FROM p_amount_in_cents OR v_req.expires_at IS DISTINCT FROM p_expiration_time
     OR v_req.expires_at<=now() OR v_req.state<>'attempt_issued' THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_PUBLISH_DENIED');
  END IF;
  SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l WHERE l.reference=v_req.reference FOR UPDATE;
  SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=v_req.reference FOR UPDATE;
  SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
   WHERE a.checkout_request_id=p_request_id AND a.attempt_reference=p_attempt_reference FOR UPDATE;
  IF NOT FOUND OR v_lock.reference IS NULL OR v_order.reference IS NULL OR v_attempt.status<>'INITIATED' OR v_attempt.transaction_id IS NOT NULL
     OR v_attempt.manual_disposition IS NOT NULL OR v_attempt.amount_in_cents<>p_amount_in_cents
     OR v_attempt.environment<>'test' OR v_attempt.currency<>'COP'
     OR v_lock.checkout_request_id<>p_request_id OR v_lock.status<>'active' OR v_lock.transaction_id IS NOT NULL
     OR v_lock.reconciliation_required OR upper(coalesce(v_order.payment_status,''))<>'PENDING'
     OR v_order.transaction_id IS NOT NULL OR v_order.wompi_reconciliation_required OR v_order.coupon_reconciliation_required
     OR NOT EXISTS (SELECT 1 FROM public.inventory_reservations ir WHERE ir.reference=v_req.reference
       AND lower(coalesce(ir.status,''))='active' AND ir.expires_at>now()) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_PUBLISH_DENIED');
  END IF;
  UPDATE public.storefront_wompi_checkout_requests SET state='published',published_at=coalesce(published_at,now()),updated_at=now()
   WHERE request_id=p_request_id;
  RETURN jsonb_build_object('success',true,'state','published','reference',v_req.reference,
    'attempt_reference',p_attempt_reference,'expires_at',v_req.expires_at,'amount_in_cents',v_req.amount_in_cents);
END;
$function$;

ALTER FUNCTION public.publish_storefront_wompi_checkout_request(uuid,text,text,bigint,timestamptz) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.publish_storefront_wompi_checkout_request(uuid,text,text,bigint,timestamptz)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.publish_storefront_wompi_checkout_request(uuid,text,text,bigint,timestamptz)
  TO service_role;

CREATE OR REPLACE FUNCTION public.advance_storefront_wompi_checkout_request(p_request_id uuid, p_snapshot_hash text, p_step text, p_args jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE v_req public.storefront_wompi_checkout_requests%ROWTYPE; v_result jsonb; v_success boolean:=false;
  v_attempt_reference text; v_new_state text; v_order public.orders%ROWTYPE;
  v_lock public.storefront_wompi_checkout_locks%ROWTYPE; v_attempt public.storefront_wompi_payment_attempts%ROWTYPE;
  v_latest integer; v_lock_found boolean; v_attempt_found boolean; v_reservation_window jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-request:'||p_request_id::text));
  SELECT r.* INTO v_req FROM public.storefront_wompi_checkout_requests r WHERE r.request_id=p_request_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_FOUND'); END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-reference:'||v_req.reference));
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-phone:'||v_req.customer_phone_hash));
  SELECT r.* INTO v_req FROM public.storefront_wompi_checkout_requests r WHERE r.request_id=p_request_id FOR UPDATE;
  IF v_req.snapshot_hash<>p_snapshot_hash THEN RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_SNAPSHOT_MISMATCH'); END IF;
  IF v_req.state IN ('cancelled','manual_recovery_required') THEN
    RETURN jsonb_build_object('success',false,'code',CASE WHEN v_req.state='cancelled' THEN 'WOMPI_REQUEST_CANCELLED' ELSE 'WOMPI_MANUAL_RECOVERY_REQUIRED' END);
  END IF;
  IF p_args IS NULL OR jsonb_typeof(p_args) IS DISTINCT FROM 'object' THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_STEP_INVALID');
  END IF;
  CASE p_step
    WHEN 'retry_lock' THEN
      IF v_req.state IN ('lock_active','prepared','claimed','order_created','attempt_issued','published') THEN
        RETURN jsonb_build_object('success',true,'idempotent',true,'request_state',v_req.state,'expires_at',v_req.expires_at);
      END IF;
      v_result:=public.prepare_storefront_wompi_retry_lock(v_req.reference,p_args->>'p_customer_phone',
        p_args->>'p_cart_hash',coalesce((p_args->>'p_minutes')::integer,10));
      v_success:=coalesce((v_result->>'success')::boolean,false);
      v_new_state:=CASE WHEN v_success THEN 'lock_active' ELSE v_req.state END;
    WHEN 'reserve_lock' THEN
      IF v_req.state IN ('lock_active','prepared','claimed','order_created','attempt_issued','published') THEN
        RETURN jsonb_build_object('success',true,'idempotent',true,'request_state',v_req.state,'expires_at',v_req.expires_at);
      END IF;
      v_result:=public.reserve_storefront_wompi_checkout_lock(v_req.reference,p_args->>'p_customer_phone',
        p_args->>'p_cart_hash',coalesce((p_args->>'p_minutes')::integer,10));
      v_success:=coalesce((v_result->>'success')::boolean,false);
      v_new_state:=CASE WHEN v_success THEN 'lock_active' ELSE v_req.state END;
    WHEN 'prepare' THEN
      IF v_req.state IN ('claimed','attempt_issued','published') THEN
        RETURN jsonb_build_object('success',true,'idempotent',true,'request_state',v_req.state,'expires_at',v_req.expires_at);
      END IF;
      v_result:=public.prepare_storefront_wompi_checkout(v_req.reference,p_args->'p_items',p_args->>'p_city',
        p_args->>'p_coupon_code',p_args->>'p_customer_email',p_args->>'p_customer_phone',p_args->'p_expected_quote');
      v_success:=coalesce((v_result->>'success')::boolean,false);
      v_new_state:=CASE WHEN v_success THEN 'prepared' ELSE v_req.state END;
    WHEN 'claim' THEN
      IF v_req.state IN ('claimed','order_created','attempt_issued','published') THEN
        RETURN jsonb_build_object('success',true,'idempotent',true,'request_state',v_req.state,'expires_at',v_req.expires_at);
      END IF;
      v_result:=public.claim_storefront_wompi_checkout(v_req.reference);
      v_success:=coalesce((v_result->>'success')::boolean,false);
      v_new_state:=CASE WHEN v_success THEN 'claimed' ELSE v_req.state END;
    WHEN 'create_order' THEN
      IF v_req.state IN ('order_created','attempt_issued','published') THEN
        RETURN jsonb_build_object('success',true,'idempotent',true,'request_state',v_req.state,'expires_at',v_req.expires_at);
      END IF;
      v_result:=public.create_storefront_wompi_pending_order(v_req.reference,p_args->>'p_customer_name',p_args->>'p_phone',
        p_args->>'p_city',p_args->>'p_address',p_args->>'p_neighborhood',p_args->'p_items',
        (p_args->>'p_subtotal')::bigint,(p_args->>'p_shipping')::bigint,(p_args->>'p_total')::bigint,
        nullif(p_args->>'p_coupon_id','')::uuid,nullif(p_args->>'p_coupon_code',''),(p_args->>'p_coupon_discount_total')::bigint);
      v_success:=coalesce((v_result->>'success')::boolean,false);
      v_new_state:=CASE WHEN v_success THEN 'order_created' ELSE v_req.state END;
    WHEN 'mark_existing_order' THEN
      IF v_req.state IN ('order_created','attempt_issued','published') THEN
        RETURN jsonb_build_object('success',true,'idempotent',true,'request_state',v_req.state,'expires_at',v_req.expires_at);
      END IF;
      SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=v_req.reference FOR UPDATE;
      IF FOUND AND lower(v_order.payment_method)='wompi' AND upper(v_order.payment_status)='PENDING'
         AND v_order.transaction_id IS NULL AND NOT coalesce(v_order.wompi_reconciliation_required,false)
         AND NOT coalesce(v_order.coupon_reconciliation_required,false) THEN
        v_result:=jsonb_build_object('success',true,'reference',v_req.reference);
        v_success:=true; v_new_state:='order_created';
      ELSIF FOUND AND coalesce((p_args->>'p_terminal_retry_verified')::boolean,false)
         AND lower(v_order.payment_method)='wompi' AND upper(v_order.payment_status) IN ('ERROR','DECLINED','VOIDED')
         AND v_order.transaction_id IS NOT NULL AND NOT coalesce(v_order.wompi_reconciliation_required,false)
         AND NOT coalesce(v_order.coupon_reconciliation_required,false) THEN
        SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l WHERE l.reference=v_req.reference FOR UPDATE;
        v_lock_found:=FOUND;
        SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
         WHERE a.order_reference=v_req.reference ORDER BY a.attempt_number DESC LIMIT 1 FOR UPDATE;
        v_attempt_found:=FOUND;
        SELECT max(a.attempt_number) INTO v_latest FROM public.storefront_wompi_payment_attempts a WHERE a.order_reference=v_req.reference;
        IF v_attempt_found THEN
          v_reservation_window:=public._storefront_wompi_original_reservation_window(v_req.reference,v_attempt.created_at);
        END IF;
        IF v_lock_found AND v_attempt_found AND v_lock.status='active' AND v_lock.transaction_id IS NULL AND NOT v_lock.reconciliation_required
           AND v_lock.customer_phone_hash=v_req.customer_phone_hash AND v_lock.cart_hash=v_req.cart_hash
           AND v_attempt.transaction_id=v_order.transaction_id AND v_attempt.status=upper(v_order.payment_status)
           AND v_attempt.environment='test' AND v_attempt.currency='COP'
           AND v_attempt.customer_phone_hash=v_req.customer_phone_hash AND v_attempt.cart_hash=v_req.cart_hash
           AND v_attempt.amount_in_cents=round(v_order.total::numeric*100)::bigint
           AND v_attempt.terminal_at IS NOT NULL
           AND v_lock.terminal_at IS NOT NULL
           AND greatest(v_attempt.terminal_at,v_lock.terminal_at)+interval '15 minutes'<=now()
           AND v_attempt.attempt_number=v_latest AND v_attempt.manual_disposition IS NULL
           AND NOT EXISTS (SELECT 1 FROM public.storefront_wompi_payment_attempts a WHERE a.order_reference=v_req.reference
             AND a.attempt_reference<>v_attempt.attempt_reference
             AND (a.status IN ('INITIATED','PENDING','APPROVED','APPROVED_LATE') OR a.manual_disposition IS NOT NULL)) THEN
          v_result:=jsonb_build_object('success',true,'reference',v_req.reference,'terminal_retry_verified',true);
          v_success:=true; v_new_state:='order_created';
        ELSE
          RETURN jsonb_build_object('success',false,'code','WOMPI_ATTEMPT_HISTORY_REQUIRED');
        END IF;
      ELSE
        RETURN jsonb_build_object('success',false,'code','WOMPI_ORDER_STATE_CONFLICT');
      END IF;
    WHEN 'begin_attempt' THEN
      IF v_req.state IN ('attempt_issued','published') THEN
        RETURN jsonb_build_object('success',true,'idempotent',true,'request_state',v_req.state,
          'attempt_reference',v_req.attempt_reference,'amount_in_cents',v_req.amount_in_cents,'expires_at',v_req.expires_at,
          'currency','COP','environment','test');
      END IF;
      IF v_req.state<>'order_created' THEN RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_STEP_ORDER_INVALID'); END IF;
      v_result:=public.begin_storefront_wompi_payment_attempt(v_req.reference,p_args->>'p_customer_name',p_args->>'p_customer_phone',
        p_args->>'p_city',p_args->>'p_address',p_args->>'p_neighborhood',p_args->'p_expected_quote',
        p_args->>'p_cart_hash',coalesce((p_args->>'p_is_new_order')::boolean,false));
      v_success:=coalesce((v_result->>'success')::boolean,false);
      v_attempt_reference:=v_result->>'attempt_reference';
      IF v_success THEN
        UPDATE public.storefront_wompi_payment_attempts SET checkout_request_id=p_request_id
         WHERE attempt_reference=v_attempt_reference AND order_reference=v_req.reference AND checkout_request_id IS NULL;
        IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_ATTEMPT_LINK_CONFLICT'); END IF;
        v_new_state:='attempt_issued';
      ELSE v_new_state:=v_req.state; END IF;
    ELSE
      RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_STEP_INVALID');
  END CASE;
  IF v_success THEN
    UPDATE public.storefront_wompi_checkout_locks
       SET checkout_request_id=p_request_id,
           expires_at=CASE WHEN p_step='prepare'
             THEN coalesce(nullif(v_result->>'expires_at','')::timestamptz,expires_at)
             ELSE expires_at END,
           updated_at=now()
     WHERE reference=v_req.reference AND status IN ('active','terminal_grace','released') AND transaction_id IS NULL;
    IF p_step='prepare' AND NOT FOUND THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_RESERVATION_LOCK_SYNC_FAILED');
    END IF;
    UPDATE public.storefront_wompi_checkout_requests SET state=v_new_state,
      order_created_by_request=CASE WHEN p_step='create_order' THEN true ELSE order_created_by_request END,
      expires_at=coalesce(nullif(p_args->>'p_expiration_time','')::timestamptz,nullif(v_result->>'expires_at','')::timestamptz,expires_at),
      amount_in_cents=coalesce(nullif(p_args->>'p_amount_in_cents','')::bigint,nullif(v_result->>'amount_in_cents','')::bigint,amount_in_cents),
      attempt_reference=coalesce(v_attempt_reference,attempt_reference),updated_at=now()
     WHERE request_id=p_request_id;
    RETURN v_result||jsonb_build_object('request_state',v_new_state);
  END IF;
  RETURN coalesce(v_result,jsonb_build_object('success',false,'code','WOMPI_REQUEST_STEP_FAILED'));
END;
$function$;

ALTER FUNCTION public.advance_storefront_wompi_checkout_request(uuid,text,text,jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.advance_storefront_wompi_checkout_request(uuid,text,text,jsonb)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.advance_storefront_wompi_checkout_request(uuid,text,text,jsonb)
  TO service_role;

CREATE OR REPLACE FUNCTION public.start_storefront_wompi_checkout_request(p_request_id uuid, p_reference text, p_snapshot_hash text, p_cart_hash text, p_customer_phone_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_req public.storefront_wompi_checkout_requests%ROWTYPE;
  v_attempt public.storefront_wompi_payment_attempts%ROWTYPE;
  v_lock public.storefront_wompi_checkout_locks%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_has_terminal_history boolean:=false;
  v_has_active_payment boolean:=false;
BEGIN
  IF p_request_id IS NULL
     OR coalesce(p_reference,'') !~ '^[A-Za-z0-9_-]{1,120}$'
     OR coalesce(p_snapshot_hash,'') !~ '^[0-9a-f]{64}$'
     OR coalesce(p_cart_hash,'') !~ '^[0-9a-f]{64}$'
     OR coalesce(p_customer_phone_hash,'') !~ '^[0-9a-f]{64}$' THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_INPUT_INVALID');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-request:'||p_request_id::text));
  IF EXISTS (SELECT 1 FROM public.storefront_wompi_checkout_cancel_tombstones t WHERE t.request_id=p_request_id) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_CANCELLED');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-reference:'||p_reference));
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-phone:'||p_customer_phone_hash));
  SELECT r.* INTO v_req FROM public.storefront_wompi_checkout_requests r
   WHERE r.request_id=p_request_id FOR UPDATE;
  IF FOUND THEN
    IF v_req.reference<>p_reference OR v_req.snapshot_hash<>p_snapshot_hash
       OR v_req.cart_hash<>p_cart_hash OR v_req.customer_phone_hash<>p_customer_phone_hash THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_SNAPSHOT_MISMATCH');
    END IF;
    IF v_req.state='cancelled' THEN RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_CANCELLED'); END IF;
    IF v_req.state='published' THEN
      SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=p_reference FOR UPDATE;
      SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l WHERE l.reference=p_reference FOR UPDATE;
      SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference ORDER BY a.attempt_number DESC LIMIT 1 FOR UPDATE;

      IF v_req.expires_at IS NULL OR v_req.expires_at<=now() THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_EXPIRED',
          'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
          'order_created_by_request',v_req.order_created_by_request);
      END IF;

      IF v_attempt.attempt_reference IS NOT NULL
         AND v_attempt.attempt_reference=v_req.attempt_reference
         AND v_attempt.status='INITIATED'
         AND v_attempt.transaction_id IS NULL
         AND v_attempt.manual_disposition IS NULL
         AND v_attempt.checkout_request_id=p_request_id
         AND lower(coalesce(v_attempt.environment,''))='test'
         AND upper(coalesce(v_attempt.currency,''))='COP'
         AND v_attempt.amount_in_cents=v_req.amount_in_cents
         AND v_order.reference IS NOT NULL
         AND upper(coalesce(v_order.payment_status,''))='PENDING'
         AND v_order.transaction_id IS NULL
         AND NOT coalesce(v_order.wompi_reconciliation_required,false)
         AND NOT coalesce(v_order.coupon_reconciliation_required,false)
         AND v_lock.reference IS NOT NULL
         AND v_lock.status='active'
         AND v_lock.checkout_request_id=p_request_id
         AND v_lock.transaction_id IS NULL
         AND NOT v_lock.reconciliation_required
         AND v_lock.expires_at>now()
         AND coalesce((public.read_storefront_wompi_return_state(
           p_request_id,v_req.reference,v_req.attempt_reference,v_req.customer_phone_hash
         )->>'safeToResume')::boolean,false)
         AND NOT EXISTS (
           SELECT 1 FROM public.storefront_wompi_payment_attempts a
            WHERE a.order_reference=p_reference
              AND a.attempt_reference<>v_attempt.attempt_reference
              AND (a.status IN ('PENDING','APPROVED','APPROVED_LATE')
                OR (a.status='INITIATED' AND a.manual_disposition IS NULL))
         ) THEN
        RETURN jsonb_build_object('success',true,'request_state','published','replay_ready',true,
          'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
          'amount_in_cents',v_req.amount_in_cents,'expires_at',v_req.expires_at,
          'order_created_by_request',v_req.order_created_by_request);
      END IF;

      SELECT count(*)>0 INTO v_has_active_payment
       FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference AND (a.status IN ('PENDING','APPROVED','APPROVED_LATE') OR (a.status='INITIATED' AND a.manual_disposition IS NULL));
      SELECT count(*)>0 AND bool_and(
          (a.status IN ('ERROR','DECLINED','VOIDED') AND a.transaction_id IS NOT NULL AND a.terminal_at IS NOT NULL AND a.terminal_at+interval '15 minutes'<=now())
          OR (a.status='EXPIRED_BEFORE_SUBMISSION' AND a.transaction_id IS NULL AND a.terminal_at IS NOT NULL AND a.terminal_at+interval '15 minutes'<=now())
          OR (a.status='INITIATED' AND a.transaction_id IS NULL AND a.manual_disposition='NO_TRANSACTION_VERIFIED' AND a.manual_verified_at IS NOT NULL AND a.manual_verified_at+interval '15 minutes'<=now())
        )
        INTO v_has_terminal_history
       FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference;
      IF v_order.reference IS NOT NULL
         AND upper(coalesce(v_order.payment_status,'')) IN ('ERROR','DECLINED','VOIDED')
         AND v_order.transaction_id IS NOT NULL
         AND NOT coalesce(v_order.wompi_reconciliation_required,false)
         AND NOT coalesce(v_order.coupon_reconciliation_required,false)
         AND v_lock.reference IS NOT NULL
         AND v_lock.status IN ('terminal_grace','released','expired')
         AND v_lock.transaction_id IS NOT NULL
         AND NOT v_lock.reconciliation_required
         AND v_attempt.attempt_reference IS NOT NULL
         AND v_attempt.status IN ('ERROR','DECLINED','VOIDED')
         AND v_attempt.transaction_id=v_order.transaction_id
         AND NOT v_has_active_payment
         AND v_has_terminal_history THEN
        UPDATE public.storefront_wompi_checkout_requests
           SET state='started',attempt_reference=NULL,amount_in_cents=NULL,expires_at=NULL,
               published_at=NULL,updated_at=now()
         WHERE request_id=p_request_id
         RETURNING * INTO v_req;
        RETURN jsonb_build_object('success',true,'request_state','started','replay_ready',false,
          'reference',v_req.reference,'order_created_by_request',v_req.order_created_by_request,
          'terminal_retry_reopened',true);
      END IF;
      RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_REPLAYABLE');
    END IF;
    IF v_req.state='manual_recovery_required' THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RECOVERY_REQUIRED');
    END IF;
    IF v_req.state='no_transaction_verified' THEN
      IF v_req.manual_verified_at IS NULL OR v_req.manual_verified_at+interval '15 minutes'>now() THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RETRY_GRACE',
          'retry_after',v_req.manual_verified_at+interval '15 minutes');
      END IF;
      UPDATE public.storefront_wompi_checkout_requests SET state='started',updated_at=now()
       WHERE request_id=p_request_id RETURNING * INTO v_req;
    END IF;
    IF v_req.state='attempt_issued' THEN
      SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
       WHERE a.checkout_request_id=p_request_id AND a.attempt_reference=v_req.attempt_reference;
      SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l WHERE l.reference=p_reference;
      SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=p_reference;
      IF NOT FOUND OR v_attempt.attempt_reference IS NULL OR v_lock.reference IS NULL OR v_order.reference IS NULL OR v_attempt.status<>'INITIATED'
         OR v_attempt.transaction_id IS NOT NULL OR v_attempt.manual_disposition IS NOT NULL
         OR v_attempt.environment<>'test' OR v_attempt.currency<>'COP'
         OR v_attempt.amount_in_cents<>v_req.amount_in_cents
         OR v_req.expires_at IS NULL OR v_req.expires_at<=now()
         OR v_lock.status<>'active' OR v_lock.checkout_request_id<>p_request_id
         OR v_lock.transaction_id IS NOT NULL OR v_lock.reconciliation_required
         OR upper(coalesce(v_order.payment_status,''))<>'PENDING' OR v_order.transaction_id IS NOT NULL
         OR v_order.wompi_reconciliation_required OR v_order.coupon_reconciliation_required THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_REPLAYABLE');
      END IF;
    END IF;
    RETURN jsonb_build_object('success',true,'request_state',v_req.state,'replay_ready',false,
      'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
      'amount_in_cents',v_req.amount_in_cents,'expires_at',v_req.expires_at,
      'order_created_by_request',v_req.order_created_by_request);
  END IF;
  BEGIN
    INSERT INTO public.storefront_wompi_checkout_requests(
      request_id,reference,snapshot_hash,cart_hash,customer_phone_hash,state
    ) VALUES (p_request_id,p_reference,p_snapshot_hash,p_cart_hash,p_customer_phone_hash,'started')
    RETURNING * INTO v_req;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_ALREADY_ACTIVE');
  END;
  RETURN jsonb_build_object('success',true,'request_state','started','replay_ready',false,
    'reference',p_reference,'order_created_by_request',false);
END;
$function$;

ALTER FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text)
  TO service_role;

COMMIT;

     OR coalesce(p_snapshot_hash,'') !~ '^[0-9a-f]{64}
     OR coalesce(p_cart_hash,'') !~ '^[0-9a-f]{64}
     OR coalesce(p_customer_phone_hash,'') !~ '^[0-9a-f]{64} THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_INPUT_INVALID');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-request:'||p_request_id::text));
  IF EXISTS (SELECT 1 FROM public.storefront_wompi_checkout_cancel_tombstones t WHERE t.request_id=p_request_id) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_CANCELLED');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-reference:'||p_reference));
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-phone:'||p_customer_phone_hash));
  SELECT r.* INTO v_req FROM public.storefront_wompi_checkout_requests r
   WHERE r.request_id=p_request_id FOR UPDATE;
  IF FOUND THEN
    IF v_req.reference<>p_reference OR v_req.snapshot_hash<>p_snapshot_hash
       OR v_req.cart_hash<>p_cart_hash OR v_req.customer_phone_hash<>p_customer_phone_hash THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_SNAPSHOT_MISMATCH');
    END IF;
    IF v_req.state='cancelled' THEN RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_CANCELLED'); END IF;
    IF v_req.state='published' THEN
      SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=p_reference FOR UPDATE;
      SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l WHERE l.reference=p_reference FOR UPDATE;
      SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference ORDER BY a.attempt_number DESC LIMIT 1 FOR UPDATE;

      IF v_req.expires_at IS NULL OR v_req.expires_at<=now() THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_EXPIRED',
          'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
          'order_created_by_request',v_req.order_created_by_request);
      END IF;

      IF v_attempt.attempt_reference IS NOT NULL
         AND v_attempt.attempt_reference=v_req.attempt_reference
         AND v_attempt.status='INITIATED'
         AND v_attempt.transaction_id IS NULL
         AND v_attempt.manual_disposition IS NULL
         AND v_attempt.checkout_request_id=p_request_id
         AND lower(coalesce(v_attempt.environment,''))='test'
         AND upper(coalesce(v_attempt.currency,''))='COP'
         AND v_attempt.amount_in_cents=v_req.amount_in_cents
         AND v_order.reference IS NOT NULL
         AND upper(coalesce(v_order.payment_status,''))='PENDING'
         AND v_order.transaction_id IS NULL
         AND NOT coalesce(v_order.wompi_reconciliation_required,false)
         AND NOT coalesce(v_order.coupon_reconciliation_required,false)
         AND v_lock.reference IS NOT NULL
         AND v_lock.status='active'
         AND v_lock.checkout_request_id=p_request_id
         AND v_lock.transaction_id IS NULL
         AND NOT v_lock.reconciliation_required
         AND v_lock.expires_at>now()
         AND coalesce((public.read_storefront_wompi_return_state(
           p_request_id,v_req.reference,v_req.attempt_reference,v_req.customer_phone_hash
         )->>'safeToResume')::boolean,false)
         AND NOT EXISTS (
           SELECT 1 FROM public.storefront_wompi_payment_attempts a
            WHERE a.order_reference=p_reference
              AND a.attempt_reference<>v_attempt.attempt_reference
              AND (a.status IN ('PENDING','APPROVED','APPROVED_LATE')
                OR (a.status='INITIATED' AND a.manual_disposition IS NULL))
         ) THEN
        RETURN jsonb_build_object('success',true,'request_state','published','replay_ready',true,
          'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
          'amount_in_cents',v_req.amount_in_cents,'expires_at',v_req.expires_at,
          'order_created_by_request',v_req.order_created_by_request);
      END IF;

      SELECT count(*)>0 INTO v_has_active_payment
       FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference AND (a.status IN ('PENDING','APPROVED','APPROVED_LATE') OR (a.status='INITIATED' AND a.manual_disposition IS NULL));
      SELECT count(*)>0 AND bool_and(
          (a.status IN ('ERROR','DECLINED','VOIDED') AND a.transaction_id IS NOT NULL AND a.terminal_at IS NOT NULL AND a.terminal_at+interval '15 minutes'<=now())
          OR (a.status='EXPIRED_BEFORE_SUBMISSION' AND a.transaction_id IS NULL AND a.terminal_at IS NOT NULL AND a.terminal_at+interval '15 minutes'<=now())
          OR (a.status='INITIATED' AND a.transaction_id IS NULL AND a.manual_disposition='NO_TRANSACTION_VERIFIED' AND a.manual_verified_at IS NOT NULL AND a.manual_verified_at+interval '15 minutes'<=now())
        )
        INTO v_has_terminal_history
       FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference;
      IF v_order.reference IS NOT NULL
         AND upper(coalesce(v_order.payment_status,'')) IN ('ERROR','DECLINED','VOIDED')
         AND v_order.transaction_id IS NOT NULL
         AND NOT coalesce(v_order.wompi_reconciliation_required,false)
         AND NOT coalesce(v_order.coupon_reconciliation_required,false)
         AND v_lock.reference IS NOT NULL
         AND v_lock.status IN ('terminal_grace','released','expired')
         AND v_lock.transaction_id IS NOT NULL
         AND NOT v_lock.reconciliation_required
         AND v_attempt.attempt_reference IS NOT NULL
         AND v_attempt.status IN ('ERROR','DECLINED','VOIDED')
         AND v_attempt.transaction_id=v_order.transaction_id
         AND NOT v_has_active_payment
         AND v_has_terminal_history THEN
        UPDATE public.storefront_wompi_checkout_requests
           SET state='started',attempt_reference=NULL,amount_in_cents=NULL,expires_at=NULL,
               published_at=NULL,updated_at=now()
         WHERE request_id=p_request_id
         RETURNING * INTO v_req;
        RETURN jsonb_build_object('success',true,'request_state','started','replay_ready',false,
          'reference',v_req.reference,'order_created_by_request',v_req.order_created_by_request,
          'terminal_retry_reopened',true);
      END IF;
      RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_REPLAYABLE');
    END IF;
    IF v_req.state='manual_recovery_required' THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RECOVERY_REQUIRED');
    END IF;
    IF v_req.state='no_transaction_verified' THEN
      IF v_req.manual_verified_at IS NULL OR v_req.manual_verified_at+interval '15 minutes'>now() THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RETRY_GRACE',
          'retry_after',v_req.manual_verified_at+interval '15 minutes');
      END IF;
      UPDATE public.storefront_wompi_checkout_requests SET state='started',updated_at=now()
       WHERE request_id=p_request_id RETURNING * INTO v_req;
    END IF;
    IF v_req.state='attempt_issued' THEN
      SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
       WHERE a.checkout_request_id=p_request_id AND a.attempt_reference=v_req.attempt_reference;
      SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l WHERE l.reference=p_reference;
      SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=p_reference;
      IF NOT FOUND OR v_attempt.attempt_reference IS NULL OR v_lock.reference IS NULL OR v_order.reference IS NULL OR v_attempt.status<>'INITIATED'
         OR v_attempt.transaction_id IS NOT NULL OR v_attempt.manual_disposition IS NOT NULL
         OR v_attempt.environment<>'test' OR v_attempt.currency<>'COP'
         OR v_attempt.amount_in_cents<>v_req.amount_in_cents
         OR v_req.expires_at IS NULL OR v_req.expires_at<=now()
         OR v_lock.status<>'active' OR v_lock.checkout_request_id<>p_request_id
         OR v_lock.transaction_id IS NOT NULL OR v_lock.reconciliation_required
         OR upper(coalesce(v_order.payment_status,''))<>'PENDING' OR v_order.transaction_id IS NOT NULL
         OR v_order.wompi_reconciliation_required OR v_order.coupon_reconciliation_required THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_REPLAYABLE');
      END IF;
    END IF;
    RETURN jsonb_build_object('success',true,'request_state',v_req.state,'replay_ready',false,
      'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
      'amount_in_cents',v_req.amount_in_cents,'expires_at',v_req.expires_at,
      'order_created_by_request',v_req.order_created_by_request);
  END IF;
  BEGIN
    INSERT INTO public.storefront_wompi_checkout_requests(
      request_id,reference,snapshot_hash,cart_hash,customer_phone_hash,state
    ) VALUES (p_request_id,p_reference,p_snapshot_hash,p_cart_hash,p_customer_phone_hash,'started')
    RETURNING * INTO v_req;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_ALREADY_ACTIVE');
  END;
  RETURN jsonb_build_object('success',true,'request_state','started','replay_ready',false,
    'reference',p_reference,'order_created_by_request',false);
END;
$function$;

ALTER FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text)
  TO service_role;

COMMIT;

     OR coalesce(p_cart_hash,'') !~ '^[0-9a-f]{64}
     OR coalesce(p_customer_phone_hash,'') !~ '^[0-9a-f]{64} THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_INPUT_INVALID');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-request:'||p_request_id::text));
  IF EXISTS (SELECT 1 FROM public.storefront_wompi_checkout_cancel_tombstones t WHERE t.request_id=p_request_id) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_CANCELLED');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-reference:'||p_reference));
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-phone:'||p_customer_phone_hash));
  SELECT r.* INTO v_req FROM public.storefront_wompi_checkout_requests r
   WHERE r.request_id=p_request_id FOR UPDATE;
  IF FOUND THEN
    IF v_req.reference<>p_reference OR v_req.snapshot_hash<>p_snapshot_hash
       OR v_req.cart_hash<>p_cart_hash OR v_req.customer_phone_hash<>p_customer_phone_hash THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_SNAPSHOT_MISMATCH');
    END IF;
    IF v_req.state='cancelled' THEN RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_CANCELLED'); END IF;
    IF v_req.state='published' THEN
      SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=p_reference FOR UPDATE;
      SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l WHERE l.reference=p_reference FOR UPDATE;
      SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference ORDER BY a.attempt_number DESC LIMIT 1 FOR UPDATE;

      IF v_req.expires_at IS NULL OR v_req.expires_at<=now() THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_EXPIRED',
          'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
          'order_created_by_request',v_req.order_created_by_request);
      END IF;

      IF v_attempt.attempt_reference IS NOT NULL
         AND v_attempt.attempt_reference=v_req.attempt_reference
         AND v_attempt.status='INITIATED'
         AND v_attempt.transaction_id IS NULL
         AND v_attempt.manual_disposition IS NULL
         AND v_attempt.checkout_request_id=p_request_id
         AND lower(coalesce(v_attempt.environment,''))='test'
         AND upper(coalesce(v_attempt.currency,''))='COP'
         AND v_attempt.amount_in_cents=v_req.amount_in_cents
         AND v_order.reference IS NOT NULL
         AND upper(coalesce(v_order.payment_status,''))='PENDING'
         AND v_order.transaction_id IS NULL
         AND NOT coalesce(v_order.wompi_reconciliation_required,false)
         AND NOT coalesce(v_order.coupon_reconciliation_required,false)
         AND v_lock.reference IS NOT NULL
         AND v_lock.status='active'
         AND v_lock.checkout_request_id=p_request_id
         AND v_lock.transaction_id IS NULL
         AND NOT v_lock.reconciliation_required
         AND v_lock.expires_at>now()
         AND coalesce((public.read_storefront_wompi_return_state(
           p_request_id,v_req.reference,v_req.attempt_reference,v_req.customer_phone_hash
         )->>'safeToResume')::boolean,false)
         AND NOT EXISTS (
           SELECT 1 FROM public.storefront_wompi_payment_attempts a
            WHERE a.order_reference=p_reference
              AND a.attempt_reference<>v_attempt.attempt_reference
              AND (a.status IN ('PENDING','APPROVED','APPROVED_LATE')
                OR (a.status='INITIATED' AND a.manual_disposition IS NULL))
         ) THEN
        RETURN jsonb_build_object('success',true,'request_state','published','replay_ready',true,
          'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
          'amount_in_cents',v_req.amount_in_cents,'expires_at',v_req.expires_at,
          'order_created_by_request',v_req.order_created_by_request);
      END IF;

      SELECT count(*)>0 INTO v_has_active_payment
       FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference AND (a.status IN ('PENDING','APPROVED','APPROVED_LATE') OR (a.status='INITIATED' AND a.manual_disposition IS NULL));
      SELECT count(*)>0 AND bool_and(
          (a.status IN ('ERROR','DECLINED','VOIDED') AND a.transaction_id IS NOT NULL AND a.terminal_at IS NOT NULL AND a.terminal_at+interval '15 minutes'<=now())
          OR (a.status='EXPIRED_BEFORE_SUBMISSION' AND a.transaction_id IS NULL AND a.terminal_at IS NOT NULL AND a.terminal_at+interval '15 minutes'<=now())
          OR (a.status='INITIATED' AND a.transaction_id IS NULL AND a.manual_disposition='NO_TRANSACTION_VERIFIED' AND a.manual_verified_at IS NOT NULL AND a.manual_verified_at+interval '15 minutes'<=now())
        )
        INTO v_has_terminal_history
       FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference;
      IF v_order.reference IS NOT NULL
         AND upper(coalesce(v_order.payment_status,'')) IN ('ERROR','DECLINED','VOIDED')
         AND v_order.transaction_id IS NOT NULL
         AND NOT coalesce(v_order.wompi_reconciliation_required,false)
         AND NOT coalesce(v_order.coupon_reconciliation_required,false)
         AND v_lock.reference IS NOT NULL
         AND v_lock.status IN ('terminal_grace','released','expired')
         AND v_lock.transaction_id IS NOT NULL
         AND NOT v_lock.reconciliation_required
         AND v_attempt.attempt_reference IS NOT NULL
         AND v_attempt.status IN ('ERROR','DECLINED','VOIDED')
         AND v_attempt.transaction_id=v_order.transaction_id
         AND NOT v_has_active_payment
         AND v_has_terminal_history THEN
        UPDATE public.storefront_wompi_checkout_requests
           SET state='started',attempt_reference=NULL,amount_in_cents=NULL,expires_at=NULL,
               published_at=NULL,updated_at=now()
         WHERE request_id=p_request_id
         RETURNING * INTO v_req;
        RETURN jsonb_build_object('success',true,'request_state','started','replay_ready',false,
          'reference',v_req.reference,'order_created_by_request',v_req.order_created_by_request,
          'terminal_retry_reopened',true);
      END IF;
      RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_REPLAYABLE');
    END IF;
    IF v_req.state='manual_recovery_required' THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RECOVERY_REQUIRED');
    END IF;
    IF v_req.state='no_transaction_verified' THEN
      IF v_req.manual_verified_at IS NULL OR v_req.manual_verified_at+interval '15 minutes'>now() THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RETRY_GRACE',
          'retry_after',v_req.manual_verified_at+interval '15 minutes');
      END IF;
      UPDATE public.storefront_wompi_checkout_requests SET state='started',updated_at=now()
       WHERE request_id=p_request_id RETURNING * INTO v_req;
    END IF;
    IF v_req.state='attempt_issued' THEN
      SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
       WHERE a.checkout_request_id=p_request_id AND a.attempt_reference=v_req.attempt_reference;
      SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l WHERE l.reference=p_reference;
      SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=p_reference;
      IF NOT FOUND OR v_attempt.attempt_reference IS NULL OR v_lock.reference IS NULL OR v_order.reference IS NULL OR v_attempt.status<>'INITIATED'
         OR v_attempt.transaction_id IS NOT NULL OR v_attempt.manual_disposition IS NOT NULL
         OR v_attempt.environment<>'test' OR v_attempt.currency<>'COP'
         OR v_attempt.amount_in_cents<>v_req.amount_in_cents
         OR v_req.expires_at IS NULL OR v_req.expires_at<=now()
         OR v_lock.status<>'active' OR v_lock.checkout_request_id<>p_request_id
         OR v_lock.transaction_id IS NOT NULL OR v_lock.reconciliation_required
         OR upper(coalesce(v_order.payment_status,''))<>'PENDING' OR v_order.transaction_id IS NOT NULL
         OR v_order.wompi_reconciliation_required OR v_order.coupon_reconciliation_required THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_REPLAYABLE');
      END IF;
    END IF;
    RETURN jsonb_build_object('success',true,'request_state',v_req.state,'replay_ready',false,
      'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
      'amount_in_cents',v_req.amount_in_cents,'expires_at',v_req.expires_at,
      'order_created_by_request',v_req.order_created_by_request);
  END IF;
  BEGIN
    INSERT INTO public.storefront_wompi_checkout_requests(
      request_id,reference,snapshot_hash,cart_hash,customer_phone_hash,state
    ) VALUES (p_request_id,p_reference,p_snapshot_hash,p_cart_hash,p_customer_phone_hash,'started')
    RETURNING * INTO v_req;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_ALREADY_ACTIVE');
  END;
  RETURN jsonb_build_object('success',true,'request_state','started','replay_ready',false,
    'reference',p_reference,'order_created_by_request',false);
END;
$function$;

ALTER FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text)
  TO service_role;

COMMIT;

     OR coalesce(p_snapshot_hash,'') !~ '^[0-9a-f]{64}
     OR coalesce(p_cart_hash,'') !~ '^[0-9a-f]{64}
     OR coalesce(p_customer_phone_hash,'') !~ '^[0-9a-f]{64} THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_INPUT_INVALID');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-request:'||p_request_id::text));
  IF EXISTS (SELECT 1 FROM public.storefront_wompi_checkout_cancel_tombstones t WHERE t.request_id=p_request_id) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_CANCELLED');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-reference:'||p_reference));
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-phone:'||p_customer_phone_hash));
  SELECT r.* INTO v_req FROM public.storefront_wompi_checkout_requests r
   WHERE r.request_id=p_request_id FOR UPDATE;
  IF FOUND THEN
    IF v_req.reference<>p_reference OR v_req.snapshot_hash<>p_snapshot_hash
       OR v_req.cart_hash<>p_cart_hash OR v_req.customer_phone_hash<>p_customer_phone_hash THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_SNAPSHOT_MISMATCH');
    END IF;
    IF v_req.state='cancelled' THEN RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_CANCELLED'); END IF;
    IF v_req.state='published' THEN
      SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=p_reference FOR UPDATE;
      SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l WHERE l.reference=p_reference FOR UPDATE;
      SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference ORDER BY a.attempt_number DESC LIMIT 1 FOR UPDATE;

      IF v_req.expires_at IS NULL OR v_req.expires_at<=now() THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_EXPIRED',
          'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
          'order_created_by_request',v_req.order_created_by_request);
      END IF;

      IF v_attempt.attempt_reference IS NOT NULL
         AND v_attempt.attempt_reference=v_req.attempt_reference
         AND v_attempt.status='INITIATED'
         AND v_attempt.transaction_id IS NULL
         AND v_attempt.manual_disposition IS NULL
         AND v_attempt.checkout_request_id=p_request_id
         AND lower(coalesce(v_attempt.environment,''))='test'
         AND upper(coalesce(v_attempt.currency,''))='COP'
         AND v_attempt.amount_in_cents=v_req.amount_in_cents
         AND v_order.reference IS NOT NULL
         AND upper(coalesce(v_order.payment_status,''))='PENDING'
         AND v_order.transaction_id IS NULL
         AND NOT coalesce(v_order.wompi_reconciliation_required,false)
         AND NOT coalesce(v_order.coupon_reconciliation_required,false)
         AND v_lock.reference IS NOT NULL
         AND v_lock.status='active'
         AND v_lock.checkout_request_id=p_request_id
         AND v_lock.transaction_id IS NULL
         AND NOT v_lock.reconciliation_required
         AND v_lock.expires_at>now()
         AND coalesce((public.read_storefront_wompi_return_state(
           p_request_id,v_req.reference,v_req.attempt_reference,v_req.customer_phone_hash
         )->>'safeToResume')::boolean,false)
         AND NOT EXISTS (
           SELECT 1 FROM public.storefront_wompi_payment_attempts a
            WHERE a.order_reference=p_reference
              AND a.attempt_reference<>v_attempt.attempt_reference
              AND (a.status IN ('PENDING','APPROVED','APPROVED_LATE')
                OR (a.status='INITIATED' AND a.manual_disposition IS NULL))
         ) THEN
        RETURN jsonb_build_object('success',true,'request_state','published','replay_ready',true,
          'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
          'amount_in_cents',v_req.amount_in_cents,'expires_at',v_req.expires_at,
          'order_created_by_request',v_req.order_created_by_request);
      END IF;

      SELECT count(*)>0 INTO v_has_active_payment
       FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference AND (a.status IN ('PENDING','APPROVED','APPROVED_LATE') OR (a.status='INITIATED' AND a.manual_disposition IS NULL));
      SELECT count(*)>0 AND bool_and(
          (a.status IN ('ERROR','DECLINED','VOIDED') AND a.transaction_id IS NOT NULL AND a.terminal_at IS NOT NULL AND a.terminal_at+interval '15 minutes'<=now())
          OR (a.status='EXPIRED_BEFORE_SUBMISSION' AND a.transaction_id IS NULL AND a.terminal_at IS NOT NULL AND a.terminal_at+interval '15 minutes'<=now())
          OR (a.status='INITIATED' AND a.transaction_id IS NULL AND a.manual_disposition='NO_TRANSACTION_VERIFIED' AND a.manual_verified_at IS NOT NULL AND a.manual_verified_at+interval '15 minutes'<=now())
        )
        INTO v_has_terminal_history
       FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference;
      IF v_order.reference IS NOT NULL
         AND upper(coalesce(v_order.payment_status,'')) IN ('ERROR','DECLINED','VOIDED')
         AND v_order.transaction_id IS NOT NULL
         AND NOT coalesce(v_order.wompi_reconciliation_required,false)
         AND NOT coalesce(v_order.coupon_reconciliation_required,false)
         AND v_lock.reference IS NOT NULL
         AND v_lock.status IN ('terminal_grace','released','expired')
         AND v_lock.transaction_id IS NOT NULL
         AND NOT v_lock.reconciliation_required
         AND v_attempt.attempt_reference IS NOT NULL
         AND v_attempt.status IN ('ERROR','DECLINED','VOIDED')
         AND v_attempt.transaction_id=v_order.transaction_id
         AND NOT v_has_active_payment
         AND v_has_terminal_history THEN
        UPDATE public.storefront_wompi_checkout_requests
           SET state='started',attempt_reference=NULL,amount_in_cents=NULL,expires_at=NULL,
               published_at=NULL,updated_at=now()
         WHERE request_id=p_request_id
         RETURNING * INTO v_req;
        RETURN jsonb_build_object('success',true,'request_state','started','replay_ready',false,
          'reference',v_req.reference,'order_created_by_request',v_req.order_created_by_request,
          'terminal_retry_reopened',true);
      END IF;
      RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_REPLAYABLE');
    END IF;
    IF v_req.state='manual_recovery_required' THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RECOVERY_REQUIRED');
    END IF;
    IF v_req.state='no_transaction_verified' THEN
      IF v_req.manual_verified_at IS NULL OR v_req.manual_verified_at+interval '15 minutes'>now() THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RETRY_GRACE',
          'retry_after',v_req.manual_verified_at+interval '15 minutes');
      END IF;
      UPDATE public.storefront_wompi_checkout_requests SET state='started',updated_at=now()
       WHERE request_id=p_request_id RETURNING * INTO v_req;
    END IF;
    IF v_req.state='attempt_issued' THEN
      SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
       WHERE a.checkout_request_id=p_request_id AND a.attempt_reference=v_req.attempt_reference;
      SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l WHERE l.reference=p_reference;
      SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=p_reference;
      IF NOT FOUND OR v_attempt.attempt_reference IS NULL OR v_lock.reference IS NULL OR v_order.reference IS NULL OR v_attempt.status<>'INITIATED'
         OR v_attempt.transaction_id IS NOT NULL OR v_attempt.manual_disposition IS NOT NULL
         OR v_attempt.environment<>'test' OR v_attempt.currency<>'COP'
         OR v_attempt.amount_in_cents<>v_req.amount_in_cents
         OR v_req.expires_at IS NULL OR v_req.expires_at<=now()
         OR v_lock.status<>'active' OR v_lock.checkout_request_id<>p_request_id
         OR v_lock.transaction_id IS NOT NULL OR v_lock.reconciliation_required
         OR upper(coalesce(v_order.payment_status,''))<>'PENDING' OR v_order.transaction_id IS NOT NULL
         OR v_order.wompi_reconciliation_required OR v_order.coupon_reconciliation_required THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_REPLAYABLE');
      END IF;
    END IF;
    RETURN jsonb_build_object('success',true,'request_state',v_req.state,'replay_ready',false,
      'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
      'amount_in_cents',v_req.amount_in_cents,'expires_at',v_req.expires_at,
      'order_created_by_request',v_req.order_created_by_request);
  END IF;
  BEGIN
    INSERT INTO public.storefront_wompi_checkout_requests(
      request_id,reference,snapshot_hash,cart_hash,customer_phone_hash,state
    ) VALUES (p_request_id,p_reference,p_snapshot_hash,p_cart_hash,p_customer_phone_hash,'started')
    RETURNING * INTO v_req;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_ALREADY_ACTIVE');
  END;
  RETURN jsonb_build_object('success',true,'request_state','started','replay_ready',false,
    'reference',p_reference,'order_created_by_request',false);
END;
$function$;

ALTER FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text)
  TO service_role;

COMMIT;

     OR coalesce(p_customer_phone_hash,'') !~ '^[0-9a-f]{64} THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_INPUT_INVALID');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-request:'||p_request_id::text));
  IF EXISTS (SELECT 1 FROM public.storefront_wompi_checkout_cancel_tombstones t WHERE t.request_id=p_request_id) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_CANCELLED');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-reference:'||p_reference));
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-phone:'||p_customer_phone_hash));
  SELECT r.* INTO v_req FROM public.storefront_wompi_checkout_requests r
   WHERE r.request_id=p_request_id FOR UPDATE;
  IF FOUND THEN
    IF v_req.reference<>p_reference OR v_req.snapshot_hash<>p_snapshot_hash
       OR v_req.cart_hash<>p_cart_hash OR v_req.customer_phone_hash<>p_customer_phone_hash THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_SNAPSHOT_MISMATCH');
    END IF;
    IF v_req.state='cancelled' THEN RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_CANCELLED'); END IF;
    IF v_req.state='published' THEN
      SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=p_reference FOR UPDATE;
      SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l WHERE l.reference=p_reference FOR UPDATE;
      SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference ORDER BY a.attempt_number DESC LIMIT 1 FOR UPDATE;

      IF v_req.expires_at IS NULL OR v_req.expires_at<=now() THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_EXPIRED',
          'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
          'order_created_by_request',v_req.order_created_by_request);
      END IF;

      IF v_attempt.attempt_reference IS NOT NULL
         AND v_attempt.attempt_reference=v_req.attempt_reference
         AND v_attempt.status='INITIATED'
         AND v_attempt.transaction_id IS NULL
         AND v_attempt.manual_disposition IS NULL
         AND v_attempt.checkout_request_id=p_request_id
         AND lower(coalesce(v_attempt.environment,''))='test'
         AND upper(coalesce(v_attempt.currency,''))='COP'
         AND v_attempt.amount_in_cents=v_req.amount_in_cents
         AND v_order.reference IS NOT NULL
         AND upper(coalesce(v_order.payment_status,''))='PENDING'
         AND v_order.transaction_id IS NULL
         AND NOT coalesce(v_order.wompi_reconciliation_required,false)
         AND NOT coalesce(v_order.coupon_reconciliation_required,false)
         AND v_lock.reference IS NOT NULL
         AND v_lock.status='active'
         AND v_lock.checkout_request_id=p_request_id
         AND v_lock.transaction_id IS NULL
         AND NOT v_lock.reconciliation_required
         AND v_lock.expires_at>now()
         AND coalesce((public.read_storefront_wompi_return_state(
           p_request_id,v_req.reference,v_req.attempt_reference,v_req.customer_phone_hash
         )->>'safeToResume')::boolean,false)
         AND NOT EXISTS (
           SELECT 1 FROM public.storefront_wompi_payment_attempts a
            WHERE a.order_reference=p_reference
              AND a.attempt_reference<>v_attempt.attempt_reference
              AND (a.status IN ('PENDING','APPROVED','APPROVED_LATE')
                OR (a.status='INITIATED' AND a.manual_disposition IS NULL))
         ) THEN
        RETURN jsonb_build_object('success',true,'request_state','published','replay_ready',true,
          'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
          'amount_in_cents',v_req.amount_in_cents,'expires_at',v_req.expires_at,
          'order_created_by_request',v_req.order_created_by_request);
      END IF;

      SELECT count(*)>0 INTO v_has_active_payment
       FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference AND (a.status IN ('PENDING','APPROVED','APPROVED_LATE') OR (a.status='INITIATED' AND a.manual_disposition IS NULL));
      SELECT count(*)>0 AND bool_and(
          (a.status IN ('ERROR','DECLINED','VOIDED') AND a.transaction_id IS NOT NULL AND a.terminal_at IS NOT NULL AND a.terminal_at+interval '15 minutes'<=now())
          OR (a.status='EXPIRED_BEFORE_SUBMISSION' AND a.transaction_id IS NULL AND a.terminal_at IS NOT NULL AND a.terminal_at+interval '15 minutes'<=now())
          OR (a.status='INITIATED' AND a.transaction_id IS NULL AND a.manual_disposition='NO_TRANSACTION_VERIFIED' AND a.manual_verified_at IS NOT NULL AND a.manual_verified_at+interval '15 minutes'<=now())
        )
        INTO v_has_terminal_history
       FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference;
      IF v_order.reference IS NOT NULL
         AND upper(coalesce(v_order.payment_status,'')) IN ('ERROR','DECLINED','VOIDED')
         AND v_order.transaction_id IS NOT NULL
         AND NOT coalesce(v_order.wompi_reconciliation_required,false)
         AND NOT coalesce(v_order.coupon_reconciliation_required,false)
         AND v_lock.reference IS NOT NULL
         AND v_lock.status IN ('terminal_grace','released','expired')
         AND v_lock.transaction_id IS NOT NULL
         AND NOT v_lock.reconciliation_required
         AND v_attempt.attempt_reference IS NOT NULL
         AND v_attempt.status IN ('ERROR','DECLINED','VOIDED')
         AND v_attempt.transaction_id=v_order.transaction_id
         AND NOT v_has_active_payment
         AND v_has_terminal_history THEN
        UPDATE public.storefront_wompi_checkout_requests
           SET state='started',attempt_reference=NULL,amount_in_cents=NULL,expires_at=NULL,
               published_at=NULL,updated_at=now()
         WHERE request_id=p_request_id
         RETURNING * INTO v_req;
        RETURN jsonb_build_object('success',true,'request_state','started','replay_ready',false,
          'reference',v_req.reference,'order_created_by_request',v_req.order_created_by_request,
          'terminal_retry_reopened',true);
      END IF;
      RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_REPLAYABLE');
    END IF;
    IF v_req.state='manual_recovery_required' THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RECOVERY_REQUIRED');
    END IF;
    IF v_req.state='no_transaction_verified' THEN
      IF v_req.manual_verified_at IS NULL OR v_req.manual_verified_at+interval '15 minutes'>now() THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RETRY_GRACE',
          'retry_after',v_req.manual_verified_at+interval '15 minutes');
      END IF;
      UPDATE public.storefront_wompi_checkout_requests SET state='started',updated_at=now()
       WHERE request_id=p_request_id RETURNING * INTO v_req;
    END IF;
    IF v_req.state='attempt_issued' THEN
      SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
       WHERE a.checkout_request_id=p_request_id AND a.attempt_reference=v_req.attempt_reference;
      SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l WHERE l.reference=p_reference;
      SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=p_reference;
      IF NOT FOUND OR v_attempt.attempt_reference IS NULL OR v_lock.reference IS NULL OR v_order.reference IS NULL OR v_attempt.status<>'INITIATED'
         OR v_attempt.transaction_id IS NOT NULL OR v_attempt.manual_disposition IS NOT NULL
         OR v_attempt.environment<>'test' OR v_attempt.currency<>'COP'
         OR v_attempt.amount_in_cents<>v_req.amount_in_cents
         OR v_req.expires_at IS NULL OR v_req.expires_at<=now()
         OR v_lock.status<>'active' OR v_lock.checkout_request_id<>p_request_id
         OR v_lock.transaction_id IS NOT NULL OR v_lock.reconciliation_required
         OR upper(coalesce(v_order.payment_status,''))<>'PENDING' OR v_order.transaction_id IS NOT NULL
         OR v_order.wompi_reconciliation_required OR v_order.coupon_reconciliation_required THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_REPLAYABLE');
      END IF;
    END IF;
    RETURN jsonb_build_object('success',true,'request_state',v_req.state,'replay_ready',false,
      'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
      'amount_in_cents',v_req.amount_in_cents,'expires_at',v_req.expires_at,
      'order_created_by_request',v_req.order_created_by_request);
  END IF;
  BEGIN
    INSERT INTO public.storefront_wompi_checkout_requests(
      request_id,reference,snapshot_hash,cart_hash,customer_phone_hash,state
    ) VALUES (p_request_id,p_reference,p_snapshot_hash,p_cart_hash,p_customer_phone_hash,'started')
    RETURNING * INTO v_req;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_ALREADY_ACTIVE');
  END;
  RETURN jsonb_build_object('success',true,'request_state','started','replay_ready',false,
    'reference',p_reference,'order_created_by_request',false);
END;
$function$;

ALTER FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text)
  TO service_role;

COMMIT;

     OR coalesce(p_snapshot_hash,'') !~ '^[0-9a-f]{64}
     OR coalesce(p_cart_hash,'') !~ '^[0-9a-f]{64}
     OR coalesce(p_customer_phone_hash,'') !~ '^[0-9a-f]{64} THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_INPUT_INVALID');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-request:'||p_request_id::text));
  IF EXISTS (SELECT 1 FROM public.storefront_wompi_checkout_cancel_tombstones t WHERE t.request_id=p_request_id) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_CANCELLED');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-reference:'||p_reference));
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-phone:'||p_customer_phone_hash));
  SELECT r.* INTO v_req FROM public.storefront_wompi_checkout_requests r
   WHERE r.request_id=p_request_id FOR UPDATE;
  IF FOUND THEN
    IF v_req.reference<>p_reference OR v_req.snapshot_hash<>p_snapshot_hash
       OR v_req.cart_hash<>p_cart_hash OR v_req.customer_phone_hash<>p_customer_phone_hash THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_SNAPSHOT_MISMATCH');
    END IF;
    IF v_req.state='cancelled' THEN RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_CANCELLED'); END IF;
    IF v_req.state='published' THEN
      SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=p_reference FOR UPDATE;
      SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l WHERE l.reference=p_reference FOR UPDATE;
      SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference ORDER BY a.attempt_number DESC LIMIT 1 FOR UPDATE;

      IF v_req.expires_at IS NULL OR v_req.expires_at<=now() THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_EXPIRED',
          'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
          'order_created_by_request',v_req.order_created_by_request);
      END IF;

      IF v_attempt.attempt_reference IS NOT NULL
         AND v_attempt.attempt_reference=v_req.attempt_reference
         AND v_attempt.status='INITIATED'
         AND v_attempt.transaction_id IS NULL
         AND v_attempt.manual_disposition IS NULL
         AND v_attempt.checkout_request_id=p_request_id
         AND lower(coalesce(v_attempt.environment,''))='test'
         AND upper(coalesce(v_attempt.currency,''))='COP'
         AND v_attempt.amount_in_cents=v_req.amount_in_cents
         AND v_order.reference IS NOT NULL
         AND upper(coalesce(v_order.payment_status,''))='PENDING'
         AND v_order.transaction_id IS NULL
         AND NOT coalesce(v_order.wompi_reconciliation_required,false)
         AND NOT coalesce(v_order.coupon_reconciliation_required,false)
         AND v_lock.reference IS NOT NULL
         AND v_lock.status='active'
         AND v_lock.checkout_request_id=p_request_id
         AND v_lock.transaction_id IS NULL
         AND NOT v_lock.reconciliation_required
         AND v_lock.expires_at>now()
         AND coalesce((public.read_storefront_wompi_return_state(
           p_request_id,v_req.reference,v_req.attempt_reference,v_req.customer_phone_hash
         )->>'safeToResume')::boolean,false)
         AND NOT EXISTS (
           SELECT 1 FROM public.storefront_wompi_payment_attempts a
            WHERE a.order_reference=p_reference
              AND a.attempt_reference<>v_attempt.attempt_reference
              AND (a.status IN ('PENDING','APPROVED','APPROVED_LATE')
                OR (a.status='INITIATED' AND a.manual_disposition IS NULL))
         ) THEN
        RETURN jsonb_build_object('success',true,'request_state','published','replay_ready',true,
          'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
          'amount_in_cents',v_req.amount_in_cents,'expires_at',v_req.expires_at,
          'order_created_by_request',v_req.order_created_by_request);
      END IF;

      SELECT count(*)>0 INTO v_has_active_payment
       FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference AND (a.status IN ('PENDING','APPROVED','APPROVED_LATE') OR (a.status='INITIATED' AND a.manual_disposition IS NULL));
      SELECT count(*)>0 AND bool_and(
          (a.status IN ('ERROR','DECLINED','VOIDED') AND a.transaction_id IS NOT NULL AND a.terminal_at IS NOT NULL AND a.terminal_at+interval '15 minutes'<=now())
          OR (a.status='EXPIRED_BEFORE_SUBMISSION' AND a.transaction_id IS NULL AND a.terminal_at IS NOT NULL AND a.terminal_at+interval '15 minutes'<=now())
          OR (a.status='INITIATED' AND a.transaction_id IS NULL AND a.manual_disposition='NO_TRANSACTION_VERIFIED' AND a.manual_verified_at IS NOT NULL AND a.manual_verified_at+interval '15 minutes'<=now())
        )
        INTO v_has_terminal_history
       FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference;
      IF v_order.reference IS NOT NULL
         AND upper(coalesce(v_order.payment_status,'')) IN ('ERROR','DECLINED','VOIDED')
         AND v_order.transaction_id IS NOT NULL
         AND NOT coalesce(v_order.wompi_reconciliation_required,false)
         AND NOT coalesce(v_order.coupon_reconciliation_required,false)
         AND v_lock.reference IS NOT NULL
         AND v_lock.status IN ('terminal_grace','released','expired')
         AND v_lock.transaction_id IS NOT NULL
         AND NOT v_lock.reconciliation_required
         AND v_attempt.attempt_reference IS NOT NULL
         AND v_attempt.status IN ('ERROR','DECLINED','VOIDED')
         AND v_attempt.transaction_id=v_order.transaction_id
         AND NOT v_has_active_payment
         AND v_has_terminal_history THEN
        UPDATE public.storefront_wompi_checkout_requests
           SET state='started',attempt_reference=NULL,amount_in_cents=NULL,expires_at=NULL,
               published_at=NULL,updated_at=now()
         WHERE request_id=p_request_id
         RETURNING * INTO v_req;
        RETURN jsonb_build_object('success',true,'request_state','started','replay_ready',false,
          'reference',v_req.reference,'order_created_by_request',v_req.order_created_by_request,
          'terminal_retry_reopened',true);
      END IF;
      RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_REPLAYABLE');
    END IF;
    IF v_req.state='manual_recovery_required' THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RECOVERY_REQUIRED');
    END IF;
    IF v_req.state='no_transaction_verified' THEN
      IF v_req.manual_verified_at IS NULL OR v_req.manual_verified_at+interval '15 minutes'>now() THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RETRY_GRACE',
          'retry_after',v_req.manual_verified_at+interval '15 minutes');
      END IF;
      UPDATE public.storefront_wompi_checkout_requests SET state='started',updated_at=now()
       WHERE request_id=p_request_id RETURNING * INTO v_req;
    END IF;
    IF v_req.state='attempt_issued' THEN
      SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
       WHERE a.checkout_request_id=p_request_id AND a.attempt_reference=v_req.attempt_reference;
      SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l WHERE l.reference=p_reference;
      SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=p_reference;
      IF NOT FOUND OR v_attempt.attempt_reference IS NULL OR v_lock.reference IS NULL OR v_order.reference IS NULL OR v_attempt.status<>'INITIATED'
         OR v_attempt.transaction_id IS NOT NULL OR v_attempt.manual_disposition IS NOT NULL
         OR v_attempt.environment<>'test' OR v_attempt.currency<>'COP'
         OR v_attempt.amount_in_cents<>v_req.amount_in_cents
         OR v_req.expires_at IS NULL OR v_req.expires_at<=now()
         OR v_lock.status<>'active' OR v_lock.checkout_request_id<>p_request_id
         OR v_lock.transaction_id IS NOT NULL OR v_lock.reconciliation_required
         OR upper(coalesce(v_order.payment_status,''))<>'PENDING' OR v_order.transaction_id IS NOT NULL
         OR v_order.wompi_reconciliation_required OR v_order.coupon_reconciliation_required THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_REPLAYABLE');
      END IF;
    END IF;
    RETURN jsonb_build_object('success',true,'request_state',v_req.state,'replay_ready',false,
      'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
      'amount_in_cents',v_req.amount_in_cents,'expires_at',v_req.expires_at,
      'order_created_by_request',v_req.order_created_by_request);
  END IF;
  BEGIN
    INSERT INTO public.storefront_wompi_checkout_requests(
      request_id,reference,snapshot_hash,cart_hash,customer_phone_hash,state
    ) VALUES (p_request_id,p_reference,p_snapshot_hash,p_cart_hash,p_customer_phone_hash,'started')
    RETURNING * INTO v_req;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_ALREADY_ACTIVE');
  END;
  RETURN jsonb_build_object('success',true,'request_state','started','replay_ready',false,
    'reference',p_reference,'order_created_by_request',false);
END;
$function$;

ALTER FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text)
  TO service_role;

COMMIT;

     OR coalesce(p_cart_hash,'') !~ '^[0-9a-f]{64}
     OR coalesce(p_customer_phone_hash,'') !~ '^[0-9a-f]{64} THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_INPUT_INVALID');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-request:'||p_request_id::text));
  IF EXISTS (SELECT 1 FROM public.storefront_wompi_checkout_cancel_tombstones t WHERE t.request_id=p_request_id) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_CANCELLED');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-reference:'||p_reference));
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-phone:'||p_customer_phone_hash));
  SELECT r.* INTO v_req FROM public.storefront_wompi_checkout_requests r
   WHERE r.request_id=p_request_id FOR UPDATE;
  IF FOUND THEN
    IF v_req.reference<>p_reference OR v_req.snapshot_hash<>p_snapshot_hash
       OR v_req.cart_hash<>p_cart_hash OR v_req.customer_phone_hash<>p_customer_phone_hash THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_SNAPSHOT_MISMATCH');
    END IF;
    IF v_req.state='cancelled' THEN RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_CANCELLED'); END IF;
    IF v_req.state='published' THEN
      SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=p_reference FOR UPDATE;
      SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l WHERE l.reference=p_reference FOR UPDATE;
      SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference ORDER BY a.attempt_number DESC LIMIT 1 FOR UPDATE;

      IF v_req.expires_at IS NULL OR v_req.expires_at<=now() THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_EXPIRED',
          'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
          'order_created_by_request',v_req.order_created_by_request);
      END IF;

      IF v_attempt.attempt_reference IS NOT NULL
         AND v_attempt.attempt_reference=v_req.attempt_reference
         AND v_attempt.status='INITIATED'
         AND v_attempt.transaction_id IS NULL
         AND v_attempt.manual_disposition IS NULL
         AND v_attempt.checkout_request_id=p_request_id
         AND lower(coalesce(v_attempt.environment,''))='test'
         AND upper(coalesce(v_attempt.currency,''))='COP'
         AND v_attempt.amount_in_cents=v_req.amount_in_cents
         AND v_order.reference IS NOT NULL
         AND upper(coalesce(v_order.payment_status,''))='PENDING'
         AND v_order.transaction_id IS NULL
         AND NOT coalesce(v_order.wompi_reconciliation_required,false)
         AND NOT coalesce(v_order.coupon_reconciliation_required,false)
         AND v_lock.reference IS NOT NULL
         AND v_lock.status='active'
         AND v_lock.checkout_request_id=p_request_id
         AND v_lock.transaction_id IS NULL
         AND NOT v_lock.reconciliation_required
         AND v_lock.expires_at>now()
         AND coalesce((public.read_storefront_wompi_return_state(
           p_request_id,v_req.reference,v_req.attempt_reference,v_req.customer_phone_hash
         )->>'safeToResume')::boolean,false)
         AND NOT EXISTS (
           SELECT 1 FROM public.storefront_wompi_payment_attempts a
            WHERE a.order_reference=p_reference
              AND a.attempt_reference<>v_attempt.attempt_reference
              AND (a.status IN ('PENDING','APPROVED','APPROVED_LATE')
                OR (a.status='INITIATED' AND a.manual_disposition IS NULL))
         ) THEN
        RETURN jsonb_build_object('success',true,'request_state','published','replay_ready',true,
          'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
          'amount_in_cents',v_req.amount_in_cents,'expires_at',v_req.expires_at,
          'order_created_by_request',v_req.order_created_by_request);
      END IF;

      SELECT count(*)>0 INTO v_has_active_payment
       FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference AND (a.status IN ('PENDING','APPROVED','APPROVED_LATE') OR (a.status='INITIATED' AND a.manual_disposition IS NULL));
      SELECT count(*)>0 AND bool_and(
          (a.status IN ('ERROR','DECLINED','VOIDED') AND a.transaction_id IS NOT NULL AND a.terminal_at IS NOT NULL AND a.terminal_at+interval '15 minutes'<=now())
          OR (a.status='EXPIRED_BEFORE_SUBMISSION' AND a.transaction_id IS NULL AND a.terminal_at IS NOT NULL AND a.terminal_at+interval '15 minutes'<=now())
          OR (a.status='INITIATED' AND a.transaction_id IS NULL AND a.manual_disposition='NO_TRANSACTION_VERIFIED' AND a.manual_verified_at IS NOT NULL AND a.manual_verified_at+interval '15 minutes'<=now())
        )
        INTO v_has_terminal_history
       FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference;
      IF v_order.reference IS NOT NULL
         AND upper(coalesce(v_order.payment_status,'')) IN ('ERROR','DECLINED','VOIDED')
         AND v_order.transaction_id IS NOT NULL
         AND NOT coalesce(v_order.wompi_reconciliation_required,false)
         AND NOT coalesce(v_order.coupon_reconciliation_required,false)
         AND v_lock.reference IS NOT NULL
         AND v_lock.status IN ('terminal_grace','released','expired')
         AND v_lock.transaction_id IS NOT NULL
         AND NOT v_lock.reconciliation_required
         AND v_attempt.attempt_reference IS NOT NULL
         AND v_attempt.status IN ('ERROR','DECLINED','VOIDED')
         AND v_attempt.transaction_id=v_order.transaction_id
         AND NOT v_has_active_payment
         AND v_has_terminal_history THEN
        UPDATE public.storefront_wompi_checkout_requests
           SET state='started',attempt_reference=NULL,amount_in_cents=NULL,expires_at=NULL,
               published_at=NULL,updated_at=now()
         WHERE request_id=p_request_id
         RETURNING * INTO v_req;
        RETURN jsonb_build_object('success',true,'request_state','started','replay_ready',false,
          'reference',v_req.reference,'order_created_by_request',v_req.order_created_by_request,
          'terminal_retry_reopened',true);
      END IF;
      RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_REPLAYABLE');
    END IF;
    IF v_req.state='manual_recovery_required' THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RECOVERY_REQUIRED');
    END IF;
    IF v_req.state='no_transaction_verified' THEN
      IF v_req.manual_verified_at IS NULL OR v_req.manual_verified_at+interval '15 minutes'>now() THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RETRY_GRACE',
          'retry_after',v_req.manual_verified_at+interval '15 minutes');
      END IF;
      UPDATE public.storefront_wompi_checkout_requests SET state='started',updated_at=now()
       WHERE request_id=p_request_id RETURNING * INTO v_req;
    END IF;
    IF v_req.state='attempt_issued' THEN
      SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
       WHERE a.checkout_request_id=p_request_id AND a.attempt_reference=v_req.attempt_reference;
      SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l WHERE l.reference=p_reference;
      SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=p_reference;
      IF NOT FOUND OR v_attempt.attempt_reference IS NULL OR v_lock.reference IS NULL OR v_order.reference IS NULL OR v_attempt.status<>'INITIATED'
         OR v_attempt.transaction_id IS NOT NULL OR v_attempt.manual_disposition IS NOT NULL
         OR v_attempt.environment<>'test' OR v_attempt.currency<>'COP'
         OR v_attempt.amount_in_cents<>v_req.amount_in_cents
         OR v_req.expires_at IS NULL OR v_req.expires_at<=now()
         OR v_lock.status<>'active' OR v_lock.checkout_request_id<>p_request_id
         OR v_lock.transaction_id IS NOT NULL OR v_lock.reconciliation_required
         OR upper(coalesce(v_order.payment_status,''))<>'PENDING' OR v_order.transaction_id IS NOT NULL
         OR v_order.wompi_reconciliation_required OR v_order.coupon_reconciliation_required THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_REPLAYABLE');
      END IF;
    END IF;
    RETURN jsonb_build_object('success',true,'request_state',v_req.state,'replay_ready',false,
      'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
      'amount_in_cents',v_req.amount_in_cents,'expires_at',v_req.expires_at,
      'order_created_by_request',v_req.order_created_by_request);
  END IF;
  BEGIN
    INSERT INTO public.storefront_wompi_checkout_requests(
      request_id,reference,snapshot_hash,cart_hash,customer_phone_hash,state
    ) VALUES (p_request_id,p_reference,p_snapshot_hash,p_cart_hash,p_customer_phone_hash,'started')
    RETURNING * INTO v_req;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_ALREADY_ACTIVE');
  END;
  RETURN jsonb_build_object('success',true,'request_state','started','replay_ready',false,
    'reference',p_reference,'order_created_by_request',false);
END;
$function$;

ALTER FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text)
  TO service_role;

COMMIT;

     OR coalesce(p_snapshot_hash,'') !~ '^[0-9a-f]{64}
     OR coalesce(p_cart_hash,'') !~ '^[0-9a-f]{64}
     OR coalesce(p_customer_phone_hash,'') !~ '^[0-9a-f]{64} THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_INPUT_INVALID');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-request:'||p_request_id::text));
  IF EXISTS (SELECT 1 FROM public.storefront_wompi_checkout_cancel_tombstones t WHERE t.request_id=p_request_id) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_CANCELLED');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-reference:'||p_reference));
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-phone:'||p_customer_phone_hash));
  SELECT r.* INTO v_req FROM public.storefront_wompi_checkout_requests r
   WHERE r.request_id=p_request_id FOR UPDATE;
  IF FOUND THEN
    IF v_req.reference<>p_reference OR v_req.snapshot_hash<>p_snapshot_hash
       OR v_req.cart_hash<>p_cart_hash OR v_req.customer_phone_hash<>p_customer_phone_hash THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_SNAPSHOT_MISMATCH');
    END IF;
    IF v_req.state='cancelled' THEN RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_CANCELLED'); END IF;
    IF v_req.state='published' THEN
      SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=p_reference FOR UPDATE;
      SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l WHERE l.reference=p_reference FOR UPDATE;
      SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference ORDER BY a.attempt_number DESC LIMIT 1 FOR UPDATE;

      IF v_req.expires_at IS NULL OR v_req.expires_at<=now() THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_EXPIRED',
          'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
          'order_created_by_request',v_req.order_created_by_request);
      END IF;

      IF v_attempt.attempt_reference IS NOT NULL
         AND v_attempt.attempt_reference=v_req.attempt_reference
         AND v_attempt.status='INITIATED'
         AND v_attempt.transaction_id IS NULL
         AND v_attempt.manual_disposition IS NULL
         AND v_attempt.checkout_request_id=p_request_id
         AND lower(coalesce(v_attempt.environment,''))='test'
         AND upper(coalesce(v_attempt.currency,''))='COP'
         AND v_attempt.amount_in_cents=v_req.amount_in_cents
         AND v_order.reference IS NOT NULL
         AND upper(coalesce(v_order.payment_status,''))='PENDING'
         AND v_order.transaction_id IS NULL
         AND NOT coalesce(v_order.wompi_reconciliation_required,false)
         AND NOT coalesce(v_order.coupon_reconciliation_required,false)
         AND v_lock.reference IS NOT NULL
         AND v_lock.status='active'
         AND v_lock.checkout_request_id=p_request_id
         AND v_lock.transaction_id IS NULL
         AND NOT v_lock.reconciliation_required
         AND v_lock.expires_at>now()
         AND coalesce((public.read_storefront_wompi_return_state(
           p_request_id,v_req.reference,v_req.attempt_reference,v_req.customer_phone_hash
         )->>'safeToResume')::boolean,false)
         AND NOT EXISTS (
           SELECT 1 FROM public.storefront_wompi_payment_attempts a
            WHERE a.order_reference=p_reference
              AND a.attempt_reference<>v_attempt.attempt_reference
              AND (a.status IN ('PENDING','APPROVED','APPROVED_LATE')
                OR (a.status='INITIATED' AND a.manual_disposition IS NULL))
         ) THEN
        RETURN jsonb_build_object('success',true,'request_state','published','replay_ready',true,
          'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
          'amount_in_cents',v_req.amount_in_cents,'expires_at',v_req.expires_at,
          'order_created_by_request',v_req.order_created_by_request);
      END IF;

      SELECT count(*)>0 INTO v_has_active_payment
       FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference AND (a.status IN ('PENDING','APPROVED','APPROVED_LATE') OR (a.status='INITIATED' AND a.manual_disposition IS NULL));
      SELECT count(*)>0 AND bool_and(
          (a.status IN ('ERROR','DECLINED','VOIDED') AND a.transaction_id IS NOT NULL AND a.terminal_at IS NOT NULL AND a.terminal_at+interval '15 minutes'<=now())
          OR (a.status='EXPIRED_BEFORE_SUBMISSION' AND a.transaction_id IS NULL AND a.terminal_at IS NOT NULL AND a.terminal_at+interval '15 minutes'<=now())
          OR (a.status='INITIATED' AND a.transaction_id IS NULL AND a.manual_disposition='NO_TRANSACTION_VERIFIED' AND a.manual_verified_at IS NOT NULL AND a.manual_verified_at+interval '15 minutes'<=now())
        )
        INTO v_has_terminal_history
       FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference;
      IF v_order.reference IS NOT NULL
         AND upper(coalesce(v_order.payment_status,'')) IN ('ERROR','DECLINED','VOIDED')
         AND v_order.transaction_id IS NOT NULL
         AND NOT coalesce(v_order.wompi_reconciliation_required,false)
         AND NOT coalesce(v_order.coupon_reconciliation_required,false)
         AND v_lock.reference IS NOT NULL
         AND v_lock.status IN ('terminal_grace','released','expired')
         AND v_lock.transaction_id IS NOT NULL
         AND NOT v_lock.reconciliation_required
         AND v_attempt.attempt_reference IS NOT NULL
         AND v_attempt.status IN ('ERROR','DECLINED','VOIDED')
         AND v_attempt.transaction_id=v_order.transaction_id
         AND NOT v_has_active_payment
         AND v_has_terminal_history THEN
        UPDATE public.storefront_wompi_checkout_requests
           SET state='started',attempt_reference=NULL,amount_in_cents=NULL,expires_at=NULL,
               published_at=NULL,updated_at=now()
         WHERE request_id=p_request_id
         RETURNING * INTO v_req;
        RETURN jsonb_build_object('success',true,'request_state','started','replay_ready',false,
          'reference',v_req.reference,'order_created_by_request',v_req.order_created_by_request,
          'terminal_retry_reopened',true);
      END IF;
      RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_REPLAYABLE');
    END IF;
    IF v_req.state='manual_recovery_required' THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RECOVERY_REQUIRED');
    END IF;
    IF v_req.state='no_transaction_verified' THEN
      IF v_req.manual_verified_at IS NULL OR v_req.manual_verified_at+interval '15 minutes'>now() THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RETRY_GRACE',
          'retry_after',v_req.manual_verified_at+interval '15 minutes');
      END IF;
      UPDATE public.storefront_wompi_checkout_requests SET state='started',updated_at=now()
       WHERE request_id=p_request_id RETURNING * INTO v_req;
    END IF;
    IF v_req.state='attempt_issued' THEN
      SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
       WHERE a.checkout_request_id=p_request_id AND a.attempt_reference=v_req.attempt_reference;
      SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l WHERE l.reference=p_reference;
      SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=p_reference;
      IF NOT FOUND OR v_attempt.attempt_reference IS NULL OR v_lock.reference IS NULL OR v_order.reference IS NULL OR v_attempt.status<>'INITIATED'
         OR v_attempt.transaction_id IS NOT NULL OR v_attempt.manual_disposition IS NOT NULL
         OR v_attempt.environment<>'test' OR v_attempt.currency<>'COP'
         OR v_attempt.amount_in_cents<>v_req.amount_in_cents
         OR v_req.expires_at IS NULL OR v_req.expires_at<=now()
         OR v_lock.status<>'active' OR v_lock.checkout_request_id<>p_request_id
         OR v_lock.transaction_id IS NOT NULL OR v_lock.reconciliation_required
         OR upper(coalesce(v_order.payment_status,''))<>'PENDING' OR v_order.transaction_id IS NOT NULL
         OR v_order.wompi_reconciliation_required OR v_order.coupon_reconciliation_required THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_REPLAYABLE');
      END IF;
    END IF;
    RETURN jsonb_build_object('success',true,'request_state',v_req.state,'replay_ready',false,
      'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
      'amount_in_cents',v_req.amount_in_cents,'expires_at',v_req.expires_at,
      'order_created_by_request',v_req.order_created_by_request);
  END IF;
  BEGIN
    INSERT INTO public.storefront_wompi_checkout_requests(
      request_id,reference,snapshot_hash,cart_hash,customer_phone_hash,state
    ) VALUES (p_request_id,p_reference,p_snapshot_hash,p_cart_hash,p_customer_phone_hash,'started')
    RETURNING * INTO v_req;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_ALREADY_ACTIVE');
  END;
  RETURN jsonb_build_object('success',true,'request_state','started','replay_ready',false,
    'reference',p_reference,'order_created_by_request',false);
END;
$function$;

ALTER FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text)
  TO service_role;

COMMIT;
 THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_INPUT_INVALID');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-request:'||p_request_id::text));
  IF EXISTS (SELECT 1 FROM public.storefront_wompi_checkout_cancel_tombstones t WHERE t.request_id=p_request_id) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_CANCELLED');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-reference:'||p_reference));
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-phone:'||p_customer_phone_hash));
  SELECT r.* INTO v_req FROM public.storefront_wompi_checkout_requests r
   WHERE r.request_id=p_request_id FOR UPDATE;
  IF FOUND THEN
    IF v_req.reference<>p_reference OR v_req.snapshot_hash<>p_snapshot_hash
       OR v_req.cart_hash<>p_cart_hash OR v_req.customer_phone_hash<>p_customer_phone_hash THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_SNAPSHOT_MISMATCH');
    END IF;
    IF v_req.state='cancelled' THEN RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_CANCELLED'); END IF;
    IF v_req.state='published' THEN
      SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=p_reference FOR UPDATE;
      SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l WHERE l.reference=p_reference FOR UPDATE;
      SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference ORDER BY a.attempt_number DESC LIMIT 1 FOR UPDATE;

      IF v_req.expires_at IS NULL OR v_req.expires_at<=now() THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_EXPIRED',
          'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
          'order_created_by_request',v_req.order_created_by_request);
      END IF;

      IF v_attempt.attempt_reference IS NOT NULL
         AND v_attempt.attempt_reference=v_req.attempt_reference
         AND v_attempt.status='INITIATED'
         AND v_attempt.transaction_id IS NULL
         AND v_attempt.manual_disposition IS NULL
         AND v_attempt.checkout_request_id=p_request_id
         AND lower(coalesce(v_attempt.environment,''))='test'
         AND upper(coalesce(v_attempt.currency,''))='COP'
         AND v_attempt.amount_in_cents=v_req.amount_in_cents
         AND v_order.reference IS NOT NULL
         AND upper(coalesce(v_order.payment_status,''))='PENDING'
         AND v_order.transaction_id IS NULL
         AND NOT coalesce(v_order.wompi_reconciliation_required,false)
         AND NOT coalesce(v_order.coupon_reconciliation_required,false)
         AND v_lock.reference IS NOT NULL
         AND v_lock.status='active'
         AND v_lock.checkout_request_id=p_request_id
         AND v_lock.transaction_id IS NULL
         AND NOT v_lock.reconciliation_required
         AND v_lock.expires_at>now()
         AND coalesce((public.read_storefront_wompi_return_state(
           p_request_id,v_req.reference,v_req.attempt_reference,v_req.customer_phone_hash
         )->>'safeToResume')::boolean,false)
         AND NOT EXISTS (
           SELECT 1 FROM public.storefront_wompi_payment_attempts a
            WHERE a.order_reference=p_reference
              AND a.attempt_reference<>v_attempt.attempt_reference
              AND (a.status IN ('PENDING','APPROVED','APPROVED_LATE')
                OR (a.status='INITIATED' AND a.manual_disposition IS NULL))
         ) THEN
        RETURN jsonb_build_object('success',true,'request_state','published','replay_ready',true,
          'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
          'amount_in_cents',v_req.amount_in_cents,'expires_at',v_req.expires_at,
          'order_created_by_request',v_req.order_created_by_request);
      END IF;

      SELECT count(*)>0 INTO v_has_active_payment
       FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference AND (a.status IN ('PENDING','APPROVED','APPROVED_LATE') OR (a.status='INITIATED' AND a.manual_disposition IS NULL));
      SELECT count(*)>0 AND bool_and(
          (a.status IN ('ERROR','DECLINED','VOIDED') AND a.transaction_id IS NOT NULL AND a.terminal_at IS NOT NULL AND a.terminal_at+interval '15 minutes'<=now())
          OR (a.status='EXPIRED_BEFORE_SUBMISSION' AND a.transaction_id IS NULL AND a.terminal_at IS NOT NULL AND a.terminal_at+interval '15 minutes'<=now())
          OR (a.status='INITIATED' AND a.transaction_id IS NULL AND a.manual_disposition='NO_TRANSACTION_VERIFIED' AND a.manual_verified_at IS NOT NULL AND a.manual_verified_at+interval '15 minutes'<=now())
        )
        INTO v_has_terminal_history
       FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference;
      IF v_order.reference IS NOT NULL
         AND upper(coalesce(v_order.payment_status,'')) IN ('ERROR','DECLINED','VOIDED')
         AND v_order.transaction_id IS NOT NULL
         AND NOT coalesce(v_order.wompi_reconciliation_required,false)
         AND NOT coalesce(v_order.coupon_reconciliation_required,false)
         AND v_lock.reference IS NOT NULL
         AND v_lock.status IN ('terminal_grace','released','expired')
         AND v_lock.transaction_id IS NOT NULL
         AND NOT v_lock.reconciliation_required
         AND v_attempt.attempt_reference IS NOT NULL
         AND v_attempt.status IN ('ERROR','DECLINED','VOIDED')
         AND v_attempt.transaction_id=v_order.transaction_id
         AND NOT v_has_active_payment
         AND v_has_terminal_history THEN
        UPDATE public.storefront_wompi_checkout_requests
           SET state='started',attempt_reference=NULL,amount_in_cents=NULL,expires_at=NULL,
               published_at=NULL,updated_at=now()
         WHERE request_id=p_request_id
         RETURNING * INTO v_req;
        RETURN jsonb_build_object('success',true,'request_state','started','replay_ready',false,
          'reference',v_req.reference,'order_created_by_request',v_req.order_created_by_request,
          'terminal_retry_reopened',true);
      END IF;
      RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_REPLAYABLE');
    END IF;
    IF v_req.state='manual_recovery_required' THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RECOVERY_REQUIRED');
    END IF;
    IF v_req.state='no_transaction_verified' THEN
      IF v_req.manual_verified_at IS NULL OR v_req.manual_verified_at+interval '15 minutes'>now() THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RETRY_GRACE',
          'retry_after',v_req.manual_verified_at+interval '15 minutes');
      END IF;
      UPDATE public.storefront_wompi_checkout_requests SET state='started',updated_at=now()
       WHERE request_id=p_request_id RETURNING * INTO v_req;
    END IF;
    IF v_req.state='attempt_issued' THEN
      SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
       WHERE a.checkout_request_id=p_request_id AND a.attempt_reference=v_req.attempt_reference;
      SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l WHERE l.reference=p_reference;
      SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=p_reference;
      IF NOT FOUND OR v_attempt.attempt_reference IS NULL OR v_lock.reference IS NULL OR v_order.reference IS NULL OR v_attempt.status<>'INITIATED'
         OR v_attempt.transaction_id IS NOT NULL OR v_attempt.manual_disposition IS NOT NULL
         OR v_attempt.environment<>'test' OR v_attempt.currency<>'COP'
         OR v_attempt.amount_in_cents<>v_req.amount_in_cents
         OR v_req.expires_at IS NULL OR v_req.expires_at<=now()
         OR v_lock.status<>'active' OR v_lock.checkout_request_id<>p_request_id
         OR v_lock.transaction_id IS NOT NULL OR v_lock.reconciliation_required
         OR upper(coalesce(v_order.payment_status,''))<>'PENDING' OR v_order.transaction_id IS NOT NULL
         OR v_order.wompi_reconciliation_required OR v_order.coupon_reconciliation_required THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_REPLAYABLE');
      END IF;
    END IF;
    RETURN jsonb_build_object('success',true,'request_state',v_req.state,'replay_ready',false,
      'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
      'amount_in_cents',v_req.amount_in_cents,'expires_at',v_req.expires_at,
      'order_created_by_request',v_req.order_created_by_request);
  END IF;
  BEGIN
    INSERT INTO public.storefront_wompi_checkout_requests(
      request_id,reference,snapshot_hash,cart_hash,customer_phone_hash,state
    ) VALUES (p_request_id,p_reference,p_snapshot_hash,p_cart_hash,p_customer_phone_hash,'started')
    RETURNING * INTO v_req;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_ALREADY_ACTIVE');
  END;
  RETURN jsonb_build_object('success',true,'request_state','started','replay_ready',false,
    'reference',p_reference,'order_created_by_request',false);
END;
$function$;

ALTER FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text)
  TO service_role;

COMMIT;

     OR coalesce(p_snapshot_hash,'') !~ '^[0-9a-f]{64}
     OR coalesce(p_cart_hash,'') !~ '^[0-9a-f]{64}
     OR coalesce(p_customer_phone_hash,'') !~ '^[0-9a-f]{64} THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_INPUT_INVALID');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-request:'||p_request_id::text));
  IF EXISTS (SELECT 1 FROM public.storefront_wompi_checkout_cancel_tombstones t WHERE t.request_id=p_request_id) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_CANCELLED');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-reference:'||p_reference));
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-phone:'||p_customer_phone_hash));
  SELECT r.* INTO v_req FROM public.storefront_wompi_checkout_requests r
   WHERE r.request_id=p_request_id FOR UPDATE;
  IF FOUND THEN
    IF v_req.reference<>p_reference OR v_req.snapshot_hash<>p_snapshot_hash
       OR v_req.cart_hash<>p_cart_hash OR v_req.customer_phone_hash<>p_customer_phone_hash THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_SNAPSHOT_MISMATCH');
    END IF;
    IF v_req.state='cancelled' THEN RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_CANCELLED'); END IF;
    IF v_req.state='published' THEN
      SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=p_reference FOR UPDATE;
      SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l WHERE l.reference=p_reference FOR UPDATE;
      SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference ORDER BY a.attempt_number DESC LIMIT 1 FOR UPDATE;

      IF v_req.expires_at IS NULL OR v_req.expires_at<=now() THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_EXPIRED',
          'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
          'order_created_by_request',v_req.order_created_by_request);
      END IF;

      IF v_attempt.attempt_reference IS NOT NULL
         AND v_attempt.attempt_reference=v_req.attempt_reference
         AND v_attempt.status='INITIATED'
         AND v_attempt.transaction_id IS NULL
         AND v_attempt.manual_disposition IS NULL
         AND v_attempt.checkout_request_id=p_request_id
         AND lower(coalesce(v_attempt.environment,''))='test'
         AND upper(coalesce(v_attempt.currency,''))='COP'
         AND v_attempt.amount_in_cents=v_req.amount_in_cents
         AND v_order.reference IS NOT NULL
         AND upper(coalesce(v_order.payment_status,''))='PENDING'
         AND v_order.transaction_id IS NULL
         AND NOT coalesce(v_order.wompi_reconciliation_required,false)
         AND NOT coalesce(v_order.coupon_reconciliation_required,false)
         AND v_lock.reference IS NOT NULL
         AND v_lock.status='active'
         AND v_lock.checkout_request_id=p_request_id
         AND v_lock.transaction_id IS NULL
         AND NOT v_lock.reconciliation_required
         AND v_lock.expires_at>now()
         AND coalesce((public.read_storefront_wompi_return_state(
           p_request_id,v_req.reference,v_req.attempt_reference,v_req.customer_phone_hash
         )->>'safeToResume')::boolean,false)
         AND NOT EXISTS (
           SELECT 1 FROM public.storefront_wompi_payment_attempts a
            WHERE a.order_reference=p_reference
              AND a.attempt_reference<>v_attempt.attempt_reference
              AND (a.status IN ('PENDING','APPROVED','APPROVED_LATE')
                OR (a.status='INITIATED' AND a.manual_disposition IS NULL))
         ) THEN
        RETURN jsonb_build_object('success',true,'request_state','published','replay_ready',true,
          'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
          'amount_in_cents',v_req.amount_in_cents,'expires_at',v_req.expires_at,
          'order_created_by_request',v_req.order_created_by_request);
      END IF;

      SELECT count(*)>0 INTO v_has_active_payment
       FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference AND (a.status IN ('PENDING','APPROVED','APPROVED_LATE') OR (a.status='INITIATED' AND a.manual_disposition IS NULL));
      SELECT count(*)>0 AND bool_and(
          (a.status IN ('ERROR','DECLINED','VOIDED') AND a.transaction_id IS NOT NULL AND a.terminal_at IS NOT NULL AND a.terminal_at+interval '15 minutes'<=now())
          OR (a.status='EXPIRED_BEFORE_SUBMISSION' AND a.transaction_id IS NULL AND a.terminal_at IS NOT NULL AND a.terminal_at+interval '15 minutes'<=now())
          OR (a.status='INITIATED' AND a.transaction_id IS NULL AND a.manual_disposition='NO_TRANSACTION_VERIFIED' AND a.manual_verified_at IS NOT NULL AND a.manual_verified_at+interval '15 minutes'<=now())
        )
        INTO v_has_terminal_history
       FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference;
      IF v_order.reference IS NOT NULL
         AND upper(coalesce(v_order.payment_status,'')) IN ('ERROR','DECLINED','VOIDED')
         AND v_order.transaction_id IS NOT NULL
         AND NOT coalesce(v_order.wompi_reconciliation_required,false)
         AND NOT coalesce(v_order.coupon_reconciliation_required,false)
         AND v_lock.reference IS NOT NULL
         AND v_lock.status IN ('terminal_grace','released','expired')
         AND v_lock.transaction_id IS NOT NULL
         AND NOT v_lock.reconciliation_required
         AND v_attempt.attempt_reference IS NOT NULL
         AND v_attempt.status IN ('ERROR','DECLINED','VOIDED')
         AND v_attempt.transaction_id=v_order.transaction_id
         AND NOT v_has_active_payment
         AND v_has_terminal_history THEN
        UPDATE public.storefront_wompi_checkout_requests
           SET state='started',attempt_reference=NULL,amount_in_cents=NULL,expires_at=NULL,
               published_at=NULL,updated_at=now()
         WHERE request_id=p_request_id
         RETURNING * INTO v_req;
        RETURN jsonb_build_object('success',true,'request_state','started','replay_ready',false,
          'reference',v_req.reference,'order_created_by_request',v_req.order_created_by_request,
          'terminal_retry_reopened',true);
      END IF;
      RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_REPLAYABLE');
    END IF;
    IF v_req.state='manual_recovery_required' THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RECOVERY_REQUIRED');
    END IF;
    IF v_req.state='no_transaction_verified' THEN
      IF v_req.manual_verified_at IS NULL OR v_req.manual_verified_at+interval '15 minutes'>now() THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RETRY_GRACE',
          'retry_after',v_req.manual_verified_at+interval '15 minutes');
      END IF;
      UPDATE public.storefront_wompi_checkout_requests SET state='started',updated_at=now()
       WHERE request_id=p_request_id RETURNING * INTO v_req;
    END IF;
    IF v_req.state='attempt_issued' THEN
      SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
       WHERE a.checkout_request_id=p_request_id AND a.attempt_reference=v_req.attempt_reference;
      SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l WHERE l.reference=p_reference;
      SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=p_reference;
      IF NOT FOUND OR v_attempt.attempt_reference IS NULL OR v_lock.reference IS NULL OR v_order.reference IS NULL OR v_attempt.status<>'INITIATED'
         OR v_attempt.transaction_id IS NOT NULL OR v_attempt.manual_disposition IS NOT NULL
         OR v_attempt.environment<>'test' OR v_attempt.currency<>'COP'
         OR v_attempt.amount_in_cents<>v_req.amount_in_cents
         OR v_req.expires_at IS NULL OR v_req.expires_at<=now()
         OR v_lock.status<>'active' OR v_lock.checkout_request_id<>p_request_id
         OR v_lock.transaction_id IS NOT NULL OR v_lock.reconciliation_required
         OR upper(coalesce(v_order.payment_status,''))<>'PENDING' OR v_order.transaction_id IS NOT NULL
         OR v_order.wompi_reconciliation_required OR v_order.coupon_reconciliation_required THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_REPLAYABLE');
      END IF;
    END IF;
    RETURN jsonb_build_object('success',true,'request_state',v_req.state,'replay_ready',false,
      'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
      'amount_in_cents',v_req.amount_in_cents,'expires_at',v_req.expires_at,
      'order_created_by_request',v_req.order_created_by_request);
  END IF;
  BEGIN
    INSERT INTO public.storefront_wompi_checkout_requests(
      request_id,reference,snapshot_hash,cart_hash,customer_phone_hash,state
    ) VALUES (p_request_id,p_reference,p_snapshot_hash,p_cart_hash,p_customer_phone_hash,'started')
    RETURNING * INTO v_req;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_ALREADY_ACTIVE');
  END;
  RETURN jsonb_build_object('success',true,'request_state','started','replay_ready',false,
    'reference',p_reference,'order_created_by_request',false);
END;
$function$;

ALTER FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text)
  TO service_role;

COMMIT;

     OR coalesce(p_cart_hash,'') !~ '^[0-9a-f]{64}
     OR coalesce(p_customer_phone_hash,'') !~ '^[0-9a-f]{64} THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_INPUT_INVALID');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-request:'||p_request_id::text));
  IF EXISTS (SELECT 1 FROM public.storefront_wompi_checkout_cancel_tombstones t WHERE t.request_id=p_request_id) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_CANCELLED');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-reference:'||p_reference));
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-phone:'||p_customer_phone_hash));
  SELECT r.* INTO v_req FROM public.storefront_wompi_checkout_requests r
   WHERE r.request_id=p_request_id FOR UPDATE;
  IF FOUND THEN
    IF v_req.reference<>p_reference OR v_req.snapshot_hash<>p_snapshot_hash
       OR v_req.cart_hash<>p_cart_hash OR v_req.customer_phone_hash<>p_customer_phone_hash THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_SNAPSHOT_MISMATCH');
    END IF;
    IF v_req.state='cancelled' THEN RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_CANCELLED'); END IF;
    IF v_req.state='published' THEN
      SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=p_reference FOR UPDATE;
      SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l WHERE l.reference=p_reference FOR UPDATE;
      SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference ORDER BY a.attempt_number DESC LIMIT 1 FOR UPDATE;

      IF v_req.expires_at IS NULL OR v_req.expires_at<=now() THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_EXPIRED',
          'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
          'order_created_by_request',v_req.order_created_by_request);
      END IF;

      IF v_attempt.attempt_reference IS NOT NULL
         AND v_attempt.attempt_reference=v_req.attempt_reference
         AND v_attempt.status='INITIATED'
         AND v_attempt.transaction_id IS NULL
         AND v_attempt.manual_disposition IS NULL
         AND v_attempt.checkout_request_id=p_request_id
         AND lower(coalesce(v_attempt.environment,''))='test'
         AND upper(coalesce(v_attempt.currency,''))='COP'
         AND v_attempt.amount_in_cents=v_req.amount_in_cents
         AND v_order.reference IS NOT NULL
         AND upper(coalesce(v_order.payment_status,''))='PENDING'
         AND v_order.transaction_id IS NULL
         AND NOT coalesce(v_order.wompi_reconciliation_required,false)
         AND NOT coalesce(v_order.coupon_reconciliation_required,false)
         AND v_lock.reference IS NOT NULL
         AND v_lock.status='active'
         AND v_lock.checkout_request_id=p_request_id
         AND v_lock.transaction_id IS NULL
         AND NOT v_lock.reconciliation_required
         AND v_lock.expires_at>now()
         AND coalesce((public.read_storefront_wompi_return_state(
           p_request_id,v_req.reference,v_req.attempt_reference,v_req.customer_phone_hash
         )->>'safeToResume')::boolean,false)
         AND NOT EXISTS (
           SELECT 1 FROM public.storefront_wompi_payment_attempts a
            WHERE a.order_reference=p_reference
              AND a.attempt_reference<>v_attempt.attempt_reference
              AND (a.status IN ('PENDING','APPROVED','APPROVED_LATE')
                OR (a.status='INITIATED' AND a.manual_disposition IS NULL))
         ) THEN
        RETURN jsonb_build_object('success',true,'request_state','published','replay_ready',true,
          'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
          'amount_in_cents',v_req.amount_in_cents,'expires_at',v_req.expires_at,
          'order_created_by_request',v_req.order_created_by_request);
      END IF;

      SELECT count(*)>0 INTO v_has_active_payment
       FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference AND (a.status IN ('PENDING','APPROVED','APPROVED_LATE') OR (a.status='INITIATED' AND a.manual_disposition IS NULL));
      SELECT count(*)>0 AND bool_and(
          (a.status IN ('ERROR','DECLINED','VOIDED') AND a.transaction_id IS NOT NULL AND a.terminal_at IS NOT NULL AND a.terminal_at+interval '15 minutes'<=now())
          OR (a.status='EXPIRED_BEFORE_SUBMISSION' AND a.transaction_id IS NULL AND a.terminal_at IS NOT NULL AND a.terminal_at+interval '15 minutes'<=now())
          OR (a.status='INITIATED' AND a.transaction_id IS NULL AND a.manual_disposition='NO_TRANSACTION_VERIFIED' AND a.manual_verified_at IS NOT NULL AND a.manual_verified_at+interval '15 minutes'<=now())
        )
        INTO v_has_terminal_history
       FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference;
      IF v_order.reference IS NOT NULL
         AND upper(coalesce(v_order.payment_status,'')) IN ('ERROR','DECLINED','VOIDED')
         AND v_order.transaction_id IS NOT NULL
         AND NOT coalesce(v_order.wompi_reconciliation_required,false)
         AND NOT coalesce(v_order.coupon_reconciliation_required,false)
         AND v_lock.reference IS NOT NULL
         AND v_lock.status IN ('terminal_grace','released','expired')
         AND v_lock.transaction_id IS NOT NULL
         AND NOT v_lock.reconciliation_required
         AND v_attempt.attempt_reference IS NOT NULL
         AND v_attempt.status IN ('ERROR','DECLINED','VOIDED')
         AND v_attempt.transaction_id=v_order.transaction_id
         AND NOT v_has_active_payment
         AND v_has_terminal_history THEN
        UPDATE public.storefront_wompi_checkout_requests
           SET state='started',attempt_reference=NULL,amount_in_cents=NULL,expires_at=NULL,
               published_at=NULL,updated_at=now()
         WHERE request_id=p_request_id
         RETURNING * INTO v_req;
        RETURN jsonb_build_object('success',true,'request_state','started','replay_ready',false,
          'reference',v_req.reference,'order_created_by_request',v_req.order_created_by_request,
          'terminal_retry_reopened',true);
      END IF;
      RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_REPLAYABLE');
    END IF;
    IF v_req.state='manual_recovery_required' THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RECOVERY_REQUIRED');
    END IF;
    IF v_req.state='no_transaction_verified' THEN
      IF v_req.manual_verified_at IS NULL OR v_req.manual_verified_at+interval '15 minutes'>now() THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RETRY_GRACE',
          'retry_after',v_req.manual_verified_at+interval '15 minutes');
      END IF;
      UPDATE public.storefront_wompi_checkout_requests SET state='started',updated_at=now()
       WHERE request_id=p_request_id RETURNING * INTO v_req;
    END IF;
    IF v_req.state='attempt_issued' THEN
      SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
       WHERE a.checkout_request_id=p_request_id AND a.attempt_reference=v_req.attempt_reference;
      SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l WHERE l.reference=p_reference;
      SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=p_reference;
      IF NOT FOUND OR v_attempt.attempt_reference IS NULL OR v_lock.reference IS NULL OR v_order.reference IS NULL OR v_attempt.status<>'INITIATED'
         OR v_attempt.transaction_id IS NOT NULL OR v_attempt.manual_disposition IS NOT NULL
         OR v_attempt.environment<>'test' OR v_attempt.currency<>'COP'
         OR v_attempt.amount_in_cents<>v_req.amount_in_cents
         OR v_req.expires_at IS NULL OR v_req.expires_at<=now()
         OR v_lock.status<>'active' OR v_lock.checkout_request_id<>p_request_id
         OR v_lock.transaction_id IS NOT NULL OR v_lock.reconciliation_required
         OR upper(coalesce(v_order.payment_status,''))<>'PENDING' OR v_order.transaction_id IS NOT NULL
         OR v_order.wompi_reconciliation_required OR v_order.coupon_reconciliation_required THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_REPLAYABLE');
      END IF;
    END IF;
    RETURN jsonb_build_object('success',true,'request_state',v_req.state,'replay_ready',false,
      'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
      'amount_in_cents',v_req.amount_in_cents,'expires_at',v_req.expires_at,
      'order_created_by_request',v_req.order_created_by_request);
  END IF;
  BEGIN
    INSERT INTO public.storefront_wompi_checkout_requests(
      request_id,reference,snapshot_hash,cart_hash,customer_phone_hash,state
    ) VALUES (p_request_id,p_reference,p_snapshot_hash,p_cart_hash,p_customer_phone_hash,'started')
    RETURNING * INTO v_req;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_ALREADY_ACTIVE');
  END;
  RETURN jsonb_build_object('success',true,'request_state','started','replay_ready',false,
    'reference',p_reference,'order_created_by_request',false);
END;
$function$;

ALTER FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text)
  TO service_role;

COMMIT;

     OR coalesce(p_snapshot_hash,'') !~ '^[0-9a-f]{64}
     OR coalesce(p_cart_hash,'') !~ '^[0-9a-f]{64}
     OR coalesce(p_customer_phone_hash,'') !~ '^[0-9a-f]{64} THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_INPUT_INVALID');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-request:'||p_request_id::text));
  IF EXISTS (SELECT 1 FROM public.storefront_wompi_checkout_cancel_tombstones t WHERE t.request_id=p_request_id) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_CANCELLED');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-reference:'||p_reference));
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-phone:'||p_customer_phone_hash));
  SELECT r.* INTO v_req FROM public.storefront_wompi_checkout_requests r
   WHERE r.request_id=p_request_id FOR UPDATE;
  IF FOUND THEN
    IF v_req.reference<>p_reference OR v_req.snapshot_hash<>p_snapshot_hash
       OR v_req.cart_hash<>p_cart_hash OR v_req.customer_phone_hash<>p_customer_phone_hash THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_SNAPSHOT_MISMATCH');
    END IF;
    IF v_req.state='cancelled' THEN RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_CANCELLED'); END IF;
    IF v_req.state='published' THEN
      SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=p_reference FOR UPDATE;
      SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l WHERE l.reference=p_reference FOR UPDATE;
      SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference ORDER BY a.attempt_number DESC LIMIT 1 FOR UPDATE;

      IF v_req.expires_at IS NULL OR v_req.expires_at<=now() THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_EXPIRED',
          'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
          'order_created_by_request',v_req.order_created_by_request);
      END IF;

      IF v_attempt.attempt_reference IS NOT NULL
         AND v_attempt.attempt_reference=v_req.attempt_reference
         AND v_attempt.status='INITIATED'
         AND v_attempt.transaction_id IS NULL
         AND v_attempt.manual_disposition IS NULL
         AND v_attempt.checkout_request_id=p_request_id
         AND lower(coalesce(v_attempt.environment,''))='test'
         AND upper(coalesce(v_attempt.currency,''))='COP'
         AND v_attempt.amount_in_cents=v_req.amount_in_cents
         AND v_order.reference IS NOT NULL
         AND upper(coalesce(v_order.payment_status,''))='PENDING'
         AND v_order.transaction_id IS NULL
         AND NOT coalesce(v_order.wompi_reconciliation_required,false)
         AND NOT coalesce(v_order.coupon_reconciliation_required,false)
         AND v_lock.reference IS NOT NULL
         AND v_lock.status='active'
         AND v_lock.checkout_request_id=p_request_id
         AND v_lock.transaction_id IS NULL
         AND NOT v_lock.reconciliation_required
         AND v_lock.expires_at>now()
         AND coalesce((public.read_storefront_wompi_return_state(
           p_request_id,v_req.reference,v_req.attempt_reference,v_req.customer_phone_hash
         )->>'safeToResume')::boolean,false)
         AND NOT EXISTS (
           SELECT 1 FROM public.storefront_wompi_payment_attempts a
            WHERE a.order_reference=p_reference
              AND a.attempt_reference<>v_attempt.attempt_reference
              AND (a.status IN ('PENDING','APPROVED','APPROVED_LATE')
                OR (a.status='INITIATED' AND a.manual_disposition IS NULL))
         ) THEN
        RETURN jsonb_build_object('success',true,'request_state','published','replay_ready',true,
          'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
          'amount_in_cents',v_req.amount_in_cents,'expires_at',v_req.expires_at,
          'order_created_by_request',v_req.order_created_by_request);
      END IF;

      SELECT count(*)>0 INTO v_has_active_payment
       FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference AND (a.status IN ('PENDING','APPROVED','APPROVED_LATE') OR (a.status='INITIATED' AND a.manual_disposition IS NULL));
      SELECT count(*)>0 AND bool_and(
          (a.status IN ('ERROR','DECLINED','VOIDED') AND a.transaction_id IS NOT NULL AND a.terminal_at IS NOT NULL AND a.terminal_at+interval '15 minutes'<=now())
          OR (a.status='EXPIRED_BEFORE_SUBMISSION' AND a.transaction_id IS NULL AND a.terminal_at IS NOT NULL AND a.terminal_at+interval '15 minutes'<=now())
          OR (a.status='INITIATED' AND a.transaction_id IS NULL AND a.manual_disposition='NO_TRANSACTION_VERIFIED' AND a.manual_verified_at IS NOT NULL AND a.manual_verified_at+interval '15 minutes'<=now())
        )
        INTO v_has_terminal_history
       FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference;
      IF v_order.reference IS NOT NULL
         AND upper(coalesce(v_order.payment_status,'')) IN ('ERROR','DECLINED','VOIDED')
         AND v_order.transaction_id IS NOT NULL
         AND NOT coalesce(v_order.wompi_reconciliation_required,false)
         AND NOT coalesce(v_order.coupon_reconciliation_required,false)
         AND v_lock.reference IS NOT NULL
         AND v_lock.status IN ('terminal_grace','released','expired')
         AND v_lock.transaction_id IS NOT NULL
         AND NOT v_lock.reconciliation_required
         AND v_attempt.attempt_reference IS NOT NULL
         AND v_attempt.status IN ('ERROR','DECLINED','VOIDED')
         AND v_attempt.transaction_id=v_order.transaction_id
         AND NOT v_has_active_payment
         AND v_has_terminal_history THEN
        UPDATE public.storefront_wompi_checkout_requests
           SET state='started',attempt_reference=NULL,amount_in_cents=NULL,expires_at=NULL,
               published_at=NULL,updated_at=now()
         WHERE request_id=p_request_id
         RETURNING * INTO v_req;
        RETURN jsonb_build_object('success',true,'request_state','started','replay_ready',false,
          'reference',v_req.reference,'order_created_by_request',v_req.order_created_by_request,
          'terminal_retry_reopened',true);
      END IF;
      RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_REPLAYABLE');
    END IF;
    IF v_req.state='manual_recovery_required' THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RECOVERY_REQUIRED');
    END IF;
    IF v_req.state='no_transaction_verified' THEN
      IF v_req.manual_verified_at IS NULL OR v_req.manual_verified_at+interval '15 minutes'>now() THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RETRY_GRACE',
          'retry_after',v_req.manual_verified_at+interval '15 minutes');
      END IF;
      UPDATE public.storefront_wompi_checkout_requests SET state='started',updated_at=now()
       WHERE request_id=p_request_id RETURNING * INTO v_req;
    END IF;
    IF v_req.state='attempt_issued' THEN
      SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
       WHERE a.checkout_request_id=p_request_id AND a.attempt_reference=v_req.attempt_reference;
      SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l WHERE l.reference=p_reference;
      SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=p_reference;
      IF NOT FOUND OR v_attempt.attempt_reference IS NULL OR v_lock.reference IS NULL OR v_order.reference IS NULL OR v_attempt.status<>'INITIATED'
         OR v_attempt.transaction_id IS NOT NULL OR v_attempt.manual_disposition IS NOT NULL
         OR v_attempt.environment<>'test' OR v_attempt.currency<>'COP'
         OR v_attempt.amount_in_cents<>v_req.amount_in_cents
         OR v_req.expires_at IS NULL OR v_req.expires_at<=now()
         OR v_lock.status<>'active' OR v_lock.checkout_request_id<>p_request_id
         OR v_lock.transaction_id IS NOT NULL OR v_lock.reconciliation_required
         OR upper(coalesce(v_order.payment_status,''))<>'PENDING' OR v_order.transaction_id IS NOT NULL
         OR v_order.wompi_reconciliation_required OR v_order.coupon_reconciliation_required THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_REPLAYABLE');
      END IF;
    END IF;
    RETURN jsonb_build_object('success',true,'request_state',v_req.state,'replay_ready',false,
      'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
      'amount_in_cents',v_req.amount_in_cents,'expires_at',v_req.expires_at,
      'order_created_by_request',v_req.order_created_by_request);
  END IF;
  BEGIN
    INSERT INTO public.storefront_wompi_checkout_requests(
      request_id,reference,snapshot_hash,cart_hash,customer_phone_hash,state
    ) VALUES (p_request_id,p_reference,p_snapshot_hash,p_cart_hash,p_customer_phone_hash,'started')
    RETURNING * INTO v_req;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_ALREADY_ACTIVE');
  END;
  RETURN jsonb_build_object('success',true,'request_state','started','replay_ready',false,
    'reference',p_reference,'order_created_by_request',false);
END;
$function$;

ALTER FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text)
  TO service_role;

COMMIT;

     OR coalesce(p_customer_phone_hash,'') !~ '^[0-9a-f]{64} THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_INPUT_INVALID');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-request:'||p_request_id::text));
  IF EXISTS (SELECT 1 FROM public.storefront_wompi_checkout_cancel_tombstones t WHERE t.request_id=p_request_id) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_CANCELLED');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-reference:'||p_reference));
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-phone:'||p_customer_phone_hash));
  SELECT r.* INTO v_req FROM public.storefront_wompi_checkout_requests r
   WHERE r.request_id=p_request_id FOR UPDATE;
  IF FOUND THEN
    IF v_req.reference<>p_reference OR v_req.snapshot_hash<>p_snapshot_hash
       OR v_req.cart_hash<>p_cart_hash OR v_req.customer_phone_hash<>p_customer_phone_hash THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_SNAPSHOT_MISMATCH');
    END IF;
    IF v_req.state='cancelled' THEN RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_CANCELLED'); END IF;
    IF v_req.state='published' THEN
      SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=p_reference FOR UPDATE;
      SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l WHERE l.reference=p_reference FOR UPDATE;
      SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference ORDER BY a.attempt_number DESC LIMIT 1 FOR UPDATE;

      IF v_req.expires_at IS NULL OR v_req.expires_at<=now() THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_EXPIRED',
          'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
          'order_created_by_request',v_req.order_created_by_request);
      END IF;

      IF v_attempt.attempt_reference IS NOT NULL
         AND v_attempt.attempt_reference=v_req.attempt_reference
         AND v_attempt.status='INITIATED'
         AND v_attempt.transaction_id IS NULL
         AND v_attempt.manual_disposition IS NULL
         AND v_attempt.checkout_request_id=p_request_id
         AND lower(coalesce(v_attempt.environment,''))='test'
         AND upper(coalesce(v_attempt.currency,''))='COP'
         AND v_attempt.amount_in_cents=v_req.amount_in_cents
         AND v_order.reference IS NOT NULL
         AND upper(coalesce(v_order.payment_status,''))='PENDING'
         AND v_order.transaction_id IS NULL
         AND NOT coalesce(v_order.wompi_reconciliation_required,false)
         AND NOT coalesce(v_order.coupon_reconciliation_required,false)
         AND v_lock.reference IS NOT NULL
         AND v_lock.status='active'
         AND v_lock.checkout_request_id=p_request_id
         AND v_lock.transaction_id IS NULL
         AND NOT v_lock.reconciliation_required
         AND v_lock.expires_at>now()
         AND coalesce((public.read_storefront_wompi_return_state(
           p_request_id,v_req.reference,v_req.attempt_reference,v_req.customer_phone_hash
         )->>'safeToResume')::boolean,false)
         AND NOT EXISTS (
           SELECT 1 FROM public.storefront_wompi_payment_attempts a
            WHERE a.order_reference=p_reference
              AND a.attempt_reference<>v_attempt.attempt_reference
              AND (a.status IN ('PENDING','APPROVED','APPROVED_LATE')
                OR (a.status='INITIATED' AND a.manual_disposition IS NULL))
         ) THEN
        RETURN jsonb_build_object('success',true,'request_state','published','replay_ready',true,
          'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
          'amount_in_cents',v_req.amount_in_cents,'expires_at',v_req.expires_at,
          'order_created_by_request',v_req.order_created_by_request);
      END IF;

      SELECT count(*)>0 INTO v_has_active_payment
       FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference AND (a.status IN ('PENDING','APPROVED','APPROVED_LATE') OR (a.status='INITIATED' AND a.manual_disposition IS NULL));
      SELECT count(*)>0 AND bool_and(
          (a.status IN ('ERROR','DECLINED','VOIDED') AND a.transaction_id IS NOT NULL AND a.terminal_at IS NOT NULL AND a.terminal_at+interval '15 minutes'<=now())
          OR (a.status='EXPIRED_BEFORE_SUBMISSION' AND a.transaction_id IS NULL AND a.terminal_at IS NOT NULL AND a.terminal_at+interval '15 minutes'<=now())
          OR (a.status='INITIATED' AND a.transaction_id IS NULL AND a.manual_disposition='NO_TRANSACTION_VERIFIED' AND a.manual_verified_at IS NOT NULL AND a.manual_verified_at+interval '15 minutes'<=now())
        )
        INTO v_has_terminal_history
       FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference;
      IF v_order.reference IS NOT NULL
         AND upper(coalesce(v_order.payment_status,'')) IN ('ERROR','DECLINED','VOIDED')
         AND v_order.transaction_id IS NOT NULL
         AND NOT coalesce(v_order.wompi_reconciliation_required,false)
         AND NOT coalesce(v_order.coupon_reconciliation_required,false)
         AND v_lock.reference IS NOT NULL
         AND v_lock.status IN ('terminal_grace','released','expired')
         AND v_lock.transaction_id IS NOT NULL
         AND NOT v_lock.reconciliation_required
         AND v_attempt.attempt_reference IS NOT NULL
         AND v_attempt.status IN ('ERROR','DECLINED','VOIDED')
         AND v_attempt.transaction_id=v_order.transaction_id
         AND NOT v_has_active_payment
         AND v_has_terminal_history THEN
        UPDATE public.storefront_wompi_checkout_requests
           SET state='started',attempt_reference=NULL,amount_in_cents=NULL,expires_at=NULL,
               published_at=NULL,updated_at=now()
         WHERE request_id=p_request_id
         RETURNING * INTO v_req;
        RETURN jsonb_build_object('success',true,'request_state','started','replay_ready',false,
          'reference',v_req.reference,'order_created_by_request',v_req.order_created_by_request,
          'terminal_retry_reopened',true);
      END IF;
      RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_REPLAYABLE');
    END IF;
    IF v_req.state='manual_recovery_required' THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RECOVERY_REQUIRED');
    END IF;
    IF v_req.state='no_transaction_verified' THEN
      IF v_req.manual_verified_at IS NULL OR v_req.manual_verified_at+interval '15 minutes'>now() THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RETRY_GRACE',
          'retry_after',v_req.manual_verified_at+interval '15 minutes');
      END IF;
      UPDATE public.storefront_wompi_checkout_requests SET state='started',updated_at=now()
       WHERE request_id=p_request_id RETURNING * INTO v_req;
    END IF;
    IF v_req.state='attempt_issued' THEN
      SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
       WHERE a.checkout_request_id=p_request_id AND a.attempt_reference=v_req.attempt_reference;
      SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l WHERE l.reference=p_reference;
      SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=p_reference;
      IF NOT FOUND OR v_attempt.attempt_reference IS NULL OR v_lock.reference IS NULL OR v_order.reference IS NULL OR v_attempt.status<>'INITIATED'
         OR v_attempt.transaction_id IS NOT NULL OR v_attempt.manual_disposition IS NOT NULL
         OR v_attempt.environment<>'test' OR v_attempt.currency<>'COP'
         OR v_attempt.amount_in_cents<>v_req.amount_in_cents
         OR v_req.expires_at IS NULL OR v_req.expires_at<=now()
         OR v_lock.status<>'active' OR v_lock.checkout_request_id<>p_request_id
         OR v_lock.transaction_id IS NOT NULL OR v_lock.reconciliation_required
         OR upper(coalesce(v_order.payment_status,''))<>'PENDING' OR v_order.transaction_id IS NOT NULL
         OR v_order.wompi_reconciliation_required OR v_order.coupon_reconciliation_required THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_REPLAYABLE');
      END IF;
    END IF;
    RETURN jsonb_build_object('success',true,'request_state',v_req.state,'replay_ready',false,
      'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
      'amount_in_cents',v_req.amount_in_cents,'expires_at',v_req.expires_at,
      'order_created_by_request',v_req.order_created_by_request);
  END IF;
  BEGIN
    INSERT INTO public.storefront_wompi_checkout_requests(
      request_id,reference,snapshot_hash,cart_hash,customer_phone_hash,state
    ) VALUES (p_request_id,p_reference,p_snapshot_hash,p_cart_hash,p_customer_phone_hash,'started')
    RETURNING * INTO v_req;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_ALREADY_ACTIVE');
  END;
  RETURN jsonb_build_object('success',true,'request_state','started','replay_ready',false,
    'reference',p_reference,'order_created_by_request',false);
END;
$function$;

ALTER FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text)
  TO service_role;

COMMIT;

     OR coalesce(p_snapshot_hash,'') !~ '^[0-9a-f]{64}
     OR coalesce(p_cart_hash,'') !~ '^[0-9a-f]{64}
     OR coalesce(p_customer_phone_hash,'') !~ '^[0-9a-f]{64} THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_INPUT_INVALID');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-request:'||p_request_id::text));
  IF EXISTS (SELECT 1 FROM public.storefront_wompi_checkout_cancel_tombstones t WHERE t.request_id=p_request_id) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_CANCELLED');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-reference:'||p_reference));
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-phone:'||p_customer_phone_hash));
  SELECT r.* INTO v_req FROM public.storefront_wompi_checkout_requests r
   WHERE r.request_id=p_request_id FOR UPDATE;
  IF FOUND THEN
    IF v_req.reference<>p_reference OR v_req.snapshot_hash<>p_snapshot_hash
       OR v_req.cart_hash<>p_cart_hash OR v_req.customer_phone_hash<>p_customer_phone_hash THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_SNAPSHOT_MISMATCH');
    END IF;
    IF v_req.state='cancelled' THEN RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_CANCELLED'); END IF;
    IF v_req.state='published' THEN
      SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=p_reference FOR UPDATE;
      SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l WHERE l.reference=p_reference FOR UPDATE;
      SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference ORDER BY a.attempt_number DESC LIMIT 1 FOR UPDATE;

      IF v_req.expires_at IS NULL OR v_req.expires_at<=now() THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_EXPIRED',
          'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
          'order_created_by_request',v_req.order_created_by_request);
      END IF;

      IF v_attempt.attempt_reference IS NOT NULL
         AND v_attempt.attempt_reference=v_req.attempt_reference
         AND v_attempt.status='INITIATED'
         AND v_attempt.transaction_id IS NULL
         AND v_attempt.manual_disposition IS NULL
         AND v_attempt.checkout_request_id=p_request_id
         AND lower(coalesce(v_attempt.environment,''))='test'
         AND upper(coalesce(v_attempt.currency,''))='COP'
         AND v_attempt.amount_in_cents=v_req.amount_in_cents
         AND v_order.reference IS NOT NULL
         AND upper(coalesce(v_order.payment_status,''))='PENDING'
         AND v_order.transaction_id IS NULL
         AND NOT coalesce(v_order.wompi_reconciliation_required,false)
         AND NOT coalesce(v_order.coupon_reconciliation_required,false)
         AND v_lock.reference IS NOT NULL
         AND v_lock.status='active'
         AND v_lock.checkout_request_id=p_request_id
         AND v_lock.transaction_id IS NULL
         AND NOT v_lock.reconciliation_required
         AND v_lock.expires_at>now()
         AND coalesce((public.read_storefront_wompi_return_state(
           p_request_id,v_req.reference,v_req.attempt_reference,v_req.customer_phone_hash
         )->>'safeToResume')::boolean,false)
         AND NOT EXISTS (
           SELECT 1 FROM public.storefront_wompi_payment_attempts a
            WHERE a.order_reference=p_reference
              AND a.attempt_reference<>v_attempt.attempt_reference
              AND (a.status IN ('PENDING','APPROVED','APPROVED_LATE')
                OR (a.status='INITIATED' AND a.manual_disposition IS NULL))
         ) THEN
        RETURN jsonb_build_object('success',true,'request_state','published','replay_ready',true,
          'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
          'amount_in_cents',v_req.amount_in_cents,'expires_at',v_req.expires_at,
          'order_created_by_request',v_req.order_created_by_request);
      END IF;

      SELECT count(*)>0 INTO v_has_active_payment
       FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference AND (a.status IN ('PENDING','APPROVED','APPROVED_LATE') OR (a.status='INITIATED' AND a.manual_disposition IS NULL));
      SELECT count(*)>0 AND bool_and(
          (a.status IN ('ERROR','DECLINED','VOIDED') AND a.transaction_id IS NOT NULL AND a.terminal_at IS NOT NULL AND a.terminal_at+interval '15 minutes'<=now())
          OR (a.status='EXPIRED_BEFORE_SUBMISSION' AND a.transaction_id IS NULL AND a.terminal_at IS NOT NULL AND a.terminal_at+interval '15 minutes'<=now())
          OR (a.status='INITIATED' AND a.transaction_id IS NULL AND a.manual_disposition='NO_TRANSACTION_VERIFIED' AND a.manual_verified_at IS NOT NULL AND a.manual_verified_at+interval '15 minutes'<=now())
        )
        INTO v_has_terminal_history
       FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference;
      IF v_order.reference IS NOT NULL
         AND upper(coalesce(v_order.payment_status,'')) IN ('ERROR','DECLINED','VOIDED')
         AND v_order.transaction_id IS NOT NULL
         AND NOT coalesce(v_order.wompi_reconciliation_required,false)
         AND NOT coalesce(v_order.coupon_reconciliation_required,false)
         AND v_lock.reference IS NOT NULL
         AND v_lock.status IN ('terminal_grace','released','expired')
         AND v_lock.transaction_id IS NOT NULL
         AND NOT v_lock.reconciliation_required
         AND v_attempt.attempt_reference IS NOT NULL
         AND v_attempt.status IN ('ERROR','DECLINED','VOIDED')
         AND v_attempt.transaction_id=v_order.transaction_id
         AND NOT v_has_active_payment
         AND v_has_terminal_history THEN
        UPDATE public.storefront_wompi_checkout_requests
           SET state='started',attempt_reference=NULL,amount_in_cents=NULL,expires_at=NULL,
               published_at=NULL,updated_at=now()
         WHERE request_id=p_request_id
         RETURNING * INTO v_req;
        RETURN jsonb_build_object('success',true,'request_state','started','replay_ready',false,
          'reference',v_req.reference,'order_created_by_request',v_req.order_created_by_request,
          'terminal_retry_reopened',true);
      END IF;
      RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_REPLAYABLE');
    END IF;
    IF v_req.state='manual_recovery_required' THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RECOVERY_REQUIRED');
    END IF;
    IF v_req.state='no_transaction_verified' THEN
      IF v_req.manual_verified_at IS NULL OR v_req.manual_verified_at+interval '15 minutes'>now() THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RETRY_GRACE',
          'retry_after',v_req.manual_verified_at+interval '15 minutes');
      END IF;
      UPDATE public.storefront_wompi_checkout_requests SET state='started',updated_at=now()
       WHERE request_id=p_request_id RETURNING * INTO v_req;
    END IF;
    IF v_req.state='attempt_issued' THEN
      SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
       WHERE a.checkout_request_id=p_request_id AND a.attempt_reference=v_req.attempt_reference;
      SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l WHERE l.reference=p_reference;
      SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=p_reference;
      IF NOT FOUND OR v_attempt.attempt_reference IS NULL OR v_lock.reference IS NULL OR v_order.reference IS NULL OR v_attempt.status<>'INITIATED'
         OR v_attempt.transaction_id IS NOT NULL OR v_attempt.manual_disposition IS NOT NULL
         OR v_attempt.environment<>'test' OR v_attempt.currency<>'COP'
         OR v_attempt.amount_in_cents<>v_req.amount_in_cents
         OR v_req.expires_at IS NULL OR v_req.expires_at<=now()
         OR v_lock.status<>'active' OR v_lock.checkout_request_id<>p_request_id
         OR v_lock.transaction_id IS NOT NULL OR v_lock.reconciliation_required
         OR upper(coalesce(v_order.payment_status,''))<>'PENDING' OR v_order.transaction_id IS NOT NULL
         OR v_order.wompi_reconciliation_required OR v_order.coupon_reconciliation_required THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_REPLAYABLE');
      END IF;
    END IF;
    RETURN jsonb_build_object('success',true,'request_state',v_req.state,'replay_ready',false,
      'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
      'amount_in_cents',v_req.amount_in_cents,'expires_at',v_req.expires_at,
      'order_created_by_request',v_req.order_created_by_request);
  END IF;
  BEGIN
    INSERT INTO public.storefront_wompi_checkout_requests(
      request_id,reference,snapshot_hash,cart_hash,customer_phone_hash,state
    ) VALUES (p_request_id,p_reference,p_snapshot_hash,p_cart_hash,p_customer_phone_hash,'started')
    RETURNING * INTO v_req;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_ALREADY_ACTIVE');
  END;
  RETURN jsonb_build_object('success',true,'request_state','started','replay_ready',false,
    'reference',p_reference,'order_created_by_request',false);
END;
$function$;

ALTER FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text)
  TO service_role;

COMMIT;

     OR coalesce(p_cart_hash,'') !~ '^[0-9a-f]{64}
     OR coalesce(p_customer_phone_hash,'') !~ '^[0-9a-f]{64} THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_INPUT_INVALID');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-request:'||p_request_id::text));
  IF EXISTS (SELECT 1 FROM public.storefront_wompi_checkout_cancel_tombstones t WHERE t.request_id=p_request_id) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_CANCELLED');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-reference:'||p_reference));
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-phone:'||p_customer_phone_hash));
  SELECT r.* INTO v_req FROM public.storefront_wompi_checkout_requests r
   WHERE r.request_id=p_request_id FOR UPDATE;
  IF FOUND THEN
    IF v_req.reference<>p_reference OR v_req.snapshot_hash<>p_snapshot_hash
       OR v_req.cart_hash<>p_cart_hash OR v_req.customer_phone_hash<>p_customer_phone_hash THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_SNAPSHOT_MISMATCH');
    END IF;
    IF v_req.state='cancelled' THEN RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_CANCELLED'); END IF;
    IF v_req.state='published' THEN
      SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=p_reference FOR UPDATE;
      SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l WHERE l.reference=p_reference FOR UPDATE;
      SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference ORDER BY a.attempt_number DESC LIMIT 1 FOR UPDATE;

      IF v_req.expires_at IS NULL OR v_req.expires_at<=now() THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_EXPIRED',
          'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
          'order_created_by_request',v_req.order_created_by_request);
      END IF;

      IF v_attempt.attempt_reference IS NOT NULL
         AND v_attempt.attempt_reference=v_req.attempt_reference
         AND v_attempt.status='INITIATED'
         AND v_attempt.transaction_id IS NULL
         AND v_attempt.manual_disposition IS NULL
         AND v_attempt.checkout_request_id=p_request_id
         AND lower(coalesce(v_attempt.environment,''))='test'
         AND upper(coalesce(v_attempt.currency,''))='COP'
         AND v_attempt.amount_in_cents=v_req.amount_in_cents
         AND v_order.reference IS NOT NULL
         AND upper(coalesce(v_order.payment_status,''))='PENDING'
         AND v_order.transaction_id IS NULL
         AND NOT coalesce(v_order.wompi_reconciliation_required,false)
         AND NOT coalesce(v_order.coupon_reconciliation_required,false)
         AND v_lock.reference IS NOT NULL
         AND v_lock.status='active'
         AND v_lock.checkout_request_id=p_request_id
         AND v_lock.transaction_id IS NULL
         AND NOT v_lock.reconciliation_required
         AND v_lock.expires_at>now()
         AND coalesce((public.read_storefront_wompi_return_state(
           p_request_id,v_req.reference,v_req.attempt_reference,v_req.customer_phone_hash
         )->>'safeToResume')::boolean,false)
         AND NOT EXISTS (
           SELECT 1 FROM public.storefront_wompi_payment_attempts a
            WHERE a.order_reference=p_reference
              AND a.attempt_reference<>v_attempt.attempt_reference
              AND (a.status IN ('PENDING','APPROVED','APPROVED_LATE')
                OR (a.status='INITIATED' AND a.manual_disposition IS NULL))
         ) THEN
        RETURN jsonb_build_object('success',true,'request_state','published','replay_ready',true,
          'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
          'amount_in_cents',v_req.amount_in_cents,'expires_at',v_req.expires_at,
          'order_created_by_request',v_req.order_created_by_request);
      END IF;

      SELECT count(*)>0 INTO v_has_active_payment
       FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference AND (a.status IN ('PENDING','APPROVED','APPROVED_LATE') OR (a.status='INITIATED' AND a.manual_disposition IS NULL));
      SELECT count(*)>0 AND bool_and(
          (a.status IN ('ERROR','DECLINED','VOIDED') AND a.transaction_id IS NOT NULL AND a.terminal_at IS NOT NULL AND a.terminal_at+interval '15 minutes'<=now())
          OR (a.status='EXPIRED_BEFORE_SUBMISSION' AND a.transaction_id IS NULL AND a.terminal_at IS NOT NULL AND a.terminal_at+interval '15 minutes'<=now())
          OR (a.status='INITIATED' AND a.transaction_id IS NULL AND a.manual_disposition='NO_TRANSACTION_VERIFIED' AND a.manual_verified_at IS NOT NULL AND a.manual_verified_at+interval '15 minutes'<=now())
        )
        INTO v_has_terminal_history
       FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference;
      IF v_order.reference IS NOT NULL
         AND upper(coalesce(v_order.payment_status,'')) IN ('ERROR','DECLINED','VOIDED')
         AND v_order.transaction_id IS NOT NULL
         AND NOT coalesce(v_order.wompi_reconciliation_required,false)
         AND NOT coalesce(v_order.coupon_reconciliation_required,false)
         AND v_lock.reference IS NOT NULL
         AND v_lock.status IN ('terminal_grace','released','expired')
         AND v_lock.transaction_id IS NOT NULL
         AND NOT v_lock.reconciliation_required
         AND v_attempt.attempt_reference IS NOT NULL
         AND v_attempt.status IN ('ERROR','DECLINED','VOIDED')
         AND v_attempt.transaction_id=v_order.transaction_id
         AND NOT v_has_active_payment
         AND v_has_terminal_history THEN
        UPDATE public.storefront_wompi_checkout_requests
           SET state='started',attempt_reference=NULL,amount_in_cents=NULL,expires_at=NULL,
               published_at=NULL,updated_at=now()
         WHERE request_id=p_request_id
         RETURNING * INTO v_req;
        RETURN jsonb_build_object('success',true,'request_state','started','replay_ready',false,
          'reference',v_req.reference,'order_created_by_request',v_req.order_created_by_request,
          'terminal_retry_reopened',true);
      END IF;
      RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_REPLAYABLE');
    END IF;
    IF v_req.state='manual_recovery_required' THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RECOVERY_REQUIRED');
    END IF;
    IF v_req.state='no_transaction_verified' THEN
      IF v_req.manual_verified_at IS NULL OR v_req.manual_verified_at+interval '15 minutes'>now() THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RETRY_GRACE',
          'retry_after',v_req.manual_verified_at+interval '15 minutes');
      END IF;
      UPDATE public.storefront_wompi_checkout_requests SET state='started',updated_at=now()
       WHERE request_id=p_request_id RETURNING * INTO v_req;
    END IF;
    IF v_req.state='attempt_issued' THEN
      SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
       WHERE a.checkout_request_id=p_request_id AND a.attempt_reference=v_req.attempt_reference;
      SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l WHERE l.reference=p_reference;
      SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=p_reference;
      IF NOT FOUND OR v_attempt.attempt_reference IS NULL OR v_lock.reference IS NULL OR v_order.reference IS NULL OR v_attempt.status<>'INITIATED'
         OR v_attempt.transaction_id IS NOT NULL OR v_attempt.manual_disposition IS NOT NULL
         OR v_attempt.environment<>'test' OR v_attempt.currency<>'COP'
         OR v_attempt.amount_in_cents<>v_req.amount_in_cents
         OR v_req.expires_at IS NULL OR v_req.expires_at<=now()
         OR v_lock.status<>'active' OR v_lock.checkout_request_id<>p_request_id
         OR v_lock.transaction_id IS NOT NULL OR v_lock.reconciliation_required
         OR upper(coalesce(v_order.payment_status,''))<>'PENDING' OR v_order.transaction_id IS NOT NULL
         OR v_order.wompi_reconciliation_required OR v_order.coupon_reconciliation_required THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_REPLAYABLE');
      END IF;
    END IF;
    RETURN jsonb_build_object('success',true,'request_state',v_req.state,'replay_ready',false,
      'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
      'amount_in_cents',v_req.amount_in_cents,'expires_at',v_req.expires_at,
      'order_created_by_request',v_req.order_created_by_request);
  END IF;
  BEGIN
    INSERT INTO public.storefront_wompi_checkout_requests(
      request_id,reference,snapshot_hash,cart_hash,customer_phone_hash,state
    ) VALUES (p_request_id,p_reference,p_snapshot_hash,p_cart_hash,p_customer_phone_hash,'started')
    RETURNING * INTO v_req;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_ALREADY_ACTIVE');
  END;
  RETURN jsonb_build_object('success',true,'request_state','started','replay_ready',false,
    'reference',p_reference,'order_created_by_request',false);
END;
$function$;

ALTER FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text)
  TO service_role;

COMMIT;

     OR coalesce(p_snapshot_hash,'') !~ '^[0-9a-f]{64}
     OR coalesce(p_cart_hash,'') !~ '^[0-9a-f]{64}
     OR coalesce(p_customer_phone_hash,'') !~ '^[0-9a-f]{64} THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_INPUT_INVALID');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-request:'||p_request_id::text));
  IF EXISTS (SELECT 1 FROM public.storefront_wompi_checkout_cancel_tombstones t WHERE t.request_id=p_request_id) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_CANCELLED');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-reference:'||p_reference));
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-phone:'||p_customer_phone_hash));
  SELECT r.* INTO v_req FROM public.storefront_wompi_checkout_requests r
   WHERE r.request_id=p_request_id FOR UPDATE;
  IF FOUND THEN
    IF v_req.reference<>p_reference OR v_req.snapshot_hash<>p_snapshot_hash
       OR v_req.cart_hash<>p_cart_hash OR v_req.customer_phone_hash<>p_customer_phone_hash THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_SNAPSHOT_MISMATCH');
    END IF;
    IF v_req.state='cancelled' THEN RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_CANCELLED'); END IF;
    IF v_req.state='published' THEN
      SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=p_reference FOR UPDATE;
      SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l WHERE l.reference=p_reference FOR UPDATE;
      SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference ORDER BY a.attempt_number DESC LIMIT 1 FOR UPDATE;

      IF v_req.expires_at IS NULL OR v_req.expires_at<=now() THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_EXPIRED',
          'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
          'order_created_by_request',v_req.order_created_by_request);
      END IF;

      IF v_attempt.attempt_reference IS NOT NULL
         AND v_attempt.attempt_reference=v_req.attempt_reference
         AND v_attempt.status='INITIATED'
         AND v_attempt.transaction_id IS NULL
         AND v_attempt.manual_disposition IS NULL
         AND v_attempt.checkout_request_id=p_request_id
         AND lower(coalesce(v_attempt.environment,''))='test'
         AND upper(coalesce(v_attempt.currency,''))='COP'
         AND v_attempt.amount_in_cents=v_req.amount_in_cents
         AND v_order.reference IS NOT NULL
         AND upper(coalesce(v_order.payment_status,''))='PENDING'
         AND v_order.transaction_id IS NULL
         AND NOT coalesce(v_order.wompi_reconciliation_required,false)
         AND NOT coalesce(v_order.coupon_reconciliation_required,false)
         AND v_lock.reference IS NOT NULL
         AND v_lock.status='active'
         AND v_lock.checkout_request_id=p_request_id
         AND v_lock.transaction_id IS NULL
         AND NOT v_lock.reconciliation_required
         AND v_lock.expires_at>now()
         AND coalesce((public.read_storefront_wompi_return_state(
           p_request_id,v_req.reference,v_req.attempt_reference,v_req.customer_phone_hash
         )->>'safeToResume')::boolean,false)
         AND NOT EXISTS (
           SELECT 1 FROM public.storefront_wompi_payment_attempts a
            WHERE a.order_reference=p_reference
              AND a.attempt_reference<>v_attempt.attempt_reference
              AND (a.status IN ('PENDING','APPROVED','APPROVED_LATE')
                OR (a.status='INITIATED' AND a.manual_disposition IS NULL))
         ) THEN
        RETURN jsonb_build_object('success',true,'request_state','published','replay_ready',true,
          'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
          'amount_in_cents',v_req.amount_in_cents,'expires_at',v_req.expires_at,
          'order_created_by_request',v_req.order_created_by_request);
      END IF;

      SELECT count(*)>0 INTO v_has_active_payment
       FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference AND (a.status IN ('PENDING','APPROVED','APPROVED_LATE') OR (a.status='INITIATED' AND a.manual_disposition IS NULL));
      SELECT count(*)>0 AND bool_and(
          (a.status IN ('ERROR','DECLINED','VOIDED') AND a.transaction_id IS NOT NULL AND a.terminal_at IS NOT NULL AND a.terminal_at+interval '15 minutes'<=now())
          OR (a.status='EXPIRED_BEFORE_SUBMISSION' AND a.transaction_id IS NULL AND a.terminal_at IS NOT NULL AND a.terminal_at+interval '15 minutes'<=now())
          OR (a.status='INITIATED' AND a.transaction_id IS NULL AND a.manual_disposition='NO_TRANSACTION_VERIFIED' AND a.manual_verified_at IS NOT NULL AND a.manual_verified_at+interval '15 minutes'<=now())
        )
        INTO v_has_terminal_history
       FROM public.storefront_wompi_payment_attempts a
       WHERE a.order_reference=p_reference;
      IF v_order.reference IS NOT NULL
         AND upper(coalesce(v_order.payment_status,'')) IN ('ERROR','DECLINED','VOIDED')
         AND v_order.transaction_id IS NOT NULL
         AND NOT coalesce(v_order.wompi_reconciliation_required,false)
         AND NOT coalesce(v_order.coupon_reconciliation_required,false)
         AND v_lock.reference IS NOT NULL
         AND v_lock.status IN ('terminal_grace','released','expired')
         AND v_lock.transaction_id IS NOT NULL
         AND NOT v_lock.reconciliation_required
         AND v_attempt.attempt_reference IS NOT NULL
         AND v_attempt.status IN ('ERROR','DECLINED','VOIDED')
         AND v_attempt.transaction_id=v_order.transaction_id
         AND NOT v_has_active_payment
         AND v_has_terminal_history THEN
        UPDATE public.storefront_wompi_checkout_requests
           SET state='started',attempt_reference=NULL,amount_in_cents=NULL,expires_at=NULL,
               published_at=NULL,updated_at=now()
         WHERE request_id=p_request_id
         RETURNING * INTO v_req;
        RETURN jsonb_build_object('success',true,'request_state','started','replay_ready',false,
          'reference',v_req.reference,'order_created_by_request',v_req.order_created_by_request,
          'terminal_retry_reopened',true);
      END IF;
      RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_REPLAYABLE');
    END IF;
    IF v_req.state='manual_recovery_required' THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RECOVERY_REQUIRED');
    END IF;
    IF v_req.state='no_transaction_verified' THEN
      IF v_req.manual_verified_at IS NULL OR v_req.manual_verified_at+interval '15 minutes'>now() THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RETRY_GRACE',
          'retry_after',v_req.manual_verified_at+interval '15 minutes');
      END IF;
      UPDATE public.storefront_wompi_checkout_requests SET state='started',updated_at=now()
       WHERE request_id=p_request_id RETURNING * INTO v_req;
    END IF;
    IF v_req.state='attempt_issued' THEN
      SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
       WHERE a.checkout_request_id=p_request_id AND a.attempt_reference=v_req.attempt_reference;
      SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l WHERE l.reference=p_reference;
      SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=p_reference;
      IF NOT FOUND OR v_attempt.attempt_reference IS NULL OR v_lock.reference IS NULL OR v_order.reference IS NULL OR v_attempt.status<>'INITIATED'
         OR v_attempt.transaction_id IS NOT NULL OR v_attempt.manual_disposition IS NOT NULL
         OR v_attempt.environment<>'test' OR v_attempt.currency<>'COP'
         OR v_attempt.amount_in_cents<>v_req.amount_in_cents
         OR v_req.expires_at IS NULL OR v_req.expires_at<=now()
         OR v_lock.status<>'active' OR v_lock.checkout_request_id<>p_request_id
         OR v_lock.transaction_id IS NOT NULL OR v_lock.reconciliation_required
         OR upper(coalesce(v_order.payment_status,''))<>'PENDING' OR v_order.transaction_id IS NOT NULL
         OR v_order.wompi_reconciliation_required OR v_order.coupon_reconciliation_required THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_REPLAYABLE');
      END IF;
    END IF;
    RETURN jsonb_build_object('success',true,'request_state',v_req.state,'replay_ready',false,
      'reference',v_req.reference,'attempt_reference',v_req.attempt_reference,
      'amount_in_cents',v_req.amount_in_cents,'expires_at',v_req.expires_at,
      'order_created_by_request',v_req.order_created_by_request);
  END IF;
  BEGIN
    INSERT INTO public.storefront_wompi_checkout_requests(
      request_id,reference,snapshot_hash,cart_hash,customer_phone_hash,state
    ) VALUES (p_request_id,p_reference,p_snapshot_hash,p_cart_hash,p_customer_phone_hash,'started')
    RETURNING * INTO v_req;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_ALREADY_ACTIVE');
  END;
  RETURN jsonb_build_object('success',true,'request_state','started','replay_ready',false,
    'reference',p_reference,'order_created_by_request',false);
END;
$function$;

ALTER FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text)
  TO service_role;

COMMIT;
