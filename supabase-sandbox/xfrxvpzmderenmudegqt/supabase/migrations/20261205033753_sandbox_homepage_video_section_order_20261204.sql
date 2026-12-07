-- Sandbox-only additive contract extension for configurable video banners and section ordering.
-- No content is seeded and no existing data, table grants, RPC ACLs, or ownership is changed.
DO $preflight$
DECLARE
  v_type text;
BEGIN
  IF to_regclass('public.store_settings') IS NULL
     OR to_regprocedure('public.admin_save_homepage_config(jsonb)') IS NULL
     OR to_regprocedure('public.get_public_homepage_config()') IS NULL
     OR to_regprocedure('public.is_store_admin()') IS NULL
     OR to_regprocedure('auth.uid()') IS NULL
     OR to_regrole('anon') IS NULL OR to_regrole('authenticated') IS NULL
     OR to_regrole('service_role') IS NULL THEN
    RAISE EXCEPTION 'STOREFRONT_VIDEO_PREFLIGHT_REQUIRED_OBJECT_OR_ROLE_MISSING';
  END IF;

  SELECT pg_catalog.format_type(a.atttypid,a.atttypmod) INTO v_type
  FROM pg_catalog.pg_attribute a
  WHERE a.attrelid='public.store_settings'::regclass AND a.attname='homepage_config'
    AND a.attnum>0 AND NOT a.attisdropped;
  IF v_type IS DISTINCT FROM 'jsonb' THEN
    RAISE EXCEPTION 'STOREFRONT_VIDEO_PREFLIGHT_HOMEPAGE_CONFIG_MUST_BE_JSONB';
  END IF;
  IF NOT (SELECT c.relrowsecurity FROM pg_catalog.pg_class c WHERE c.oid='public.store_settings'::regclass)
     OR has_table_privilege('anon','public.store_settings','SELECT')
     OR has_table_privilege('authenticated','public.store_settings','SELECT')
     OR has_table_privilege('anon','public.store_settings','UPDATE')
     OR has_table_privilege('authenticated','public.store_settings','UPDATE') THEN
    RAISE EXCEPTION 'STOREFRONT_VIDEO_PREFLIGHT_SETTINGS_ACCESS_CONTRACT_MISMATCH';
  END IF;
  IF (SELECT p.prosecdef FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure('public.admin_save_homepage_config(jsonb)')) IS DISTINCT FROM true
     OR NOT COALESCE((SELECT p.proconfig @> ARRAY['search_path=pg_catalog']::text[] FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure('public.admin_save_homepage_config(jsonb)')),false)
     OR has_function_privilege('anon','public.admin_save_homepage_config(jsonb)','EXECUTE')
     OR NOT has_function_privilege('authenticated','public.admin_save_homepage_config(jsonb)','EXECUTE')
     OR has_function_privilege('service_role','public.admin_save_homepage_config(jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'STOREFRONT_VIDEO_PREFLIGHT_ADMIN_RPC_SECURITY_OR_GRANTS_MISMATCH';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.store_settings s
    WHERE s.id=1 AND (
      jsonb_typeof(s.homepage_config->'sections') IS DISTINCT FROM 'array'
      OR jsonb_array_length(s.homepage_config->'sections')<>4
      OR (SELECT count(DISTINCT e.value->>'sort_order') FROM jsonb_array_elements(s.homepage_config->'sections') e(value))<>4
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(s.homepage_config->'sections') e(value)
                 WHERE e.value->>'sort_order' !~ '^(0|1|2|3)$')
    )
  ) THEN
    RAISE EXCEPTION 'STOREFRONT_VIDEO_PREFLIGHT_EXISTING_SECTION_ORDER_INVALID';
  END IF;
END
$preflight$;

