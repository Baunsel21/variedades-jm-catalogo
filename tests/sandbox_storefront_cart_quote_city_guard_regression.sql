DO $regression$
DECLARE
  v_items constant jsonb:='[{"id":"00000000-0000-4000-8000-000000000011","qty":1}]'::jsonb;
  v_quote jsonb;
  v_coupon_quote jsonb;
  v_before jsonb;
  v_after jsonb;
  v_rpc_is_definer boolean;
  v_default_count integer;
  v_internal_returns_jsonb boolean;
BEGIN
  IF public.normalize_storefront_delivery_city('...') IS DISTINCT FROM '' THEN
    RAISE EXCEPTION 'La fixture debe reproducir que “...” normaliza a una ciudad vacía.';
  END IF;

  SELECT jsonb_build_object(
    'auth_users',coalesce((SELECT jsonb_agg(to_jsonb(u) ORDER BY u.id) FROM auth.users AS u),'[]'::jsonb),
    'store_settings',coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.id) FROM public.store_settings AS s),'[]'::jsonb),
    'products',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.products AS p),'[]'::jsonb),
    'cod_settings',coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM public.storefront_cod_settings AS c),'[]'::jsonb),
    'combos',coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM public.storefront_product_combos AS c),'[]'::jsonb),
    'promotion_settings',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.storefront_promotion_settings AS p),'[]'::jsonb)
  ) INTO v_before;

  v_quote:=public.get_storefront_cart_quote(v_items,'...');
  IF v_quote->>'success' IS DISTINCT FROM 'false'
     OR v_quote->>'message' IS DISTINCT FROM 'Selecciona tu ciudad para calcular el envío correctamente.' THEN
    RAISE EXCEPTION 'La RPC de cotización aceptó una ciudad que normaliza a vacío: %',v_quote;
  END IF;

  v_quote:=public.get_storefront_cart_quote(v_items,'Cali');
  IF v_quote->>'success' IS DISTINCT FROM 'true'
     OR (v_quote->>'shipping')::numeric IS DISTINCT FROM 0
     OR v_quote->>'fixture_implementation' IS DISTINCT FROM 'city-aware-quote' THEN
    RAISE EXCEPTION 'La ciudad válida Cali no delegó al cuerpo actual de cotización: %',v_quote;
  END IF;

  v_coupon_quote:=public.get_storefront_cart_quote_with_coupon(v_items,'...','','','');
  IF v_coupon_quote->>'success' IS DISTINCT FROM 'false'
     OR v_coupon_quote->>'code' IS DISTINCT FROM 'QUOTE_INVALID' THEN
    RAISE EXCEPTION 'La cotización con cupón no heredó el rechazo de la RPC base: %',v_coupon_quote;
  END IF;

  SELECT jsonb_build_object(
    'auth_users',coalesce((SELECT jsonb_agg(to_jsonb(u) ORDER BY u.id) FROM auth.users AS u),'[]'::jsonb),
    'store_settings',coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.id) FROM public.store_settings AS s),'[]'::jsonb),
    'products',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.products AS p),'[]'::jsonb),
    'cod_settings',coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM public.storefront_cod_settings AS c),'[]'::jsonb),
    'combos',coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM public.storefront_product_combos AS c),'[]'::jsonb),
    'promotion_settings',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.storefront_promotion_settings AS p),'[]'::jsonb)
  ) INTO v_after;
  IF v_before IS DISTINCT FROM v_after THEN
    RAISE EXCEPTION 'La regresión de ciudad alteró datos del fixture.';
  END IF;

  SELECT p.prosecdef,p.pronargdefaults
    INTO v_rpc_is_definer,v_default_count
    FROM pg_catalog.pg_proc AS p
   WHERE p.oid=to_regprocedure('public.get_storefront_cart_quote(jsonb,text)');
  SELECT p.prorettype='jsonb'::regtype
    INTO v_internal_returns_jsonb
    FROM pg_catalog.pg_proc AS p
   WHERE p.oid=to_regprocedure('public._get_storefront_cart_quote_impl_sandbox_20261203(jsonb,text)');
  IF v_rpc_is_definer IS DISTINCT FROM true OR v_default_count IS DISTINCT FROM 1
     OR v_internal_returns_jsonb IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'El wrapper no conservó seguridad, default o retorno de la cotización.';
  END IF;
  IF NOT has_function_privilege('anon','public.get_storefront_cart_quote(jsonb,text)','EXECUTE')
     OR NOT has_function_privilege('authenticated','public.get_storefront_cart_quote(jsonb,text)','EXECUTE')
     OR NOT has_function_privilege('service_role','public.get_storefront_cart_quote(jsonb,text)','EXECUTE')
     OR has_function_privilege('anon','public._get_storefront_cart_quote_impl_sandbox_20261203(jsonb,text)','EXECUTE')
     OR has_function_privilege('authenticated','public._get_storefront_cart_quote_impl_sandbox_20261203(jsonb,text)','EXECUTE')
     OR has_function_privilege('service_role','public._get_storefront_cart_quote_impl_sandbox_20261203(jsonb,text)','EXECUTE') THEN
    RAISE EXCEPTION 'Los grants públicos del wrapper o la revocación del cuerpo interno son incorrectos.';
  END IF;
END;
$regression$;
