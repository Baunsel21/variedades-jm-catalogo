BEGIN;
ALTER TABLE public.storefront_wompi_payment_attempts
  ADD COLUMN IF NOT EXISTS last_reconciliation_check_at timestamptz;

CREATE INDEX IF NOT EXISTS storefront_wompi_attempts_reconciliation_due_prod_idx
  ON public.storefront_wompi_payment_attempts
     (last_reconciliation_check_at ASC NULLS FIRST, created_at ASC, attempt_number ASC)
  WHERE status IN ('INITIATED','PENDING') AND transaction_id IS NOT NULL
    AND environment='prod' AND currency='COP' AND is_legacy=false
    AND manual_disposition IS NULL;

CREATE OR REPLACE FUNCTION public.claim_storefront_wompi_reconciliation_poll(
  p_attempt_reference text,p_order_reference text,p_wompi_reference text,
  p_transaction_id text,p_amount_in_cents bigint,p_currency text,p_environment text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
DECLARE v_attempt public.storefront_wompi_payment_attempts%ROWTYPE; v_now timestamptz; v_retry_after timestamptz;
BEGIN
  IF coalesce(current_setting('request.jwt.claim.role',true),'') NOT IN ('','service_role') THEN
    RAISE EXCEPTION USING errcode='42501',message='SERVICE_ROLE_REQUIRED';
  END IF;
  IF coalesce(p_attempt_reference,'') !~ '^SW-[A-F0-9]{32}$'
     OR coalesce(p_order_reference,'') !~ '^[A-Za-z0-9_-]{1,120}$'
     OR coalesce(p_wompi_reference,'') !~ '^[A-Za-z0-9_-]{1,120}$'
     OR nullif(btrim(coalesce(p_transaction_id,'')),'') IS NULL
     OR p_amount_in_cents IS NULL OR p_amount_in_cents<=0
     OR upper(btrim(coalesce(p_currency,'')))<>'COP'
     OR lower(btrim(coalesce(p_environment,'')))<>'prod' THEN
    RETURN jsonb_build_object('success',false,'claimed',false,'code','WOMPI_RECONCILIATION_CLAIM_INPUT_INVALID');
  END IF;
  SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
   WHERE a.attempt_reference=p_attempt_reference FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'claimed',false,'code','WOMPI_ATTEMPT_NOT_FOUND'); END IF;
  IF v_attempt.order_reference IS DISTINCT FROM p_order_reference
     OR v_attempt.wompi_reference IS DISTINCT FROM p_wompi_reference
     OR v_attempt.transaction_id IS DISTINCT FROM btrim(p_transaction_id)
     OR v_attempt.amount_in_cents IS DISTINCT FROM p_amount_in_cents
     OR upper(coalesce(v_attempt.currency,''))<>'COP'
     OR lower(coalesce(v_attempt.environment,''))<>'prod'
     OR v_attempt.status NOT IN ('INITIATED','PENDING')
     OR v_attempt.is_legacy IS DISTINCT FROM false OR v_attempt.manual_disposition IS NOT NULL THEN
    RETURN jsonb_build_object('success',false,'claimed',false,'code','WOMPI_RECONCILIATION_CLAIM_IDENTITY_CONFLICT');
  END IF;
  v_now:=clock_timestamp();
  IF v_attempt.last_reconciliation_check_at IS NOT NULL THEN
    v_retry_after:=v_attempt.last_reconciliation_check_at+interval '2 minutes';
    IF v_retry_after>v_now THEN
      RETURN jsonb_build_object('success',true,'claimed',false,'code','WOMPI_RECONCILIATION_INTERVAL_NOT_ELAPSED','retry_after',v_retry_after);
    END IF;
  END IF;
  UPDATE public.storefront_wompi_payment_attempts SET last_reconciliation_check_at=v_now
   WHERE attempt_reference=v_attempt.attempt_reference;
  RETURN jsonb_build_object('success',true,'claimed',true,'last_check_at',v_now,'retry_after',v_now+interval '2 minutes');
END;
$function$;

