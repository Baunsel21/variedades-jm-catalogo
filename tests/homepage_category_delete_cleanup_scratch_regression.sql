\set ON_ERROR_STOP on

SET request.jwt.claim.sub='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
DO $assert_delete$
DECLARE
  v_result jsonb;
  v_config jsonb;
BEGIN
  v_result:=public.admin_delete_category('Eliminar');
  IF v_result->>'success'<>'true' THEN
    RAISE EXCEPTION 'TEST FAILED: category deletion did not succeed: %',v_result;
  END IF;
  IF EXISTS(SELECT 1 FROM public.categories WHERE id=101) THEN
    RAISE EXCEPTION 'TEST FAILED: deleted category still exists';
  END IF;
  SELECT homepage_config INTO v_config FROM public.store_settings WHERE id=1;
  IF jsonb_array_length(v_config->'categories')<>1
     OR v_config->'categories'->0->>'category_id'<>'102' THEN
    RAISE EXCEPTION 'TEST FAILED: stale homepage mosaic reference was not removed: %',v_config->'categories';
  END IF;
  IF v_config->'banners'->0->>'link_type'<>'none'
     OR v_config->'banners'->0->'link_category_id'<>'null'::jsonb
     OR v_config->'banners'->0->>'title'<>'Banner a retirar' THEN
    RAISE EXCEPTION 'TEST FAILED: deleted category banner was not safely neutralized: %',v_config->'banners'->0;
  END IF;
  IF v_config->'banners'->1->>'link_type'<>'category'
     OR v_config->'banners'->1->>'link_category_id'<>'102'
     OR v_config->'banners'->1->>'title'<>'Banner a conservar' THEN
    RAISE EXCEPTION 'TEST FAILED: unrelated banner configuration changed: %',v_config->'banners'->1;
  END IF;
  IF v_config->>'slide_interval_ms'<>'5000'
     OR jsonb_array_length(v_config->'sections')<>0 THEN
    RAISE EXCEPTION 'TEST FAILED: unrelated homepage configuration changed';
  END IF;
END
$assert_delete$;

DO $assert_product_guard$
DECLARE
  v_result jsonb;
  v_before jsonb;
  v_after jsonb;
BEGIN
  SELECT homepage_config INTO v_before FROM public.store_settings WHERE id=1;
  v_result:=public.admin_delete_category('Conservar');
  SELECT homepage_config INTO v_after FROM public.store_settings WHERE id=1;
  IF v_result->>'success'<>'false' OR NOT EXISTS(SELECT 1 FROM public.categories WHERE id=102) THEN
    RAISE EXCEPTION 'TEST FAILED: product-bearing category was deleted';
  END IF;
  IF v_after IS DISTINCT FROM v_before THEN
    RAISE EXCEPTION 'TEST FAILED: refused deletion changed homepage configuration';
  END IF;
END
$assert_product_guard$;

SELECT 'PASS homepage_category_delete_cleanup_scratch_regression' AS result;
