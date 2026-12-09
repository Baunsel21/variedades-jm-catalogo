-- Sandbox-only migration for configurable public storefront home-page content.
-- All compatibility checks run before the first schema change. This file does not
-- create duplicate settings tables or grant direct settings-table access.

DO $preflight$
DECLARE
  v_required record;
  v_actual_type text;
  v_config jsonb;
  v_item jsonb;
  v_subitem jsonb;
  v_policy_expr_expected constant text :=
    'bucket_id=''sirevya-sandbox-admin''::textandname~''^homepage/''::text||uid::text||''/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.]webp$''::textandmetadata->>''mimetype''::text=''image/webp''::textandis_store_admin';
  v_count bigint;
  v_distinct_count bigint;
  v_unique boolean;
BEGIN
  IF to_regclass('public.store_settings') IS NULL
     OR to_regclass('public.categories') IS NULL
     OR to_regclass('public.products') IS NULL
     OR to_regclass('storage.buckets') IS NULL
     OR to_regclass('storage.objects') IS NULL
     OR to_regprocedure('public.is_store_admin()') IS NULL
     OR to_regprocedure('auth.uid()') IS NULL
     OR to_regprocedure('storage.foldername(text)') IS NULL
     OR to_regrole('anon') IS NULL
     OR to_regrole('authenticated') IS NULL
     OR to_regrole('service_role') IS NULL THEN
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_PREFLIGHT_REQUIRED_RELATION_FUNCTION_OR_ROLE_MISSING';
  END IF;

  SELECT pg_catalog.format_type(a.atttypid, a.atttypmod), a.attnotnull
    INTO v_actual_type, v_unique
  FROM pg_catalog.pg_attribute a
  WHERE a.attrelid = 'public.store_settings'::regclass
    AND a.attname = 'id' AND a.attnum > 0 AND NOT a.attisdropped;
  IF v_actual_type IS DISTINCT FROM 'smallint' OR v_unique IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_PREFLIGHT_STORE_SETTINGS_ID_MUST_BE_NOT_NULL_SMALLINT';
  END IF;
  SELECT EXISTS (
    SELECT 1 FROM pg_catalog.pg_index i
    WHERE i.indrelid = 'public.store_settings'::regclass
      AND i.indisunique AND i.indisvalid AND i.indpred IS NULL
      AND i.indnkeyatts = 1
      AND (SELECT array_agg(a.attname::text ORDER BY k.ordinality)
           FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum, ordinality)
           JOIN pg_catalog.pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
           WHERE k.ordinality <= i.indnkeyatts) = ARRAY['id']::text[]
  ) INTO v_unique;
  IF NOT v_unique THEN
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_PREFLIGHT_STORE_SETTINGS_ID_UNIQUE_REQUIRED';
  END IF;

  FOR v_required IN
    SELECT * FROM (VALUES
      ('public.store_settings','admin_user_id','uuid'),
      ('public.store_settings','updated_at','timestamp with time zone'),
      ('public.store_settings','updated_by','uuid'),
      ('public.store_settings','storefront_coupons_enabled','boolean'),
      ('public.categories','id','bigint'),
      ('public.categories','name','text'),
      ('public.products','id','uuid'),
      ('storage.buckets','id','text'),
      ('storage.buckets','public','boolean'),
      ('storage.objects','bucket_id','text'),
      ('storage.objects','name','text'),
      ('storage.objects','metadata','jsonb')
    ) AS expected(relation_name,column_name,expected_type)
  LOOP
    SELECT pg_catalog.format_type(a.atttypid,a.atttypmod) INTO v_actual_type
    FROM pg_catalog.pg_attribute a
    WHERE a.attrelid=to_regclass(v_required.relation_name)
      AND a.attname=v_required.column_name AND a.attnum>0 AND NOT a.attisdropped;
    IF v_actual_type IS DISTINCT FROM v_required.expected_type THEN
      RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_PREFLIGHT_COLUMN_TYPE_MISMATCH: %.% expected %, found %',
        v_required.relation_name,v_required.column_name,v_required.expected_type,v_actual_type;
    END IF;
  END LOOP;

  IF (SELECT p.prorettype FROM pg_catalog.pg_proc p
      WHERE p.oid=to_regprocedure('public.is_store_admin()')) IS DISTINCT FROM 'boolean'::regtype
     OR (SELECT p.prosecdef FROM pg_catalog.pg_proc p
         WHERE p.oid=to_regprocedure('public.is_store_admin()')) IS DISTINCT FROM true
     OR (SELECT p.prorettype FROM pg_catalog.pg_proc p
         WHERE p.oid=to_regprocedure('auth.uid()')) IS DISTINCT FROM 'uuid'::regtype THEN
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_PREFLIGHT_ADMIN_GUARD_OR_AUTH_UID_SIGNATURE_MISMATCH';
  END IF;

  IF NOT (SELECT c.relrowsecurity FROM pg_catalog.pg_class c WHERE c.oid='public.store_settings'::regclass)
     OR NOT (SELECT c.relrowsecurity FROM pg_catalog.pg_class c WHERE c.oid='storage.objects'::regclass) THEN
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_PREFLIGHT_RLS_MUST_BE_ENABLED';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_policy p WHERE p.polrelid='public.store_settings'::regclass) THEN
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_PREFLIGHT_UNEXPECTED_STORE_SETTINGS_POLICY';
  END IF;
  IF has_table_privilege('anon','public.store_settings','SELECT')
     OR has_table_privilege('authenticated','public.store_settings','SELECT')
     OR has_table_privilege('anon','public.store_settings','UPDATE')
     OR has_table_privilege('authenticated','public.store_settings','UPDATE') THEN
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_PREFLIGHT_DIRECT_SETTINGS_READ_OR_UPDATE_GRANT_PRESENT';
  END IF;
  IF NOT has_table_privilege('authenticated','storage.objects','INSERT') THEN
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_PREFLIGHT_AUTHENTICATED_STORAGE_INSERT_GRANT_REQUIRED';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.buckets b WHERE b.id='sirevya-sandbox-admin' AND b.public IS TRUE) THEN
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_PREFLIGHT_PUBLIC_SANDBOX_BUCKET_REQUIRED';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.store_settings s WHERE s.id=1)
     OR EXISTS (SELECT 1 FROM public.store_settings s WHERE s.id<>1) THEN
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_PREFLIGHT_SINGLETON_SETTINGS_ROW_ID_1_REQUIRED';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    WHERE a.attrelid='public.store_settings'::regclass AND a.attname='homepage_config'
      AND a.attnum>0 AND NOT a.attisdropped
  ) THEN
    SELECT pg_catalog.format_type(a.atttypid,a.atttypmod) INTO v_actual_type
    FROM pg_catalog.pg_attribute a
    WHERE a.attrelid='public.store_settings'::regclass AND a.attname='homepage_config'
      AND a.attnum>0 AND NOT a.attisdropped;
    IF v_actual_type IS DISTINCT FROM 'jsonb' THEN
      RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_PREFLIGHT_EXISTING_CONFIG_MUST_BE_JSONB';
    END IF;

    EXECUTE 'SELECT homepage_config FROM public.store_settings WHERE id=1' INTO v_config;
    IF v_config IS NULL OR jsonb_typeof(v_config)<>'object'
       OR (CASE WHEN jsonb_typeof(v_config)='object'
                THEN (SELECT count(*) FROM jsonb_object_keys(v_config))<>5 ELSE true END)
       OR NOT (v_config ?& ARRAY['version','slide_interval_ms','banners','categories','sections'])
       OR v_config->'version' IS DISTINCT FROM '1'::jsonb
       OR jsonb_typeof(v_config->'slide_interval_ms')<>'number'
       OR (v_config->>'slide_interval_ms') !~ '^(5000|7000|10000)$'
       OR jsonb_typeof(v_config->'banners')<>'array'
       OR jsonb_typeof(v_config->'categories')<>'array'
       OR jsonb_typeof(v_config->'sections')<>'array'
       OR jsonb_array_length(v_config->'banners')>20
       OR jsonb_array_length(v_config->'categories')>100
       OR jsonb_array_length(v_config->'sections')<>4 THEN
      RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_PREFLIGHT_INVALID_EXISTING_CONFIG_ROOT';
    END IF;

    SELECT count(*),count(DISTINCT e.value->>'key') INTO v_count,v_distinct_count
    FROM jsonb_array_elements(v_config->'sections') AS e(value);
    IF v_count<>4 OR v_distinct_count<>4
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_config->'sections') e(value)
                  WHERE jsonb_typeof(e.value)<>'object'
                     OR (CASE WHEN jsonb_typeof(e.value)='object'
                              THEN (SELECT count(*) FROM jsonb_object_keys(e.value))<>8 ELSE true END)
                     OR NOT (e.value ?& ARRAY['key','title','active','product_limit','show_view_more','sort_order','layout','product_ids'])
                     OR e.value->>'key' NOT IN ('best_sellers','promotions','favorites','special_offers')
                     OR jsonb_typeof(e.value->'title')<>'string' OR char_length(e.value->>'title')>80
                     OR jsonb_typeof(e.value->'active')<>'boolean'
                     OR jsonb_typeof(e.value->'show_view_more')<>'boolean'
                     OR jsonb_typeof(e.value->'product_limit')<>'number'
                     OR (e.value->>'product_limit') !~ '^(1|[2-9]|1[0-2])$'
                     OR jsonb_typeof(e.value->'sort_order')<>'number'
                     OR (e.value->>'sort_order') !~ '^(0|[1-9][0-9]?)$'
                     OR jsonb_typeof(e.value->'layout')<>'string'
                     OR e.value->>'layout' NOT IN ('rail','grid')
                     OR jsonb_typeof(e.value->'product_ids')<>'array') THEN
      RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_PREFLIGHT_INVALID_EXISTING_CONFIG_SECTIONS';
    END IF;
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(v_config->'sections') s(value)
      CROSS JOIN LATERAL jsonb_array_elements(s.value->'product_ids') p(value)
      WHERE jsonb_typeof(p.value)<>'string'
         OR (p.value#>>'{}') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         OR NOT EXISTS (SELECT 1 FROM public.products x WHERE x.id=(p.value#>>'{}')::uuid)
    ) OR EXISTS (
      SELECT 1 FROM jsonb_array_elements(v_config->'sections') s(value)
      CROSS JOIN LATERAL jsonb_array_elements(s.value->'product_ids') p(value)
      GROUP BY s.value->>'key',p.value HAVING count(*)>1
    ) THEN
      RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_PREFLIGHT_INVALID_OR_DUPLICATE_EXISTING_PRODUCT_REFERENCE';
    END IF;

    SELECT count(*),count(DISTINCT e.value->>'category_id') INTO v_count,v_distinct_count
    FROM jsonb_array_elements(v_config->'categories') AS e(value);
    IF v_count<>v_distinct_count THEN
      RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_PREFLIGHT_DUPLICATE_EXISTING_CATEGORY_REFERENCE';
    END IF;
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(v_config->'categories') e(value)
      WHERE jsonb_typeof(e.value)<>'object'
         OR (CASE WHEN jsonb_typeof(e.value)='object'
                  THEN (SELECT count(*) FROM jsonb_object_keys(e.value))<>7 ELSE true END)
         OR NOT (e.value ?& ARRAY['category_id','display_name','image_url','alt_text','is_featured','sort_order','active'])
         OR jsonb_typeof(e.value->'category_id')<>'string'
         OR (e.value->>'category_id') !~ '^(0|[1-9][0-9]{0,18})$'
         OR (e.value->>'category_id')::numeric>9223372036854775807
         OR jsonb_typeof(e.value->'display_name')<>'string' OR char_length(e.value->>'display_name') NOT BETWEEN 1 AND 80
         OR jsonb_typeof(e.value->'image_url')<>'string'
         OR char_length(e.value->>'image_url')>2048
         OR (e.value->>'image_url') !~ '^https://[^[:space:]/?#]+([/?#][^[:space:]]*)?$'
         OR position('@' in substring(e.value->>'image_url' from '^https://([^/?#]+)')) > 0
         OR jsonb_typeof(e.value->'alt_text')<>'string' OR char_length(e.value->>'alt_text') NOT BETWEEN 1 AND 200
         OR jsonb_typeof(e.value->'is_featured')<>'boolean'
         OR jsonb_typeof(e.value->'active')<>'boolean'
         OR jsonb_typeof(e.value->'sort_order')<>'number'
         OR (e.value->>'sort_order') !~ '^(0|[1-9][0-9]{0,5})$'
         OR NOT EXISTS (SELECT 1 FROM public.categories c WHERE c.id=(e.value->>'category_id')::bigint)
    ) THEN
      RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_PREFLIGHT_INVALID_EXISTING_CATEGORY';
    END IF;

    SELECT count(*),count(DISTINCT e.value->>'id') INTO v_count,v_distinct_count
    FROM jsonb_array_elements(v_config->'banners') AS e(value);
    IF v_count<>v_distinct_count THEN
      RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_PREFLIGHT_DUPLICATE_EXISTING_BANNER_ID';
    END IF;
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(v_config->'banners') e(value)
      WHERE jsonb_typeof(e.value)<>'object'
         OR (CASE WHEN jsonb_typeof(e.value)='object'
                  THEN (SELECT count(*) FROM jsonb_object_keys(e.value))<>14 ELSE true END)
         OR NOT (e.value ?& ARRAY['id','title','subtitle','image_url','mobile_image_url','alt_text','button_label','link_type','link_product_id','link_category_id','link_section_key','external_url','sort_order','active'])
         OR jsonb_typeof(e.value->'id')<>'string'
         OR (e.value->>'id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         OR jsonb_typeof(e.value->'title')<>'string' OR char_length(e.value->>'title') NOT BETWEEN 1 AND 120
         OR jsonb_typeof(e.value->'subtitle')<>'string' OR char_length(e.value->>'subtitle')>240
         OR jsonb_typeof(e.value->'image_url')<>'string'
         OR char_length(e.value->>'image_url')>2048
         OR (e.value->>'image_url') !~ '^https://[^[:space:]/?#]+([/?#][^[:space:]]*)?$'
         OR position('@' in substring(e.value->>'image_url' from '^https://([^/?#]+)')) > 0
         OR jsonb_typeof(e.value->'mobile_image_url')<>'string'
         OR char_length(e.value->>'mobile_image_url')>2048
         OR (e.value->>'mobile_image_url')<>'' AND (e.value->>'mobile_image_url') !~ '^https://[^[:space:]/?#]+([/?#][^[:space:]]*)?$'
         OR (e.value->>'mobile_image_url')<>'' AND position('@' in substring(e.value->>'mobile_image_url' from '^https://([^/?#]+)')) > 0
         OR jsonb_typeof(e.value->'alt_text')<>'string' OR char_length(e.value->>'alt_text') NOT BETWEEN 1 AND 200
         OR jsonb_typeof(e.value->'button_label')<>'string' OR char_length(e.value->>'button_label')>40
         OR jsonb_typeof(e.value->'link_type')<>'string'
         OR e.value->>'link_type' NOT IN ('none','catalog','product','category','section','url')
         OR jsonb_typeof(e.value->'external_url')<>'string' OR char_length(e.value->>'external_url')>2048
         OR (e.value->>'external_url')<>'' AND (e.value->>'external_url') !~ '^https://[^[:space:]/?#]+([/?#][^[:space:]]*)?$'
         OR (e.value->>'external_url')<>'' AND position('@' in substring(e.value->>'external_url' from '^https://([^/?#]+)')) > 0
         OR jsonb_typeof(e.value->'sort_order')<>'number'
         OR (e.value->>'sort_order') !~ '^(0|[1-9][0-9]{0,5})$'
         OR jsonb_typeof(e.value->'active')<>'boolean'
         OR (e.value->>'link_product_id') IS NOT NULL AND (
              jsonb_typeof(e.value->'link_product_id')<>'string'
              OR (e.value->>'link_product_id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              OR NOT EXISTS (SELECT 1 FROM public.products p WHERE p.id=(e.value->>'link_product_id')::uuid))
         OR (e.value->>'link_category_id') IS NOT NULL AND (
              jsonb_typeof(e.value->'link_category_id')<>'string'
              OR (e.value->>'link_category_id') !~ '^(0|[1-9][0-9]{0,18})$'
              OR (e.value->>'link_category_id')::numeric>9223372036854775807
              OR NOT EXISTS (SELECT 1 FROM public.categories c WHERE c.id=(e.value->>'link_category_id')::bigint))
         OR (e.value->>'link_section_key') IS NOT NULL AND (
              jsonb_typeof(e.value->'link_section_key')<>'string'
              OR e.value->>'link_section_key' NOT IN ('best_sellers','promotions','favorites','special_offers'))
         OR (e.value->>'link_type'='product' AND e.value->'link_product_id'='null'::jsonb)
         OR (e.value->>'link_type'<>'product' AND e.value->'link_product_id'<>'null'::jsonb)
         OR (e.value->>'link_type'='category' AND e.value->'link_category_id'='null'::jsonb)
         OR (e.value->>'link_type'<>'category' AND e.value->'link_category_id'<>'null'::jsonb)
         OR (e.value->>'link_type'='section' AND e.value->'link_section_key'='null'::jsonb)
         OR (e.value->>'link_type'<>'section' AND e.value->'link_section_key'<>'null'::jsonb)
         OR (e.value->>'link_type'='url' AND e.value->>'external_url'='')
         OR (e.value->>'link_type'<>'url' AND e.value->>'external_url'<>'')
    ) THEN
      RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_PREFLIGHT_INVALID_EXISTING_BANNER';
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy p
    WHERE p.polrelid='storage.objects'::regclass AND p.polname='homepage_admin_webp_insert'
      AND NOT (
        p.polcmd='a' AND p.polpermissive IS TRUE AND p.polqual IS NULL
        AND p.polroles=ARRAY[(SELECT r.oid FROM pg_catalog.pg_roles r WHERE r.rolname='authenticated')]::oid[]
        AND replace(replace(regexp_replace(lower(pg_catalog.pg_get_expr(p.polwithcheck,p.polrelid)),'[[:space:]()]','','g'),'public.',''),'auth.','')=v_policy_expr_expected
        AND EXISTS (SELECT 1 FROM pg_catalog.pg_depend d
                    WHERE d.classid='pg_catalog.pg_policy'::regclass AND d.objid=p.oid
                      AND d.refclassid='pg_catalog.pg_proc'::regclass
                      AND d.refobjid=to_regprocedure('auth.uid()'))
        AND EXISTS (SELECT 1 FROM pg_catalog.pg_depend d
                    WHERE d.classid='pg_catalog.pg_policy'::regclass AND d.objid=p.oid
                      AND d.refclassid='pg_catalog.pg_proc'::regclass
                      AND d.refobjid=to_regprocedure('public.is_store_admin()'))
      )
  ) THEN
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_PREFLIGHT_SAME_NAME_STORAGE_POLICY_MISMATCH';
  END IF;
END
$preflight$;

ALTER TABLE public.store_settings
  ADD COLUMN IF NOT EXISTS homepage_config jsonb NOT NULL DEFAULT
  '{"version":1,"slide_interval_ms":7000,"banners":[],"categories":[],"sections":[{"key":"best_sellers","title":"Más vendidos","active":false,"product_limit":8,"show_view_more":true,"sort_order":0,"layout":"rail","product_ids":[]},{"key":"promotions","title":"Promociones","active":false,"product_limit":8,"show_view_more":true,"sort_order":1,"layout":"rail","product_ids":[]},{"key":"favorites","title":"Favoritos","active":false,"product_limit":8,"show_view_more":true,"sort_order":2,"layout":"rail","product_ids":[]},{"key":"special_offers","title":"Ofertas especiales","active":false,"product_limit":8,"show_view_more":true,"sort_order":3,"layout":"rail","product_ids":[]}]}'::jsonb;
ALTER TABLE public.store_settings
  ALTER COLUMN homepage_config SET DEFAULT
  '{"version":1,"slide_interval_ms":7000,"banners":[],"categories":[],"sections":[{"key":"best_sellers","title":"Más vendidos","active":false,"product_limit":8,"show_view_more":true,"sort_order":0,"layout":"rail","product_ids":[]},{"key":"promotions","title":"Promociones","active":false,"product_limit":8,"show_view_more":true,"sort_order":1,"layout":"rail","product_ids":[]},{"key":"favorites","title":"Favoritos","active":false,"product_limit":8,"show_view_more":true,"sort_order":2,"layout":"rail","product_ids":[]},{"key":"special_offers","title":"Ofertas especiales","active":false,"product_limit":8,"show_view_more":true,"sort_order":3,"layout":"rail","product_ids":[]}]} '::jsonb;
ALTER TABLE public.store_settings ALTER COLUMN homepage_config SET NOT NULL;

CREATE OR REPLACE FUNCTION public.get_public_homepage_config()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_config jsonb;
BEGIN
  SELECT s.homepage_config INTO v_config
  FROM public.store_settings s WHERE s.id=1;
  IF v_config IS NULL THEN
    RETURN NULL;
  END IF;
  RETURN jsonb_build_object(
    'version',v_config->'version',
    'slide_interval_ms',v_config->'slide_interval_ms',
    'banners',COALESCE((SELECT jsonb_agg(
                          e.value || CASE WHEN c.name IS NULL THEN '{}'::jsonb
                                          ELSE jsonb_build_object('link_category_name',c.name) END
                          ORDER BY (e.value->>'sort_order')::integer,e.value->>'id')
                        FROM jsonb_array_elements(v_config->'banners') e(value)
                        LEFT JOIN public.categories c ON c.id=(e.value->>'link_category_id')::bigint
                        WHERE e.value->'active'='true'::jsonb),'[]'::jsonb),
    'categories',COALESCE((SELECT jsonb_agg(
                             e.value || jsonb_build_object('category_name',c.name)
                             ORDER BY (e.value->>'sort_order')::integer,e.value->>'category_id')
                           FROM jsonb_array_elements(v_config->'categories') e(value)
                           JOIN public.categories c ON c.id=(e.value->>'category_id')::bigint
                           WHERE e.value->'active'='true'::jsonb),'[]'::jsonb),
    'sections',COALESCE((SELECT jsonb_agg(e.value ORDER BY (e.value->>'sort_order')::integer,e.value->>'key')
                         FROM jsonb_array_elements(v_config->'sections') e(value)
                         WHERE e.value->'active'='true'::jsonb),'[]'::jsonb)
  );
END
$function$;

CREATE OR REPLACE FUNCTION public.admin_get_homepage_config()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_config jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_store_admin() THEN
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_ADMIN_REQUIRED' USING ERRCODE='42501';
  END IF;
  SELECT s.homepage_config INTO v_config
  FROM public.store_settings s WHERE s.id=1;
  RETURN v_config;
END
$function$;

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
                THEN (SELECT count(*) FROM jsonb_object_keys(v_item))<>14 ELSE true END)
       OR NOT (v_item ?& ARRAY['id','title','subtitle','image_url','mobile_image_url','alt_text','button_label','link_type','link_product_id','link_category_id','link_section_key','external_url','sort_order','active']) THEN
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
       OR (v_item->>'sort_order') !~ '^(0|[1-9][0-9]?)$'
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

REVOKE ALL ON FUNCTION public.get_public_homepage_config() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.admin_get_homepage_config() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.admin_save_homepage_config(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_public_homepage_config() TO anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_get_homepage_config() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_save_homepage_config(jsonb) TO authenticated;

DO $policy$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy p
    WHERE p.polrelid='storage.objects'::regclass AND p.polname='homepage_admin_webp_insert'
  ) THEN
    CREATE POLICY homepage_admin_webp_insert ON storage.objects
      FOR INSERT TO authenticated
      WITH CHECK (
        bucket_id='sirevya-sandbox-admin'
        AND name ~ ('^homepage/' || auth.uid()::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.]webp$')
        AND metadata->>'mimetype'='image/webp'
        AND public.is_store_admin()
      );
  END IF;
END
$policy$;

COMMENT ON FUNCTION public.get_public_homepage_config() IS 'Public active-only Sandbox homepage configuration getter.';
COMMENT ON FUNCTION public.admin_get_homepage_config() IS 'Store-admin-only full Sandbox homepage configuration getter.';
COMMENT ON FUNCTION public.admin_save_homepage_config(jsonb) IS 'Validated atomic update of the Sandbox homepage configuration singleton.';
NOTIFY pgrst,'reload schema';
