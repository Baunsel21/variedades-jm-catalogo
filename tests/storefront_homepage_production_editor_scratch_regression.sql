\set ON_ERROR_STOP on

CREATE TEMP TABLE homepage_config_before ON COMMIT PRESERVE ROWS AS
SELECT homepage_config, updated_at
FROM public.store_settings
WHERE id=1;

DO $rpc_acl$
DECLARE
  v_fn regprocedure;
  v_functions regprocedure[] := ARRAY[
    'public.admin_get_homepage_config_v2()'::regprocedure,
    'public.admin_get_homepage_config()'::regprocedure,
    'public.admin_save_homepage_config(jsonb)'::regprocedure,
    'public.admin_get_homepage_category_options()'::regprocedure
  ];
BEGIN
  FOREACH v_fn IN ARRAY v_functions LOOP
    IF (SELECT p.prosecdef FROM pg_catalog.pg_proc p WHERE p.oid=v_fn::oid) IS DISTINCT FROM true
       OR NOT (SELECT p.proconfig @> ARRAY['search_path=pg_catalog']::text[]
               FROM pg_catalog.pg_proc p WHERE p.oid=v_fn::oid) THEN
      RAISE EXCEPTION 'FAIL: % must remain SECURITY DEFINER with locked search_path',v_fn;
    END IF;
    IF has_function_privilege('anon',v_fn,'EXECUTE')
       OR has_function_privilege('service_role',v_fn,'EXECUTE') THEN
      RAISE EXCEPTION 'FAIL: anon/service_role can execute protected RPC %',v_fn;
    END IF;
  END LOOP;
  IF NOT has_function_privilege('authenticated','public.admin_get_homepage_config_v2()','EXECUTE')
     OR NOT has_function_privilege('authenticated','public.admin_get_homepage_config()','EXECUTE')
     OR NOT has_function_privilege('authenticated','public.admin_save_homepage_config(jsonb)','EXECUTE')
     OR NOT has_function_privilege('authenticated','public.admin_get_homepage_category_options()','EXECUTE')
     OR NOT has_function_privilege('anon','public.get_public_homepage_config()','EXECUTE')
     OR has_table_privilege('anon','public.store_settings','SELECT')
     OR has_table_privilege('authenticated','public.store_settings','SELECT')
     OR has_table_privilege('authenticated','public.store_settings','UPDATE') THEN
    RAISE EXCEPTION 'FAIL: homepage RPC or direct-table ACL does not match least privilege';
  END IF;
  IF NOT (SELECT c.relrowsecurity FROM pg_catalog.pg_class c WHERE c.oid='public.store_settings'::regclass)
     OR NOT (SELECT c.relrowsecurity FROM pg_catalog.pg_class c WHERE c.oid='storage.objects'::regclass) THEN
    RAISE EXCEPTION 'FAIL: RLS was disabled for settings or storage';
  END IF;
END
$rpc_acl$;

BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
DO $save_and_reject$
DECLARE
  v_base jsonb;
  v_config jsonb;
  v_sections jsonb;
  v_saved jsonb;
  v_readback jsonb;
  v_public jsonb;
  v_invalid_product jsonb;
  v_invalid_category jsonb;
  v_product_rejected boolean := false;
  v_category_rejected boolean := false;
  v_nonadmin_denied boolean := false;
