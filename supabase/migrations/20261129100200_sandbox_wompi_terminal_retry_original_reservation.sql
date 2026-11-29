BEGIN;

-- Fail closed unless the pre-existing return RPC is unmistakably the Sandbox implementation.
-- This marker check protects against accidentally running these local migrations on Production.
DO $sandbox_only$
DECLARE v_source text;
BEGIN
  SELECT p.prosrc INTO v_source
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='public' AND p.proname='read_storefront_wompi_return_state'
     AND p.pronargs=4
     AND p.proargtypes[0]='uuid'::regtype AND p.proargtypes[1]='text'::regtype
     AND p.proargtypes[2]='text'::regtype AND p.proargtypes[3]='text'::regtype
   LIMIT 1;
  IF v_source IS NULL
     OR position('SBX-[A-Z0-9]{32}' IN v_source)=0
     OR position($marker$environment<>'test'$marker$ IN v_source)=0
     OR position('EXPIRED_BEFORE_SUBMISSION' IN v_source)=0
     OR position($marker$environment<>'prod'$marker$ IN v_source)>0 THEN
    RAISE EXCEPTION 'Sandbox-only migration refused: existing return-state RPC does not carry the Sandbox test/SBX markers';
  END IF;
END;
$sandbox_only$;


CREATE OR REPLACE FUNCTION public._storefront_wompi_original_reservation_window(
  p_reference text,p_attempt_created_at timestamptz
) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
  WITH original_rows AS (
    SELECT ir.status,ir.created_at,ir.expires_at
      FROM public.inventory_reservations ir
     WHERE ir.reference=p_reference
       AND ir.created_at<=p_attempt_created_at
       AND ir.expires_at>p_attempt_created_at
  ), summary AS (
    SELECT count(*)::integer AS row_count,
      count(*) FILTER (WHERE lower(coalesce(status,'')) IN ('active','reserved','pending'))::integer AS active_count,
      count(*) FILTER (WHERE lower(coalesce(status,'')) IN ('active','reserved','pending','released','expired'))::integer AS known_status_count,
      count(*) FILTER (WHERE abs(extract(epoch FROM (expires_at-created_at))-600)>1)::integer AS invalid_ttl_count,
      min(created_at) AS started_at,min(expires_at) AS expires_at,max(expires_at) AS max_expires_at,
      max(expires_at)-min(expires_at) AS expiry_spread
      FROM original_rows
  ), checked AS (
    SELECT *,row_count BETWEEN 1 AND 100 AND known_status_count=row_count
      AND invalid_ttl_count=0 AND expiry_spread<=interval '1 second' AS valid
      FROM summary
  )
  SELECT jsonb_build_object(
    'valid',valid,
    'active',valid AND active_count=row_count AND expires_at>now(),
    'expired',valid AND max_expires_at<=now(),
    'startedAt',started_at,
    'expiresAt',expires_at,
    'maxExpiresAt',max_expires_at,
    'count',row_count
  ) FROM checked;