CREATE OR REPLACE FUNCTION public.admin_save_homepage_config(p_config jsonb)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_item jsonb;
  v_subitem record;
  v_count bigint;
  v_distinct_count bigint;
  v_changed integer;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_store_admin() THEN
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_ADMIN_REQUIRED' USING ERRCODE='42501';
  END IF;

  IF p_config IS NULL OR jsonb_typeof(p_config)<>'object'
     OR (CASE WHEN jsonb_typeof(p_config)='object'
              THEN (SELECT count(*) FROM jsonb_object_keys(p_config))<>5 ELSE true END)
     OR NOT (p_config ?& ARRAY['version','slide_interval_ms','banners','categories','sections'])
     OR p_config->'version' IS DISTINCT FROM '1'::jsonb
     OR jsonb_typeof(p_config->'slide_interval_ms')<>'number'
     OR (p_config->>'slide_interval_ms') !~ '^(5000|7000|10000)$'
     OR jsonb_typeof(p_config->'banners')<>'array'
     OR jsonb_typeof(p_config->'categories')<>'array'
     OR jsonb_typeof(p_config->'sections')<>'array'
     OR jsonb_array_length(p_config->'banners')>20
     OR jsonb_array_length(p_config->'categories')>100
     OR jsonb_array_length(p_config->'sections')<>4 THEN
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_CONFIG_INVALID_ROOT' USING ERRCODE='22023';
  END IF;

  FOR v_item IN SELECT e.value FROM jsonb_array_elements(p_config->'banners') e(value) LOOP
    IF jsonb_typeof(v_item)<>'object'
       OR (CASE WHEN jsonb_typeof(v_item)='object'
                THEN (SELECT count(*) FROM jsonb_object_keys(v_item)) NOT IN (14,16) ELSE true END)
       OR NOT (v_item ?& ARRAY['id','title','subtitle','image_url','mobile_image_url','alt_text','button_label','link_type','link_product_id','link_category_id','link_section_key','external_url','sort_order','active'])
       OR ((SELECT count(*) FROM jsonb_object_keys(v_item))=16 AND NOT (v_item ?& ARRAY['media_type','video_url']))
       OR ((SELECT count(*) FROM jsonb_object_keys(v_item))=14 AND (v_item ? 'media_type' OR v_item ? 'video_url')) THEN
      RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_BANNER_SHAPE_INVALID' USING ERRCODE='22023';
    END IF;
    IF jsonb_typeof(v_item->'id')<>'string'
       OR (v_item->>'id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       OR jsonb_typeof(v_item->'title')<>'string' OR char_length(v_item->>'title') NOT BETWEEN 1 AND 120
       OR jsonb_typeof(v_item->'subtitle')<>'string' OR char_length(v_item->>'subtitle')>240
       OR jsonb_typeof(v_item->'image_url')<>'string'
       OR char_length(v_item->>'image_url')>2048
       OR (v_item->>'image_url') !~ '^https://[^[:space:]/?#]+([/?#][^[:space:]]*)?$'
       OR position('@' in substring(v_item->>'image_url' from '^https://([^/?#]+)')) > 0
       OR jsonb_typeof(v_item->'mobile_image_url')<>'string'
       OR char_length(v_item->>'mobile_image_url')>2048
       OR (v_item->>'mobile_image_url')<>'' AND (v_item->>'mobile_image_url') !~ '^https://[^[:space:]/?#]+([/?#][^[:space:]]*)?$'
       OR (v_item->>'mobile_image_url')<>'' AND position('@' in substring(v_item->>'mobile_image_url' from '^https://([^/?#]+)')) > 0
       OR jsonb_typeof(COALESCE(v_item->'media_type','"image"'::jsonb))<>'string'
       OR COALESCE(v_item->>'media_type','image') NOT IN ('image','video')
       OR jsonb_typeof(COALESCE(v_item->'video_url','""'::jsonb))<>'string'
       OR char_length(COALESCE(v_item->>'video_url',''))>2048
       OR COALESCE(v_item->>'video_url','')<>'' AND COALESCE(v_item->>'video_url','') !~* '^https://[^[:space:]/@?#]+/[^[:space:]?#]+[.](mp4|webm)$'
       OR COALESCE(v_item->>'media_type','image')='video' AND COALESCE(v_item->>'video_url','')=''
       OR COALESCE(v_item->>'media_type','image')='image' AND COALESCE(v_item->>'video_url','')<>''
       OR jsonb_typeof(v_item->'alt_text')<>'string' OR char_length(v_item->>'alt_text') NOT BETWEEN 1 AND 200
       OR jsonb_typeof(v_item->'button_label')<>'string' OR char_length(v_item->>'button_label')>40
       OR jsonb_typeof(v_item->'link_type')<>'string'
       OR v_item->>'link_type' NOT IN ('none','catalog','product','category','section','url')
       OR jsonb_typeof(v_item->'external_url')<>'string' OR char_length(v_item->>'external_url')>2048
       OR (v_item->>'external_url')<>'' AND (v_item->>'external_url') !~ '^https://[^[:space:]/?#]+([/?#][^[:space:]]*)?$'
       OR (v_item->>'external_url')<>'' AND position('@' in substring(v_item->>'external_url' from '^https://([^/?#]+)')) > 0
       OR jsonb_typeof(v_item->'sort_order')<>'number'
       OR (v_item->>'sort_order') !~ '^(0|[1-9][0-9]{0,5})$'
       OR jsonb_typeof(v_item->'active')<>'boolean' THEN
      RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_BANNER_FIELD_INVALID' USING ERRCODE='22023';
    END IF;
    IF v_item->'link_product_id'<>'null'::jsonb THEN
      IF jsonb_typeof(v_item->'link_product_id')<>'string'
         OR (v_item->>'link_product_id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         OR NOT EXISTS (SELECT 1 FROM public.products p WHERE p.id=(v_item->>'link_product_id')::uuid) THEN
        RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_BANNER_PRODUCT_REFERENCE_INVALID' USING ERRCODE='22023';
      END IF;
    END IF;
    IF v_item->'link_category_id'<>'null'::jsonb THEN
      IF jsonb_typeof(v_item->'link_category_id')<>'string'
         OR (v_item->>'link_category_id') !~ '^(0|[1-9][0-9]{0,18})$'
         OR (v_item->>'link_category_id')::numeric>9223372036854775807
         OR NOT EXISTS (SELECT 1 FROM public.categories c WHERE c.id=(v_item->>'link_category_id')::bigint) THEN
        RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_BANNER_CATEGORY_REFERENCE_INVALID' USING ERRCODE='22023';
      END IF;
    END IF;
    IF v_item->'link_section_key'<>'null'::jsonb
       AND (jsonb_typeof(v_item->'link_section_key')<>'string'
            OR v_item->>'link_section_key' NOT IN ('best_sellers','promotions','favorites','special_offers')) THEN
      RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_BANNER_SECTION_REFERENCE_INVALID' USING ERRCODE='22023';
    END IF;
    IF (v_item->>'link_type'='product' AND v_item->'link_product_id'='null'::jsonb)
       OR (v_item->>'link_type'<>'product' AND v_item->'link_product_id'<>'null'::jsonb)
       OR (v_item->>'link_type'='category' AND v_item->'link_category_id'='null'::jsonb)
       OR (v_item->>'link_type'<>'category' AND v_item->'link_category_id'<>'null'::jsonb)
       OR (v_item->>'link_type'='section' AND v_item->'link_section_key'='null'::jsonb)
       OR (v_item->>'link_type'<>'section' AND v_item->'link_section_key'<>'null'::jsonb)
       OR (v_item->>'link_type'='url' AND v_item->>'external_url'='')
       OR (v_item->>'link_type'<>'url' AND v_item->>'external_url'<>'') THEN
      RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_BANNER_LINK_FIELDS_INCONSISTENT' USING ERRCODE='22023';
    END IF;
  END LOOP;
  SELECT count(*),count(DISTINCT e.value->>'id') INTO v_count,v_distinct_count
  FROM jsonb_array_elements(p_config->'banners') e(value);
  IF v_count<>v_distinct_count THEN
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_BANNER_ID_DUPLICATE' USING ERRCODE='22023';
  END IF;

  FOR v_item IN SELECT e.value FROM jsonb_array_elements(p_config->'categories') e(value) LOOP
    IF jsonb_typeof(v_item)<>'object'
       OR (CASE WHEN jsonb_typeof(v_item)='object'
                THEN (SELECT count(*) FROM jsonb_object_keys(v_item))<>7 ELSE true END)
       OR NOT (v_item ?& ARRAY['category_id','display_name','image_url','alt_text','is_featured','sort_order','active']) THEN
      RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_CATEGORY_SHAPE_INVALID' USING ERRCODE='22023';
    END IF;
    IF jsonb_typeof(v_item->'category_id')<>'string'
       OR (v_item->>'category_id') !~ '^(0|[1-9][0-9]{0,18})$'
       OR (v_item->>'category_id')::numeric>9223372036854775807
       OR jsonb_typeof(v_item->'display_name')<>'string' OR char_length(v_item->>'display_name') NOT BETWEEN 1 AND 80
       OR jsonb_typeof(v_item->'image_url')<>'string'
       OR char_length(v_item->>'image_url')>2048
       OR (v_item->>'image_url') !~ '^https://[^[:space:]/?#]+([/?#][^[:space:]]*)?$'
       OR position('@' in substring(v_item->>'image_url' from '^https://([^/?#]+)')) > 0
       OR jsonb_typeof(v_item->'alt_text')<>'string' OR char_length(v_item->>'alt_text') NOT BETWEEN 1 AND 200
       OR jsonb_typeof(v_item->'is_featured')<>'boolean'
       OR jsonb_typeof(v_item->'active')<>'boolean'
       OR jsonb_typeof(v_item->'sort_order')<>'number'
       OR (v_item->>'sort_order') !~ '^(0|[1-9][0-9]{0,5})$'
       OR NOT EXISTS (SELECT 1 FROM public.categories c WHERE c.id=(v_item->>'category_id')::bigint) THEN
      RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_CATEGORY_FIELD_OR_REFERENCE_INVALID' USING ERRCODE='22023';
    END IF;
  END LOOP;
  IF (SELECT count(*) FROM jsonb_array_elements(p_config->'categories') e(value)) <>
     (SELECT count(DISTINCT e.value->>'category_id') FROM jsonb_array_elements(p_config->'categories') e(value)) THEN
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_CATEGORY_ID_DUPLICATE' USING ERRCODE='22023';
  END IF;
  FOR v_item IN SELECT e.value FROM jsonb_array_elements(p_config->'sections') e(value) LOOP
    IF jsonb_typeof(v_item)<>'object'
       OR (CASE WHEN jsonb_typeof(v_item)='object'
                THEN (SELECT count(*) FROM jsonb_object_keys(v_item))<>8 ELSE true END)
       OR NOT (v_item ?& ARRAY['key','title','active','product_limit','show_view_more','sort_order','layout','product_ids']) THEN
      RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_SECTION_SHAPE_INVALID' USING ERRCODE='22023';
    END IF;
    IF jsonb_typeof(v_item->'key')<>'string'
       OR v_item->>'key' NOT IN ('best_sellers','promotions','favorites','special_offers')
       OR jsonb_typeof(v_item->'title')<>'string' OR char_length(v_item->>'title') NOT BETWEEN 1 AND 80
       OR jsonb_typeof(v_item->'active')<>'boolean'
       OR jsonb_typeof(v_item->'show_view_more')<>'boolean'
       OR jsonb_typeof(v_item->'product_limit')<>'number'
       OR (v_item->>'product_limit') !~ '^(1|[2-9]|1[0-2])$'
       OR jsonb_typeof(v_item->'sort_order')<>'number'
       OR (v_item->>'sort_order') !~ '^(0|1|2|3)$'
       OR jsonb_typeof(v_item->'layout')<>'string'
       OR v_item->>'layout' NOT IN ('rail','grid')
       OR jsonb_typeof(v_item->'product_ids')<>'array' THEN
      RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_SECTION_FIELD_INVALID' USING ERRCODE='22023';
    END IF;
    FOR v_subitem IN SELECT p.value FROM jsonb_array_elements(v_item->'product_ids') p(value) LOOP
      IF jsonb_typeof(v_subitem.value)<>'string'
         OR (v_subitem.value#>>'{}') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         OR NOT EXISTS (SELECT 1 FROM public.products p WHERE p.id=(v_subitem.value#>>'{}')::uuid) THEN
        RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_SECTION_PRODUCT_REFERENCE_INVALID' USING ERRCODE='22023';
      END IF;
    END LOOP;
    IF (SELECT count(*) FROM jsonb_array_elements(v_item->'product_ids') p(value)) <>
       (SELECT count(DISTINCT p.value) FROM jsonb_array_elements(v_item->'product_ids') p(value)) THEN
      RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_SECTION_PRODUCT_ID_DUPLICATE' USING ERRCODE='22023';
    END IF;
  END LOOP;
  SELECT count(*),count(DISTINCT e.value->>'key') INTO v_count,v_distinct_count
  FROM jsonb_array_elements(p_config->'sections') e(value);
  IF v_count<>4 OR v_distinct_count<>4
     OR EXISTS (SELECT 1 FROM (VALUES ('best_sellers'),('promotions'),('favorites'),('special_offers')) k(key)
                WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_config->'sections') e(value)
                                  WHERE e.value->>'key'=k.key)) THEN
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_SECTION_KEYS_MUST_BE_EXACTLY_FOUR_UNIQUE_KNOWN_KEYS' USING ERRCODE='22023';
  END IF;
  IF (SELECT count(DISTINCT e.value->>'sort_order') FROM jsonb_array_elements(p_config->'sections') e(value))<>4 THEN
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_SECTION_SORT_ORDER_MUST_BE_UNIQUE_CONTIGUOUS' USING ERRCODE='22023';
  END IF;

  UPDATE public.store_settings
  SET homepage_config=p_config,updated_at=now(),updated_by=auth.uid()
  WHERE id=1;
  GET DIAGNOSTICS v_changed=ROW_COUNT;
  IF v_changed<>1 THEN
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_SINGLETON_ROW_MISSING' USING ERRCODE='23503';
  END IF;
  RETURN p_config;
END
$function$;

NOTIFY pgrst,'reload schema';
