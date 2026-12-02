SET search_path = pg_catalog, public;
CREATE OR REPLACE FUNCTION public.create_contra_delivery_order_with_coupon(p_client_reference text, p_customer_name text, p_customer_cedula text, p_customer_phone text, p_customer_email text, p_customer_city text, p_customer_address text, p_customer_neighborhood text, p_items jsonb, p_coupon_code text, p_expected_total numeric, p_expected_discount_total numeric, p_expected_coupon_discount_total numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_code text:=upper(btrim(coalesce(p_coupon_code,'')));
  v_quote jsonb;
  v_legacy_quote jsonb;
  v_verified_quote jsonb;
  v_result jsonb;
  v_existing record;
  v_coupon_id uuid;
  v_order_id uuid;
  v_reservation jsonb;
  v_ledger public.storefront_coupon_redemptions%ROWTYPE;
  v_existing_item_key jsonb;
  v_input_item_key jsonb;
  v_product_lock_id uuid;
BEGIN
  IF btrim(coalesce(p_client_reference,''))='' OR length(btrim(p_client_reference))>200 THEN
    RETURN jsonb_build_object('success',false,'code','COD_REFERENCE_INVALID','message','La referencia del pedido no es válida.');
  END IF;
  IF p_expected_total IS NULL OR p_expected_total<0 OR p_expected_total<>round(p_expected_total,0)
     OR p_expected_discount_total IS NULL OR p_expected_discount_total<0 OR p_expected_discount_total<>round(p_expected_discount_total,0)
     OR p_expected_coupon_discount_total IS NULL OR p_expected_coupon_discount_total<0
     OR p_expected_coupon_discount_total<>round(p_expected_coupon_discount_total,0) THEN
    RETURN jsonb_build_object('success',false,'code','QUOTE_INVALID','message','La cotización enviada no es válida. Vuelve a revisar el total.');
  END IF;
  IF p_expected_coupon_discount_total>p_expected_discount_total THEN
    RETURN jsonb_build_object('success',false,'code','QUOTE_INVALID','message','El descuento del cupón no concilia con el descuento total.');
  END IF;
  IF v_code<>'' AND v_code !~ '^[A-Z0-9][A-Z0-9_-]{0,63}$' THEN
    RETURN jsonb_build_object('success',false,'code','COUPON_INVALID','message','El código del cupón no es válido.');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('storefront-cod-coupon-reference:'||btrim(p_client_reference)));
  IF v_code<>'' THEN
    SELECT c.id INTO v_coupon_id FROM public.storefront_coupons AS c WHERE c.code=v_code LIMIT 1;
  END IF;
  SELECT w.id,w.total,w.discount_total,w.shipping,w.items,w.coupon_id,w.coupon_code,w.coupon_discount_total,
         w.payment_method,w.client_reference,w.customer_name,w.customer_cedula,w.customer_phone,
         w.customer_email,w.customer_city,w.customer_address,w.customer_neighborhood
    INTO v_existing
    FROM public.web_orders AS w
   WHERE w.client_reference=btrim(p_client_reference)
     AND w.payment_method='Contra entrega'
   LIMIT 1
   FOR UPDATE;
  IF FOUND THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id',coalesce(x.value->>'id',x.value->>'product_id',''),
      'qty',coalesce(x.value->>'qty',''),
      'color',coalesce(x.value->>'color',''),
      'size',coalesce(x.value->>'size','')
    ) ORDER BY x.ordinality),'[]'::jsonb)
      INTO v_existing_item_key
      FROM jsonb_array_elements(coalesce(v_existing.items,'[]'::jsonb)) WITH ORDINALITY AS x(value,ordinality);
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id',coalesce(x.value->>'id',x.value->>'product_id',''),
      'qty',coalesce(x.value->>'qty',''),
      'color',coalesce(x.value->>'color',''),
      'size',coalesce(x.value->>'size','')
    ) ORDER BY x.ordinality),'[]'::jsonb)
      INTO v_input_item_key
      FROM jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) WITH ORDINALITY AS x(value,ordinality);
    IF coalesce(v_existing.coupon_code,'')<>v_code
       OR v_existing.coupon_id IS DISTINCT FROM v_coupon_id
       OR v_existing_item_key IS DISTINCT FROM v_input_item_key
       OR lower(btrim(coalesce(v_existing.customer_name,''))) IS DISTINCT FROM lower(btrim(coalesce(p_customer_name,'')))
       OR btrim(coalesce(v_existing.customer_cedula,'')) IS DISTINCT FROM btrim(coalesce(p_customer_cedula,''))
       OR public._storefront_coupon_normalized_phone(v_existing.customer_phone) IS DISTINCT FROM public._storefront_coupon_normalized_phone(p_customer_phone)
       OR lower(btrim(coalesce(v_existing.customer_email,''))) IS DISTINCT FROM lower(btrim(coalesce(p_customer_email,'')))
       OR public.normalize_storefront_delivery_city(v_existing.customer_city) IS DISTINCT FROM public.normalize_storefront_delivery_city(p_customer_city)
       OR lower(btrim(coalesce(v_existing.customer_address,''))) IS DISTINCT FROM lower(btrim(coalesce(p_customer_address,'')))
       OR lower(btrim(coalesce(v_existing.customer_neighborhood,''))) IS DISTINCT FROM lower(btrim(coalesce(p_customer_neighborhood,'')))
       OR round(coalesce(v_existing.coupon_discount_total,0),0)<>round(p_expected_coupon_discount_total,0)
       OR round(v_existing.discount_total,0)<>round(p_expected_discount_total,0)
       OR round(v_existing.total,0)<>round(p_expected_total,0) THEN
      RETURN jsonb_build_object(
        'success',false,'duplicate',true,'code','COD_REFERENCE_CONFLICT',
        'existing_order_id',v_existing.id,'existing_total',v_existing.total,
        'existing_discount_total',v_existing.discount_total,
        'existing_coupon_discount_total',v_existing.coupon_discount_total,
        'message','Ya existe un pedido COD con otros datos, cupón o importe. No se modificó ni duplicó el pedido anterior.'
      );
    END IF;
    IF v_code<>'' THEN
      SELECT r.* INTO v_ledger
        FROM public.storefront_coupon_redemptions AS r
       WHERE r.channel='cod' AND r.reference=btrim(p_client_reference)
       LIMIT 1
       FOR SHARE;
      IF NOT FOUND OR v_ledger.status<>'redeemed'
         OR v_ledger.coupon_id IS DISTINCT FROM v_existing.coupon_id
         OR v_ledger.code IS DISTINCT FROM v_code
         OR v_ledger.discount_total IS DISTINCT FROM round(p_expected_coupon_discount_total,0)::bigint THEN
        RETURN jsonb_build_object('success',false,'duplicate',true,'code','COD_COUPON_LEDGER_MISMATCH',
          'existing_order_id',v_existing.id,'message','El pedido COD existe, pero su ledger de cupón no coincide; no se modificó.');
      END IF;
    END IF;
    RETURN jsonb_build_object(
      'success',true,'duplicate',true,'order_id',v_existing.id,'total',v_existing.total,
      'discount_total',v_existing.discount_total,'coupon_discount_total',coalesce(v_existing.coupon_discount_total,0),
      'shipping',v_existing.shipping,'coupon_id',v_existing.coupon_id,'coupon_code',v_existing.coupon_code,
      'message','El pedido ya estaba registrado; no se volvió a reservar inventario ni cupón.'
    );
  END IF;

  PERFORM 1 FROM public.storefront_shipping_settings WHERE id=1 FOR SHARE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success',false,'code','SHIPPING_UNAVAILABLE','message','La configuración de envíos no está disponible.');
  END IF;
  LOCK TABLE public.storefront_product_combos,
             public.storefront_shipping_rules,
             public.storefront_shipping_rule_destinations IN SHARE MODE;
  IF jsonb_typeof(p_items)='array' THEN
    FOR v_product_lock_id IN
      SELECT DISTINCT coalesce(x.value->>'id',x.value->>'product_id')::uuid
        FROM jsonb_array_elements(p_items) AS x(value)
       WHERE coalesce(x.value->>'id',x.value->>'product_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       ORDER BY 1
    LOOP
      PERFORM 1 FROM public.products AS p WHERE p.id=v_product_lock_id FOR NO KEY UPDATE OF p;
    END LOOP;
  END IF;
  v_quote:=public.get_storefront_cart_quote_with_coupon(
    p_items,p_customer_city,v_code,p_customer_email,p_customer_phone
  );
  IF coalesce((v_quote->>'success')::boolean,false) IS DISTINCT FROM true THEN
    RETURN v_quote;
  END IF;
  IF v_quote->>'total' IS NULL OR v_quote->>'discount_total' IS NULL
     OR v_quote->>'coupon_discount_total' IS NULL OR v_quote->>'shipping' IS NULL THEN
    RETURN jsonb_build_object('success',false,'code','QUOTE_INVALID','message','La cotización con cupón está incompleta. Vuelve a cargar el catálogo.');
  END IF;
  IF round((v_quote->>'total')::numeric,0)<>round(p_expected_total,0)
     OR round((v_quote->>'discount_total')::numeric,0)<>round(p_expected_discount_total,0)
     OR round((v_quote->>'coupon_discount_total')::numeric,0)<>round(p_expected_coupon_discount_total,0) THEN
    RETURN jsonb_build_object(
      'success',false,'quote_changed',true,'code','QUOTE_CHANGED',
      'message','El envío o el descuento cambió. Revisa el total actualizado y vuelve a confirmar; no se creó ningún pedido.',
      'shipping',v_quote->'shipping','total',v_quote->'total',
      'discount_total',v_quote->'discount_total','coupon_discount_total',v_quote->'coupon_discount_total'
    );
  END IF;

  IF v_code<>'' THEN
    v_reservation:=public.reserve_storefront_coupon_redemption(
      v_code,'cod',btrim(p_client_reference),p_customer_email,p_customer_phone,
      round((v_quote->>'coupon_discount_total')::numeric,0)::bigint
    );
    IF coalesce((v_reservation->>'success')::boolean,false) IS DISTINCT FROM true THEN
      RETURN v_reservation;
    END IF;
    IF coalesce((v_reservation->>'status'),'')<>'reserved' THEN
      RETURN jsonb_build_object('success',false,'code','COUPON_REFERENCE_CONFLICT','message','La referencia ya tiene una reserva incompatible.');
    END IF;
  END IF;

  v_result:=public.create_contra_delivery_order(
    p_client_reference,p_customer_name,p_customer_cedula,p_customer_phone,p_customer_email,
    p_customer_city,p_customer_address,p_customer_neighborhood,p_items
  );
  IF v_result IS NULL OR jsonb_typeof(v_result) IS DISTINCT FROM 'object'
     OR jsonb_typeof(v_result->'success') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'La respuesta COD es nula o incompleta; la transacción fue revertida.';
  END IF;
  IF (v_result->>'success')::boolean IS NOT TRUE THEN
    IF v_code<>'' THEN
      IF EXISTS (
        SELECT 1 FROM public.web_orders AS w
         WHERE w.client_reference=btrim(p_client_reference)
      ) THEN
        RAISE EXCEPTION 'La RPC COD informó fallo pero dejó un pedido; se revierte para evitar una reserva inconsistente.';
      END IF;
      UPDATE public.storefront_coupon_redemptions
         SET expires_at=now(),updated_at=now()
       WHERE channel='cod' AND reference=btrim(p_client_reference) AND status='reserved';
    END IF;
    RETURN v_result;
  END IF;
  IF coalesce((v_result->>'duplicate')::boolean,false) THEN
    RAISE EXCEPTION 'El COD legacy devolvió duplicado después de la comprobación; la transacción fue revertida para revalidar el pedido existente.';
  END IF;
  v_order_id:=nullif(v_result->>'order_id','')::uuid;
  IF v_order_id IS NULL THEN
    RAISE EXCEPTION 'La respuesta COD no contiene un identificador de pedido; la transacción fue revertida.';
  END IF;
  IF v_result->>'total' IS NULL OR v_result->>'discount_total' IS NULL OR v_result->>'shipping' IS NULL THEN
    RAISE EXCEPTION 'La respuesta COD no contiene todos los importes; la transacción fue revertida.';
  END IF;
  v_legacy_quote:=public.get_storefront_cart_quote(p_items,p_customer_city);
  IF coalesce((v_legacy_quote->>'success')::boolean,false) IS DISTINCT FROM true
     OR v_legacy_quote->>'total' IS NULL OR v_legacy_quote->>'discount_total' IS NULL
     OR v_legacy_quote->>'shipping' IS NULL
     OR round((v_result->>'total')::numeric,0)<>round((v_legacy_quote->>'total')::numeric,0)
     OR round((v_result->>'discount_total')::numeric,0)<>round((v_legacy_quote->>'discount_total')::numeric,0)
     OR round((v_result->>'shipping')::numeric,0)<>round((v_legacy_quote->>'shipping')::numeric,0) THEN
    RAISE EXCEPTION 'La cotización COD legacy no coincide con el quote actual sin cupón; se revierte la transacción.';
  END IF;
  v_verified_quote:=public.get_storefront_cart_quote_with_coupon(
    p_items,p_customer_city,v_code,p_customer_email,p_customer_phone
  );
  IF coalesce((v_verified_quote->>'success')::boolean,false) IS DISTINCT FROM true
     OR v_verified_quote->>'original_subtotal' IS NULL
     OR v_verified_quote->>'discount_total' IS NULL
     OR v_verified_quote->>'coupon_discount_total' IS NULL
     OR v_verified_quote->>'shipping' IS NULL OR v_verified_quote->>'total' IS NULL
     OR v_verified_quote->'items' IS DISTINCT FROM v_quote->'items'
     OR v_verified_quote->'discounts' IS DISTINCT FROM v_quote->'discounts'
     OR v_verified_quote->'coupon_id' IS DISTINCT FROM v_quote->'coupon_id'
     OR v_verified_quote->>'original_subtotal' IS DISTINCT FROM v_quote->>'original_subtotal'
     OR v_verified_quote->>'discount_total' IS DISTINCT FROM v_quote->>'discount_total'
     OR v_verified_quote->>'coupon_discount_total' IS DISTINCT FROM v_quote->>'coupon_discount_total'
     OR v_verified_quote->>'shipping' IS DISTINCT FROM v_quote->>'shipping'
     OR v_verified_quote->>'total' IS DISTINCT FROM v_quote->>'total' THEN
    RAISE EXCEPTION 'La cotización con cupón cambió durante el alta del pedido; se revierte la transacción.';
  END IF;

  UPDATE public.web_orders AS w
     SET original_subtotal=round((v_quote->>'original_subtotal')::numeric,0),
         discount_total=round((v_quote->>'discount_total')::numeric,0),
         shipping=round((v_quote->>'shipping')::numeric,0),
         total=round((v_quote->>'total')::numeric,0),
         items=v_quote->'items',
         coupon_id=nullif(v_quote->>'coupon_id','')::uuid,
         coupon_code=nullif(v_quote->>'coupon_code',''),
         coupon_discount_total=round(coalesce((v_quote->>'coupon_discount_total')::numeric,0),0)
   WHERE w.id=v_order_id AND w.client_reference=btrim(p_client_reference)
     AND w.payment_method='Contra entrega';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No se encontró el pedido COD recién creado para persistir el cupón; la transacción fue revertida.';
  END IF;
  IF v_code<>'' THEN
    UPDATE public.storefront_coupon_redemptions AS r
       SET status='redeemed',redeemed_at=coalesce(r.redeemed_at,now()),updated_at=now()
     WHERE r.channel='cod' AND r.reference=btrim(p_client_reference)
       AND r.status='reserved' AND r.coupon_id=nullif(v_quote->>'coupon_id','')::uuid
       AND r.code=v_code AND r.discount_total=round((v_quote->>'coupon_discount_total')::numeric,0)::bigint;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'No se pudo consumir el ledger COD del cupón; la transacción fue revertida.';
    END IF;
  END IF;
  RETURN v_result||jsonb_build_object(
    'total',v_quote->'total','discount_total',v_quote->'discount_total',
    'coupon_id',v_quote->'coupon_id','coupon_code',v_quote->'coupon_code',
    'coupon_discount_total',v_quote->'coupon_discount_total',
    'shipping',v_quote->'shipping','items',v_quote->'items','quote',v_quote
  );
END;
$function$;
CREATE OR REPLACE FUNCTION public.enforce_cod_customer_cedula_20261109()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_method text := lower(btrim(coalesce(NEW.payment_method, '')));
  v_cedula text := btrim(coalesce(NEW.customer_cedula, ''));
BEGIN
  IF v_method = 'contra entrega' THEN
    IF v_cedula = '' THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'CUSTOMER_CEDULA_REQUIRED';
    END IF;
    IF char_length(v_cedula) > 60 OR v_cedula ~ '[[:cntrl:]]' THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'CUSTOMER_CEDULA_INVALID';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public._storefront_coupon_customer_hash(text,text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._storefront_coupon_normalized_phone(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._storefront_coupons_are_enabled() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.begin_storefront_wompi_payment_attempt(p_order_reference text, p_customer_name text, p_customer_phone text, p_city text, p_address text, p_neighborhood text, p_expected_quote jsonb, p_cart_hash text, p_is_new_order boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.begin_storefront_wompi_payment_attempt(p_order_reference text, p_customer_name text, p_customer_phone text, p_city text, p_address text, p_neighborhood text, p_expected_quote jsonb, p_cart_hash text, p_is_new_order boolean) TO service_role;
REVOKE ALL ON FUNCTION public.begin_storefront_wompi_payment_attempt(text,text,text,text,text,text,jsonb,text,boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.begin_storefront_wompi_payment_attempt(text,text,text,text,text,text,jsonb,text,boolean) TO service_role;
REVOKE ALL ON FUNCTION public.claim_storefront_wompi_checkout(p_reference text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.claim_storefront_wompi_checkout(p_reference text) TO service_role;
REVOKE ALL ON FUNCTION public.claim_storefront_wompi_checkout(text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.claim_storefront_wompi_checkout(text) TO service_role;
REVOKE ALL ON FUNCTION public.cleanup_inventory_reservations() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cleanup_inventory_reservations() TO service_role;
REVOKE ALL ON FUNCTION public.confirm_storefront_coupon_redemption(text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.confirm_storefront_coupon_redemption(text) TO service_role;
REVOKE ALL ON FUNCTION public.create_contra_delivery_order(text,text,text,text,text,text,text,text,jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_contra_delivery_order(text,text,text,text,text,text,text,text,jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.create_contra_delivery_order_unpriced_20261015(text,text,text,text,text,text,text,text,jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_contra_delivery_order_unpriced_20261015(text,text,text,text,text,text,text,text,jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.create_contra_delivery_order_with_coupon(p_client_reference text, p_customer_name text, p_customer_cedula text, p_customer_phone text, p_customer_email text, p_customer_city text, p_customer_address text, p_customer_neighborhood text, p_items jsonb, p_coupon_code text, p_expected_total numeric, p_expected_discount_total numeric, p_expected_coupon_discount_total numeric) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_contra_delivery_order_with_coupon(p_client_reference text, p_customer_name text, p_customer_cedula text, p_customer_phone text, p_customer_email text, p_customer_city text, p_customer_address text, p_customer_neighborhood text, p_items jsonb, p_coupon_code text, p_expected_total numeric, p_expected_discount_total numeric, p_expected_coupon_discount_total numeric) TO anon;
GRANT EXECUTE ON FUNCTION public.create_contra_delivery_order_with_coupon(p_client_reference text, p_customer_name text, p_customer_cedula text, p_customer_phone text, p_customer_email text, p_customer_city text, p_customer_address text, p_customer_neighborhood text, p_items jsonb, p_coupon_code text, p_expected_total numeric, p_expected_discount_total numeric, p_expected_coupon_discount_total numeric) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_contra_delivery_order_with_coupon(p_client_reference text, p_customer_name text, p_customer_cedula text, p_customer_phone text, p_customer_email text, p_customer_city text, p_customer_address text, p_customer_neighborhood text, p_items jsonb, p_coupon_code text, p_expected_total numeric, p_expected_discount_total numeric, p_expected_coupon_discount_total numeric) TO service_role;
REVOKE ALL ON FUNCTION public.create_contra_delivery_order_with_coupon(text,text,text,text,text,text,text,text,jsonb,text,numeric,numeric,numeric) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_contra_delivery_order_with_coupon(text,text,text,text,text,text,text,text,jsonb,text,numeric,numeric,numeric) TO anon;
GRANT EXECUTE ON FUNCTION public.create_contra_delivery_order_with_coupon(text,text,text,text,text,text,text,text,jsonb,text,numeric,numeric,numeric) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_contra_delivery_order_with_coupon(text,text,text,text,text,text,text,text,jsonb,text,numeric,numeric,numeric) TO service_role;
REVOKE ALL ON FUNCTION public.create_contra_delivery_order_with_quote(text,text,text,text,text,text,text,text,jsonb,numeric,numeric) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_contra_delivery_order_with_quote(text,text,text,text,text,text,text,text,jsonb,numeric,numeric) TO anon;
GRANT EXECUTE ON FUNCTION public.create_contra_delivery_order_with_quote(text,text,text,text,text,text,text,text,jsonb,numeric,numeric) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_contra_delivery_order_with_quote(text,text,text,text,text,text,text,text,jsonb,numeric,numeric) TO service_role;
REVOKE ALL ON FUNCTION public.create_storefront_wompi_pending_order(p_reference text, p_customer_name text, p_phone text, p_city text, p_address text, p_neighborhood text, p_items jsonb, p_subtotal bigint, p_shipping bigint, p_total bigint, p_coupon_id uuid, p_coupon_code text, p_coupon_discount_total bigint) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_storefront_wompi_pending_order(p_reference text, p_customer_name text, p_phone text, p_city text, p_address text, p_neighborhood text, p_items jsonb, p_subtotal bigint, p_shipping bigint, p_total bigint, p_coupon_id uuid, p_coupon_code text, p_coupon_discount_total bigint) TO service_role;
REVOKE ALL ON FUNCTION public.create_storefront_wompi_pending_order(text,text,text,text,text,text,jsonb,bigint,bigint,bigint,uuid,text,bigint) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_storefront_wompi_pending_order(text,text,text,text,text,text,jsonb,bigint,bigint,bigint,uuid,text,bigint) TO service_role;
REVOKE ALL ON FUNCTION public.enforce_cod_customer_cedula_20261109() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.enforce_cod_customer_cedula_20261109() TO service_role;
REVOKE ALL ON FUNCTION public.expire_storefront_coupon_redemption(text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.expire_storefront_coupon_redemption(text) TO service_role;
REVOKE ALL ON FUNCTION public.get_storefront_cart_quote(jsonb,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_storefront_cart_quote(jsonb,text) TO anon;
GRANT EXECUTE ON FUNCTION public.get_storefront_cart_quote(jsonb,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_storefront_cart_quote(jsonb,text) TO service_role;
REVOKE ALL ON FUNCTION public.get_storefront_cart_quote(p_items jsonb, p_city text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_storefront_cart_quote(p_items jsonb, p_city text) TO anon;
GRANT EXECUTE ON FUNCTION public.get_storefront_cart_quote(p_items jsonb, p_city text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_storefront_cart_quote(p_items jsonb, p_city text) TO service_role;
REVOKE ALL ON FUNCTION public.get_storefront_cart_quote_with_coupon(jsonb,text,text,text,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_storefront_cart_quote_with_coupon(jsonb,text,text,text,text) TO anon;
GRANT EXECUTE ON FUNCTION public.get_storefront_cart_quote_with_coupon(jsonb,text,text,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_storefront_cart_quote_with_coupon(jsonb,text,text,text,text) TO service_role;
REVOKE ALL ON FUNCTION public.get_storefront_cart_quote_with_coupon(p_items jsonb, p_city text, p_coupon_code text, p_customer_email text, p_customer_phone text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_storefront_cart_quote_with_coupon(p_items jsonb, p_city text, p_coupon_code text, p_customer_email text, p_customer_phone text) TO anon;
GRANT EXECUTE ON FUNCTION public.get_storefront_cart_quote_with_coupon(p_items jsonb, p_city text, p_coupon_code text, p_customer_email text, p_customer_phone text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_storefront_cart_quote_with_coupon(p_items jsonb, p_city text, p_coupon_code text, p_customer_email text, p_customer_phone text) TO service_role;
REVOKE ALL ON FUNCTION public.is_store_admin() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_store_admin() TO anon;
GRANT EXECUTE ON FUNCTION public.is_store_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_store_admin() TO service_role;
REVOKE ALL ON FUNCTION public.list_pending_wompi_orders_for_phone(text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.list_pending_wompi_orders_for_phone(text) TO service_role;
REVOKE ALL ON FUNCTION public.mark_storefront_wompi_reconciliation(text,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.mark_storefront_wompi_reconciliation(text,text) TO service_role;
REVOKE ALL ON FUNCTION public.normalize_storefront_delivery_city(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.prepare_storefront_wompi_checkout(p_reference text, p_items jsonb, p_city text, p_coupon_code text, p_customer_email text, p_customer_phone text, p_expected_quote jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.prepare_storefront_wompi_checkout(p_reference text, p_items jsonb, p_city text, p_coupon_code text, p_customer_email text, p_customer_phone text, p_expected_quote jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.prepare_storefront_wompi_checkout(text,jsonb,text,text,text,text,jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.prepare_storefront_wompi_checkout(text,jsonb,text,text,text,text,jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.prepare_storefront_wompi_retry_lock(p_reference text, p_customer_phone text, p_cart_hash text, p_minutes integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.prepare_storefront_wompi_retry_lock(p_reference text, p_customer_phone text, p_cart_hash text, p_minutes integer) TO service_role;
REVOKE ALL ON FUNCTION public.prepare_storefront_wompi_retry_lock(text,text,text,integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.prepare_storefront_wompi_retry_lock(text,text,text,integer) TO service_role;