$function$;
ALTER FUNCTION public._storefront_wompi_original_reservation_window(text,timestamptz) OWNER TO postgres;
REVOKE ALL ON FUNCTION public._storefront_wompi_original_reservation_window(text,timestamptz)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.prepare_storefront_wompi_retry_lock(
  p_reference text,
  p_customer_phone text,
  p_cart_hash text,
  p_minutes integer DEFAULT 10
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
DECLARE
  v_reference text:=btrim(coalesce(p_reference,''));
  v_phone text:=public._storefront_coupon_normalized_phone(p_customer_phone);
  v_phone_hash text;
  v_lock public.storefront_wompi_checkout_locks%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_attempt public.storefront_wompi_payment_attempts%ROWTYPE;
  v_original_request public.storefront_wompi_checkout_requests%ROWTYPE;
  v_other_reference text;
  v_expires_at timestamptz;
  v_reservation_window jsonb;
  v_retry_after timestamptz;
  v_manual_verified boolean:=false;
BEGIN
  IF v_reference !~ '^[A-Za-z0-9_-]{1,120}$' OR v_phone !~ '^[0-9]{10}$'
     OR p_cart_hash IS NULL OR p_cart_hash !~ '^[0-9a-fA-F]{64}$'
     OR p_minutes IS NULL OR p_minutes NOT BETWEEN 1 AND 10 THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_RETRY_INPUT_INVALID');
  END IF;
  v_phone_hash:=encode(extensions.digest(v_phone,'sha256'),'hex');
  v_expires_at:=now()+make_interval(mins=>p_minutes);
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-reference:'||v_reference));
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-phone:'||v_phone_hash));

  IF EXISTS (
    SELECT 1 FROM public.storefront_wompi_checkout_locks l
     WHERE l.customer_phone_hash=v_phone_hash AND l.cart_hash=lower(p_cart_hash) AND l.reconciliation_required=true
  ) OR EXISTS (
    SELECT 1 FROM public.orders o
     WHERE lower(o.payment_method)='wompi'
       AND (o.wompi_reconciliation_required=true OR o.coupon_reconciliation_required=true)
       AND public._storefront_coupon_normalized_phone(o.phone)=v_phone
       AND EXISTS (SELECT 1 FROM public.storefront_wompi_checkout_locks l WHERE l.reference=o.reference
         AND l.customer_phone_hash=v_phone_hash AND l.cart_hash=lower(p_cart_hash))
  ) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_RECONCILIATION_REQUIRED');
  END IF;

  SELECT l.* INTO v_lock
    FROM public.storefront_wompi_checkout_locks l
   WHERE l.customer_phone_hash=v_phone_hash
     AND l.cart_hash=lower(p_cart_hash)
     AND l.status IN ('terminal_grace','released')
   ORDER BY l.terminal_at DESC NULLS LAST,l.updated_at DESC
   LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_NO_RETRYABLE_ORDER');
  END IF;
  IF v_lock.reconciliation_required THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_RECONCILIATION_REQUIRED');
  END IF;
  IF v_lock.terminal_at IS NULL THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ATTEMPT_HISTORY_REQUIRED');
  END IF;

  SELECT o.* INTO v_order FROM public.orders o
   WHERE o.reference=v_lock.reference AND lower(o.payment_method)='wompi'
   FOR UPDATE;
  IF NOT FOUND OR encode(extensions.digest(public._storefront_coupon_normalized_phone(v_order.phone),'sha256'),'hex')<>v_phone_hash
     OR v_order.wompi_reconciliation_required=true OR v_order.coupon_reconciliation_required=true THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_RECONCILIATION_REQUIRED');
  END IF;

  SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
   WHERE a.order_reference=v_lock.reference
   ORDER BY a.attempt_number DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND OR v_attempt.environment<>'test' OR v_attempt.currency<>'COP'
     OR v_attempt.customer_phone_hash<>v_phone_hash
     OR v_attempt.cart_hash<>lower(p_cart_hash)
     OR v_attempt.amount_in_cents<>round(v_order.total::numeric*100)::bigint THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ATTEMPT_HISTORY_REQUIRED');
  END IF;
  v_manual_verified:=v_attempt.status='INITIATED'
    AND v_attempt.transaction_id IS NULL
    AND v_attempt.manual_disposition='NO_TRANSACTION_VERIFIED'
    AND v_attempt.manual_verified_at IS NOT NULL;
  IF v_manual_verified THEN
    IF v_lock.transaction_id IS NOT NULL OR v_order.transaction_id IS NOT NULL
       OR upper(coalesce(v_order.payment_status,''))<>'PENDING'
       OR v_attempt.terminal_at IS NULL THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RECOVERY_STATE_CONFLICT');
    END IF;
  ELSIF v_attempt.transaction_id IS NULL OR v_attempt.transaction_id IS DISTINCT FROM v_order.transaction_id
     OR v_attempt.transaction_id IS DISTINCT FROM v_lock.transaction_id
     OR v_attempt.status IS DISTINCT FROM upper(v_order.payment_status)
     OR v_attempt.status NOT IN ('ERROR','DECLINED','VOIDED')
     OR v_attempt.manual_disposition IS NOT NULL OR v_attempt.terminal_at IS NULL THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ATTEMPT_HISTORY_REQUIRED');
  END IF;

  SELECT r.* INTO v_original_request FROM public.storefront_wompi_checkout_requests r
   WHERE r.request_id=v_attempt.checkout_request_id AND r.reference=v_lock.reference
   FOR UPDATE;
  IF NOT FOUND OR v_original_request.attempt_reference IS DISTINCT FROM v_attempt.attempt_reference
     OR v_original_request.cart_hash IS DISTINCT FROM v_lock.cart_hash
     OR v_original_request.customer_phone_hash IS DISTINCT FROM v_phone_hash
     OR (NOT v_manual_verified AND v_original_request.state NOT IN ('published','terminal'))
     OR (v_manual_verified AND (v_original_request.state<>'no_transaction_verified'
       OR v_original_request.manual_verified_at IS DISTINCT FROM v_attempt.manual_verified_at))
     OR v_original_request.expires_at IS NULL THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ORIGINAL_REQUEST_UNVERIFIED');
  END IF;

  IF v_manual_verified AND (v_attempt.manual_verified_at<greatest(v_attempt.created_at+interval '25 minutes',
       v_original_request.expires_at+interval '15 minutes')
       OR NOT EXISTS (SELECT 1 FROM public.storefront_wompi_recovery_audit a
         WHERE a.request_id=v_attempt.checkout_request_id AND a.order_reference=v_lock.reference
           AND a.attempt_reference=v_attempt.attempt_reference AND a.action='NO_TRANSACTION_VERIFIED'
           AND a.admin_user_id IS NOT NULL AND a.attestation_source='WOMPI_TEST_MERCHANT_DASHBOARD')) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RECOVERY_AUDIT_REQUIRED');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.storefront_wompi_payment_attempts other
     WHERE other.order_reference=v_lock.reference AND other.attempt_reference<>v_attempt.attempt_reference
       AND (other.status IN ('INITIATED','PENDING','APPROVED','APPROVED_LATE') OR other.manual_disposition IS NOT NULL)
  ) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ATTEMPT_HISTORY_REQUIRED');
  END IF;
  v_retry_after:=CASE WHEN v_manual_verified THEN greatest(v_attempt.manual_verified_at,v_attempt.terminal_at,v_lock.terminal_at)+interval '15 minutes'
    ELSE greatest(v_lock.terminal_at,v_attempt.terminal_at)+interval '15 minutes' END;
  IF v_retry_after>now() THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_TERMINAL_GRACE',
      'existing_reference',v_lock.reference,'expires_at',v_retry_after);
  END IF;
  v_reservation_window:=public._storefront_wompi_original_reservation_window(v_lock.reference,v_attempt.created_at);
  IF coalesce((v_reservation_window->>'valid')::boolean,false) IS DISTINCT FROM true THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ORIGINAL_RESERVATION_UNVERIFIED');
  ELSIF coalesce((v_reservation_window->>'active')::boolean,false) AND v_lock.status='terminal_grace' THEN
    IF v_original_request.expires_at<=now() THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_ORIGINAL_REQUEST_UNVERIFIED');
    END IF;
    -- Reuse the exact original expiry; never start a second 600-second clock.
    v_expires_at:=(v_reservation_window->>'expiresAt')::timestamptz;
  ELSIF coalesce((v_reservation_window->>'expired')::boolean,false) THEN
    IF v_original_request.expires_at>now() THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_ORIGINAL_REQUEST_ACTIVE',
        'existing_reference',v_lock.reference,'expires_at',v_original_request.expires_at);
    END IF;
    -- The old reservation must have fully elapsed before a distinct 600-second hold is created.
    IF v_lock.expires_at>now() THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_TERMINAL_LOCK_ACTIVE',
        'existing_reference',v_lock.reference,'expires_at',v_lock.expires_at);
    END IF;
    v_expires_at:=now()+make_interval(mins=>p_minutes);
  ELSE
    RETURN jsonb_build_object('success',false,'code','WOMPI_ORIGINAL_RESERVATION_NOT_EXPIRED',
      'existing_reference',v_lock.reference,'expires_at',v_reservation_window->>'maxExpiresAt');
  END IF;

  SELECT l.reference INTO v_other_reference
    FROM public.storefront_wompi_checkout_locks l
   WHERE l.customer_phone_hash=v_phone_hash AND l.cart_hash=v_lock.cart_hash
     AND l.reference<>v_lock.reference AND l.status IN ('active','pending','terminal_grace')
   LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ACTIVE_OTHER_CART','existing_reference',v_other_reference);
  END IF;

  IF v_reference<>v_lock.reference THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REUSE_EXISTING_ORDER',
      'existing_reference',v_lock.reference,'message','Se reutilizará el pedido anterior; no se creará otro pedido para este carrito.');
  END IF;

  -- Keep the verified terminal timestamp through order reuse so mark_existing_order
  -- can independently enforce max(attempt.terminal_at, lock.terminal_at) + 15 minutes.
  UPDATE public.storefront_wompi_checkout_locks l
     SET status='active',expires_at=v_expires_at,checkout_claimed_at=NULL,
         transaction_id=NULL,updated_at=now()
   WHERE l.reference=v_lock.reference;
  RETURN jsonb_build_object('success',true,'reference',v_lock.reference,'expires_at',v_expires_at,
    'retry_after_terminal',true,'attempt_number',v_attempt.attempt_number+1);