CREATE OR REPLACE FUNCTION public.record_storefront_wompi_pending_verification(
  p_attempt_reference text,p_order_reference text,p_transaction_id text,p_provider_reference text,
  p_amount_in_cents bigint,p_currency text,p_environment text,p_provider_status text,p_verification_source text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
DECLARE
  v_attempt public.storefront_wompi_payment_attempts%ROWTYPE;
  v_lock public.storefront_wompi_checkout_locks%ROWTYPE;
  v_now timestamptz:=clock_timestamp();
BEGIN
  IF coalesce(current_setting('request.jwt.claim.role',true),'') NOT IN ('','service_role') THEN
    RAISE EXCEPTION USING errcode='42501',message='SERVICE_ROLE_REQUIRED';
  END IF;
  IF coalesce(p_attempt_reference,'') !~ '^SW-[A-F0-9]{32}$'
     OR coalesce(p_order_reference,'') !~ '^[A-Za-z0-9_-]{1,120}$'
     OR nullif(btrim(coalesce(p_transaction_id,'')),'') IS NULL
     OR coalesce(p_provider_reference,'') !~ '^[A-Za-z0-9_-]{1,120}$'
     OR p_amount_in_cents IS NULL OR p_amount_in_cents<=0
     OR upper(btrim(coalesce(p_currency,'')))<>'COP'
     OR lower(btrim(coalesce(p_environment,'')))<>'prod'
     OR upper(btrim(coalesce(p_provider_status,'')))<>'PENDING'
     OR upper(btrim(coalesce(p_verification_source,'')))<>'WOMPI_API' THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_PENDING_VERIFICATION_INPUT_INVALID');
  END IF;
  SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
   WHERE a.attempt_reference=p_attempt_reference FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'code','WOMPI_ATTEMPT_NOT_FOUND'); END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-reference:'||v_attempt.order_reference));
  SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l
   WHERE l.reference=p_order_reference FOR UPDATE;
  IF NOT FOUND OR v_attempt.order_reference IS DISTINCT FROM p_order_reference
     OR v_attempt.wompi_reference IS DISTINCT FROM p_provider_reference
     OR v_attempt.transaction_id IS DISTINCT FROM btrim(p_transaction_id)
     OR v_attempt.amount_in_cents IS DISTINCT FROM p_amount_in_cents
     OR upper(coalesce(v_attempt.currency,''))<>'COP'
     OR lower(coalesce(v_attempt.environment,''))<>'prod'
     OR v_attempt.status NOT IN ('INITIATED','PENDING')
     OR v_attempt.is_legacy IS DISTINCT FROM false OR v_attempt.manual_disposition IS NOT NULL
     OR v_lock.checkout_request_id IS DISTINCT FROM v_attempt.checkout_request_id
     OR v_lock.customer_phone_hash IS DISTINCT FROM v_attempt.customer_phone_hash
     OR v_lock.cart_hash IS DISTINCT FROM v_attempt.cart_hash
     OR v_lock.transaction_id IS DISTINCT FROM btrim(p_transaction_id)
     OR v_lock.reconciliation_required IS DISTINCT FROM false OR v_lock.expires_at>v_now THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_PENDING_VERIFICATION_IDENTITY_CONFLICT');
  END IF;
  UPDATE public.storefront_wompi_payment_attempts
     SET verified_at=v_now,last_reconciliation_check_at=v_now,updated_at=v_now
   WHERE attempt_reference=v_attempt.attempt_reference
     AND transaction_id=btrim(p_transaction_id) AND status IN ('INITIATED','PENDING');
  IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'code','WOMPI_PENDING_VERIFICATION_IDENTITY_CONFLICT'); END IF;
  RETURN jsonb_build_object('success',true,'state','PENDING','attempt_reference',v_attempt.attempt_reference,
    'order_reference',v_attempt.order_reference,'transaction_id',btrim(p_transaction_id),
    'reservation_released',false,'order_updated',false,'inventory_changed',false);
END;
$function$;

