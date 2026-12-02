SET search_path = pg_catalog, public;
CREATE OR REPLACE FUNCTION public.create_contra_delivery_order_unpriced_20261015(p_client_reference text, p_customer_name text, p_customer_cedula text, p_customer_phone text, p_customer_email text, p_customer_city text, p_customer_address text, p_customer_neighborhood text, p_items jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_existing public.web_orders%ROWTYPE;
  v_existing_found boolean := false;
  v_existing_lines jsonb := '[]'::jsonb;
  v_requested_lines jsonb := '[]'::jsonb;
  v_input jsonb;
  v_product public.products%ROWTYPE;
  v_order_items jsonb := '[]'::jsonb;
  v_reserve_result record;
  v_client_reference text := trim(coalesce(p_client_reference, ''));
  v_inventory_reference text := 'JMCOD-' || gen_random_uuid()::text;
  v_name text := trim(coalesce(p_customer_name, ''));
  v_cedula text := trim(coalesce(p_customer_cedula, ''));
  v_phone text := trim(coalesce(p_customer_phone, ''));
  v_email text := trim(coalesce(p_customer_email, ''));
  v_city text := trim(coalesce(p_customer_city, ''));
  v_city_normalized text;
  v_address text := trim(coalesce(p_customer_address, ''));
  v_neighborhood text := trim(coalesce(p_customer_neighborhood, ''));
  v_qty integer;
  v_color text;
  v_size text;
  v_subtotal numeric(12,2) := 0;
  v_order_id uuid;
  v_owner_id uuid;
  v_reservation_count integer := 0;
BEGIN
  v_city_normalized := lower(regexp_replace(
    regexp_replace(
      translate(trim(v_city), 'ÁÉÍÓÚÜÑáéíóúüñ', 'AEIOUUNaeiouun'),
      '[,.]+', ' ', 'g'
    ),
    '[[:space:]]+', ' ', 'g'
  ));
  IF v_city_normalized IN ('cali', 'santiago de cali', 'cali valle del cauca') THEN
    v_city := 'Cali';
  END IF;
  IF v_client_reference = '' OR length(v_client_reference) > 100 THEN
    RETURN jsonb_build_object('success', false, 'message', 'La referencia del pedido no es válida.');
  END IF;
  SELECT * INTO v_existing
    FROM public.web_orders
   WHERE client_reference = v_client_reference
     AND payment_method = 'Contra entrega'
   FOR UPDATE;
  v_existing_found := FOUND;
  IF v_name = '' OR v_phone = '' OR v_email = '' OR v_city = '' OR v_address = '' OR v_neighborhood = '' THEN
    RETURN jsonb_build_object('success', false, 'message', 'Faltan datos obligatorios del cliente o de la dirección.');
  END IF;
  IF length(v_name) > 160 OR length(v_cedula) > 60 OR length(v_phone) > 60 OR
     length(v_email) > 254 OR length(v_city) > 100 OR length(v_address) > 300 OR length(v_neighborhood) > 200 THEN
    RETURN jsonb_build_object('success', false, 'message', 'Uno de los datos del pedido es demasiado largo.');
  END IF;
  IF v_email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' THEN
    RETURN jsonb_build_object('success', false, 'message', 'El correo electrónico no es válido.');
  END IF;
  IF NOT public.storefront_cod_city_allowed(v_city) THEN
    RETURN jsonb_build_object('success', false,
      'message', 'El pago contraentrega no está habilitado para esta ciudad.');
  END IF;
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
    RETURN jsonb_build_object('success', false, 'message', 'El pedido debe incluir entre 1 y 50 líneas de productos.');
  END IF;
  IF jsonb_array_length(p_items) < 1 OR jsonb_array_length(p_items) > 50 THEN
    RETURN jsonb_build_object('success', false, 'message', 'El pedido debe incluir entre 1 y 50 líneas de productos.');
  END IF;

  FOR v_input IN SELECT value FROM jsonb_array_elements(p_items) AS j(value)
                   ORDER BY (value->>'id')::uuid, coalesce(value->>'color',''), coalesce(value->>'size','')
  LOOP
    IF coalesce(trim(v_input->>'id'), '') = '' THEN
      RETURN jsonb_build_object('success', false, 'message', 'Una línea del pedido no tiene identificador de producto.');
    END IF;
    v_qty := coalesce((v_input->>'qty')::integer, 0);
    IF v_qty < 1 OR v_qty > 100 THEN
      RETURN jsonb_build_object('success', false, 'message', 'La cantidad de una línea no es válida.');
    END IF;
    v_color := trim(coalesce(v_input->>'color', ''));
    v_size := trim(coalesce(v_input->>'size', ''));
    SELECT * INTO v_product
      FROM public.products AS p
     WHERE p.id = (v_input->>'id')::uuid
     FOR UPDATE;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('success', false, 'message', 'Uno de los productos ya no está disponible. Recarga el catálogo.');
    END IF;
    IF v_owner_id IS NULL THEN
      v_owner_id := v_product.user_id;
    ELSIF v_product.user_id IS DISTINCT FROM v_owner_id THEN
      RETURN jsonb_build_object('success', false, 'message', 'El pedido contiene artículos de tiendas diferentes. Debes hacer pedidos por separado.');
    END IF;
    IF coalesce(v_product.sale_price, 0) < 0 THEN
      RETURN jsonb_build_object('success', false, 'message', 'El precio guardado de un producto no es válido.');
    END IF;
    v_subtotal := v_subtotal + (coalesce(v_product.sale_price, 0) * v_qty);
    v_order_items := v_order_items || jsonb_build_array(jsonb_build_object(
      'id', v_product.id::text,
      'name', v_product.name,
      'code', v_product.code,
      'qty', v_qty,
      'price', coalesce(v_product.sale_price, 0),
      'color', v_color,
      'size', v_size
    ));
  END LOOP;

  IF v_existing_found THEN
    IF v_existing.customer_name IS DISTINCT FROM v_name
       OR v_existing.customer_cedula IS DISTINCT FROM v_cedula
       OR v_existing.customer_phone IS DISTINCT FROM v_phone
       OR v_existing.customer_email IS DISTINCT FROM v_email
       OR v_existing.customer_city IS DISTINCT FROM v_city
       OR v_existing.customer_address IS DISTINCT FROM v_address
       OR v_existing.customer_neighborhood IS DISTINCT FROM v_neighborhood THEN
      RETURN jsonb_build_object('success', false, 'conflict', true,
        'message', 'Ya existe un pedido con esta referencia pero los datos del cliente/dirección cambiaron. No se creó otro pedido para evitar duplicados; revisa el pedido anterior con la tienda.');
    END IF;
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.product_id, 'qty', x.qty, 'color', x.color, 'size', x.size)
                              ORDER BY x.product_id, x.color, x.size), '[]'::jsonb)
      INTO v_existing_lines
      FROM (
        SELECT item.value->>'id' AS product_id,
               sum(greatest(1, coalesce((item.value->>'qty')::integer, 1)))::integer AS qty,
               trim(coalesce(item.value->>'color', '')) AS color,
               trim(coalesce(item.value->>'size', '')) AS size
          FROM jsonb_array_elements(coalesce(v_existing.items, '[]'::jsonb)) AS item(value)
         GROUP BY item.value->>'id', trim(coalesce(item.value->>'color', '')), trim(coalesce(item.value->>'size', ''))
      ) AS x;
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.product_id, 'qty', x.qty, 'color', x.color, 'size', x.size)
                              ORDER BY x.product_id, x.color, x.size), '[]'::jsonb)
      INTO v_requested_lines
      FROM (
        SELECT item.value->>'id' AS product_id,
               sum(greatest(1, coalesce((item.value->>'qty')::integer, 1)))::integer AS qty,
               trim(coalesce(item.value->>'color', '')) AS color,
               trim(coalesce(item.value->>'size', '')) AS size
          FROM jsonb_array_elements(coalesce(v_order_items, '[]'::jsonb)) AS item(value)
         GROUP BY item.value->>'id', trim(coalesce(item.value->>'color', '')), trim(coalesce(item.value->>'size', ''))
      ) AS x;
    IF v_existing_lines IS DISTINCT FROM v_requested_lines THEN
      RETURN jsonb_build_object('success', false, 'conflict', true,
        'message', 'Ya existe un pedido con esta referencia pero el carrito/las variantes cambiaron. No se creó otro pedido para evitar apartar unidades dos veces; revisa el pedido anterior con la tienda.');
    END IF;
    RETURN jsonb_build_object('success', true, 'duplicate', true, 'order_id', v_existing.id,
      'total', v_existing.total, 'message', 'El pedido ya estaba registrado; no se volvió a reservar inventario.');
  END IF;

  SELECT * INTO v_reserve_result
    FROM public.reserve_inventory(v_inventory_reference, p_items, 10);
  IF coalesce(v_reserve_result.success, false) IS DISTINCT FROM true THEN
    RETURN jsonb_build_object('success', false,
      'message', coalesce(v_reserve_result.message, 'No fue posible apartar el inventario. Vuelve a revisar la disponibilidad.'));
  END IF;
  UPDATE public.inventory_reservations
     SET expires_at = 'infinity'::timestamptz
   WHERE reference = v_inventory_reference
     AND upper(coalesce(status, '')) IN ('ACTIVE', 'PENDING', 'WHATSAPP_RESERVED');
  GET DIAGNOSTICS v_reservation_count = ROW_COUNT;
  IF v_reservation_count = 0 THEN
    RAISE EXCEPTION 'La reserva fue aceptada por reserve_inventory, pero no se encontró ninguna fila activa/PENDING para la referencia generada. Verifica la definición instalada de reserve_inventory y el estado que inserta.';
  END IF;
  INSERT INTO public.web_orders(
    customer_name, customer_cedula, customer_phone, customer_email,
    customer_city, customer_address, customer_neighborhood, note,
    payment_method, subtotal, shipping, total, items, status,
    client_reference, inventory_reference, inventory_state
  ) VALUES (
    v_name, v_cedula, v_phone, v_email, v_city, v_address, v_neighborhood, '',
    'Contra entrega', v_subtotal, 0, v_subtotal, v_order_items, 'pendiente',
    v_client_reference, v_inventory_reference, 'reserved'
  ) RETURNING id INTO v_order_id;
  RETURN jsonb_build_object('success', true, 'order_id', v_order_id, 'total', v_subtotal,
    'message', 'Pedido registrado y unidades apartadas hasta gestionar el pedido.');
