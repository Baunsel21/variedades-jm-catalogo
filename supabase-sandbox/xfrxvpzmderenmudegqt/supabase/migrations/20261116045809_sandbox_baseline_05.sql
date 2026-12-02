SET search_path = pg_catalog, public;
CREATE OR REPLACE FUNCTION public.prepare_storefront_wompi_checkout(p_reference text, p_items jsonb, p_city text, p_coupon_code text, p_customer_email text, p_customer_phone text, p_expected_quote jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_reference text:=btrim(coalesce(p_reference,''));
  v_code text:=upper(btrim(coalesce(p_coupon_code,'')));
  v_quote jsonb;
  v_inventory jsonb;
  v_coupon_reservation jsonb;
  v_expires_at timestamptz;
  v_total numeric;
  v_expected_total numeric;
  v_discount_total numeric;
  v_expected_discount_total numeric;
  v_coupon_discount_total numeric;
  v_expected_coupon_discount_total numeric;
  v_shipping numeric;
  v_expected_shipping numeric;
  v_original_subtotal numeric;
  v_expected_original_subtotal numeric;
  v_discounted_subtotal numeric;
  v_expected_discounted_subtotal numeric;
  v_product_lock_id public.products.id%TYPE;
  v_phone text:=public._storefront_coupon_normalized_phone(p_customer_phone);
  v_phone_hash text;
BEGIN
  IF v_reference !~ '^[A-Za-z0-9_-]{1,120}$'
     OR v_code !~ '^(|[A-Z0-9][A-Z0-9_-]{0,63})$'
     OR v_phone !~ '^[0-9]{10}$' THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_CHECKOUT_INPUT_INVALID','message','No se pudo validar la referencia, carrito o cupón.');
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_CHECKOUT_INPUT_INVALID','message','El carrito debe ser una lista JSON válida.');
  END IF;
  IF jsonb_array_length(p_items)=0 THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_CHECKOUT_INPUT_INVALID','message','El carrito está vacío.');
  END IF;
  IF p_expected_quote IS NULL OR jsonb_typeof(p_expected_quote) IS DISTINCT FROM 'object'
     OR p_expected_quote->>'success' IS DISTINCT FROM 'true'
     OR p_expected_quote->>'original_subtotal' IS NULL
     OR p_expected_quote->>'discounted_subtotal' IS NULL
     OR p_expected_quote->>'discount_total' IS NULL
     OR p_expected_quote->>'coupon_discount_total' IS NULL
     OR p_expected_quote->>'shipping' IS NULL
     OR p_expected_quote->>'total' IS NULL THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_QUOTE_INVALID','message','La cotización inicial está incompleta. No se reservó inventario ni cupón.');
  END IF;
  IF jsonb_typeof(p_expected_quote->'items') IS DISTINCT FROM 'array' THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_QUOTE_INVALID','message','La cotización inicial no contiene líneas válidas. No se reservó inventario ni cupón.');
  END IF;
  IF jsonb_array_length(p_expected_quote->'items')=0 THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_QUOTE_INVALID','message','La cotización inicial no contiene productos. No se reservó inventario ni cupón.');
  END IF;

  v_phone_hash:=encode(extensions.digest(v_phone,'sha256'),'hex');
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-phone:'||v_phone_hash));
  IF EXISTS (
    SELECT 1 FROM public.orders AS o
     WHERE lower(o.payment_method)='wompi'
       AND (o.wompi_reconciliation_required=true OR o.coupon_reconciliation_required=true)
       AND public._storefront_coupon_normalized_phone(o.phone)=v_phone
  ) OR EXISTS (
    SELECT 1 FROM public.storefront_wompi_checkout_locks AS l
     WHERE l.customer_phone_hash=v_phone_hash AND l.reconciliation_required=true
  ) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_RECONCILIATION_REQUIRED',
      'message','Existe un pago que requiere revisión manual antes de iniciar otro checkout.');
  END IF;

  PERFORM 1 FROM public.storefront_shipping_settings AS s WHERE s.id=1 FOR SHARE;
  LOCK TABLE public.storefront_product_combos IN SHARE MODE;
  LOCK TABLE public.storefront_shipping_rules IN SHARE MODE;
  LOCK TABLE public.storefront_shipping_rule_destinations IN SHARE MODE;
  FOR v_product_lock_id IN
    SELECT DISTINCT p.id
      FROM public.products AS p
      JOIN jsonb_array_elements(p_items) AS requested(item)
        ON p.id::text=requested.item->>'id'
     ORDER BY p.id
  LOOP
    PERFORM 1 FROM public.products AS p
     WHERE p.id=v_product_lock_id
     FOR NO KEY UPDATE OF p;
  END LOOP;
  IF v_code<>'' THEN
    PERFORM 1 FROM public.storefront_coupons AS c WHERE c.code=v_code FOR UPDATE;
  END IF;

  v_quote:=public.get_storefront_cart_quote_with_coupon(p_items,p_city,v_code,'','');
  IF coalesce((v_quote->>'success')::boolean,false) IS DISTINCT FROM true
     OR v_quote->'items' IS NULL OR jsonb_typeof(v_quote->'items') IS DISTINCT FROM 'array'
     OR v_quote->>'original_subtotal' IS NULL OR v_quote->>'discounted_subtotal' IS NULL
     OR v_quote->>'discount_total' IS NULL OR v_quote->>'coupon_discount_total' IS NULL
     OR v_quote->>'shipping' IS NULL OR v_quote->>'total' IS NULL THEN
    RETURN jsonb_build_object('success',false,'code',coalesce(v_quote->>'code','WOMPI_QUOTE_INVALID'),
      'message',coalesce(v_quote->>'message','No se pudo validar el total vigente del carrito.'),'quote',v_quote);
  END IF;

  v_original_subtotal:=round((v_quote->>'original_subtotal')::numeric,0);
  v_discounted_subtotal:=round((v_quote->>'discounted_subtotal')::numeric,0);
  v_discount_total:=round((v_quote->>'discount_total')::numeric,0);
  v_coupon_discount_total:=round((v_quote->>'coupon_discount_total')::numeric,0);
  v_shipping:=round((v_quote->>'shipping')::numeric,0);
  v_total:=round((v_quote->>'total')::numeric,0);
  v_expected_original_subtotal:=round((p_expected_quote->>'original_subtotal')::numeric,0);
  v_expected_discounted_subtotal:=round((p_expected_quote->>'discounted_subtotal')::numeric,0);
  v_expected_discount_total:=round((p_expected_quote->>'discount_total')::numeric,0);
  v_expected_coupon_discount_total:=round((p_expected_quote->>'coupon_discount_total')::numeric,0);
  v_expected_shipping:=round((p_expected_quote->>'shipping')::numeric,0);
  v_expected_total:=round((p_expected_quote->>'total')::numeric,0);

  IF v_original_subtotal<>v_expected_original_subtotal
     OR v_discounted_subtotal<>v_expected_discounted_subtotal
     OR v_discount_total<>v_expected_discount_total
     OR v_coupon_discount_total<>v_expected_coupon_discount_total
     OR v_shipping<>v_expected_shipping
     OR v_total<>v_expected_total
     OR v_quote->'items' IS DISTINCT FROM p_expected_quote->'items'
     OR v_quote->'discounts' IS DISTINCT FROM p_expected_quote->'discounts'
     OR v_quote->'coupon_id' IS DISTINCT FROM p_expected_quote->'coupon_id'
     OR v_quote->'coupon_code' IS DISTINCT FROM p_expected_quote->'coupon_code'
     OR coalesce(v_quote->>'currency','COP') IS DISTINCT FROM coalesce(p_expected_quote->>'currency','COP') THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_QUOTE_CHANGED','message','El precio, descuento, cupón o envío cambió durante la preparación. Revisa el nuevo total antes de confirmar.',
      'quote',v_quote,'total',v_total,'shipping',v_shipping,'discount_total',v_discount_total,'coupon_discount_total',v_coupon_discount_total);
  END IF;
  IF v_total<=0 THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_TOTAL_NOT_POSITIVE','message','Wompi no admite un total de cero. No se reservó inventario ni cupón.','quote',v_quote);
  END IF;
  IF v_total<>v_discounted_subtotal+v_shipping
     OR v_discounted_subtotal<>v_original_subtotal-v_discount_total
     OR v_discount_total<0 OR v_discount_total>v_original_subtotal
     OR v_coupon_discount_total<0 OR v_coupon_discount_total>v_discount_total THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_QUOTE_INVALID','message','La cotización vigente no concilia sus importes. No se reservó inventario ni cupón.');
  END IF;
  IF v_code<>'' AND v_coupon_discount_total<=0 THEN
    RETURN jsonb_build_object('success',false,'code','COUPON_NO_DISCOUNT','message','El cupón no genera un descuento aplicable a este carrito.');
  END IF;

  v_inventory:=public.reserve_order_inventory(v_reference,p_items,10);
  IF coalesce((v_inventory->>'success')::boolean,false) IS DISTINCT FROM true THEN
    PERFORM public.release_inventory_reservation(v_reference);
    RETURN jsonb_build_object('success',false,'code',coalesce(v_inventory->>'code','WOMPI_INVENTORY_RESERVATION_FAILED'),
      'message',coalesce(v_inventory->>'message','No hay suficientes unidades disponibles.'));
  END IF;
  v_expires_at:=nullif(v_inventory->>'expires_at','')::timestamptz;
  IF v_expires_at IS NULL OR v_expires_at<=now()+interval '5 seconds' OR v_expires_at>now()+interval '10 minutes' THEN
    PERFORM public.release_inventory_reservation(v_reference);
    RETURN jsonb_build_object('success',false,'code','WOMPI_INVENTORY_EXPIRY_INVALID','message','La reserva de inventario no tiene una expiración válida.');
  END IF;

  IF v_code<>'' THEN
    v_coupon_reservation:=public.reserve_storefront_coupon_redemption(
      v_code,'wompi',v_reference,p_customer_email,p_customer_phone,v_coupon_discount_total::bigint,v_expires_at
    );
    IF coalesce((v_coupon_reservation->>'success')::boolean,false) IS DISTINCT FROM true
       OR v_coupon_reservation->>'status' IS DISTINCT FROM 'reserved'
       OR coalesce((v_coupon_reservation->>'discount_total')::numeric,-1)<>v_coupon_discount_total THEN
      PERFORM public.release_inventory_reservation(v_reference);
      RETURN coalesce(v_coupon_reservation,'{}'::jsonb)||jsonb_build_object('success',false);
    END IF;
  END IF;

  RETURN jsonb_build_object('success',true,'reference',v_reference,'quote',v_quote,'expires_at',v_expires_at,
    'coupon_reserved',v_code<>'');