CREATE OR REPLACE FUNCTION public.resolve_storefront_wompi_expired_checkout(
  p_attempt_reference text,p_provider_status text,p_transaction_id text,
  p_provider_checked_at timestamptz,p_verification_source text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
DECLARE
  v_attempt public.storefront_wompi_payment_attempts%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_lock public.storefront_wompi_checkout_locks%ROWTYPE;
  v_request public.storefront_wompi_checkout_requests%ROWTYPE;
  v_status text:=upper(btrim(coalesce(p_provider_status,'')));
  v_tx text:=btrim(coalesce(p_transaction_id,''));
  v_checked_at timestamptz:=p_provider_checked_at;
  v_now timestamptz:=clock_timestamp();
  v_order_cart jsonb;
  v_reservation_cart jsonb;
  v_reservation_count integer;
  v_coupon_count integer;
  v_has_coupon boolean:=false;
  v_released_count integer:=0;
  v_rows integer:=0;
  v_other_blocking boolean:=false;
  v_reason text;
BEGIN
  IF coalesce(current_setting('request.jwt.claim.role',true),'') NOT IN ('','service_role') THEN
    RAISE EXCEPTION USING errcode='42501',message='SERVICE_ROLE_REQUIRED';
  END IF;
  IF coalesce(p_attempt_reference,'') !~ '^SW-[A-F0-9]{32}$'
     OR v_status NOT IN ('PENDING','DECLINED','ERROR','VOIDED','APPROVED')
     OR v_tx !~ '^[A-Za-z0-9_-]{1,120}$'
     OR p_verification_source IS DISTINCT FROM 'WOMPI_API'
     OR v_checked_at IS NULL OR v_checked_at>v_now+interval '2 minutes' THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_EXPIRY_INPUT_INVALID');
  END IF;

  SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
   WHERE a.attempt_reference=p_attempt_reference FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'code','WOMPI_ATTEMPT_NOT_FOUND'); END IF;
  IF v_attempt.environment<>'prod' OR v_attempt.currency<>'COP'
     OR v_attempt.is_legacy IS DISTINCT FROM false OR v_attempt.manual_disposition IS NOT NULL
     OR v_attempt.status NOT IN ('INITIATED','PENDING')
     OR v_attempt.transaction_id IS DISTINCT FROM v_tx OR v_attempt.amount_in_cents<=0
     OR v_attempt.checkout_request_id IS NULL THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_EXPIRY_ATTEMPT_IDENTITY_CONFLICT');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-reference:'||v_attempt.order_reference));
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-phone:'||v_attempt.customer_phone_hash));

  SELECT o.* INTO v_order FROM public.orders o
   WHERE o.reference=v_attempt.order_reference FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'code','WOMPI_EXPIRY_ORDER_NOT_FOUND'); END IF;
  SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l
   WHERE l.reference=v_attempt.order_reference FOR UPDATE;
  IF NOT FOUND
     OR v_lock.checkout_request_id IS DISTINCT FROM v_attempt.checkout_request_id
     OR v_lock.customer_phone_hash IS DISTINCT FROM v_attempt.customer_phone_hash
     OR v_lock.cart_hash IS DISTINCT FROM v_attempt.cart_hash
     OR v_lock.transaction_id IS DISTINCT FROM v_tx
     OR v_lock.reconciliation_required IS DISTINCT FROM false
     OR v_lock.status NOT IN ('active','pending','expired','terminal_grace')
     OR v_lock.expires_at>v_checked_at OR v_lock.expires_at>v_now THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_EXPIRY_LOCK_NOT_EXPIRED_OR_IDENTITY_CONFLICT');
  END IF;

  SELECT r.* INTO v_request FROM public.storefront_wompi_checkout_requests r
   WHERE r.request_id=v_attempt.checkout_request_id
     AND r.reference=v_attempt.order_reference
     AND r.attempt_reference=v_attempt.attempt_reference FOR UPDATE;
  IF NOT FOUND OR v_request.state NOT IN ('published','terminal')
     OR v_request.amount_in_cents IS DISTINCT FROM v_attempt.amount_in_cents
     OR v_request.cart_hash IS DISTINCT FROM v_attempt.cart_hash
     OR v_request.customer_phone_hash IS DISTINCT FROM v_attempt.customer_phone_hash
     OR v_request.expires_at IS NULL
     OR v_request.expires_at>v_checked_at OR v_request.expires_at>v_now THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_EXPIRY_REQUEST_NOT_EXPIRED_OR_IDENTITY_CONFLICT');
  END IF;

  IF lower(coalesce(v_order.payment_method,''))<>'wompi'
     OR v_order.total IS NULL OR v_order.total<=0
     OR round(v_order.total::numeric*100)::bigint IS DISTINCT FROM v_attempt.amount_in_cents
     OR encode(extensions.digest(public._storefront_coupon_normalized_phone(v_order.phone),'sha256'),'hex') IS DISTINCT FROM v_attempt.customer_phone_hash
     OR v_order.transaction_id IS DISTINCT FROM v_tx
     OR upper(coalesce(v_order.payment_status,''))<>'PENDING' THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_EXPIRY_ORDER_IDENTITY_CONFLICT');
  END IF;
  IF jsonb_typeof(v_order.items) IS DISTINCT FROM 'array'
     OR jsonb_array_length(v_order.items)<1 OR jsonb_array_length(v_order.items)>50 THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_EXPIRY_ORDER_CART_INVALID');
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(v_order.items) AS line(item)
    WHERE coalesce(line.item->>'id',line.item->>'product_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       OR coalesce(line.item->>'qty',line.item->>'quantity','') !~ '^[1-9][0-9]*$'
       OR length(coalesce(line.item->>'qty',line.item->>'quantity',''))>3
       OR length(coalesce(line.item->>'color',''))>100 OR length(coalesce(line.item->>'size',''))>100
  ) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_EXPIRY_ORDER_CART_INVALID');
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_order.items) AS line(item)
    WHERE coalesce(line.item->>'qty',line.item->>'quantity')::integer>100) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_EXPIRY_ORDER_CART_INVALID');
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object('id',cart.id,'qty',cart.qty,'color',cart.color,'size',cart.size)
            ORDER BY cart.id,cart.color,cart.size),'[]'::jsonb)
    INTO v_order_cart
    FROM (
      SELECT lower(btrim(coalesce(line.item->>'id',line.item->>'product_id'))) AS id,
             sum(coalesce(line.item->>'qty',line.item->>'quantity')::bigint)::bigint AS qty,
             CASE WHEN lower(btrim(coalesce(line.item->>'color',''))) IN ('','sin color') THEN ''
                  ELSE lower(btrim(coalesce(line.item->>'color',''))) END AS color,
             CASE WHEN lower(btrim(coalesce(line.item->>'size',''))) IN ('','unica','única') THEN ''
                  ELSE lower(btrim(coalesce(line.item->>'size',''))) END AS size
        FROM jsonb_array_elements(v_order.items) AS line(item)
       GROUP BY lower(btrim(coalesce(line.item->>'id',line.item->>'product_id'))),
                CASE WHEN lower(btrim(coalesce(line.item->>'color',''))) IN ('','sin color') THEN ''
                     ELSE lower(btrim(coalesce(line.item->>'color',''))) END,
                CASE WHEN lower(btrim(coalesce(line.item->>'size',''))) IN ('','unica','única') THEN ''
                     ELSE lower(btrim(coalesce(line.item->>'size',''))) END
    ) AS cart;

  SELECT count(*)::integer INTO v_reservation_count
    FROM public.inventory_reservations ir
   WHERE ir.reference=v_attempt.order_reference
     AND ir.created_at<=v_attempt.created_at AND ir.expires_at>v_attempt.created_at
     AND ir.expires_at<=v_checked_at AND ir.expires_at<=v_now;
  IF v_reservation_count<1 OR v_reservation_count>100 THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_EXPIRY_RESERVATION_NOT_EXPIRED');
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.inventory_reservations ir
     WHERE ir.reference=v_attempt.order_reference
       AND ir.created_at<=v_attempt.created_at AND ir.expires_at>v_attempt.created_at
       AND (ir.product_id IS NULL
         OR abs(extract(epoch FROM (ir.expires_at-ir.created_at))-600)>1
         OR upper(coalesce(ir.status,'')) IN ('CONVERTED','CONSUMED'))
  ) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_EXPIRY_RESERVATION_IDENTITY_CONFLICT');
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object('id',cart.id,'qty',cart.qty,'color',cart.color,'size',cart.size)
            ORDER BY cart.id,cart.color,cart.size),'[]'::jsonb)
    INTO v_reservation_cart
    FROM (
      SELECT lower(ir.product_id::text) AS id,sum(ir.quantity)::bigint AS qty,
             CASE WHEN lower(btrim(coalesce(ir.color,''))) IN ('','sin color') THEN ''
                  ELSE lower(btrim(coalesce(ir.color,''))) END AS color,
             CASE WHEN lower(btrim(coalesce(ir.size,''))) IN ('','unica','única') THEN ''
                  ELSE lower(btrim(coalesce(ir.size,''))) END AS size
        FROM public.inventory_reservations ir
       WHERE ir.reference=v_attempt.order_reference
         AND ir.created_at<=v_attempt.created_at AND ir.expires_at>v_attempt.created_at
       GROUP BY ir.product_id,
                CASE WHEN lower(btrim(coalesce(ir.color,''))) IN ('','sin color') THEN ''
                     ELSE lower(btrim(coalesce(ir.color,''))) END,
                CASE WHEN lower(btrim(coalesce(ir.size,''))) IN ('','unica','única') THEN ''
                     ELSE lower(btrim(coalesce(ir.size,''))) END
    ) AS cart;
  IF v_reservation_cart IS DISTINCT FROM v_order_cart THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_EXPIRY_RESERVATION_CART_MISMATCH');
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.storefront_wompi_payment_attempts other
      LEFT JOIN public.orders other_order ON other_order.reference=other.order_reference
      LEFT JOIN public.storefront_wompi_checkout_locks other_lock ON other_lock.reference=other.order_reference
     WHERE other.attempt_reference<>v_attempt.attempt_reference AND other.environment='prod'
       AND (other.checkout_request_id=v_attempt.checkout_request_id
         OR other.order_reference=v_attempt.order_reference
         OR (other.cart_hash=v_attempt.cart_hash AND other.customer_phone_hash=v_attempt.customer_phone_hash))
       AND (other.status IN ('INITIATED','PENDING','APPROVED','APPROVED_LATE')
         OR other.manual_disposition IS NOT NULL
         OR coalesce(other_order.wompi_reconciliation_required,false)
         OR coalesce(other_order.coupon_reconciliation_required,false)
         OR coalesce(other_lock.reconciliation_required,false))
  ) INTO v_other_blocking;
  IF v_other_blocking THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_EXPIRY_OTHER_ATTEMPT_BLOCKING');
  END IF;

  v_has_coupon:=v_order.coupon_id IS NOT NULL
    OR nullif(btrim(coalesce(v_order.coupon_code,'')),'') IS NOT NULL
    OR coalesce(v_order.coupon_discount_total,0)>0;
  IF v_has_coupon THEN
    SELECT count(*)::integer INTO v_coupon_count
      FROM public.storefront_coupon_redemptions r
     WHERE r.channel='wompi' AND r.reference=v_order.reference
       AND r.coupon_id=v_order.coupon_id
       AND r.code=upper(coalesce(v_order.coupon_code,''))
       AND r.discount_total=coalesce(v_order.coupon_discount_total,0)
       AND (r.status='reserved'
         OR (r.status='released' AND r.released_attempt_reference=v_attempt.attempt_reference));
    IF v_coupon_count<>1 THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_EXPIRY_COUPON_RESERVATION_UNVERIFIED');
    END IF;
  END IF;

  IF v_status='PENDING' THEN
    UPDATE public.storefront_wompi_payment_attempts
       SET verified_at=v_checked_at,last_reconciliation_check_at=v_now,updated_at=v_now
     WHERE attempt_reference=v_attempt.attempt_reference;
    RETURN jsonb_build_object('success',true,'state','PENDING','order_updated',false,
      'inventory_changed',false,'reservation_released',false);
  END IF;

  IF v_status IN ('DECLINED','ERROR','VOIDED') THEN
    IF v_has_coupon THEN
      UPDATE public.storefront_coupon_redemptions
         SET status='released',released_at=coalesce(released_at,v_checked_at),
             released_attempt_reference=v_attempt.attempt_reference,
             reconciliation_required=false,updated_at=v_now
       WHERE channel='wompi' AND reference=v_order.reference AND coupon_id=v_order.coupon_id
         AND code=upper(coalesce(v_order.coupon_code,''))
         AND discount_total=coalesce(v_order.coupon_discount_total,0) AND status='reserved';
      GET DIAGNOSTICS v_rows=ROW_COUNT;
      IF v_rows=0 AND NOT EXISTS (
        SELECT 1 FROM public.storefront_coupon_redemptions r
         WHERE r.channel='wompi' AND r.reference=v_order.reference
           AND r.coupon_id=v_order.coupon_id AND r.code=upper(coalesce(v_order.coupon_code,''))
           AND r.discount_total=coalesce(v_order.coupon_discount_total,0)
           AND r.status='released' AND r.released_attempt_reference=v_attempt.attempt_reference
      ) THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_EXPIRY_COUPON_RELEASE_UNCONFIRMED');
      END IF;
    END IF;

    UPDATE public.inventory_reservations
       SET status='RELEASED'
     WHERE reference=v_order.reference AND created_at<=v_attempt.created_at
       AND expires_at>v_attempt.created_at AND expires_at<=v_checked_at
       AND lower(coalesce(status,'')) IN ('active','reserved','pending');
    GET DIAGNOSTICS v_released_count=ROW_COUNT;

    UPDATE public.storefront_wompi_payment_attempts
       SET status=v_status,transaction_id=v_tx,verified_at=v_checked_at,
           terminal_at=coalesce(terminal_at,v_checked_at),
           last_reconciliation_check_at=v_now,updated_at=v_now
     WHERE attempt_reference=v_attempt.attempt_reference AND status IN ('INITIATED','PENDING');
    IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'code','WOMPI_EXPIRY_ATTEMPT_TRANSITION_CONFLICT'); END IF;
    UPDATE public.orders
       SET payment_status=v_status,transaction_id=v_tx,updated_at=v_now
     WHERE reference=v_order.reference AND upper(payment_status)='PENDING'
       AND (transaction_id IS NULL OR transaction_id=v_tx);
    IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'code','WOMPI_EXPIRY_ORDER_TRANSITION_CONFLICT'); END IF;
    UPDATE public.storefront_wompi_checkout_locks
       SET status='terminal_grace',transaction_id=v_tx,terminal_at=coalesce(terminal_at,v_checked_at),
           expires_at=v_checked_at+interval '15 minutes',updated_at=v_now
     WHERE reference=v_order.reference AND reconciliation_required=false;
    IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'code','WOMPI_EXPIRY_LOCK_TRANSITION_CONFLICT'); END IF;
    UPDATE public.storefront_wompi_checkout_requests SET state='terminal',updated_at=v_now
     WHERE request_id=v_attempt.checkout_request_id AND reference=v_order.reference
       AND attempt_reference=v_attempt.attempt_reference;
    INSERT INTO public.storefront_wompi_manual_recovery_events(
      attempt_reference,order_reference,transaction_id,provider_status,amount_in_cents,currency,environment
    ) VALUES (v_attempt.attempt_reference,v_order.reference,v_tx,v_status,v_attempt.amount_in_cents,'COP','prod')
      ON CONFLICT (attempt_reference,transaction_id) DO NOTHING;
    RETURN jsonb_build_object('success',true,'state',v_status,'reservation_released',v_released_count>0,
      'released_rows',v_released_count,'coupon_released',v_has_coupon,
      'terminal_grace_until',v_checked_at+interval '15 minutes');
  END IF;

  IF v_status='APPROVED' THEN
    IF v_order.wompi_reconciliation_required OR v_order.coupon_reconciliation_required OR v_lock.reconciliation_required THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_EXPIRY_RECONCILIATION_ALREADY_REQUIRED');
    END IF;
    v_reason:='WOMPI_APPROVED_AFTER_RESERVATION_EXPIRY';
    INSERT INTO public.sirevya_wompi_inventory_reconciliation(
      transaction_id,reference,amount_in_cents,currency,verified_wompi_status,
      reconciliation_status,reason,details,first_seen_at,last_seen_at
    ) VALUES (
      v_tx,v_order.reference,v_attempt.amount_in_cents,'COP','APPROVED','NEEDS_REVIEW',v_reason,
      jsonb_build_object('source','WOMPI_API','attempt_reference',v_attempt.attempt_reference,
        'checkout_request_id',v_attempt.checkout_request_id),
      v_now,v_now
    ) ON CONFLICT (transaction_id) DO UPDATE
      SET last_seen_at=excluded.last_seen_at,
          details=public.sirevya_wompi_inventory_reconciliation.details||excluded.details
      WHERE public.sirevya_wompi_inventory_reconciliation.reference=excluded.reference
        AND public.sirevya_wompi_inventory_reconciliation.reconciliation_status='NEEDS_REVIEW';
    GET DIAGNOSTICS v_rows=ROW_COUNT;
    IF v_rows=0 THEN RETURN jsonb_build_object('success',false,'code','WOMPI_EXPIRY_RECONCILIATION_LEDGER_CONFLICT'); END IF;

    UPDATE public.storefront_wompi_payment_attempts
       SET status='APPROVED_LATE',transaction_id=v_tx,verified_at=v_checked_at,
           last_reconciliation_check_at=v_now,updated_at=v_now
     WHERE attempt_reference=v_attempt.attempt_reference AND status IN ('INITIATED','PENDING');
    IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'code','WOMPI_EXPIRY_ATTEMPT_TRANSITION_CONFLICT'); END IF;
    UPDATE public.orders SET transaction_id=v_tx,wompi_reconciliation_required=true,updated_at=v_now
     WHERE reference=v_order.reference AND upper(payment_status)='PENDING'
       AND (transaction_id IS NULL OR transaction_id=v_tx);
    IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'code','WOMPI_EXPIRY_ORDER_TRANSITION_CONFLICT'); END IF;
    UPDATE public.storefront_wompi_checkout_locks
       SET transaction_id=v_tx,reconciliation_required=true,updated_at=v_now
     WHERE reference=v_order.reference AND reconciliation_required=false;
    IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'code','WOMPI_EXPIRY_LOCK_TRANSITION_CONFLICT'); END IF;
    UPDATE public.storefront_wompi_checkout_requests SET state='manual_recovery_required',updated_at=v_now
     WHERE request_id=v_attempt.checkout_request_id AND reference=v_order.reference
       AND attempt_reference=v_attempt.attempt_reference;
    INSERT INTO public.storefront_wompi_manual_recovery_events(
      attempt_reference,order_reference,transaction_id,provider_status,amount_in_cents,currency,environment
    ) VALUES (v_attempt.attempt_reference,v_order.reference,v_tx,'APPROVED',v_attempt.amount_in_cents,'COP','prod')
      ON CONFLICT (attempt_reference,transaction_id) DO NOTHING;
    RETURN jsonb_build_object('success',true,'state','APPROVED_LATE',
      'reconciliation_required',true,'inventory_changed',false,'reservation_released',false);
  END IF;

  RETURN jsonb_build_object('success',false,'code','WOMPI_EXPIRY_STATUS_UNHANDLED');
