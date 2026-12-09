CREATE FUNCTION pg_temp.submit_cod_cedula_type(
  p_reference text,
  p_cedula_type text,
  p_coupon_code text
)
RETURNS jsonb
LANGUAGE sql
AS $test_submit$
  SELECT public.create_contra_delivery_order_with_cedula_type(
    p_client_reference => p_reference,
    p_customer_name => 'Scratch COD Customer',
    p_customer_cedula => '123456789',
    p_customer_cedula_type => p_cedula_type,
    p_customer_phone => '3000000000',
    p_customer_email => 'scratch@example.invalid',
    p_customer_city => 'Cali',
    p_customer_address => 'Scratch address',
    p_customer_neighborhood => 'Scratch neighborhood',
    p_items => '[]'::jsonb,
    p_coupon_code => p_coupon_code,
    p_expected_total => 100,
    p_expected_discount_total => 10,
    p_expected_coupon_discount_total => 2
  );
$test_submit$;

BEGIN;

DO $test$
DECLARE
  v_result jsonb;
  v_order_count bigint;
  v_saved_type text;
  v_function regprocedure := 'public.create_contra_delivery_order_with_cedula_type(text,text,text,text,text,text,text,text,text,jsonb,text,numeric,numeric,numeric)'::regprocedure;
  v_legacy_quote regprocedure := 'public.create_contra_delivery_order_with_quote(text,text,text,text,text,text,text,text,jsonb,numeric,numeric)'::regprocedure;
  v_legacy_coupon regprocedure := 'public.create_contra_delivery_order_with_coupon(text,text,text,text,text,text,text,text,jsonb,text,numeric,numeric,numeric)'::regprocedure;
  v_legacy_function regprocedure;
  v_public_execute boolean;
