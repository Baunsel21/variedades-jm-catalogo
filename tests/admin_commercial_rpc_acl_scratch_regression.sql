\set ON_ERROR_STOP on
DO $test$
DECLARE
  v_fn regprocedure;
  v_definer boolean;
  v_result jsonb;
  v_before_fee bigint;
  v_before_threshold bigint;
  v_rule_count integer;
  v_coupon_enabled boolean;
  v_public_categories integer;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY[
    'public.admin_add_category(text)'::regprocedure,
    'public.admin_delete_category(text)'::regprocedure,
    'public.admin_rename_category(text,text)'::regprocedure,
    'public.admin_reorder_categories(bigint[])'::regprocedure,
    'public.admin_save_storefront_shipping_settings(bigint,bigint)'::regprocedure,
    'public.admin_list_storefront_shipping_rules()'::regprocedure,
    'public.admin_save_storefront_shipping_rule(uuid,text,text,text[],bigint,bigint,integer,boolean)'::regprocedure,
    'public.admin_delete_storefront_shipping_rule(uuid)'::regprocedure,
    'public.admin_set_storefront_coupons_enabled(boolean)'::regprocedure
  ] LOOP
    SELECT p.prosecdef INTO v_definer FROM pg_proc p WHERE p.oid=v_fn::oid;
    IF v_definer IS DISTINCT FROM true THEN RAISE EXCEPTION 'TEST FAILED: % no es SECURITY DEFINER',v_fn; END IF;
    IF has_function_privilege('anon',v_fn,'EXECUTE') IS DISTINCT FROM false
       OR has_function_privilege('service_role',v_fn,'EXECUTE') IS DISTINCT FROM false
       OR has_function_privilege('authenticated',v_fn,'EXECUTE') IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'TEST FAILED: ACL no mínimo para %',v_fn;
    END IF;
  END LOOP;

  IF to_regclass('public.categories') IS NULL
     OR has_table_privilege('anon','public.categories','SELECT') IS DISTINCT FROM false
     OR has_table_privilege('authenticated','public.categories','SELECT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'TEST FAILED: tabla categories o acceso de lectura admin incorrecto';
  END IF;
  IF (SELECT count(*) FROM public.categories) IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'TEST FAILED: no se conservaron las categorías existentes derivadas de productos';
  END IF;

  SELECT count(*) INTO v_public_categories FROM public.get_public_category_order();
  IF v_public_categories IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'TEST FAILED: orden público de categorías no coincide'; END IF;
  SELECT national_shipping_cost,free_shipping_threshold INTO v_before_fee,v_before_threshold
    FROM public.storefront_shipping_settings WHERE id=1;
  SELECT count(*) INTO v_rule_count FROM public.storefront_shipping_rules;
  SELECT storefront_coupons_enabled INTO v_coupon_enabled FROM public.store_settings WHERE id=1;

  -- Authenticated sin auth.uid() no satisface el guard de administrador y no produce escrituras.
  EXECUTE 'SET LOCAL ROLE authenticated';
  v_result:=public.admin_add_category('TEST-NO-AUTH');
  IF v_result->>'success' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'TEST FAILED: alta de categoría sin admin'; END IF;
  v_result:=public.admin_rename_category('TEST Categoría A','TEST Renombrada');
  IF v_result->>'success' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'TEST FAILED: rename de categoría sin admin'; END IF;
  v_result:=public.admin_delete_category('TEST Categoría A');
  IF v_result->>'success' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'TEST FAILED: borrado de categoría sin admin'; END IF;
  v_result:=public.admin_reorder_categories(ARRAY[1,2]::bigint[]);
  IF v_result->>'success' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'TEST FAILED: reordenamiento sin admin'; END IF;
  v_result:=public.admin_save_storefront_shipping_settings(99999,1);
  IF v_result->>'success' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'TEST FAILED: cambio de tarifa sin admin'; END IF;
  v_result:=public.admin_set_storefront_coupons_enabled(false);
  IF v_result->>'success' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'TEST FAILED: toggle de cupones sin admin'; END IF;
  BEGIN
    PERFORM * FROM public.admin_list_storefront_shipping_rules();
    RAISE EXCEPTION 'TEST FAILED: consulta de tarifas sin admin';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.admin_save_storefront_shipping_rule(NULL,'city','TEST CIUDAD',ARRAY['Ciudad Test'],1000,NULL,1,false);
    RAISE EXCEPTION 'TEST FAILED: guardado de tarifa sin admin';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.admin_delete_storefront_shipping_rule(gen_random_uuid());
    RAISE EXCEPTION 'TEST FAILED: borrado de tarifa sin admin';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  EXECUTE 'RESET ROLE';

  IF EXISTS(SELECT 1 FROM public.categories WHERE name='TEST-NO-AUTH')
     OR EXISTS(SELECT 1 FROM public.categories WHERE name='TEST Renombrada')
     OR (SELECT count(*) FROM public.categories)<>2 THEN
    RAISE EXCEPTION 'TEST FAILED: la sesión sin admin alteró categorías';
  END IF;
  IF (SELECT national_shipping_cost FROM public.storefront_shipping_settings WHERE id=1) IS DISTINCT FROM v_before_fee
     OR (SELECT free_shipping_threshold FROM public.storefront_shipping_settings WHERE id=1) IS DISTINCT FROM v_before_threshold
     OR (SELECT count(*) FROM public.storefront_shipping_rules) IS DISTINCT FROM v_rule_count
     OR (SELECT storefront_coupons_enabled FROM public.store_settings WHERE id=1) IS DISTINCT FROM v_coupon_enabled THEN
    RAISE EXCEPTION 'TEST FAILED: una llamada no autorizada cambió tarifas, reglas o cupones';
  END IF;
  RAISE NOTICE 'PASS: RPCs admin presentes, SECURITY DEFINER, ACL authenticated-only y sin escrituras cuando auth.uid() no es admin.';
END;
$test$;