END;
$function$;
CREATE OR REPLACE FUNCTION public.create_storefront_wompi_pending_order(p_reference text, p_customer_name text, p_phone text, p_city text, p_address text, p_neighborhood text, p_items jsonb, p_subtotal bigint, p_shipping bigint, p_total bigint, p_coupon_id uuid, p_coupon_code text, p_coupon_discount_total bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_id uuid;
BEGIN
  IF btrim(coalesce(p_reference,'')) !~ '^[A-Za-z0-9_-]{1,120}$'
     OR p_items IS NULL OR jsonb_typeof(p_items) IS DISTINCT FROM 'array'
     OR p_subtotal IS NULL OR p_subtotal < 0
     OR p_shipping IS NULL OR p_shipping < 0
     OR p_total IS NULL OR p_total <= 0
     OR p_coupon_discount_total IS NULL OR p_coupon_discount_total < 0 THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ORDER_INPUT_INVALID');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('wompi-order-reference:' || btrim(p_reference)));
  IF EXISTS (SELECT 1 FROM public.orders WHERE reference=btrim(p_reference)) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REFERENCE_CONFLICT');
  END IF;

  INSERT INTO public.orders(
    reference, customer_name, phone, city, address, neighborhood, items,
    subtotal, shipping, total, coupon_id, coupon_code, coupon_discount_total,
    payment_method, payment_status
  ) VALUES (
    btrim(p_reference), p_customer_name, p_phone, p_city, p_address, p_neighborhood, p_items,
    p_subtotal, p_shipping, p_total, p_coupon_id, p_coupon_code, p_coupon_discount_total,
    'wompi', 'PENDING'
  )
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('success',true,'order_id',v_id,'reference',btrim(p_reference));
EXCEPTION WHEN unique_violation THEN
  RETURN jsonb_build_object('success',false,'code','WOMPI_REFERENCE_CONFLICT');
END;
$function$;
CREATE OR REPLACE FUNCTION public.begin_storefront_wompi_payment_attempt(p_order_reference text, p_customer_name text, p_customer_phone text, p_city text, p_address text, p_neighborhood text, p_expected_quote jsonb, p_cart_hash text, p_is_new_order boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_reference text:=btrim(coalesce(p_order_reference,''));
  v_phone text:=public._storefront_coupon_normalized_phone(p_customer_phone);
  v_phone_hash text;
  v_order public.orders%ROWTYPE;
  v_lock public.storefront_wompi_checkout_locks%ROWTYPE;
  v_last public.storefront_wompi_payment_attempts%ROWTYPE;
  v_found boolean;
  v_attempt_number integer;
  v_attempt_reference text;
  v_now timestamptz:=now();
  v_quote_total numeric;
  v_quote_subtotal numeric;
  v_quote_shipping numeric;
  v_quote_coupon_discount numeric;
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
  IF NOT v_found THEN
    IF NOT p_is_new_order OR upper(coalesce(v_order.payment_status,''))<>'PENDING'
       OR nullif(btrim(coalesce(v_order.transaction_id,'')),'') IS NOT NULL
       OR v_order.created_at<v_now-interval '10 minutes' THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_ATTEMPT_HISTORY_REQUIRED',
        'message','No existe un intento verificado que permita reabrir esta orden.');
    END IF;
    v_attempt_number:=1;
  ELSE
    IF p_is_new_order THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_REFERENCE_CONFLICT');
    END IF;
    IF v_last.status IN ('INITIATED','PENDING') THEN
      RETURN jsonb_build_object('success',false,'code',CASE WHEN v_last.status='PENDING' THEN 'WOMPI_TRANSACTION_PENDING' ELSE 'WOMPI_ATTEMPT_UNRESOLVED' END);
    ELSIF v_last.status IN ('APPROVED','APPROVED_LATE') THEN
      RETURN jsonb_build_object('success',false,'code',CASE WHEN v_last.status='APPROVED' THEN 'WOMPI_ALREADY_APPROVED' ELSE 'WOMPI_RECONCILIATION_REQUIRED' END);
    ELSIF v_last.status NOT IN ('ERROR','DECLINED','VOIDED') OR v_last.terminal_at IS NULL
       OR v_last.terminal_at+interval '15 minutes'>v_now
       OR v_last.transaction_id IS DISTINCT FROM v_order.transaction_id
       OR upper(coalesce(v_order.payment_status,'')) IS DISTINCT FROM v_last.status
       OR v_last.environment<>'prod' OR v_last.currency<>'COP'
       OR v_last.amount_in_cents<>v_quote_total*100
       OR v_last.cart_hash<>lower(p_cart_hash) THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_TERMINAL_GRACE');
    END IF;
    v_attempt_number:=v_last.attempt_number+1;
  END IF;

  v_attempt_reference:='SW-'||upper(replace(gen_random_uuid()::text,'-',''));
  IF v_found THEN
    UPDATE public.orders SET payment_status='PENDING',transaction_id=NULL,updated_at=v_now
     WHERE reference=v_reference AND transaction_id=v_last.transaction_id
       AND upper(payment_status)=v_last.status;
    IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'code','WOMPI_ORDER_STATE_CONFLICT'); END IF;
  END IF;
  INSERT INTO public.storefront_wompi_payment_attempts(
    attempt_reference,wompi_reference,is_legacy,order_reference,attempt_number,environment,amount_in_cents,currency,cart_hash,customer_phone_hash,status
  ) VALUES (
    v_attempt_reference,v_attempt_reference,false,v_reference,v_attempt_number,'prod',(v_quote_total*100)::bigint,'COP',lower(p_cart_hash),v_phone_hash,'INITIATED'
  );
  RETURN jsonb_build_object('success',true,'order_reference',v_reference,
    'attempt_reference',v_attempt_reference,'attempt_number',v_attempt_number,
    'environment','prod','currency','COP','amount_in_cents',(v_quote_total*100)::bigint,'status','INITIATED');
EXCEPTION WHEN unique_violation THEN
  RETURN jsonb_build_object('success',false,'code','WOMPI_ATTEMPT_ALREADY_EXISTS');
END;
$function$;