BEGIN
  SELECT public.admin_get_homepage_config_v2() INTO v_base LIMIT 1;
  IF jsonb_typeof(v_base) IS DISTINCT FROM 'object'
     OR jsonb_typeof(v_base->'sections') IS DISTINCT FROM 'array'
     OR jsonb_array_length(v_base->'sections')<>4 THEN
    RAISE EXCEPTION 'FAIL: Production homepage baseline does not contain its four commercial sections';
  END IF;

  SELECT jsonb_agg(
    e.value || jsonb_build_object(
      'title',CASE e.value->>'key'
        WHEN 'best_sellers' THEN 'Scratch Nuestra selección'
        WHEN 'promotions' THEN 'Scratch Promociones'
        WHEN 'discounts' THEN 'Scratch Descuentos'
        WHEN 'special_offers' THEN 'Scratch Ofertas especiales'
      END,
      'active',e.value->>'key'<>'special_offers',
      'show_view_more',e.value->>'key'='best_sellers',
      'sort_order',CASE e.value->>'key'
        WHEN 'best_sellers' THEN 0 WHEN 'promotions' THEN 1
        WHEN 'discounts' THEN 2 WHEN 'special_offers' THEN 3
      END,
      'layout',CASE e.value->>'key' WHEN 'promotions' THEN 'grid' ELSE 'rail' END,
      'product_ids',CASE e.value->>'key'
        WHEN 'best_sellers' THEN jsonb_build_array('11111111-1111-4111-8111-111111111111')
        WHEN 'promotions' THEN jsonb_build_array('11111111-1111-4111-8111-111111111111')
        WHEN 'discounts' THEN jsonb_build_array('22222222-2222-4222-8222-222222222222')
        WHEN 'special_offers' THEN jsonb_build_array('22222222-2222-4222-8222-222222222222')
      END,
      'compare_prices',CASE e.value->>'key'
        WHEN 'promotions' THEN jsonb_build_object('11111111-1111-4111-8111-111111111111',70000)
        WHEN 'discounts' THEN jsonb_build_object('22222222-2222-4222-8222-222222222222',100000)
        ELSE '{}'::jsonb
      END,
      'empty_message',CASE e.value->>'key'
        WHEN 'discounts' THEN 'Descuentos temporales del scratch.'
        ELSE 'Estado vacío sintético.'
      END
    )
    ORDER BY CASE e.value->>'key'
      WHEN 'best_sellers' THEN 0 WHEN 'promotions' THEN 1
      WHEN 'discounts' THEN 2 WHEN 'special_offers' THEN 3
    END
  ) INTO v_sections
  FROM jsonb_array_elements(v_base->'sections') AS e(value);

  IF jsonb_array_length(v_sections)<>4 THEN
    RAISE EXCEPTION 'FAIL: no se pudo preparar el conjunto exacto de cuatro secciones';
  END IF;
  v_config := jsonb_set(v_base,'{sections}',v_sections,false);
  v_config := jsonb_set(v_config,'{slide_interval_ms}','10000'::jsonb,false);
  v_config := jsonb_set(v_config,'{banners}',jsonb_build_array(jsonb_build_object(
    'id','cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    'title','Banner sintético temporal',
    'subtitle','Prueba reversible del editor de portada.',
    'image_url','https://example.test/homepage-scratch.webp',
    'mobile_image_url','',
    'alt_text','Banner sintético de prueba',
    'button_label','Ver descuentos',
    'link_type','section',
    'link_product_id',NULL,
    'link_category_id',NULL,
    'link_section_key','discounts',
    'external_url','',
    'sort_order',0,
    'active',true,
    'media_type','image',
    'video_url',''
  )),false);
  v_config := jsonb_set(v_config,'{categories}',jsonb_build_array(jsonb_build_object(
    'category_id','900001',
    'display_name','Scratch Nuestra colección',
    'image_url','https://example.test/collection-scratch.webp',
    'alt_text','Colección sintética de prueba',
    'is_featured',true,
    'sort_order',0,
    'active',true
  )),false);
  v_config := jsonb_set(v_config,'{presentation}',jsonb_build_object(
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc',jsonb_build_object(
      'desktop',jsonb_build_object('aspect_ratio','landscape','object_fit','cover','object_position','50% 50%'),
      'mobile',jsonb_build_object('aspect_ratio','portrait','object_fit','cover','object_position','50% 50%')
    )
  ),true);
  v_config := jsonb_set(v_config,'{labels}',jsonb_build_object(
    'collections_title','Scratch colecciones',
    'view_more_label','Ver scratch',
    'product_image_placeholder','Sin imagen'
  ),false);
  v_config := jsonb_set(v_config,'{ticker}',jsonb_build_object(
    'enabled',true,'messages',jsonb_build_array('Mensaje sintético temporal')
  ),false);

  SELECT public.admin_save_homepage_config(v_config) INTO v_saved LIMIT 1;
  IF v_saved IS DISTINCT FROM v_config THEN
    RAISE EXCEPTION 'FAIL: Production save RPC no devolvió el payload completo enviado';
  END IF;
  SELECT public.admin_get_homepage_config_v2() INTO v_readback LIMIT 1;
  IF v_readback IS DISTINCT FROM v_config THEN
    RAISE EXCEPTION 'FAIL: Production v2 getter no releyó los textos/orden/visibilidad/configuración guardados';
  END IF;
  IF public.admin_get_homepage_config() IS DISTINCT FROM (v_config-'ticker') THEN
    RAISE EXCEPTION 'FAIL: getter compatible alteró datos fuera del campo ticker';
  END IF;

  SELECT public.get_public_homepage_config() INTO v_public LIMIT 1;
  IF jsonb_array_length(v_public->'categories')<>1
     OR jsonb_array_length(v_public->'banners')<>1
     OR jsonb_array_length(v_public->'sections')<>3
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_public->'sections') x(value) WHERE x.value->>'key'='special_offers')
     OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_public->'sections') x(value) WHERE x.value->>'key'='discounts') THEN
    RAISE EXCEPTION 'FAIL: el getter público no respetó Nuestra colección, Descuentos y visibilidad';
  END IF;

  v_invalid_product := jsonb_set(v_config,'{sections,3,product_ids}',
    '["ffffffff-ffff-4fff-8fff-ffffffffffff"]'::jsonb,false);
  BEGIN
    PERFORM public.admin_save_homepage_config(v_invalid_product);
  EXCEPTION WHEN SQLSTATE '22023' THEN
    v_product_rejected := SQLERRM='STOREFRONT_HOMEPAGE_SECTION_PRODUCT_REFERENCE_INVALID';
  END;
  IF NOT v_product_rejected THEN
    RAISE EXCEPTION 'FAIL: referencia huérfana de sección inactiva no fue rechazada con el código esperado';
  END IF;

  v_invalid_category := jsonb_set(v_config,'{categories,0,category_id}',to_jsonb('999999'::text),false);
  BEGIN
    PERFORM public.admin_save_homepage_config(v_invalid_category);
  EXCEPTION WHEN SQLSTATE '22023' THEN
    v_category_rejected := SQLERRM='STOREFRONT_HOMEPAGE_CATEGORY_FIELD_OR_REFERENCE_INVALID';
  END;
  IF NOT v_category_rejected THEN
    RAISE EXCEPTION 'FAIL: categoría inexistente no fue rechazada con el código esperado';
  END IF;

  SELECT public.admin_get_homepage_config_v2() INTO v_readback LIMIT 1;
  IF v_readback IS DISTINCT FROM v_config THEN
    RAISE EXCEPTION 'FAIL: una validación fallida sobrescribió el borrador válido';
  END IF;

  PERFORM set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',true);
  BEGIN
    PERFORM public.admin_save_homepage_config(v_config);
  EXCEPTION WHEN SQLSTATE '42501' THEN
    v_nonadmin_denied := SQLERRM='STOREFRONT_HOMEPAGE_ADMIN_REQUIRED';
  END;
  IF NOT v_nonadmin_denied THEN
    RAISE EXCEPTION 'FAIL: identidad no administradora pudo guardar la portada';
  END IF;

  RAISE NOTICE 'PASS: RPC Production protegidas; Nuestra colección, Promociones, Descuentos, Ofertas especiales y Nuestra selección; referencias sintéticas válidas/inválidas; textos, orden, formato, visibilidad, relectura y no sobrescritura tras rechazo.';
END
$save_and_reject$;
ROLLBACK;

DO $rollback_check$
DECLARE
  v_before jsonb;
  v_current jsonb;
  v_before_updated timestamptz;
  v_current_updated timestamptz;
BEGIN
  SELECT homepage_config,updated_at INTO v_before,v_before_updated
    FROM pg_temp.homepage_config_before LIMIT 1;
  SELECT homepage_config,updated_at INTO v_current,v_current_updated
    FROM public.store_settings WHERE id=1 LIMIT 1;
  IF v_current IS DISTINCT FROM v_before OR v_current_updated IS DISTINCT FROM v_before_updated THEN
    RAISE EXCEPTION 'FAIL: scratch test did not roll back homepage configuration or updated_at';
  END IF;
  RAISE NOTICE 'PASS: configuración y updated_at quedaron idénticos después de ROLLBACK.';
END
$rollback_check$;
