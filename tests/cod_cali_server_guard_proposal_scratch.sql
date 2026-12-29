\set ON_ERROR_STOP 1
-- PostgreSQL 17 scratch. Synthetic-only: no external calls, no real orders or inventory.
BEGIN;

-- auth.users es el padre de products.user_id y store_settings.admin_user_id en este fixture.
INSERT INTO auth.users(id)
VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.store_settings(id, admin_user_id, online_payments_enabled, storefront_coupons_enabled)
VALUES (1, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', false, false)
ON CONFLICT (id) DO UPDATE
SET admin_user_id=EXCLUDED.admin_user_id,
    online_payments_enabled=false,
    storefront_coupons_enabled=false;

INSERT INTO public.storefront_shipping_settings(id, national_shipping_cost, free_shipping_threshold)
VALUES (1, 15000, 130000)
ON CONFLICT (id) DO UPDATE
SET national_shipping_cost=EXCLUDED.national_shipping_cost,
    free_shipping_threshold=EXCLUDED.free_shipping_threshold;

INSERT INTO public.storefront_cod_settings(id, enabled, allowed_cities)
VALUES (1, true, ARRAY['Cali']::text[])
ON CONFLICT (id) DO UPDATE
SET enabled=EXCLUDED.enabled, allowed_cities=EXCLUDED.allowed_cities;

INSERT INTO public.products(id, user_id, code, name, category, quantity, sale_price, variants, colors, sizes)
VALUES (
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  'COD-SCRATCH-ONLY',
  'Producto de prueba COD',
  'Corsets',
  50,
  10000,
  '[]'::jsonb,
  '{}'::text[],
  '{}'::text[]
)
ON CONFLICT (id) DO UPDATE
SET user_id=EXCLUDED.user_id, quantity=EXCLUDED.quantity, sale_price=EXCLUDED.sale_price,
    variants=EXCLUDED.variants, colors=EXCLUDED.colors, sizes=EXCLUDED.sizes;

DO $test$
DECLARE
  v_items jsonb := jsonb_build_array(jsonb_build_object(
    'id','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','qty',1,'color','','size',''
  ));
  v_customer_name text := 'Prueba COD';
  v_cedula text := '1000000000';
  v_phone text := '3000000000';
  v_email text := 'cod-scratch@example.invalid';
  v_address text := 'Calle sintética 1';
  v_neighborhood text := 'Centro';
  v_city text;
  v_ref text;
  v_payload jsonb;
  v_before_orders bigint;
  v_after_orders bigint;
  v_before_reservations bigint;
  v_after_reservations bigint;
  v_existing_id uuid;
  v_inventory_reference text;
  v_replay_count bigint;
  v_replay_count_after bigint;
  v_new_orders bigint;
  v_new_reservations bigint;
BEGIN
  SELECT count(*) INTO v_before_orders FROM public.web_orders;
  SELECT count(*) INTO v_before_reservations FROM public.inventory_reservations;

  -- Ciudades fuera de la lista activa, y ciudad vacía: no deben crear pedidos ni reservas.
  FOREACH v_city IN ARRAY ARRAY['Bogotá','Medellín','Cali Colón',''] LOOP
    v_ref := 'TEST-GUARD-BLOCK-' || substr(md5(coalesce(v_city,'(empty)')),1,12);
    PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
    SET LOCAL ROLE anon;
    v_payload := public.create_contra_delivery_order_with_quote(
      v_ref, v_customer_name, v_cedula, v_phone, v_email,
      v_city, v_address, v_neighborhood, v_items, 25000, 0
    );
    RESET ROLE;

    IF coalesce((v_payload->>'success')::boolean,false) IS NOT FALSE THEN
      RAISE EXCEPTION 'FAIL: COD aceptó una ciudad no autorizada: %; respuesta=%', v_city, v_payload;
    END IF;
    IF v_city<>'' AND coalesce(v_payload->>'message','') <> 'El pago contraentrega no está habilitado para esta ciudad.' THEN
      RAISE EXCEPTION 'FAIL: mensaje de ciudad no autorizada inesperado para %: %', v_city, v_payload;
    END IF;
    IF v_city='' AND coalesce(v_payload->>'message','') NOT ILIKE '%ciudad%' THEN
      RAISE EXCEPTION 'FAIL: ciudad vacía no falló de forma cerrada: %', v_payload;
    END IF;
    SELECT count(*) INTO v_after_orders FROM public.web_orders;
    SELECT count(*) INTO v_after_reservations FROM public.inventory_reservations;
    IF v_after_orders<>v_before_orders OR v_after_reservations<>v_before_reservations THEN
      RAISE EXCEPTION 'FAIL: ciudad bloqueada creó pedido/reserva (%, %).',v_after_orders-v_before_orders,v_after_reservations-v_before_reservations;
    END IF;
  END LOOP;

  -- Alias de Cali siguen permitidos y recorren el flujo normal de cotización/orden.
  FOREACH v_city IN ARRAY ARRAY['Cali','cali',' Santiago de Cali ','Cali, Valle del Cauca'] LOOP
    v_ref := 'TEST-GUARD-CALI-' || substr(md5(v_city),1,12);
    PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
    SET LOCAL ROLE anon;
    v_payload := public.create_contra_delivery_order_with_quote(
      v_ref, v_customer_name, v_cedula, v_phone, v_email,
      v_city, v_address, v_neighborhood, v_items, 10000, 0
    );
    RESET ROLE;
    IF coalesce((v_payload->>'success')::boolean,false) IS NOT TRUE THEN
      RAISE EXCEPTION 'FAIL: alias permitido de Cali no pudo crear orden scratch (%): %',v_city,v_payload;
    END IF;
  END LOOP;

  -- La política es dinámica: ciudad añadida por administración se permite.
  UPDATE public.storefront_cod_settings SET enabled=true,allowed_cities=ARRAY['Cali','Bogotá']::text[] WHERE id=1;
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  SET LOCAL ROLE anon;
  v_payload := public.create_contra_delivery_order_with_quote(
    'TEST-GUARD-DYNAMIC-BOGOTA',v_customer_name,v_cedula,v_phone,v_email,
    'Bogotá',v_address,v_neighborhood,v_items,25000,0
  );
  RESET ROLE;
  IF coalesce((v_payload->>'success')::boolean,false) IS NOT TRUE THEN
    RAISE EXCEPTION 'FAIL: Bogotá habilitada por el panel fue rechazada: %',v_payload;
  END IF;

  -- '*' habilita ciudades no vacías.
  UPDATE public.storefront_cod_settings SET enabled=true,allowed_cities=ARRAY['*']::text[] WHERE id=1;
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  SET LOCAL ROLE anon;
  v_payload := public.create_contra_delivery_order_with_quote(
    'TEST-GUARD-ALL-CITIES',v_customer_name,v_cedula,v_phone,v_email,
    'Quibdó',v_address,v_neighborhood,v_items,25000,0
  );
  RESET ROLE;
  IF coalesce((v_payload->>'success')::boolean,false) IS NOT TRUE THEN
    RAISE EXCEPTION 'FAIL: la opción Todas las ciudades fue ignorada: %',v_payload;
  END IF;

  -- '__other__' permite una ciudad libre pero no una ciudad conocida no seleccionada.
  UPDATE public.storefront_cod_settings SET enabled=true,allowed_cities=ARRAY['__other__']::text[] WHERE id=1;
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  SET LOCAL ROLE anon;
  v_payload := public.create_contra_delivery_order_with_quote(
    'TEST-GUARD-OTHER-CITY',v_customer_name,v_cedula,v_phone,v_email,
    'Quibdó',v_address,v_neighborhood,v_items,25000,0
  );
  RESET ROLE;
  IF coalesce((v_payload->>'success')::boolean,false) IS NOT TRUE THEN
    RAISE EXCEPTION 'FAIL: la opción Otras ciudades fue ignorada: %',v_payload;
  END IF;

  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  SET LOCAL ROLE anon;
  v_payload := public.create_contra_delivery_order_with_quote(
    'TEST-GUARD-OTHER-KNOWN',v_customer_name,v_cedula,v_phone,v_email,
    'Bogotá',v_address,v_neighborhood,v_items,25000,0
  );
  RESET ROLE;
  IF coalesce((v_payload->>'success')::boolean,false) IS NOT FALSE
     OR coalesce(v_payload->>'message','') <> 'El pago contraentrega no está habilitado para esta ciudad.' THEN
    RAISE EXCEPTION 'FAIL: __other__ habilitó indebidamente una ciudad conocida no seleccionada: %',v_payload;
  END IF;

  -- enabled=false bloquea nuevos pedidos incluso con '*'.
  UPDATE public.storefront_cod_settings SET enabled=false,allowed_cities=ARRAY['*']::text[] WHERE id=1;
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  SET LOCAL ROLE anon;
  v_payload := public.create_contra_delivery_order_with_quote(
    'TEST-GUARD-DISABLED',v_customer_name,v_cedula,v_phone,v_email,
    'Cali',v_address,v_neighborhood,v_items,10000,0
  );
  RESET ROLE;
  IF coalesce((v_payload->>'success')::boolean,false) IS NOT FALSE
     OR coalesce(v_payload->>'message','') <> 'El pago contraentrega no está habilitado para esta ciudad.' THEN
    RAISE EXCEPTION 'FAIL: enabled=false no bloqueó un pedido nuevo: %',v_payload;
  END IF;

  -- Crear un pedido válido mientras Cali está permitida; guardar su identidad y reserva.
  UPDATE public.storefront_cod_settings SET enabled=true,allowed_cities=ARRAY['Cali']::text[] WHERE id=1;
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  SET LOCAL ROLE anon;
  v_payload := public.create_contra_delivery_order_with_quote(
    'TEST-GUARD-IDEMPOTENT',v_customer_name,v_cedula,v_phone,v_email,
    'Cali',v_address,v_neighborhood,v_items,10000,0
  );
  RESET ROLE;
  IF coalesce((v_payload->>'success')::boolean,false) IS NOT TRUE THEN
    RAISE EXCEPTION 'FAIL: no se pudo crear el pedido inicial de idempotencia: %',v_payload;
  END IF;
  v_existing_id := nullif(v_payload->>'order_id','')::uuid;
  SELECT inventory_reference INTO v_inventory_reference
    FROM public.web_orders WHERE id=v_existing_id AND client_reference='TEST-GUARD-IDEMPOTENT';
  IF v_existing_id IS NULL OR v_inventory_reference IS NULL THEN
    RAISE EXCEPTION 'FAIL: el pedido inicial no conserva id/reserva.';
  END IF;
  SELECT count(*) INTO v_replay_count FROM public.inventory_reservations WHERE reference=v_inventory_reference;
  IF v_replay_count<1 THEN RAISE EXCEPTION 'FAIL: el pedido inicial no creó su reserva de inventario.'; END IF;
  SELECT count(*) INTO v_before_orders FROM public.web_orders;
  SELECT count(*) INTO v_before_reservations FROM public.inventory_reservations;

  -- El administrador quita Cali de la política; el reintento exacto debe devolver el pedido existente.
  UPDATE public.storefront_cod_settings SET enabled=true,allowed_cities=ARRAY['Bogotá']::text[] WHERE id=1;
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  SET LOCAL ROLE anon;
  v_payload := public.create_contra_delivery_order_with_quote(
    'TEST-GUARD-IDEMPOTENT',v_customer_name,v_cedula,v_phone,v_email,
    'Cali',v_address,v_neighborhood,v_items,10000,0
  );
  RESET ROLE;
  IF coalesce((v_payload->>'success')::boolean,false) IS NOT TRUE
     OR coalesce((v_payload->>'duplicate')::boolean,false) IS NOT TRUE
     OR nullif(v_payload->>'order_id','')::uuid IS DISTINCT FROM v_existing_id THEN
    RAISE EXCEPTION 'FAIL: el replay exacto quedó bloqueado tras cambiar COD administrable: %',v_payload;
  END IF;
  SELECT count(*) INTO v_after_orders FROM public.web_orders;
  SELECT count(*) INTO v_after_reservations FROM public.inventory_reservations;
  IF v_after_orders<>v_before_orders OR v_after_reservations<>v_before_reservations THEN
    RAISE EXCEPTION 'FAIL: replay idempotente duplicó pedidos/reservas (%, %).',v_after_orders-v_before_orders,v_after_reservations-v_before_reservations;
  END IF;
  SELECT count(*) INTO v_replay_count_after FROM public.inventory_reservations WHERE reference=v_inventory_reference;
  IF v_replay_count_after<>v_replay_count THEN
    RAISE EXCEPTION 'FAIL: la cantidad de reservas de la referencia original cambió (% a %).',v_replay_count,v_replay_count_after;
  END IF;

  -- La misma política que permite replay no debe permitir un pedido nuevo en Cali.
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  SET LOCAL ROLE anon;
  v_payload := public.create_contra_delivery_order_with_quote(
    'TEST-GUARD-NEW-CALI-DISABLED',v_customer_name,v_cedula,v_phone,v_email,
    'Cali',v_address,v_neighborhood,v_items,10000,0
  );
  RESET ROLE;
  IF coalesce((v_payload->>'success')::boolean,false) IS NOT FALSE
     OR coalesce(v_payload->>'message','') <> 'El pago contraentrega no está habilitado para esta ciudad.' THEN
    RAISE EXCEPTION 'FAIL: una compra nueva en Cali superó una política que ya no permite Cali: %',v_payload;
  END IF;
  SELECT count(*) INTO v_after_orders FROM public.web_orders;
  SELECT count(*) INTO v_after_reservations FROM public.inventory_reservations;
  IF v_after_orders<>v_before_orders OR v_after_reservations<>v_before_reservations THEN
    RAISE EXCEPTION 'FAIL: el nuevo pedido bloqueado creó pedidos/reservas.';
  END IF;

  SELECT count(*) INTO v_new_orders FROM public.web_orders;
  SELECT count(*) INTO v_new_reservations FROM public.inventory_reservations;
  IF v_new_orders-v_before_orders<>0 OR v_new_reservations-v_before_reservations<>0 THEN
    RAISE EXCEPTION 'FAIL: se modificó el número de pedidos/reservas después del replay.';
  END IF;
END
$test$;

DO $permissions$
BEGIN
  IF NOT has_function_privilege('anon','public.create_contra_delivery_order_with_quote(text,text,text,text,text,text,text,text,jsonb,numeric,numeric)','execute')
     OR NOT has_function_privilege('authenticated','public.create_contra_delivery_order_with_quote(text,text,text,text,text,text,text,text,jsonb,numeric,numeric)','execute') THEN
    RAISE EXCEPTION 'FAIL: permisos del wrapper COD cambiaron.';
  END IF;
  IF has_function_privilege('anon','public.create_contra_delivery_order_unpriced_20261015(text,text,text,text,text,text,text,text,jsonb)','execute')
     OR has_function_privilege('authenticated','public.create_contra_delivery_order_unpriced_20261015(text,text,text,text,text,text,text,text,jsonb)','execute') THEN
    RAISE EXCEPTION 'FAIL: anon/authenticated no deben ejecutar la función interna.';
  END IF;
END
$permissions$;

ROLLBACK;
\echo 'PASS: COD bloquea nuevas ciudades no permitidas y conserva replay idempotente sin duplicar pedido/reserva (PostgreSQL 17 scratch).'
