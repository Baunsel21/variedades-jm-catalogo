BEGIN;

-- Sandbox-only: a browser return may reuse the exact hosted Wompi session while
-- it is still valid. Once expired, the Edge Function must use the existing
-- renew_storefront_wompi_expired_session path; this RPC never creates a retry.
CREATE OR REPLACE FUNCTION public.start_storefront_wompi_checkout_request(
  p_request_id uuid,p_reference text,p_snapshot_hash text,p_cart_hash text,p_customer_phone_hash text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
DECLARE
  v_req public.storefront_wompi_checkout_requests%ROWTYPE;
  v_attempt public.storefront_wompi_payment_attempts%ROWTYPE;
  v_lock public.storefront_wompi_checkout_locks%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_has_terminal_history boolean:=false;
  v_has_active_payment boolean:=false;
BEGIN
  IF p_request_id IS NULL OR coalesce(p_reference,'') !~ '^[A-Za-z0-9_-]{1,120}$'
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
         OR v_attempt.environment<>'prod' OR v_attempt.currency<>'COP'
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

REVOKE ALL ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text) TO service_role;

COMMIT;