END;
$function$;

CREATE OR REPLACE FUNCTION public.begin_storefront_wompi_payment_attempt(
  p_order_reference text,
  p_customer_name text,
  p_customer_phone text,
  p_city text,
  p_address text,
  p_neighborhood text,
  p_expected_quote jsonb,
  p_cart_hash text,
  p_is_new_order boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
DECLARE
  v_reference text:=btrim(coalesce(p_order_reference,''));
  v_phone text:=public._storefront_coupon_normalized_phone(p_customer_phone);
  v_phone_hash text;
  v_order public.orders%ROWTYPE;
  v_lock public.storefront_wompi_checkout_locks%ROWTYPE;
  v_last public.storefront_wompi_payment_attempts%ROWTYPE;
  v_found boolean;
  v_manual_retry boolean:=false;
  v_attempt_number integer;
  v_attempt_reference text;
  v_now timestamptz:=now();
  v_quote_total numeric;
  v_quote_subtotal numeric;
  v_quote_shipping numeric;
  v_quote_coupon_discount numeric;
  v_reservation_window jsonb;
  v_original_reservation_active boolean:=false;
BEGIN
  IF v_reference !~ '^[A-Za-z0-9_-]{1,120}$' OR v_phone !~ '^[0-9]{10}$'
     OR p_cart_hash IS NULL OR p_cart_hash !~ '^[0-9a-fA-F]{64}$'
     OR p_expected_quote IS NULL OR jsonb_typeof(p_expected_quote) IS DISTINCT FROM 'object'
     OR p_expected_quote->>'success' IS DISTINCT FROM 'true'
     OR jsonb_typeof(p_expected_quote->'items') IS DISTINCT FROM 'array' THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ATTEMPT_INPUT_INVALID');
  END IF;
  IF coalesce(p_expected_quote->>'total','') !~ '^[0-9]+$'
     OR coalesce(p_expected_quote->>'original_subtotal','') !~ '^[0-9]+$'
     OR coalesce(p_expected_quote->>'shipping','') !~ '^[0-9]+$'
     OR coalesce(p_expected_quote->>'coupon_discount_total','0') !~ '^[0-9]+$' THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_QUOTE_INVALID');
  END IF;
  v_quote_total:=(p_expected_quote->>'total')::numeric;
  v_quote_subtotal:=(p_expected_quote->>'original_subtotal')::numeric;
  v_quote_shipping:=(p_expected_quote->>'shipping')::numeric;
  v_quote_coupon_discount:=coalesce((p_expected_quote->>'coupon_discount_total')::numeric,0);
  IF v_quote_total<=0 OR v_quote_total<>trunc(v_quote_total) OR v_quote_subtotal<0 OR v_quote_subtotal<>trunc(v_quote_subtotal)
     OR v_quote_shipping<0 OR v_quote_shipping<>trunc(v_quote_shipping)
     OR v_quote_coupon_discount<0 OR v_quote_coupon_discount<>trunc(v_quote_coupon_discount)
     OR v_quote_total*100>9223372036854775807 THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_QUOTE_INVALID');
  END IF;

  v_phone_hash:=encode(extensions.digest(v_phone,'sha256'),'hex');
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-reference:'||v_reference));
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-phone:'||v_phone_hash));
  SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l
   WHERE l.reference=v_reference FOR UPDATE;
  IF NOT FOUND OR ltrim(v_lock.status)<> 'active' OR v_lock.customer_phone_hash<>v_phone_hash
     OR v_lock.cart_hash<>lower(p_cart_hash) OR v_lock.transaction_id IS NOT NULL
     OR v_lock.expires_at<=v_now OR v_lock.checkout_claimed_at IS NULL
     OR v_lock.checkout_claimed_at<v_now-interval '10 minutes' THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_LOCK_NOT_ACTIVE');
  END IF;

  SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=v_reference FOR UPDATE;
  IF FOUND AND (v_order.wompi_reconciliation_required=true OR v_order.coupon_reconciliation_required=true) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_RECONCILIATION_REQUIRED');
  END IF;
  IF NOT FOUND OR lower(coalesce(v_order.payment_method,''))<>'wompi'
     OR lower(btrim(coalesce(v_order.customer_name,'')))<>lower(btrim(coalesce(p_customer_name,'')))
     OR public._storefront_coupon_normalized_phone(v_order.phone)<>v_phone
     OR lower(btrim(coalesce(v_order.city,'')))<>lower(btrim(coalesce(p_city,'')))
     OR btrim(coalesce(v_order.address,''))<>btrim(coalesce(p_address,''))
     OR btrim(coalesce(v_order.neighborhood,''))<>btrim(coalesce(p_neighborhood,''))
     OR v_order.items IS DISTINCT FROM p_expected_quote->'items'
     OR v_order.total::numeric<>v_quote_total
     OR v_order.subtotal::numeric<>v_quote_subtotal
     OR v_order.shipping::numeric<>v_quote_shipping
     OR coalesce(v_order.coupon_discount_total,0)::numeric<>v_quote_coupon_discount
     OR upper(coalesce(v_order.coupon_code,''))<>upper(coalesce(p_expected_quote->>'coupon_code',''))
     OR coalesce(v_order.coupon_id::text,'')<>coalesce(p_expected_quote->>'coupon_id','') THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ORDER_MISMATCH',
      'message','Los datos del comprador, carrito, ciudad o importe no coinciden con el pedido original.');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.inventory_reservations r
      WHERE r.reference=v_reference AND lower(coalesce(r.status,''))='active' AND r.expires_at>v_now) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_INVENTORY_RESERVATION_MISSING');
  END IF;
  IF upper(coalesce(p_expected_quote->>'coupon_code',''))<>'' AND NOT EXISTS (
      SELECT 1 FROM public.storefront_coupon_redemptions r
       WHERE r.channel='wompi' AND r.reference=v_reference AND r.status='reserved'
         AND r.expires_at>v_now AND r.code=upper(p_expected_quote->>'coupon_code')
         AND r.coupon_id=v_order.coupon_id AND r.discount_total=v_order.coupon_discount_total
  ) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_COUPON_RESERVATION_MISSING');
  END IF;

  SELECT a.* INTO v_last FROM public.storefront_wompi_payment_attempts a
   WHERE a.order_reference=v_reference ORDER BY a.attempt_number DESC LIMIT 1 FOR UPDATE;
  v_found:=FOUND;
  IF v_found THEN
    v_reservation_window:=public._storefront_wompi_original_reservation_window(v_reference,v_last.created_at);
    v_original_reservation_active:=coalesce((v_reservation_window->>'active')::boolean,false);
  END IF;
  IF NOT v_found THEN
    IF NOT p_is_new_order OR upper(coalesce(v_order.payment_status,''))<>'PENDING'
       OR nullif(btrim(coalesce(v_order.transaction_id,'')),'') IS NOT NULL
       OR v_order.created_at IS NULL THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_ATTEMPT_HISTORY_REQUIRED',
        'message','No existe un intento verificado que permita reabrir esta orden.');
    END IF;
    -- Older unattempted orders are admissible only after the original request
    -- was explicitly verified as never issued, the 15-minute wait elapsed, and
    -- that same request owns the fresh active lock/reservation. All other stale
    -- orders remain blocked by the 10-minute age fence.
    IF v_order.created_at<v_now-interval '10 minutes' AND NOT EXISTS (
      SELECT 1
        FROM public.storefront_wompi_checkout_requests r
        JOIN public.storefront_wompi_recovery_audit audit
          ON audit.request_id=r.request_id
         AND audit.order_reference=r.reference
         AND audit.attempt_reference IS NULL
         AND audit.action='NO_ATTEMPT_ISSUED_VERIFIED'
         AND audit.admin_user_id IS NOT NULL
         AND audit.attestation_source='WOMPI_TEST_MERCHANT_DASHBOARD'
       WHERE r.request_id=v_lock.checkout_request_id
         AND r.reference=v_reference
         AND r.state='order_created'
         AND r.order_created_by_request=true
         AND r.attempt_reference IS NULL
         AND r.published_at IS NULL
         AND r.manual_verified_at IS NOT NULL
         AND r.manual_verified_at>=v_order.created_at
         AND r.manual_verified_at+interval '15 minutes'<=v_now
         AND r.customer_phone_hash=v_phone_hash
         AND r.cart_hash=lower(p_cart_hash)
         AND r.expires_at=v_lock.expires_at
         AND NOT v_lock.reconciliation_required
    ) THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_ATTEMPT_HISTORY_REQUIRED',
        'message','No existe un intento verificado que permita reabrir esta orden.');
    END IF;
    v_attempt_number:=1;
  ELSE
    IF p_is_new_order THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_REFERENCE_CONFLICT');
    END IF;
    IF v_last.status IN ('INITIATED','PENDING') THEN
      -- The explicit no-transaction audit is terminal for retry purposes while
      -- Wompi's attempt remains INITIATED; manual_verified_at starts its grace.
      IF v_last.status='INITIATED' AND v_last.transaction_id IS NULL
         AND v_last.manual_disposition='NO_TRANSACTION_VERIFIED'
         AND v_last.manual_verified_at IS NOT NULL
         AND v_last.checkout_request_id IS NOT NULL
         AND v_lock.checkout_request_id IS NOT NULL
         AND greatest(v_last.manual_verified_at,v_last.terminal_at,v_lock.terminal_at)+interval '15 minutes'<=v_now
         AND v_last.manual_verified_at>=v_last.created_at+interval '25 minutes'
         AND coalesce((v_reservation_window->>'valid')::boolean,false)
         AND coalesce((v_reservation_window->>'expired')::boolean,false)
         AND upper(coalesce(v_order.payment_status,''))='PENDING' AND v_order.transaction_id IS NULL
         AND EXISTS (SELECT 1 FROM public.storefront_wompi_checkout_requests current_retry
           WHERE current_retry.request_id=v_lock.checkout_request_id AND current_retry.reference=v_reference
             AND current_retry.state='order_created' AND current_retry.customer_phone_hash=v_phone_hash
             AND current_retry.cart_hash=lower(p_cart_hash) AND current_retry.expires_at=v_lock.expires_at
             AND (
               (current_retry.request_id=v_last.checkout_request_id
                AND current_retry.attempt_reference=v_last.attempt_reference
                AND current_retry.order_created_by_request=true
                AND current_retry.manual_verified_at IS NOT DISTINCT FROM v_last.manual_verified_at
                AND v_last.manual_verified_at>=(v_reservation_window->>'expiresAt')::timestamptz+interval '15 minutes')
               OR
               (current_retry.request_id<>v_last.checkout_request_id
                AND current_retry.attempt_reference IS NULL
                AND EXISTS (SELECT 1 FROM public.storefront_wompi_checkout_requests original_request
                  WHERE original_request.request_id=v_last.checkout_request_id AND original_request.reference=v_reference
                    AND original_request.attempt_reference=v_last.attempt_reference
                    AND original_request.cart_hash=lower(p_cart_hash)
                    AND original_request.customer_phone_hash=v_phone_hash
                    AND original_request.state='no_transaction_verified'
                    AND original_request.order_created_by_request=true
                    AND original_request.manual_verified_at IS NOT DISTINCT FROM v_last.manual_verified_at
                    AND original_request.expires_at IS NOT NULL
                    AND v_last.manual_verified_at>=original_request.expires_at+interval '15 minutes'))
             ))
         AND EXISTS (SELECT 1 FROM public.storefront_wompi_recovery_audit a
           WHERE a.request_id=v_last.checkout_request_id AND a.order_reference=v_reference
             AND a.attempt_reference=v_last.attempt_reference AND a.action='NO_TRANSACTION_VERIFIED'
             AND a.admin_user_id IS NOT NULL AND a.attestation_source='WOMPI_TEST_MERCHANT_DASHBOARD')
         AND NOT EXISTS (SELECT 1 FROM public.storefront_wompi_payment_attempts a
           WHERE a.order_reference=v_reference AND a.attempt_reference<>v_last.attempt_reference
             AND (a.status IN ('INITIATED','PENDING','APPROVED','APPROVED_LATE') OR a.manual_disposition IS NOT NULL))
         AND v_last.environment='test' AND v_last.currency='COP'
         AND v_last.customer_phone_hash=v_phone_hash AND v_last.cart_hash=lower(p_cart_hash)
         AND v_last.amount_in_cents=v_quote_total*100 THEN
        v_manual_retry:=true;
      ELSE
        RETURN jsonb_build_object('success',false,'code',CASE WHEN v_last.status='PENDING' THEN 'WOMPI_TRANSACTION_PENDING' ELSE 'WOMPI_ATTEMPT_UNRESOLVED' END);
      END IF;
    ELSIF v_last.status IN ('APPROVED','APPROVED_LATE') THEN
      RETURN jsonb_build_object('success',false,'code',CASE WHEN v_last.status='APPROVED' THEN 'WOMPI_ALREADY_APPROVED' ELSE 'WOMPI_RECONCILIATION_REQUIRED' END);
    END IF;
    -- Reopening a terminal lock deliberately clears its transaction_id for the next payment.
    -- The prior provider transaction remains bound by the terminal attempt and order below.
    IF NOT v_manual_retry AND (v_last.status NOT IN ('ERROR','DECLINED','VOIDED') OR v_last.terminal_at IS NULL
       OR v_lock.terminal_at IS NULL
       OR greatest(v_last.terminal_at,v_lock.terminal_at)+interval '15 minutes'>v_now
       OR (v_original_reservation_active AND v_lock.expires_at IS DISTINCT FROM (v_reservation_window->>'expiresAt')::timestamptz)
       OR v_last.transaction_id IS NULL
       OR v_last.transaction_id IS DISTINCT FROM v_order.transaction_id
       OR upper(coalesce(v_order.payment_status,'')) IS DISTINCT FROM v_last.status
       OR v_last.manual_disposition IS NOT NULL
       OR v_last.environment<>'test' OR v_last.currency<>'COP'
       OR v_last.amount_in_cents<>v_quote_total*100
       OR v_last.cart_hash<>lower(p_cart_hash)) THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_TERMINAL_GRACE');
    END IF;
    v_attempt_number:=v_last.attempt_number+1;
  END IF;

  v_attempt_reference:='SW-'||upper(replace(gen_random_uuid()::text,'-',''));
  IF v_found AND NOT v_manual_retry THEN
    UPDATE public.orders SET payment_status='PENDING',transaction_id=NULL,updated_at=v_now
     WHERE reference=v_reference AND transaction_id=v_last.transaction_id
       AND upper(payment_status)=v_last.status;
    IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'code','WOMPI_ORDER_STATE_CONFLICT'); END IF;
  END IF;
  INSERT INTO public.storefront_wompi_payment_attempts(
    attempt_reference,wompi_reference,is_legacy,order_reference,attempt_number,environment,amount_in_cents,currency,cart_hash,customer_phone_hash,status
  ) VALUES (
    v_attempt_reference,v_attempt_reference,false,v_reference,v_attempt_number,'test',(v_quote_total*100)::bigint,'COP',lower(p_cart_hash),v_phone_hash,'INITIATED'
  );
  RETURN jsonb_build_object('success',true,'order_reference',v_reference,
    'attempt_reference',v_attempt_reference,'attempt_number',v_attempt_number,
    'environment','test','currency','COP','amount_in_cents',(v_quote_total*100)::bigint,'status','INITIATED');
