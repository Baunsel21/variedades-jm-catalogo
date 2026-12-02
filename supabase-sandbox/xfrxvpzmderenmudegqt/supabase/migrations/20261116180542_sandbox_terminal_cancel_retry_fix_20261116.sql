BEGIN;

CREATE OR REPLACE FUNCTION public.cancel_storefront_wompi_checkout_request(p_request_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
DECLARE
  v_req public.storefront_wompi_checkout_requests%ROWTYPE;
  v_lock public.storefront_wompi_checkout_locks%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_attempt public.storefront_wompi_payment_attempts%ROWTYPE;
  v_order_attempt public.storefront_wompi_payment_attempts%ROWTYPE;
  v_has_order boolean:=false;
  v_has_attempt boolean:=false;
  v_has_order_attempt boolean:=false;
  v_has_lock boolean:=false;
  v_released boolean:=false;
BEGIN
  IF p_request_id IS NULL THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_ID_REQUIRED');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-request:'||p_request_id::text));
  SELECT r.* INTO v_req FROM public.storefront_wompi_checkout_requests r WHERE r.request_id=p_request_id;
  IF NOT FOUND THEN
    INSERT INTO public.storefront_wompi_checkout_cancel_tombstones(request_id)
    VALUES(p_request_id) ON CONFLICT(request_id) DO NOTHING;
    RETURN jsonb_build_object('success',true,'state','cancelled','released',false,'tombstone',true,'idempotent',true);
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-reference:'||v_req.reference));
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-phone:'||v_req.customer_phone_hash));
  SELECT r.* INTO v_req FROM public.storefront_wompi_checkout_requests r
   WHERE r.request_id=p_request_id FOR UPDATE;
  IF v_req.state='cancelled' THEN
    RETURN jsonb_build_object('success',true,'state','cancelled','idempotent',true);
  END IF;

  SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
   WHERE a.checkout_request_id=p_request_id AND a.attempt_reference=v_req.attempt_reference FOR UPDATE;
  v_has_attempt:=FOUND;
  SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=v_req.reference FOR UPDATE;
  v_has_order:=FOUND;

  -- A request that owns the terminal attempt may be fenced as terminal, but the
  -- order, reservation and ledger are retained. The retry RPC enforces the grace window.
  IF v_has_attempt AND v_attempt.status IN ('ERROR','DECLINED','VOIDED')
     AND v_attempt.transaction_id IS NOT NULL AND v_attempt.environment='test' AND v_attempt.currency='COP'
     AND v_attempt.verified_at IS NOT NULL AND v_attempt.terminal_at IS NOT NULL
     AND v_has_order AND v_attempt.amount_in_cents=round(v_order.total::numeric*100)::bigint
     AND v_order.transaction_id=v_attempt.transaction_id AND upper(coalesce(v_order.payment_status,''))=v_attempt.status
     AND NOT coalesce(v_order.wompi_reconciliation_required,false)
     AND NOT coalesce(v_order.coupon_reconciliation_required,false) THEN
    UPDATE public.storefront_wompi_checkout_requests
       SET state='terminal',cancel_requested_at=coalesce(cancel_requested_at,now()),updated_at=now()
     WHERE request_id=p_request_id;
    RETURN jsonb_build_object('success',true,'state','terminal','released',false,'manual_recovery_required',false,
      'reason','Verified terminal attempt retained; any retry must pass the terminal ledger and 15-minute gate.');
  END IF;

  -- A later idempotency request may refer to the same pre-existing order after
  -- its prior Wompi attempt has ended. If the exact cart/phone/amount and the
  -- provider-linked terminal ledger all match, mark only this request terminal;
  -- never release the existing reservation or rewrite the paid/order state.
  IF NOT v_has_attempt AND NOT v_req.order_created_by_request AND v_has_order
     AND v_req.state IN ('started','lock_active','prepared','claimed')
     AND lower(coalesce(v_order.payment_method,''))='wompi'
     AND upper(coalesce(v_order.payment_status,'')) IN ('ERROR','DECLINED','VOIDED')
     AND v_order.transaction_id IS NOT NULL
     AND NOT coalesce(v_order.wompi_reconciliation_required,false)
     AND NOT coalesce(v_order.coupon_reconciliation_required,false) THEN
    SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l
     WHERE l.reference=v_req.reference FOR UPDATE;
    v_has_lock:=FOUND;
    SELECT a.* INTO v_order_attempt FROM public.storefront_wompi_payment_attempts a
     WHERE a.order_reference=v_req.reference
     ORDER BY a.attempt_number DESC LIMIT 1 FOR UPDATE;
    v_has_order_attempt:=FOUND;
    IF v_has_lock AND v_has_order_attempt
       AND v_order_attempt.status IN ('ERROR','DECLINED','VOIDED')
       AND v_order_attempt.status=upper(v_order.payment_status)
       AND v_order_attempt.transaction_id=v_order.transaction_id
       AND v_order_attempt.environment='test' AND v_order_attempt.currency='COP'
       AND v_order_attempt.amount_in_cents=round(v_order.total::numeric*100)::bigint
       AND v_order_attempt.customer_phone_hash=v_req.customer_phone_hash
       AND v_order_attempt.cart_hash=v_req.cart_hash
       AND v_order_attempt.manual_disposition IS NULL
       AND v_order_attempt.verified_at IS NOT NULL AND v_order_attempt.terminal_at IS NOT NULL
       AND v_lock.customer_phone_hash=v_req.customer_phone_hash
       AND v_lock.cart_hash=v_req.cart_hash
       AND v_lock.transaction_id=v_order.transaction_id
       AND NOT v_lock.reconciliation_required
       AND v_lock.status IN ('terminal_grace','released')
       AND NOT EXISTS (
         SELECT 1 FROM public.storefront_wompi_payment_attempts open_attempt
          WHERE open_attempt.order_reference=v_req.reference
            AND open_attempt.status IN ('INITIATED','PENDING','APPROVED','APPROVED_LATE')
       ) THEN
      UPDATE public.storefront_wompi_checkout_requests
         SET state='terminal',cancel_requested_at=coalesce(cancel_requested_at,now()),updated_at=now()
       WHERE request_id=p_request_id;
      RETURN jsonb_build_object('success',true,'state','terminal','released',false,'manual_recovery_required',false,
        'retry_after',v_order_attempt.terminal_at+interval '15 minutes',
        'reason','The request did not create or own the existing order; its exact cart has a verified terminal Wompi attempt. The reservation is preserved.');
    END IF;
  END IF;

  IF v_req.state='published' THEN
    RETURN jsonb_build_object('success',true,'state','published','released',false,'manual_recovery_required',true,
      'reason','A checkout signature may already have been exposed; preserve the order and require reconciliation before any retry.');
  END IF;
  IF v_has_attempt OR v_has_order OR v_req.published_at IS NOT NULL OR v_req.state IN ('attempt_issued','published') THEN
    UPDATE public.storefront_wompi_checkout_requests
       SET state='manual_recovery_required',cancel_requested_at=coalesce(cancel_requested_at,now()),updated_at=now()
     WHERE request_id=p_request_id;
    RETURN jsonb_build_object('success',true,'state','manual_recovery_required','released',false,
      'reason','An order, payment attempt, or possibly exposed session exists; order and reservations were preserved.');
  END IF;

  SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l WHERE l.reference=v_req.reference FOR UPDATE;
  IF FOUND THEN
    IF v_lock.checkout_request_id IS DISTINCT FROM p_request_id OR v_lock.transaction_id IS NOT NULL
       OR v_lock.reconciliation_required OR v_lock.status NOT IN ('active','expired') THEN
      UPDATE public.storefront_wompi_checkout_requests
         SET state='manual_recovery_required',cancel_requested_at=coalesce(cancel_requested_at,now()),updated_at=now()
       WHERE request_id=p_request_id;
      RETURN jsonb_build_object('success',true,'state','manual_recovery_required','released',false,'reason','Lock ownership or state could not be proven.');
    END IF;
    PERFORM public.release_inventory_reservation(v_req.reference);
    UPDATE public.storefront_coupon_redemptions r SET status='released',updated_at=now()
     WHERE r.channel='wompi' AND r.reference=v_req.reference AND r.status='reserved';
    UPDATE public.storefront_wompi_checkout_locks
       SET status='released',expires_at=now(),checkout_claimed_at=NULL,updated_at=now()
     WHERE reference=v_req.reference AND checkout_request_id=p_request_id
       AND status IN ('active','expired') AND transaction_id IS NULL;
    v_released:=FOUND;
  END IF;
  UPDATE public.storefront_wompi_checkout_requests
     SET state='cancelled',cancel_requested_at=coalesce(cancel_requested_at,now()),updated_at=now()
   WHERE request_id=p_request_id;
  RETURN jsonb_build_object('success',true,'state','cancelled','released',v_released,'idempotent',false);
END;
$function$;

REVOKE ALL ON FUNCTION public.cancel_storefront_wompi_checkout_request(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_storefront_wompi_checkout_request(uuid) TO service_role;

COMMIT;