EXCEPTION
  WHEN unique_violation THEN
    SELECT * INTO v_existing
      FROM public.web_orders
     WHERE client_reference = v_client_reference
       AND payment_method = 'Contra entrega';
    IF FOUND THEN
      IF v_existing.customer_name IS DISTINCT FROM v_name
         OR v_existing.customer_cedula IS DISTINCT FROM v_cedula
         OR v_existing.customer_phone IS DISTINCT FROM v_phone
         OR v_existing.customer_email IS DISTINCT FROM v_email
         OR v_existing.customer_city IS DISTINCT FROM v_city
         OR v_existing.customer_address IS DISTINCT FROM v_address
         OR v_existing.customer_neighborhood IS DISTINCT FROM v_neighborhood THEN
        RETURN jsonb_build_object('success', false, 'conflict', true,
          'message', 'Ya existe un pedido con esta referencia pero los datos del cliente/dirección cambiaron. No se creó otro pedido para evitar duplicados; revisa el pedido anterior con la tienda.');
      END IF;
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.product_id, 'qty', x.qty, 'color', x.color, 'size', x.size)
                                ORDER BY x.product_id, x.color, x.size), '[]'::jsonb)
        INTO v_existing_lines
        FROM (
          SELECT item.value->>'id' AS product_id,
                 sum(greatest(1, coalesce((item.value->>'qty')::integer, 1)))::integer AS qty,
                 trim(coalesce(item.value->>'color', '')) AS color,
                 trim(coalesce(item.value->>'size', '')) AS size
            FROM jsonb_array_elements(coalesce(v_existing.items, '[]'::jsonb)) AS item(value)
           GROUP BY item.value->>'id', trim(coalesce(item.value->>'color', '')), trim(coalesce(item.value->>'size', ''))
        ) AS x;
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.product_id, 'qty', x.qty, 'color', x.color, 'size', x.size)
                                ORDER BY x.product_id, x.color, x.size), '[]'::jsonb)
        INTO v_requested_lines
        FROM (
          SELECT item.value->>'id' AS product_id,
                 sum(greatest(1, coalesce((item.value->>'qty')::integer, 1)))::integer AS qty,
                 trim(coalesce(item.value->>'color', '')) AS color,
                 trim(coalesce(item.value->>'size', '')) AS size
            FROM jsonb_array_elements(coalesce(v_order_items, '[]'::jsonb)) AS item(value)
           GROUP BY item.value->>'id', trim(coalesce(item.value->>'color', '')), trim(coalesce(item.value->>'size', ''))
        ) AS x;
      IF v_existing_lines IS DISTINCT FROM v_requested_lines THEN
        RETURN jsonb_build_object('success', false, 'conflict', true,
          'message', 'Ya existe un pedido con esta referencia pero el carrito/las variantes cambiaron. No se creó otro pedido para evitar apartar unidades dos veces; revisa el pedido anterior con la tienda.');
      END IF;
      RETURN jsonb_build_object('success', true, 'duplicate', true, 'order_id', v_existing.id,
        'total', v_existing.total, 'message', 'El pedido ya estaba registrado; no se volvió a reservar inventario.');
    END IF;
    RETURN jsonb_build_object('success', false, 'message', 'La referencia ya fue usada. Actualiza el catálogo y vuelve a intentarlo.');
  WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'message', SQLERRM);