BEGIN
  -- The migration adds a nullable and validated constraint accepting every
  -- document type offered by the Sandbox checkout select.
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
     WHERE conrelid = 'public.web_orders'::regclass
       AND conname = 'web_orders_customer_cedula_type_check'
       AND convalidated
  ) THEN
    RAISE EXCEPTION 'No se instaló y validó el constraint del tipo de cédula';
  END IF;

  FOREACH v_saved_type IN ARRAY ARRAY['CC', 'CE', 'NIT', 'PP', 'TI', 'DNI', 'RG', 'OTHER'] LOOP
    INSERT INTO public.web_orders (client_reference, payment_method, customer_cedula_type)
    VALUES ('CONSTRAINT-' || v_saved_type, 'Contra entrega', v_saved_type);
  END LOOP;
  BEGIN
    UPDATE public.web_orders
       SET customer_cedula_type = 'INVALID'
     WHERE client_reference = 'CONSTRAINT-CC';
    RAISE EXCEPTION 'El constraint aceptó un tipo fuera del select';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  IF NOT pg_catalog.has_function_privilege('anon', v_function, 'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('authenticated', v_function, 'EXECUTE')
     OR pg_catalog.has_function_privilege('service_role', v_function, 'EXECUTE') THEN
    RAISE EXCEPTION 'Los permisos de la RPC no están limitados a anon/authenticated';
  END IF;
  SELECT EXISTS (
    SELECT 1
      FROM pg_catalog.pg_proc AS p,
           LATERAL pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) AS a
     WHERE p.oid = v_function
       AND a.grantee = 0
       AND a.privilege_type = 'EXECUTE'
  ) INTO v_public_execute;
  IF v_public_execute THEN
    RAISE EXCEPTION 'PUBLIC conserva EXECUTE sobre la RPC nueva';
  END IF;

  FOREACH v_legacy_function IN ARRAY ARRAY[v_legacy_quote, v_legacy_coupon] LOOP
    IF pg_catalog.has_function_privilege('anon', v_legacy_function, 'EXECUTE')
       OR pg_catalog.has_function_privilege('authenticated', v_legacy_function, 'EXECUTE') THEN
      RAISE EXCEPTION 'Una RPC COD heredada sigue accesible a clientes: %', v_legacy_function;
    END IF;
    SELECT EXISTS (
      SELECT 1
        FROM pg_catalog.pg_proc AS p,
             LATERAL pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) AS a
       WHERE p.oid = v_legacy_function
         AND a.grantee = 0
         AND a.privilege_type = 'EXECUTE'
    ) INTO v_public_execute;
    IF v_public_execute THEN
      RAISE EXCEPTION 'PUBLIC conserva EXECUTE sobre la RPC COD heredada: %', v_legacy_function;
    END IF;
  END LOOP;

  -- Quote path: the document type is saved on the new row, exact replay does
  -- not insert a second order, and a different type is a non-mutating conflict.
  v_result := pg_temp.submit_cod_cedula_type('REF-QUOTE', 'CC', '');
  IF coalesce((v_result->>'success')::boolean, false) IS NOT TRUE
     OR coalesce((v_result->>'duplicate')::boolean, true) IS NOT FALSE THEN
    RAISE EXCEPTION 'Falló la primera creación por quote: %', v_result;
  END IF;
  SELECT count(*), max(customer_cedula_type)
    INTO v_order_count, v_saved_type
    FROM public.web_orders WHERE client_reference = 'REF-QUOTE';
  IF v_order_count <> 1 OR v_saved_type IS DISTINCT FROM 'CC' THEN
    RAISE EXCEPTION 'El quote no persistió CC en una sola fila: count %, tipo %', v_order_count, v_saved_type;
  END IF;

  v_result := pg_temp.submit_cod_cedula_type('REF-QUOTE', 'CC', '');
  IF coalesce((v_result->>'success')::boolean, false) IS NOT TRUE
     OR coalesce((v_result->>'duplicate')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'El reintento quote del mismo tipo no fue idempotente: %', v_result;
  END IF;
  SELECT count(*) INTO v_order_count FROM public.web_orders WHERE client_reference = 'REF-QUOTE';
  IF v_order_count <> 1 THEN RAISE EXCEPTION 'El replay quote creó una fila adicional'; END IF;

  v_result := pg_temp.submit_cod_cedula_type('REF-QUOTE', 'CE', '');
  IF coalesce((v_result->>'success')::boolean, true) IS NOT FALSE
     OR v_result->>'code' IS DISTINCT FROM 'COD_CEDULA_TYPE_CONFLICT' THEN
    RAISE EXCEPTION 'Un tipo quote distinto no devolvió conflicto: %', v_result;
  END IF;
  v_result := pg_temp.submit_cod_cedula_type('REF-QUOTE', 'INVALID', '');
  IF coalesce((v_result->>'success')::boolean, true) IS NOT FALSE
     OR v_result->>'code' IS DISTINCT FROM 'COD_CEDULA_TYPE_INVALID' THEN
    RAISE EXCEPTION 'Un tipo quote inválido no fue rechazado: %', v_result;
  END IF;
  SELECT count(*), max(customer_cedula_type)
    INTO v_order_count, v_saved_type
    FROM public.web_orders WHERE client_reference = 'REF-QUOTE';
  IF v_order_count <> 1 OR v_saved_type IS DISTINCT FROM 'CC' THEN
    RAISE EXCEPTION 'El conflicto quote modificó la fila previa: count %, tipo %', v_order_count, v_saved_type;
  END IF;

  -- Coupon path has the same persistence, same-type replay and non-mutating
  -- different-type conflict guarantees.
  v_result := pg_temp.submit_cod_cedula_type('REF-COUPON', 'NIT', 'SAVE10');
  IF coalesce((v_result->>'success')::boolean, false) IS NOT TRUE
     OR coalesce((v_result->>'duplicate')::boolean, true) IS NOT FALSE THEN
    RAISE EXCEPTION 'Falló la primera creación con cupón: %', v_result;
  END IF;
  SELECT count(*), max(customer_cedula_type)
    INTO v_order_count, v_saved_type
    FROM public.web_orders WHERE client_reference = 'REF-COUPON';
  IF v_order_count <> 1 OR v_saved_type IS DISTINCT FROM 'NIT' THEN
    RAISE EXCEPTION 'La RPC con cupón no persistió NIT en una sola fila: count %, tipo %', v_order_count, v_saved_type;
  END IF;

  v_result := pg_temp.submit_cod_cedula_type('REF-COUPON', 'NIT', 'SAVE10');
  IF coalesce((v_result->>'success')::boolean, false) IS NOT TRUE
     OR coalesce((v_result->>'duplicate')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'El reintento con cupón del mismo tipo no fue idempotente: %', v_result;
  END IF;
  v_result := pg_temp.submit_cod_cedula_type('REF-COUPON', 'CC', 'SAVE10');
  IF coalesce((v_result->>'success')::boolean, true) IS NOT FALSE
     OR v_result->>'code' IS DISTINCT FROM 'COD_CEDULA_TYPE_CONFLICT' THEN
    RAISE EXCEPTION 'Un tipo con cupón distinto no devolvió conflicto: %', v_result;
  END IF;
  SELECT count(*), max(customer_cedula_type)
    INTO v_order_count, v_saved_type
    FROM public.web_orders WHERE client_reference = 'REF-COUPON';
  IF v_order_count <> 1 OR v_saved_type IS DISTINCT FROM 'NIT' THEN
    RAISE EXCEPTION 'El conflicto con cupón modificó la fila previa: count %, tipo %', v_order_count, v_saved_type;
  END IF;

  -- Invalid input must not create an order. A historical row without a type
  -- must conflict even when the replay supplies a valid type, and stay NULL.
  v_result := pg_temp.submit_cod_cedula_type('REF-INVALID', 'XX', '');
  IF coalesce((v_result->>'success')::boolean, true) IS NOT FALSE
     OR v_result->>'code' IS DISTINCT FROM 'COD_CEDULA_TYPE_INVALID' THEN
    RAISE EXCEPTION 'El tipo inválido no se rechazó antes de delegar: %', v_result;
  END IF;
  SELECT count(*) INTO v_order_count FROM public.web_orders WHERE client_reference = 'REF-INVALID';
  IF v_order_count <> 0 THEN RAISE EXCEPTION 'El tipo inválido dejó un pedido'; END IF;

  INSERT INTO public.web_orders (client_reference, payment_method, customer_cedula_type)
  VALUES ('REF-HISTORICAL', 'Contra entrega', NULL);
  v_result := pg_temp.submit_cod_cedula_type('REF-HISTORICAL', 'CC', '');
  IF coalesce((v_result->>'success')::boolean, true) IS NOT FALSE
     OR v_result->>'code' IS DISTINCT FROM 'COD_CEDULA_TYPE_CONFLICT' THEN
    RAISE EXCEPTION 'El replay de fila histórica sin tipo no devolvió conflicto: %', v_result;
  END IF;
  SELECT count(*), max(customer_cedula_type)
    INTO v_order_count, v_saved_type
    FROM public.web_orders WHERE client_reference = 'REF-HISTORICAL';
  IF v_order_count <> 1 OR v_saved_type IS NOT NULL THEN
    RAISE EXCEPTION 'El replay histórico mutó la fila sin tipo';
  END IF;
END;
$test$;

ROLLBACK;
SELECT 'PASS cod_cedula_type_rpc_scratch_regression' AS result;