END;
$function$;

CREATE OR REPLACE FUNCTION public.verify_wompi_scheduler_secret(p_secret text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'pg_catalog','public','vault','extensions','pg_temp'
AS $function$
DECLARE v_expected text;
BEGIN
  IF p_secret IS NULL OR length(p_secret)<32 THEN RETURN false; END IF;
  SELECT ds.decrypted_secret INTO v_expected
    FROM vault.decrypted_secrets ds
   WHERE ds.name='wompi_scheduler_secret_prod' LIMIT 1;
  IF v_expected IS NULL THEN RETURN false; END IF;
  RETURN encode(extensions.digest(p_secret,'sha256'),'hex')=
         encode(extensions.digest(v_expected,'sha256'),'hex');
END;
$function$;

REVOKE ALL ON FUNCTION public.claim_storefront_wompi_reconciliation_poll(text,text,text,text,bigint,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_storefront_wompi_reconciliation_poll(text,text,text,text,bigint,text,text) TO service_role;
REVOKE ALL ON FUNCTION public.record_storefront_wompi_pending_verification(text,text,text,text,bigint,text,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_storefront_wompi_pending_verification(text,text,text,text,bigint,text,text,text,text) TO service_role;
REVOKE ALL ON FUNCTION public.resolve_storefront_wompi_expired_checkout(text,text,text,timestamptz,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_storefront_wompi_expired_checkout(text,text,text,timestamptz,text) TO service_role;
REVOKE ALL ON FUNCTION public.verify_wompi_scheduler_secret(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.verify_wompi_scheduler_secret(text) TO service_role;

COMMIT;