EXCEPTION WHEN unique_violation THEN
  RETURN jsonb_build_object('success',false,'code','WOMPI_ATTEMPT_ALREADY_EXISTS');
END;
$function$;

CREATE OR REPLACE FUNCTION public.advance_storefront_wompi_checkout_request(
  p_request_id uuid,p_snapshot_hash text,p_step text,p_args jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp'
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
    UPDATE public.storefront_wompi_checkout_locks SET checkout_request_id=p_request_id,updated_at=now()
     WHERE reference=v_req.reference AND status IN ('active','terminal_grace','released') AND transaction_id IS NULL;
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

ALTER FUNCTION public.prepare_storefront_wompi_retry_lock(text,text,text,integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.prepare_storefront_wompi_retry_lock(text,text,text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_storefront_wompi_retry_lock(text,text,text,integer) TO service_role;
ALTER FUNCTION public.begin_storefront_wompi_payment_attempt(text,text,text,text,text,text,jsonb,text,boolean) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.begin_storefront_wompi_payment_attempt(text,text,text,text,text,text,jsonb,text,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.begin_storefront_wompi_payment_attempt(text,text,text,text,text,text,jsonb,text,boolean) TO service_role;
ALTER FUNCTION public.advance_storefront_wompi_checkout_request(uuid,text,text,jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.advance_storefront_wompi_checkout_request(uuid,text,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.advance_storefront_wompi_checkout_request(uuid,text,text,jsonb) TO service_role;

COMMIT;