END;
$function$;
CREATE OR REPLACE FUNCTION public.create_contra_delivery_order(p_client_reference text, p_customer_name text, p_customer_cedula text, p_customer_phone text, p_customer_email text, p_customer_city text, p_customer_address text, p_customer_neighborhood text, p_items jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_result jsonb;v_quote jsonb;v_order_id uuid;v_duplicate boolean:=false;
BEGIN
 v_result:=public.create_contra_delivery_order_unpriced_20261015(
   p_client_reference,p_customer_name,p_customer_cedula,p_customer_phone,p_customer_email,
   p_customer_city,p_customer_address,p_customer_neighborhood,p_items);
 IF coalesce((v_result->>'success')::boolean,false) IS DISTINCT FROM true THEN RETURN v_result; END IF;
 v_duplicate:=coalesce((v_result->>'duplicate')::boolean,false);
 IF v_duplicate THEN RETURN v_result; END IF;
 v_order_id:=nullif(v_result->>'order_id','')::uuid;
 IF v_order_id IS NULL THEN RAISE EXCEPTION 'El pedido se guardó sin un identificador recuperable; se revirtió la transacción.'; END IF;
 v_quote:=public.get_storefront_cart_quote(p_items,p_customer_city);
 IF coalesce((v_quote->>'success')::boolean,false) IS DISTINCT FROM true THEN RAISE EXCEPTION 'No se pudo calcular el precio promocional: %',coalesce(v_quote->>'message','respuesta no válida'); END IF;
 UPDATE public.web_orders
 SET subtotal=coalesce((v_quote->>'original_subtotal')::numeric,0),
     discount_total=coalesce((v_quote->>'discount_total')::numeric,0),
     shipping=coalesce((v_quote->>'shipping')::numeric,0),
     total=coalesce((v_quote->>'total')::numeric,0),
     items=coalesce(v_quote->'items','[]'::jsonb)
 WHERE id=v_order_id AND payment_method='Contra entrega';
 IF NOT FOUND THEN RAISE EXCEPTION 'No se encontró el pedido contraentrega que se acaba de crear; se revirtió la transacción.'; END IF;
 RETURN v_result||jsonb_build_object(
   'subtotal',v_quote->'original_subtotal','discount_total',v_quote->'discount_total',
   'shipping',v_quote->'shipping','total',v_quote->'total','discounts',v_quote->'discounts',
   'message','Pedido registrado. El descuento de la combinación se aplicó al total y las unidades quedaron apartadas.');
END $function$;
CREATE OR REPLACE FUNCTION public.create_contra_delivery_order_with_quote(p_client_reference text, p_customer_name text, p_customer_cedula text, p_customer_phone text, p_customer_email text, p_customer_city text, p_customer_address text, p_customer_neighborhood text, p_items jsonb, p_expected_total numeric, p_expected_discount_total numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_quote jsonb;
  v_result jsonb;
  v_order_id uuid;
  v_existing_total numeric;
  v_existing_discount_total numeric;
  v_existing_shipping numeric;
BEGIN
  IF p_expected_total IS NULL OR p_expected_total<0 OR p_expected_total<>round(p_expected_total,0)
     OR p_expected_discount_total IS NULL OR p_expected_discount_total<0
     OR p_expected_discount_total<>round(p_expected_discount_total,0) THEN
    RETURN jsonb_build_object('success',false,'message','La cotización enviada no es válida. Vuelve a revisar el total.');
  END IF;
  PERFORM 1 FROM public.storefront_shipping_settings WHERE id=1 FOR SHARE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success',false,'message','La configuración de envíos no está disponible.');
  END IF;
  v_quote:=public.get_storefront_cart_quote(p_items,p_customer_city);
  IF coalesce((v_quote->>'success')::boolean,false) IS DISTINCT FROM true THEN
    RETURN jsonb_build_object('success',false,'message',coalesce(v_quote->>'message','No se pudo verificar el pedido.'));
  END IF;
  IF v_quote->>'total' IS NULL OR v_quote->>'discount_total' IS NULL OR v_quote->>'shipping' IS NULL THEN
    RETURN jsonb_build_object('success',false,'message','La cotización está incompleta. Vuelve a cargar el catálogo antes de confirmar.');
  END IF;
  IF round((v_quote->>'total')::numeric,0)<>round(p_expected_total,0)
     OR round((v_quote->>'discount_total')::numeric,0)<>round(p_expected_discount_total,0) THEN
    RETURN jsonb_build_object(
      'success',false,'quote_changed',true,
      'message','El envío o el descuento cambió. Revisa el total actualizado y vuelve a confirmar; no se creó ningún pedido.',
      'shipping',v_quote->'shipping','total',v_quote->'total',
      'discount_total',v_quote->'discount_total'
    );
  END IF;
  v_result:=public.create_contra_delivery_order(
    p_client_reference,p_customer_name,p_customer_cedula,p_customer_phone,p_customer_email,
    p_customer_city,p_customer_address,p_customer_neighborhood,p_items
  );
  IF v_result IS NULL OR jsonb_typeof(v_result) IS DISTINCT FROM 'object'
     OR jsonb_typeof(v_result->'success') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'La respuesta COD es nula o incompleta; la transacción fue revertida. Vuelve a intentar más tarde.';
  END IF;
  IF (v_result->>'success')::boolean IS NOT TRUE THEN
    RETURN v_result;
  END IF;
  IF coalesce((v_result->>'duplicate')::boolean,false) THEN
    v_order_id:=nullif(v_result->>'order_id','')::uuid;
    IF v_order_id IS NULL THEN
      RETURN jsonb_build_object('success',false,'message','Ya existe un pedido previo, pero no se pudo verificar su total. Contacta a la tienda antes de volver a confirmar.');
    END IF;
    SELECT w.total,w.discount_total,w.shipping
      INTO v_existing_total,v_existing_discount_total,v_existing_shipping
      FROM public.web_orders AS w
     WHERE w.id=v_order_id AND w.client_reference=btrim(p_client_reference)
       AND w.payment_method='Contra entrega'
     FOR SHARE;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('success',false,'message','Ya existe un pedido previo, pero no se pudo verificarlo. Contacta a la tienda antes de volver a confirmar.');
    END IF;
    IF v_existing_total IS NULL OR v_existing_discount_total IS NULL OR v_existing_shipping IS NULL
       OR round(v_existing_total,0)<>round(p_expected_total,0)
       OR round(v_existing_discount_total,0)<>round(p_expected_discount_total,0)
       OR round(v_existing_shipping,0)<>round((v_quote->>'shipping')::numeric,0) THEN
      RETURN jsonb_build_object(
        'success',false,'duplicate',true,'quote_changed',true,'existing_order_id',v_order_id,
        'existing_total',v_existing_total,'existing_discount_total',v_existing_discount_total,
        'shipping',v_quote->'shipping','total',v_quote->'total','discount_total',v_quote->'discount_total',
        'message','Ya existe un pedido anterior con otro total. No se creó otro pedido; contacta a la tienda para revisar el pedido previo.'
      );
    END IF;
    IF (v_result->>'total' IS NOT NULL
        AND round((v_result->>'total')::numeric,0)<>round(v_existing_total,0))
       OR (v_result->>'discount_total' IS NOT NULL
        AND round((v_result->>'discount_total')::numeric,0)<>round(v_existing_discount_total,0))
       OR (v_result->>'shipping' IS NOT NULL
        AND round((v_result->>'shipping')::numeric,0)<>round(v_existing_shipping,0)) THEN
      RETURN jsonb_build_object(
        'success',false,'duplicate',true,'quote_changed',true,'existing_order_id',v_order_id,
        'existing_total',v_existing_total,'existing_discount_total',v_existing_discount_total,
        'shipping',v_quote->'shipping','total',v_quote->'total','discount_total',v_quote->'discount_total',
        'message','La respuesta del pedido anterior no coincide con sus importes guardados. No se creó otro pedido; contacta a la tienda.'
      );
    END IF;
    RETURN v_result||jsonb_build_object(
      'success',true,'duplicate',true,'order_id',v_order_id,
      'total',v_existing_total,'discount_total',v_existing_discount_total,'shipping',v_existing_shipping,
      'message',coalesce(v_result->>'message','El pedido ya estaba registrado; no se volvió a reservar inventario.')
    );
  END IF;
  v_order_id:=nullif(v_result->>'order_id','')::uuid;
  IF v_order_id IS NULL THEN
    RAISE EXCEPTION 'La respuesta COD no contiene un identificador de pedido; la transacción fue revertida.';
  END IF;
  IF v_result->>'total' IS NULL OR v_result->>'discount_total' IS NULL OR v_result->>'shipping' IS NULL THEN
    RAISE EXCEPTION 'La respuesta COD no contiene todos los importes; la transacción fue revertida. Vuelve a revisar el pedido.';
  END IF;
  IF round((v_result->>'total')::numeric,0)<>round(p_expected_total,0)
     OR round((v_result->>'discount_total')::numeric,0)<>round(p_expected_discount_total,0)
     OR round((v_result->>'shipping')::numeric,0)<>round((v_quote->>'shipping')::numeric,0) THEN
    RAISE EXCEPTION 'La cotización cambió durante la creación del pedido; la transacción fue revertida. Vuelve a revisar el total.';
  END IF;
  RETURN v_result;
END $function$;
