\set ON_ERROR_STOP 1
-- Aserciones de la propuesta 20261228_cod_cali_server_guard_proposal.sql
-- (PostgreSQL 17 scratch; schema de tests/fixtures/wompi_sandbox_pr136_scratch_schema.sql).
BEGIN;

INSERT INTO public.storefront_shipping_settings(id, national_shipping_cost, free_shipping_threshold)
VALUES (1, 15000, 130000)
ON CONFLICT (id) DO NOTHING;

CREATE TEMP TABLE guard_results(label text primary key, payload jsonb);
GRANT ALL ON guard_results TO anon, authenticated;

DO $$
DECLARE
  v_orders_before bigint;
  v_orders_after bigint;
  v_payload jsonb;
  v_msg text;
  v_md5 text;
BEGIN
  SELECT count(*) INTO v_orders_before FROM public.web_orders;

  -- Fuera de Cali: el servidor rechaza COD sin crear pedido ni reservar inventario.
  FOREACH v_msg IN ARRAY ARRAY['Bogotá','Medellín','Cali Colón',''] LOOP
    PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
    SET LOCAL ROLE anon;
    v_payload := public.create_contra_delivery_order_with_quote(
      'TEST-GUARD-'||md5(coalesce(v_msg,'empty')), 'Prueba', '1000000000', '3000000000', 'prueba@example.com',
      nullif(v_msg,''), 'Calle 1 #1-1', 'Centro', '[]'::jsonb, 0, 0);
    RESET ROLE;
    IF coalesce((v_payload->>'success')::boolean, false) IS NOT FALSE THEN
      RAISE EXCEPTION 'FAIL: COD aceptado fuera de Cali con ciudad %', v_msg;
    END IF;
    IF coalesce(v_payload->>'message','') <> 'El pago contra entrega solo está disponible en Cali. Para consultar otra forma de pago, comunícate con la tienda.' THEN
      RAISE EXCEPTION 'FAIL: mensaje inesperado para %: %', v_msg, v_payload;
    END IF;
  END LOOP;

  SELECT count(*) INTO v_orders_after FROM public.web_orders;
  IF v_orders_after <> v_orders_before THEN
    RAISE EXCEPTION 'FAIL: el guard creó pedidos (antes %, después %).', v_orders_before, v_orders_after;
  END IF;

  -- Alias de Cali: no lo bloquea el guard; sigue a la cotización normal.
  FOREACH v_msg IN ARRAY ARRAY['Cali','cali',' Santiago de Cali ','Cali, Valle del Cauca'] LOOP
    PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
    SET LOCAL ROLE anon;
    v_payload := public.create_contra_delivery_order_with_quote(
      'TEST-GUARD-CALI-'||md5(v_msg), 'Prueba', '1000000000', '3000000000', 'prueba@example.com',
      v_msg, 'Calle 1 #1-1', 'Centro', '[]'::jsonb, 0, 0);
    RESET ROLE;
    IF coalesce(v_payload->>'message','') = 'El pago contra entrega solo está disponible en Cali. Para consultar otra forma de pago, comunícate con la tienda.' THEN
      RAISE EXCEPTION 'FAIL: guard bloqueó una ciudad de Cali: %', v_msg;
    END IF;
  END LOOP;

  -- Función instalada = Producción + guard, byte a byte.
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc
   WHERE pronamespace='public'::regnamespace AND proname='create_contra_delivery_order_with_quote';
  RAISE NOTICE 'md5(prosrc) instalado: %', v_md5;
END $$;

DO $$
BEGIN
  IF NOT has_function_privilege('anon','public.create_contra_delivery_order_with_quote(text,text,text,text,text,text,text,text,jsonb,numeric,numeric)','execute')
     OR NOT has_function_privilege('authenticated','public.create_contra_delivery_order_with_quote(text,text,text,text,text,text,text,text,jsonb,numeric,numeric)','execute') THEN
    RAISE EXCEPTION 'FAIL: permisos de ejecución perdidos.';
  END IF;
  IF has_function_privilege('anon','public.create_contra_delivery_order(text,text,text,text,text,text,text,text,jsonb)','execute') THEN
    RAISE EXCEPTION 'FAIL: anon no debe ejecutar create_contra_delivery_order.';
  END IF;
END $$;

ROLLBACK;
\echo 'PASS: guard COD por ciudad en el servidor, alias de Cali, sin pedidos, permisos intactos (PostgreSQL scratch).'
