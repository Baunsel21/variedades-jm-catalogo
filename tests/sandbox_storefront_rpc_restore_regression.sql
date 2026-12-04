DO $regression$
DECLARE
  v_admin constant uuid:='00000000-0000-4000-8000-000000000001';
  v_other constant uuid:='00000000-0000-4000-8000-000000000002';
  v_product_a constant uuid:='00000000-0000-4000-8000-000000000011';
  v_product_b constant uuid:='00000000-0000-4000-8000-000000000012';
  v_enabled boolean;v_cities text[];v_stock integer;v_variants jsonb;v_category_count integer;
  v_id uuid;v_result jsonb;v_promo_enabled boolean;v_promo_title text;v_floating jsonb;
  v_coupon_settings jsonb;
BEGIN
  SELECT enabled,allowed_cities INTO v_enabled,v_cities FROM public.get_public_storefront_cod_settings();
  IF v_enabled IS DISTINCT FROM true OR v_cities IS DISTINCT FROM ARRAY['*']::text[] THEN
    RAISE EXCEPTION 'La lectura pública de contraentrega no conserva la configuración existente.';
  END IF;
  SELECT available_stock,available_variants INTO v_stock,v_variants
    FROM public.get_public_product_commercial_attributes() WHERE id=v_product_a;
  IF v_stock IS DISTINCT FROM 4 OR jsonb_typeof(v_variants) IS DISTINCT FROM 'array'
     OR (v_variants->0->>'available_stock')::integer IS DISTINCT FROM 4 THEN
    RAISE EXCEPTION 'Los atributos comerciales no conservan el stock y la variante calculados por el catálogo.';
  END IF;
  SELECT count(*) INTO v_category_count FROM public.get_public_category_order();
  IF v_category_count<>2 THEN RAISE EXCEPTION 'El orden público debe incluir exactamente las categorías vigentes.'; END IF;

  v_coupon_settings:=public.get_public_storefront_coupon_settings();
  IF (v_coupon_settings->>'success')::boolean IS DISTINCT FROM true
     OR (v_coupon_settings->>'coupons_enabled')::boolean IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'La RPC pública de cupones no conserva el flag desactivado por defecto.';
  END IF;
  UPDATE public.store_settings SET storefront_coupons_enabled=true WHERE id=1;
  v_coupon_settings:=public.get_public_storefront_coupon_settings();
  IF (v_coupon_settings->>'success')::boolean IS DISTINCT FROM true
     OR (v_coupon_settings->>'coupons_enabled')::boolean IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'La RPC pública de cupones no refleja el flag habilitado en scratch.';
  END IF;
  UPDATE public.store_settings SET storefront_coupons_enabled=false WHERE id=1;

  PERFORM set_config('request.jwt.claim.sub',v_other::text,true);
  BEGIN
    PERFORM * FROM public.admin_get_storefront_cod_settings();
    RAISE EXCEPTION 'La lectura administrativa aceptó un usuario no administrador.';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;
  PERFORM set_config('request.jwt.claim.sub',v_admin::text,true);
  SELECT enabled,allowed_cities INTO v_enabled,v_cities FROM public.admin_get_storefront_cod_settings();
  IF v_enabled IS DISTINCT FROM true OR v_cities IS DISTINCT FROM ARRAY['*']::text[] THEN
    RAISE EXCEPTION 'El administrador no pudo leer la configuración COD actual.';
  END IF;
  PERFORM * FROM public.admin_save_storefront_cod_settings(true,ARRAY['Cali']::text[]);
  SELECT allowed_cities INTO v_cities FROM public.storefront_cod_settings WHERE id=1;
  IF v_cities IS DISTINCT FROM ARRAY['Cali']::text[] THEN RAISE EXCEPTION 'El guardado administrativo COD falló.'; END IF;
  BEGIN
    PERFORM * FROM public.admin_save_storefront_cod_settings(true,ARRAY['Cali','Bogotá','*']::text[]);
    RAISE EXCEPTION 'El guardado COD aceptó el comodín junto con ciudades individuales.';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  PERFORM * FROM public.admin_save_storefront_cod_settings(true,ARRAY['*']::text[]);

  IF EXISTS(SELECT 1 FROM public.get_public_storefront_product_combos_v2()) THEN
    RAISE EXCEPTION 'El fixture no debía iniciar con campañas de combos.';
  END IF;
  v_result:=public.admin_save_storefront_product_combo_v2(
    NULL,'product_pair',v_product_a,v_product_b,NULL,NULL,'Combo scratch','Mensaje de prueba','Ver combinación',
    true,NULL,NULL,'percent',10,NULL,'home',NULL,7,'America/Bogota'
  );
  v_id:=(v_result->>'id')::uuid;
  IF v_id IS NULL OR (v_result->>'enabled')::boolean IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'El RPC administrativo no confirmó el combo creado.';
  END IF;
  IF (SELECT count(*) FROM public.get_public_storefront_product_combos_v2())<>1
     OR (SELECT count(*) FROM public.admin_list_storefront_product_combos_v2())<>1 THEN
    RAISE EXCEPTION 'Los RPC público y administrativo no exponen el combo guardado.';
  END IF;
  v_result:=public.admin_save_storefront_product_combo_v2(
    v_id,'product_pair',v_product_a,v_product_b,NULL,NULL,'Combo scratch actualizado','Mensaje actualizado','Ver',
    false,NULL,NULL,'fixed_amount',500,NULL,'home',NULL,25,'America/Bogota'
  );
  IF (v_result->>'priority')::integer<>25 OR (v_result->>'enabled')::boolean IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'La edición de prioridad/estado del combo no se confirmó.';
  END IF;
  IF public.admin_delete_storefront_product_combo(v_id) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'El borrado administrativo del combo no se confirmó.';
  END IF;

  SELECT enabled,title INTO v_promo_enabled,v_promo_title FROM public.get_public_storefront_promotion();
  IF v_promo_enabled IS DISTINCT FROM false OR v_promo_title IS NULL THEN
    RAISE EXCEPTION 'La promoción estacional inicial no tiene valores seguros.';
  END IF;
  PERFORM * FROM public.set_public_storefront_promotion(
    true,'elegant','PRUEBA','Promoción scratch','Mensaje temporal','Ver catálogo','#catalogo',
    '#17131d','#d7b779','#ffffff','small','rounded','center','sparkle',true,0,3000,NULL,NULL,'once_per_session'
  );
  SELECT enabled,title INTO v_promo_enabled,v_promo_title FROM public.get_public_storefront_promotion();
  IF v_promo_enabled IS DISTINCT FROM true OR v_promo_title IS DISTINCT FROM 'Promoción scratch' THEN
    RAISE EXCEPTION 'La promoción estacional no se guardó y leyó correctamente.';
  END IF;
  BEGIN
    PERFORM * FROM public.set_public_storefront_promotion(
      true,'elegant','PRUEBA','No guardar','Mensaje','Ver','http://example.invalid',
      '#17131d','#d7b779','#ffffff','small','rounded','center','sparkle',true,0,3000,NULL,NULL,'once_per_session'
    );
    RAISE EXCEPTION 'La configuración estacional aceptó una URL HTTP no segura.';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  IF (SELECT button_url FROM public.storefront_promotion_settings WHERE id=1) IS DISTINCT FROM '#catalogo' THEN
    RAISE EXCEPTION 'La petición estacional inválida alteró la configuración válida.';
  END IF;

  v_floating:=public.get_public_storefront_floating_promotions();
  IF v_floating->>'success' IS DISTINCT FROM 'true' OR jsonb_typeof(v_floating->'campaign') IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'La lectura pública de campaña flotante no devolvió su contrato.';
  END IF;
  v_result:=public.admin_save_storefront_floating_promotions(
    '{"enabled":true,"interval_seconds":20,"visible_seconds":3,"buttons":[
      {"key":"best_selling","enabled":true,"label":"Más vendido","icon":"👑","target_category":"Vestuario","sort_order":1,"appearance":"gold","background_color":"#fff8e7","text_color":"#5d4012","accent_color":"#c6a15b"},
      {"key":"trending","enabled":true,"label":"Tendencia","icon":"🔥","target_category":"Accesorios","sort_order":2,"appearance":"solid","background_color":"#ffffff","text_color":"#222222","accent_color":"#c6a15b"},
      {"key":"top_product","enabled":true,"label":"Producto Top","icon":"⭐","target_category":"Vestuario","sort_order":3,"appearance":"outline","background_color":"#ffffff","text_color":"#222222","accent_color":"#c6a15b"}
    ]}'::jsonb
  );
  IF v_result->>'success' IS DISTINCT FROM 'true'
     OR (v_result->'campaign'->>'campaign_version')::bigint<>1
     OR (public.get_public_storefront_floating_promotions()->'campaign'->>'enabled')::boolean IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'La campaña flotante no se guardó o no se publicó correctamente.';
  END IF;

  IF has_function_privilege('anon','public.admin_save_storefront_cod_settings(boolean,text[])','EXECUTE')
     OR has_function_privilege('anon','public.admin_save_storefront_product_combo_v2(uuid,text,uuid,uuid,text,text,text,text,text,boolean,timestamptz,timestamptz,text,numeric,numeric,text,text,integer,text)','EXECUTE')
     OR has_function_privilege('anon','public.set_public_storefront_promotion(boolean,text,text,text,text,text,text,text,text,text,text,text,text,text,boolean,integer,integer,timestamptz,timestamptz,text)','EXECUTE')
     OR has_function_privilege('anon','public.admin_save_storefront_floating_promotions(jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'Una RPC administrativa quedó ejecutable por anon.';
  END IF;
  IF NOT has_function_privilege('anon','public.get_public_storefront_coupon_settings()','EXECUTE')
     OR NOT has_function_privilege('authenticated','public.get_public_storefront_coupon_settings()','EXECUTE')
     OR has_function_privilege('service_role','public.get_public_storefront_coupon_settings()','EXECUTE') THEN
    RAISE EXCEPTION 'La RPC pública de cupones no conserva el ACL anon/authenticated esperado.';
  END IF;
  IF NOT EXISTS (
    SELECT 1
      FROM pg_proc AS p
      JOIN pg_namespace AS n ON n.oid=p.pronamespace
      CROSS JOIN LATERAL pg_options_to_table(p.proconfig) AS config
     WHERE n.nspname='public' AND p.proname='get_public_storefront_coupon_settings'
       AND p.pronargs=0 AND p.prorettype='jsonb'::regtype
       AND p.prosecdef AND p.provolatile='s'
       AND config.option_name='search_path'
       AND replace(config.option_value,' ','')='pg_catalog,public,pg_temp'
  ) THEN
    RAISE EXCEPTION 'La RPC pública de cupones debe ser STABLE SECURITY DEFINER con search_path fijo.';
  END IF;
END;
$regression$;
