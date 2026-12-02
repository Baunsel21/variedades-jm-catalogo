-- Recupera el request id perdido por referencia + snapshot opaco exacto. Una solicitud
-- publicada nunca se reproduce: Wompi documenta la consulta por transaction_id, no por reference.
BEGIN;
DROP INDEX IF EXISTS public.storefront_wompi_checkout_active_phone_uq;
CREATE INDEX IF NOT EXISTS storefront_wompi_checkout_phone_status_idx
  ON public.storefront_wompi_checkout_locks(customer_phone_hash,status,expires_at);
CREATE OR REPLACE FUNCTION public.storefront_wompi_order_cart_hash(p_items jsonb)
RETURNS text
LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER
SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
DECLARE v_canonical text; v_count integer;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items)<>'array' OR jsonb_array_length(p_items)=0
     OR jsonb_array_length(p_items)>50 THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_items) x(item)
      WHERE coalesce(btrim(x.item->>'id'),btrim(x.item->>'product_id'),'')=''
         OR coalesce(x.item->>'qty',x.item->>'quantity','') !~ '^[0-9]+$'
         OR (coalesce(x.item->>'qty',x.item->>'quantity','0'))::numeric<1) THEN
    RETURN NULL;
  END IF;
  SELECT count(*) INTO v_count FROM jsonb_array_elements(p_items);
  SELECT '['||string_agg(
      '{"id":'||to_json(lower(btrim(coalesce(x.item->>'id',x.item->>'product_id',''))))::text||
      ',"qty":'||((coalesce(x.item->>'qty',x.item->>'quantity','0'))::numeric)::bigint::text||
      ',"color":'||to_json(lower(btrim(coalesce(x.item->>'color',''))))::text||
      ',"size":'||to_json(lower(btrim(coalesce(x.item->>'size',''))))::text||'}',
      ',' ORDER BY lower(btrim(coalesce(x.item->>'id',x.item->>'product_id',''))),
        lower(btrim(coalesce(x.item->>'color',''))),lower(btrim(coalesce(x.item->>'size',''))),
        ((coalesce(x.item->>'qty',x.item->>'quantity','0'))::numeric)::bigint
    )||']' INTO v_canonical FROM jsonb_array_elements(p_items) x(item);
  IF v_count<>jsonb_array_length(p_items) THEN RETURN NULL; END IF;
  RETURN encode(extensions.digest(v_canonical,'sha256'),'hex');
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public.storefront_wompi_order_cart_hash(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.storefront_wompi_order_cart_hash(jsonb) TO service_role;
CREATE OR REPLACE FUNCTION public.storefront_wompi_has_verified_terminal_checkout(
  p_reference text,p_customer_phone_hash text,p_cart_hash text
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
DECLARE
  v_lock public.storefront_wompi_checkout_locks%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_latest public.storefront_wompi_payment_attempts%ROWTYPE;
  v_count integer;
  v_min_attempt integer;
  v_max_attempt integer;
BEGIN
  IF coalesce(p_reference,'') !~ '^[A-Za-z0-9_-]{1,120}$'
     OR coalesce(p_customer_phone_hash,'') !~ '^[0-9a-f]{64}$'
     OR coalesce(p_cart_hash,'') !~ '^[0-9a-f]{64}$' THEN RETURN false; END IF;
  SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l
   WHERE l.reference=p_reference FOR SHARE;
  IF NOT FOUND OR v_lock.customer_phone_hash<>p_customer_phone_hash
     OR v_lock.cart_hash<>p_cart_hash OR v_lock.reconciliation_required
     OR v_lock.status NOT IN ('active','terminal_grace','released','expired')
     OR v_lock.transaction_id IS NULL OR v_lock.terminal_at IS NULL
     OR v_lock.terminal_at+interval '15 minutes'>now() THEN RETURN false; END IF;
  SELECT o.* INTO v_order FROM public.orders o
   WHERE o.reference=p_reference AND lower(o.payment_method)='wompi' FOR SHARE;
  IF NOT FOUND OR upper(coalesce(v_order.payment_status,'')) NOT IN ('ERROR','DECLINED','VOIDED')
     OR v_order.transaction_id IS NULL OR v_order.transaction_id<>v_lock.transaction_id
     OR v_order.wompi_reconciliation_required OR v_order.coupon_reconciliation_required
     OR public.storefront_wompi_order_cart_hash(v_order.items) IS DISTINCT FROM p_cart_hash THEN RETURN false; END IF;
  SELECT count(*),min(a.attempt_number),max(a.attempt_number)
    INTO v_count,v_min_attempt,v_max_attempt
    FROM public.storefront_wompi_payment_attempts a WHERE a.order_reference=p_reference;
  IF v_count<1 OR v_min_attempt<>1 OR v_max_attempt<>v_count THEN RETURN false; END IF;
  SELECT a.* INTO v_latest FROM public.storefront_wompi_payment_attempts a
   WHERE a.order_reference=p_reference ORDER BY a.attempt_number DESC LIMIT 1;
  IF NOT FOUND OR v_latest.status<>upper(v_order.payment_status)
     OR v_latest.transaction_id<>v_order.transaction_id THEN RETURN false; END IF;
  IF EXISTS (
    SELECT 1 FROM public.storefront_wompi_payment_attempts a
     WHERE a.order_reference=p_reference AND (
       a.status NOT IN ('ERROR','DECLINED','VOIDED') OR a.transaction_id IS NULL
       OR a.verified_at IS NULL OR a.terminal_at IS NULL
       OR a.terminal_at+interval '15 minutes'>now()
       OR a.environment<>'prod' OR a.currency<>'COP'
       OR a.amount_in_cents<>round(v_order.total::numeric*100)::bigint
       OR a.customer_phone_hash<>p_customer_phone_hash OR a.cart_hash<>p_cart_hash
       OR a.manual_disposition IS NOT NULL
     )
  ) THEN RETURN false; END IF;
  IF EXISTS (
    SELECT 1 FROM public.inventory_reservations ir
     WHERE ir.reference=p_reference
       AND lower(coalesce(ir.status,'')) NOT IN ('released','expired','cancelled')
       AND (lower(coalesce(ir.status,'')) NOT IN ('active','reserved','pending') OR ir.expires_at>now())
  ) THEN RETURN false; END IF;
  IF EXISTS (
    SELECT 1 FROM public.storefront_coupon_redemptions cr
     WHERE cr.channel='wompi' AND cr.reference=p_reference
       AND (cr.reconciliation_required OR cr.status='redeemed'
         OR (cr.status='reserved' AND cr.expires_at>now()))
  ) THEN RETURN false; END IF;
  RETURN true;
EXCEPTION WHEN OTHERS THEN
  RETURN false;
END;
$function$;
REVOKE ALL ON FUNCTION public.storefront_wompi_has_verified_terminal_checkout(text,text,text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.storefront_wompi_has_verified_terminal_checkout(text,text,text)
  TO service_role;
CREATE OR REPLACE FUNCTION public.recover_storefront_wompi_checkout_request(
  p_reference text,p_snapshot_hash text,p_cart_hash text,p_customer_phone_hash text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
DECLARE v_req public.storefront_wompi_checkout_requests%ROWTYPE; v_count integer;
BEGIN
  IF coalesce(p_reference,'') !~ '^[A-Za-z0-9_-]{1,120}$'
     OR coalesce(p_snapshot_hash,'') !~ '^[0-9a-f]{64}$'
     OR coalesce(p_cart_hash,'') !~ '^[0-9a-f]{64}$'
     OR coalesce(p_customer_phone_hash,'') !~ '^[0-9a-f]{64}$' THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_RECOVERY_INPUT_INVALID');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-reference:'||p_reference));
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-phone:'||p_customer_phone_hash));
  SELECT r.* INTO v_req FROM public.storefront_wompi_checkout_requests r
   WHERE r.reference=p_reference AND r.snapshot_hash=p_snapshot_hash
     AND r.cart_hash=p_cart_hash AND r.customer_phone_hash=p_customer_phone_hash
     AND r.state<>'cancelled'
   ORDER BY r.created_at DESC,r.updated_at DESC,r.request_id DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_FOUND'); END IF;
  SELECT count(*) INTO v_count FROM public.storefront_wompi_checkout_requests r
   WHERE r.reference=p_reference AND r.snapshot_hash=p_snapshot_hash
     AND r.cart_hash=p_cart_hash AND r.customer_phone_hash=p_customer_phone_hash
     AND r.state<>'cancelled' AND r.created_at=v_req.created_at AND r.updated_at=v_req.updated_at;
  IF v_count>1 THEN RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_RECOVERY_AMBIGUOUS'); END IF;
  RETURN jsonb_build_object('success',true,'request_id',v_req.request_id,
    'request_state',v_req.state,'attempt_reference',v_req.attempt_reference,
    'published_at',v_req.published_at,'order_created_by_request',v_req.order_created_by_request,
    'recovered',true);
END;
$function$;
REVOKE ALL ON FUNCTION public.recover_storefront_wompi_checkout_request(text,text,text,text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.recover_storefront_wompi_checkout_request(text,text,text,text)
  TO service_role;
CREATE OR REPLACE FUNCTION public.reserve_storefront_wompi_checkout_lock(
  p_reference text,p_customer_phone text,p_cart_hash text,p_minutes integer DEFAULT 10
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
DECLARE
  v_reference text:=btrim(coalesce(p_reference,''));
  v_phone text:=public._storefront_coupon_normalized_phone(p_customer_phone);
  v_phone_hash text;
  v_row public.storefront_wompi_checkout_locks%ROWTYPE;
  v_expires_at timestamptz;
  v_blocking_reference text;
BEGIN
  IF v_reference !~ '^[A-Za-z0-9_-]{1,120}$' OR v_phone !~ '^[0-9]{10}$'
     OR p_cart_hash IS NULL OR p_cart_hash !~ '^[0-9a-fA-F]{64}$'
     OR p_minutes IS NULL OR p_minutes NOT BETWEEN 1 AND 10 THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_LOCK_INPUT_INVALID','message','No se pudo validar el intento de checkout.');
  END IF;
  v_phone_hash:=encode(extensions.digest(v_phone,'sha256'),'hex');
  v_expires_at:=now()+make_interval(mins=>p_minutes);
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-reference:'||v_reference));
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-phone:'||v_phone_hash));
  IF EXISTS (SELECT 1 FROM public.storefront_wompi_checkout_locks l
      WHERE l.customer_phone_hash=v_phone_hash AND l.reconciliation_required)
     OR EXISTS (SELECT 1 FROM public.orders o
      WHERE lower(o.payment_method)='wompi'
        AND (o.wompi_reconciliation_required OR o.coupon_reconciliation_required)
        AND public._storefront_coupon_normalized_phone(o.phone)=v_phone) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_RECONCILIATION_REQUIRED',
      'message','Existe un pago que requiere revisión manual antes de iniciar otro checkout.');
  END IF;
  SELECT o.reference INTO v_blocking_reference FROM public.orders o
   WHERE lower(o.payment_method)='wompi' AND upper(coalesce(o.payment_status,''))='PENDING'
     AND public._storefront_coupon_normalized_phone(o.phone)=v_phone
   ORDER BY o.created_at DESC,o.reference LIMIT 1;
  IF FOUND THEN
    IF EXISTS (SELECT 1 FROM public.orders o WHERE o.reference=v_blocking_reference
        AND nullif(btrim(coalesce(o.transaction_id,'')),'') IS NOT NULL) THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_TRANSACTION_PENDING',
        'existing_reference',v_blocking_reference);
    END IF;
    RETURN jsonb_build_object('success',false,'code','WOMPI_ATTEMPT_UNVERIFIED',
      'existing_reference',v_blocking_reference);
  END IF;
  SELECT a.order_reference INTO v_blocking_reference FROM public.storefront_wompi_payment_attempts a
   WHERE a.customer_phone_hash=v_phone_hash AND a.status IN ('INITIATED','PENDING','APPROVED_LATE')
   ORDER BY a.created_at DESC,a.order_reference LIMIT 1;
  IF FOUND THEN
    IF EXISTS (SELECT 1 FROM public.storefront_wompi_payment_attempts a
        WHERE a.order_reference=v_blocking_reference AND a.status='APPROVED_LATE') THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_RECONCILIATION_REQUIRED',
        'existing_reference',v_blocking_reference);
    ELSIF EXISTS (SELECT 1 FROM public.storefront_wompi_payment_attempts a
        WHERE a.order_reference=v_blocking_reference AND a.status='PENDING') THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_TRANSACTION_PENDING',
        'existing_reference',v_blocking_reference);
    END IF;
    RETURN jsonb_build_object('success',false,'code','WOMPI_ATTEMPT_UNVERIFIED',
      'existing_reference',v_blocking_reference);
  END IF;
  IF EXISTS (SELECT 1 FROM public.orders o
      WHERE lower(o.payment_method)='wompi'
        AND public._storefront_coupon_normalized_phone(o.phone)=v_phone
        AND upper(coalesce(o.payment_status,'')) NOT IN ('PENDING','APPROVED','ERROR','DECLINED','VOIDED')) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ATTEMPT_UNVERIFIED');
  END IF;
  IF EXISTS (SELECT 1 FROM public.orders o
      JOIN public.storefront_wompi_checkout_locks l ON l.reference=o.reference
      WHERE lower(o.payment_method)='wompi'
        AND public._storefront_coupon_normalized_phone(o.phone)=v_phone
        AND l.customer_phone_hash=v_phone_hash AND l.cart_hash=lower(p_cart_hash)
        AND upper(coalesce(o.payment_status,''))='APPROVED') THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ALREADY_APPROVED');
  END IF;
  SELECT o.reference INTO v_blocking_reference FROM public.orders o
   WHERE lower(o.payment_method)='wompi'
     AND public._storefront_coupon_normalized_phone(o.phone)=v_phone
     AND upper(coalesce(o.payment_status,'')) IN ('ERROR','DECLINED','VOIDED')
     AND NOT EXISTS (
       SELECT 1 FROM public.storefront_wompi_checkout_locks l
        WHERE l.reference=o.reference AND public.storefront_wompi_has_verified_terminal_checkout(
          o.reference,v_phone_hash,l.cart_hash)
     )
   ORDER BY o.created_at DESC,o.reference LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ATTEMPT_UNVERIFIED',
      'existing_reference',v_blocking_reference);
  END IF;
  SELECT l.reference INTO v_blocking_reference FROM public.storefront_wompi_checkout_locks l
   WHERE l.customer_phone_hash=v_phone_hash AND l.reference<>v_reference AND l.status='pending'
   ORDER BY l.updated_at DESC,l.reference LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_TRANSACTION_PENDING',
      'existing_reference',v_blocking_reference);
  END IF;
  SELECT l.reference INTO v_blocking_reference FROM public.storefront_wompi_checkout_locks l
   WHERE l.customer_phone_hash=v_phone_hash AND l.reference<>v_reference AND l.status='terminal_grace'
     AND (l.terminal_at IS NULL OR l.terminal_at+interval '15 minutes'>now())
   ORDER BY l.updated_at DESC,l.reference LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    SELECT l.terminal_at+interval '15 minutes' INTO v_expires_at
      FROM public.storefront_wompi_checkout_locks l WHERE l.reference=v_blocking_reference;
    RETURN jsonb_build_object('success',false,'code','WOMPI_TERMINAL_GRACE',
      'existing_reference',v_blocking_reference,'expires_at',v_expires_at);
  END IF;
  SELECT l.reference INTO v_blocking_reference FROM public.storefront_wompi_checkout_locks l
   WHERE l.customer_phone_hash=v_phone_hash AND l.reference<>v_reference AND l.status='terminal_grace'
     AND NOT public.storefront_wompi_has_verified_terminal_checkout(l.reference,v_phone_hash,l.cart_hash)
   ORDER BY l.updated_at DESC,l.reference LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ATTEMPT_UNVERIFIED',
      'existing_reference',v_blocking_reference);
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.storefront_wompi_checkout_locks l
     WHERE l.customer_phone_hash=v_phone_hash AND l.reference<>v_reference AND l.status='active'
       AND (
         (l.expires_at>now() AND NOT public.storefront_wompi_has_verified_terminal_checkout(l.reference,v_phone_hash,l.cart_hash))
         OR EXISTS (SELECT 1 FROM public.inventory_reservations ir WHERE ir.reference=l.reference
           AND lower(coalesce(ir.status,'')) IN ('active','reserved','pending') AND ir.expires_at>now())
       )
  ) THEN
    SELECT l.reference INTO v_blocking_reference FROM public.storefront_wompi_checkout_locks l
     WHERE l.customer_phone_hash=v_phone_hash AND l.reference<>v_reference AND l.status='active'
       AND ((l.expires_at>now() AND NOT public.storefront_wompi_has_verified_terminal_checkout(l.reference,v_phone_hash,l.cart_hash))
         OR EXISTS (SELECT 1 FROM public.inventory_reservations ir WHERE ir.reference=l.reference
           AND lower(coalesce(ir.status,'')) IN ('active','reserved','pending') AND ir.expires_at>now()))
     ORDER BY l.updated_at DESC,l.reference LIMIT 1;
    RETURN jsonb_build_object('success',false,'code','WOMPI_ACTIVE_OTHER_CART',
      'existing_reference',v_blocking_reference);
  END IF;
  SELECT l.* INTO v_row FROM public.storefront_wompi_checkout_locks l
   WHERE l.reference=v_reference FOR UPDATE;
  IF FOUND THEN
    IF v_row.customer_phone_hash<>v_phone_hash OR v_row.cart_hash<>lower(p_cart_hash) THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_REFERENCE_CONFLICT',
        'message','La referencia ya está asociada a otro teléfono o carrito.');
    END IF;
    IF v_row.reconciliation_required THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_RECONCILIATION_REQUIRED');
    END IF;
    IF v_row.status='pending' OR v_row.transaction_id IS NOT NULL THEN
      IF EXISTS (SELECT 1 FROM public.orders o WHERE o.reference=v_reference
          AND upper(coalesce(o.payment_status,''))='APPROVED') THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_ALREADY_APPROVED');
      END IF;
      RETURN jsonb_build_object('success',false,'code','WOMPI_TRANSACTION_PENDING');
    END IF;
    IF v_row.status='completed' THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_ALREADY_APPROVED');
    END IF;
    IF v_row.status='active' AND v_row.expires_at>now()
       AND v_row.checkout_claimed_at IS NOT NULL
       AND v_row.checkout_claimed_at>now()-make_interval(mins=>p_minutes) THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_CHECKOUT_ALREADY_PREPARED',
        'existing_reference',v_reference,'expires_at',v_row.expires_at);
    END IF;
    UPDATE public.storefront_wompi_checkout_locks l SET status='active',expires_at=v_expires_at,
      checkout_claimed_at=NULL,terminal_at=NULL,updated_at=now()
     WHERE l.reference=v_reference AND l.customer_phone_hash=v_phone_hash AND l.cart_hash=lower(p_cart_hash)
       AND l.transaction_id IS NULL AND NOT l.reconciliation_required;
    IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'code','WOMPI_REFERENCE_CONFLICT'); END IF;
    RETURN jsonb_build_object('success',true,'reference',v_reference,'expires_at',v_expires_at,'renewed',true);
  END IF;
  INSERT INTO public.storefront_wompi_checkout_locks(reference,customer_phone_hash,cart_hash,status,expires_at)
  VALUES(v_reference,v_phone_hash,lower(p_cart_hash),'active',v_expires_at);
  RETURN jsonb_build_object('success',true,'reference',v_reference,'expires_at',v_expires_at,'idempotent',false);
EXCEPTION WHEN unique_violation THEN
  RETURN jsonb_build_object('success',false,'code','WOMPI_REFERENCE_CONFLICT',
    'message','No se pudo reservar una referencia única para el checkout.');
END;
$function$;
REVOKE ALL ON FUNCTION public.reserve_storefront_wompi_checkout_lock(text,text,text,integer)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_storefront_wompi_checkout_lock(text,text,text,integer)
  TO service_role;
CREATE OR REPLACE FUNCTION public.list_pending_wompi_orders_for_phone(p_customer_phone text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
DECLARE v_phone text:=public._storefront_coupon_normalized_phone(p_customer_phone); v_orders jsonb;
BEGIN
  IF v_phone !~ '^[0-9]{10}$' THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_PHONE_INVALID');
  END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC,q.reference),'[]'::jsonb)
    INTO v_orders FROM (
      SELECT o.reference,o.created_at,o.total,o.subtotal,o.shipping,o.city,o.items,
        o.payment_status,o.transaction_id,o.coupon_id,o.coupon_code,o.coupon_discount_total,
        o.wompi_reconciliation_required,o.coupon_reconciliation_required
       FROM public.orders o
       WHERE lower(o.payment_method)='wompi'
         AND public._storefront_coupon_normalized_phone(o.phone)=v_phone
       ORDER BY o.created_at DESC,o.reference LIMIT 1001
    ) q;
  IF jsonb_array_length(v_orders)>1000 THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_PENDING_LIMIT');
  END IF;
  RETURN jsonb_build_object('success',true,'orders',v_orders);
END;
$function$;
REVOKE ALL ON FUNCTION public.list_pending_wompi_orders_for_phone(text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.list_pending_wompi_orders_for_phone(text)
  TO service_role;
COMMENT ON INDEX public.storefront_wompi_checkout_phone_status_idx IS
  'Non-unique lookup index. Phone-level concurrency is serialized and checked inside reserve_storefront_wompi_checkout_lock; terminal old references are retained for late-event reconciliation.';
COMMENT ON FUNCTION public.recover_storefront_wompi_checkout_request(text,text,text,text) IS
  'Server-side idempotency recovery when a client loses checkout_request_id; exact reference, snapshot, cart and phone hashes are required.';
COMMIT;