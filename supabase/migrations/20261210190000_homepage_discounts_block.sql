-- Add an administrator-managed Discounts homepage block.
-- The crossed-out amount is a truthful reference price; the live price remains products.sale_price,
-- the same field used by product details and checkout. No orders, inventory, payments, or product prices are changed.
BEGIN;

DO $homepage_discounts_config$
DECLARE
  v_config jsonb;
  v_sections jsonb;
  v_legacy_discounts jsonb;
BEGIN
  SELECT homepage_config
    INTO v_config
    FROM public.store_settings
   WHERE id = 1
   FOR UPDATE;

  IF v_config IS NULL OR jsonb_typeof(v_config->'sections') IS DISTINCT FROM 'array'
     OR jsonb_array_length(v_config->'sections') <> 4 THEN
    RAISE EXCEPTION 'HOMEPAGE_DISCOUNTS_CONFIG_UNEXPECTED';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(v_config->'sections') AS s(value)
    WHERE s.value->>'key' = 'discounts'
  ) THEN
    RAISE NOTICE 'HOMEPAGE_DISCOUNTS_ALREADY_CONFIGURED';
    RETURN;
  END IF;

  SELECT s.value
    INTO v_legacy_discounts
    FROM jsonb_array_elements(v_config->'sections') AS s(value)
   WHERE s.value->>'key' = 'favorites';

  IF v_legacy_discounts IS NULL
     OR v_legacy_discounts->'active' IS DISTINCT FROM 'false'::jsonb
     OR COALESCE(v_legacy_discounts->'product_ids', '[]'::jsonb) <> '[]'::jsonb THEN
    RAISE EXCEPTION 'HOMEPAGE_DISCOUNTS_LEGACY_SLOT_NOT_EMPTY; configuration preserved';
  END IF;

  SELECT jsonb_agg(
    CASE s.value->>'key'
      WHEN 'favorites' THEN
        (s.value - 'key') || jsonb_build_object(
          'key', 'discounts',
          'title', 'Descuentos',
          'active', true,
          'show_view_more', true,
          'sort_order', 1,
          'product_ids', '[]'::jsonb,
          'compare_prices', '{}'::jsonb
        )
      WHEN 'promotions' THEN
        (s.value - 'compare_prices') || jsonb_build_object('sort_order', 0, 'compare_prices', '{}'::jsonb)
      WHEN 'special_offers' THEN
        (s.value - 'compare_prices') || jsonb_build_object('sort_order', 2, 'compare_prices', '{}'::jsonb)
      WHEN 'best_sellers' THEN
        (s.value - 'compare_prices') || jsonb_build_object('sort_order', 3, 'compare_prices', '{}'::jsonb)
      ELSE s.value || jsonb_build_object('compare_prices', COALESCE(s.value->'compare_prices', '{}'::jsonb))
    END
    ORDER BY CASE s.value->>'key'
      WHEN 'promotions' THEN 0
      WHEN 'discounts' THEN 1
      WHEN 'favorites' THEN 1
      WHEN 'special_offers' THEN 2
      WHEN 'best_sellers' THEN 3
      ELSE 99
    END
  )
    INTO v_sections
    FROM jsonb_array_elements(v_config->'sections') AS s(value);

  UPDATE public.store_settings
     SET homepage_config = jsonb_set(v_config, '{sections}', v_sections, true),
         updated_at = now()
   WHERE id = 1
     AND homepage_config = v_config;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'HOMEPAGE_DISCOUNTS_CONCURRENT_CONFIGURATION_CHANGE';
  END IF;
END
$homepage_discounts_config$;

CREATE OR REPLACE FUNCTION public.admin_save_homepage_config(p_config jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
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

  IF p_config IS NULL OR jsonb_typeof(p_config) IS DISTINCT FROM 'object'
     OR (CASE WHEN jsonb_typeof(p_config)='object'
              THEN (SELECT count(*) FROM jsonb_object_keys(p_config)) NOT IN (5,6) ELSE true END)
     OR NOT (p_config ?& ARRAY['version','slide_interval_ms','banners','categories','sections'])
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(CASE WHEN jsonb_typeof(p_config)='object' THEN p_config ELSE '{}'::jsonb END) k(key)
                WHERE k.key NOT IN ('version','slide_interval_ms','banners','categories','sections','presentation'))
     OR (p_config ? 'presentation' AND jsonb_typeof(p_config->'presentation') IS DISTINCT FROM 'object')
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

  IF p_config ? 'presentation' AND EXISTS (
    SELECT 1
    FROM jsonb_each(p_config->'presentation') m(key,value)
    WHERE m.key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       OR jsonb_typeof(m.value) IS DISTINCT FROM 'object'
       OR CASE WHEN jsonb_typeof(m.value)='object'
               THEN (SELECT count(*) FROM jsonb_object_keys(m.value))<>2
                    OR NOT (m.value ?& ARRAY['desktop','mobile'])
               ELSE true END
       OR EXISTS (
         SELECT 1
         FROM jsonb_each(CASE WHEN jsonb_typeof(m.value)='object' THEN m.value ELSE '{}'::jsonb END) d(device,cfg)
         WHERE d.device NOT IN ('desktop','mobile')
            OR jsonb_typeof(d.cfg) IS DISTINCT FROM 'object'
            OR CASE WHEN jsonb_typeof(d.cfg)='object'
                    THEN (SELECT count(*) FROM jsonb_object_keys(d.cfg))<>3
                         OR NOT (d.cfg ?& ARRAY['aspect_ratio','object_fit','object_position'])
                    ELSE true END
            OR jsonb_typeof(d.cfg->'aspect_ratio') IS DISTINCT FROM 'string'
            OR d.cfg->>'aspect_ratio' NOT IN ('wide','landscape','square','portrait','tall')
            OR jsonb_typeof(d.cfg->'object_fit') IS DISTINCT FROM 'string'
            OR d.cfg->>'object_fit' NOT IN ('cover','contain')
            OR jsonb_typeof(d.cfg->'object_position') IS DISTINCT FROM 'string'
            OR d.cfg->>'object_position' !~ '^([0-9]{1,2}|100)% ([0-9]{1,2}|100)%$'
       )
       OR NOT EXISTS (
         SELECT 1 FROM jsonb_array_elements(p_config->'banners') b(value)
         WHERE b.value->>'id'=m.key
       )
  ) THEN
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_PRESENTATION_INVALID' USING ERRCODE='22023';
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
            OR v_item->>'link_section_key' NOT IN ('best_sellers','promotions','discounts','special_offers')) THEN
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
                THEN (SELECT count(*) FROM jsonb_object_keys(v_item))<>9 ELSE true END)
       OR NOT (v_item ?& ARRAY['key','title','active','product_limit','show_view_more','sort_order','layout','product_ids','compare_prices']) THEN
      RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_SECTION_SHAPE_INVALID' USING ERRCODE='22023';
    END IF;
    IF jsonb_typeof(v_item->'key')<>'string'
       OR v_item->>'key' NOT IN ('best_sellers','promotions','discounts','special_offers')
       OR jsonb_typeof(v_item->'title')<>'string' OR char_length(v_item->>'title') NOT BETWEEN 1 AND 80
       OR jsonb_typeof(v_item->'active')<>'boolean'
       OR jsonb_typeof(v_item->'show_view_more')<>'boolean'
       OR jsonb_typeof(v_item->'product_limit')<>'number'
       OR (v_item->>'product_limit') !~ '^(1|[2-9]|1[0-2])$'
       OR jsonb_typeof(v_item->'sort_order')<>'number'
       OR (v_item->>'sort_order') !~ '^(0|1|2|3)
       OR jsonb_typeof(v_item->'layout')<>'string'
       OR v_item->>'layout' NOT IN ('rail','grid')
       OR jsonb_typeof(v_item->'product_ids')<>'array'
       OR jsonb_typeof(v_item->'compare_prices')<>'object' THEN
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
    IF v_item->>'key' <> 'discounts' AND v_item->'compare_prices' <> '{}'::jsonb THEN
      RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_COMPARE_PRICES_ONLY_ALLOWED_IN_DISCOUNTS' USING ERRCODE='22023';
    END IF;
    FOR v_subitem IN
      SELECT entry.key, entry.value
      FROM jsonb_each(v_item->'compare_prices') AS entry(key, value)
    LOOP
      IF v_subitem.key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}
  SELECT count(*),count(DISTINCT e.value->>'key') INTO v_count,v_distinct_count
  FROM jsonb_array_elements(p_config->'sections') e(value);
  IF v_count<>4 OR v_distinct_count<>4
     OR EXISTS (SELECT 1 FROM (VALUES ('best_sellers'),('promotions'),('discounts'),('special_offers')) k(key)
                WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_config->'sections') e(value)
                                  WHERE e.value->>'key'=k.key)) THEN
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_SECTION_KEYS_MUST_BE_EXACTLY_FOUR_UNIQUE_KNOWN_KEYS' USING ERRCODE='22023';
  END IF;
  IF (SELECT count(DISTINCT e.value->>'sort_order')
      FROM jsonb_array_elements(p_config->'sections') e(value)) <> 4 THEN
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_SECTION_SORT_ORDER_MUST_BE_UNIQUE_0_TO_3' USING ERRCODE='22023';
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
$function$

         OR jsonb_typeof(v_subitem.value) <> 'number'
         OR (v_subitem.value#>>'{}') !~ '^[1-9][0-9]{0,9}
  SELECT count(*),count(DISTINCT e.value->>'key') INTO v_count,v_distinct_count
  FROM jsonb_array_elements(p_config->'sections') e(value);
  IF v_count<>4 OR v_distinct_count<>4
     OR EXISTS (SELECT 1 FROM (VALUES ('best_sellers'),('promotions'),('discounts'),('special_offers')) k(key)
                WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_config->'sections') e(value)
                                  WHERE e.value->>'key'=k.key)) THEN
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_SECTION_KEYS_MUST_BE_EXACTLY_FOUR_UNIQUE_KNOWN_KEYS' USING ERRCODE='22023';
  END IF;
  IF (SELECT count(DISTINCT e.value->>'sort_order')
      FROM jsonb_array_elements(p_config->'sections') e(value)
      WHERE e.value->>'sort_order' ~ '^(0|1|2|3)$')=4 THEN
    -- Exact legacy four-row order contract; retain its existing favorites-row state.
    NULL;
  ELSIF (SELECT count(DISTINCT e.value->>'sort_order')
         FROM jsonb_array_elements(p_config->'sections') e(value)
         WHERE e.value->>'key' IN ('best_sellers','promotions','special_offers')
           AND e.value->>'sort_order' ~ '^(0|1|2)$')=3
        AND NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements(p_config->'sections') e(value)
          WHERE e.value->>'key'='discounts'
            AND (e.value->'active' IS DISTINCT FROM 'false'::jsonb
                 OR e.value->'show_view_more' IS DISTINCT FROM 'false'::jsonb
                 OR e.value->>'sort_order' IS DISTINCT FROM '99')
        ) THEN
    -- Favorites compatibility contract: hidden legacy row at 99, commercial rows at 0..2.
    NULL;
  ELSE
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_SECTION_ORDER_OR_FAVORITES_ROW_INVALID' USING ERRCODE='22023';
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
$function$

         OR NOT EXISTS (
           SELECT 1
           FROM jsonb_array_elements(v_item->'product_ids') AS selected(value)
           WHERE selected.value = to_jsonb(v_subitem.key)
         )
         OR NOT EXISTS (
           SELECT 1
           FROM public.products AS p
           WHERE p.id = v_subitem.key::uuid
             AND p.sale_price > 0
             AND p.sale_price < (v_subitem.value#>>'{}')::numeric
         ) THEN
        RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_DISCOUNT_COMPARE_PRICE_INVALID' USING ERRCODE='22023';
      END IF;
    END LOOP;
  END LOOP;
  SELECT count(*),count(DISTINCT e.value->>'key') INTO v_count,v_distinct_count
  FROM jsonb_array_elements(p_config->'sections') e(value);
  IF v_count<>4 OR v_distinct_count<>4
     OR EXISTS (SELECT 1 FROM (VALUES ('best_sellers'),('promotions'),('discounts'),('special_offers')) k(key)
                WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_config->'sections') e(value)
                                  WHERE e.value->>'key'=k.key)) THEN
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_SECTION_KEYS_MUST_BE_EXACTLY_FOUR_UNIQUE_KNOWN_KEYS' USING ERRCODE='22023';
  END IF;
  IF (SELECT count(DISTINCT e.value->>'sort_order')
      FROM jsonb_array_elements(p_config->'sections') e(value)
      WHERE e.value->>'sort_order' ~ '^(0|1|2|3)$')=4 THEN
    -- Exact legacy four-row order contract; retain its existing favorites-row state.
    NULL;
  ELSIF (SELECT count(DISTINCT e.value->>'sort_order')
         FROM jsonb_array_elements(p_config->'sections') e(value)
         WHERE e.value->>'key' IN ('best_sellers','promotions','special_offers')
           AND e.value->>'sort_order' ~ '^(0|1|2)$')=3
        AND NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements(p_config->'sections') e(value)
          WHERE e.value->>'key'='discounts'
            AND (e.value->'active' IS DISTINCT FROM 'false'::jsonb
                 OR e.value->'show_view_more' IS DISTINCT FROM 'false'::jsonb
                 OR e.value->>'sort_order' IS DISTINCT FROM '99')
        ) THEN
    -- Favorites compatibility contract: hidden legacy row at 99, commercial rows at 0..2.
    NULL;
  ELSE
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_SECTION_ORDER_OR_FAVORITES_ROW_INVALID' USING ERRCODE='22023';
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
$function$

       OR jsonb_typeof(v_item->'layout')<>'string'
       OR v_item->>'layout' NOT IN ('rail','grid')
       OR jsonb_typeof(v_item->'product_ids')<>'array'
       OR jsonb_typeof(v_item->'compare_prices')<>'object' THEN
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
    IF v_item->>'key' <> 'discounts' AND v_item->'compare_prices' <> '{}'::jsonb THEN
      RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_COMPARE_PRICES_ONLY_ALLOWED_IN_DISCOUNTS' USING ERRCODE='22023';
    END IF;
    FOR v_subitem IN
      SELECT entry.key, entry.value
      FROM jsonb_each(v_item->'compare_prices') AS entry(key, value)
    LOOP
      IF v_subitem.key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}
  SELECT count(*),count(DISTINCT e.value->>'key') INTO v_count,v_distinct_count
  FROM jsonb_array_elements(p_config->'sections') e(value);
  IF v_count<>4 OR v_distinct_count<>4
     OR EXISTS (SELECT 1 FROM (VALUES ('best_sellers'),('promotions'),('discounts'),('special_offers')) k(key)
                WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_config->'sections') e(value)
                                  WHERE e.value->>'key'=k.key)) THEN
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_SECTION_KEYS_MUST_BE_EXACTLY_FOUR_UNIQUE_KNOWN_KEYS' USING ERRCODE='22023';
  END IF;
  IF (SELECT count(DISTINCT e.value->>'sort_order')
      FROM jsonb_array_elements(p_config->'sections') e(value)
      WHERE e.value->>'sort_order' ~ '^(0|1|2|3)$')=4 THEN
    -- Exact legacy four-row order contract; retain its existing favorites-row state.
    NULL;
  ELSIF (SELECT count(DISTINCT e.value->>'sort_order')
         FROM jsonb_array_elements(p_config->'sections') e(value)
         WHERE e.value->>'key' IN ('best_sellers','promotions','special_offers')
           AND e.value->>'sort_order' ~ '^(0|1|2)$')=3
        AND NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements(p_config->'sections') e(value)
          WHERE e.value->>'key'='discounts'
            AND (e.value->'active' IS DISTINCT FROM 'false'::jsonb
                 OR e.value->'show_view_more' IS DISTINCT FROM 'false'::jsonb
                 OR e.value->>'sort_order' IS DISTINCT FROM '99')
        ) THEN
    -- Favorites compatibility contract: hidden legacy row at 99, commercial rows at 0..2.
    NULL;
  ELSE
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_SECTION_ORDER_OR_FAVORITES_ROW_INVALID' USING ERRCODE='22023';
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
$function$

         OR jsonb_typeof(v_subitem.value) <> 'number'
         OR (v_subitem.value#>>'{}') !~ '^[1-9][0-9]{0,9}
  SELECT count(*),count(DISTINCT e.value->>'key') INTO v_count,v_distinct_count
  FROM jsonb_array_elements(p_config->'sections') e(value);
  IF v_count<>4 OR v_distinct_count<>4
     OR EXISTS (SELECT 1 FROM (VALUES ('best_sellers'),('promotions'),('discounts'),('special_offers')) k(key)
                WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_config->'sections') e(value)
                                  WHERE e.value->>'key'=k.key)) THEN
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_SECTION_KEYS_MUST_BE_EXACTLY_FOUR_UNIQUE_KNOWN_KEYS' USING ERRCODE='22023';
  END IF;
  IF (SELECT count(DISTINCT e.value->>'sort_order')
      FROM jsonb_array_elements(p_config->'sections') e(value)
      WHERE e.value->>'sort_order' ~ '^(0|1|2|3)$')=4 THEN
    -- Exact legacy four-row order contract; retain its existing favorites-row state.
    NULL;
  ELSIF (SELECT count(DISTINCT e.value->>'sort_order')
         FROM jsonb_array_elements(p_config->'sections') e(value)
         WHERE e.value->>'key' IN ('best_sellers','promotions','special_offers')
           AND e.value->>'sort_order' ~ '^(0|1|2)$')=3
        AND NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements(p_config->'sections') e(value)
          WHERE e.value->>'key'='discounts'
            AND (e.value->'active' IS DISTINCT FROM 'false'::jsonb
                 OR e.value->'show_view_more' IS DISTINCT FROM 'false'::jsonb
                 OR e.value->>'sort_order' IS DISTINCT FROM '99')
        ) THEN
    -- Favorites compatibility contract: hidden legacy row at 99, commercial rows at 0..2.
    NULL;
  ELSE
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_SECTION_ORDER_OR_FAVORITES_ROW_INVALID' USING ERRCODE='22023';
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
$function$

         OR NOT EXISTS (
           SELECT 1
           FROM jsonb_array_elements(v_item->'product_ids') AS selected(value)
           WHERE selected.value = to_jsonb(v_subitem.key)
         )
         OR NOT EXISTS (
           SELECT 1
           FROM public.products AS p
           WHERE p.id = v_subitem.key::uuid
             AND p.sale_price > 0
             AND p.sale_price < (v_subitem.value#>>'{}')::numeric
         ) THEN
        RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_DISCOUNT_COMPARE_PRICE_INVALID' USING ERRCODE='22023';
      END IF;
    END LOOP;
  END LOOP;
  SELECT count(*),count(DISTINCT e.value->>'key') INTO v_count,v_distinct_count
  FROM jsonb_array_elements(p_config->'sections') e(value);
  IF v_count<>4 OR v_distinct_count<>4
     OR EXISTS (SELECT 1 FROM (VALUES ('best_sellers'),('promotions'),('discounts'),('special_offers')) k(key)
                WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_config->'sections') e(value)
                                  WHERE e.value->>'key'=k.key)) THEN
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_SECTION_KEYS_MUST_BE_EXACTLY_FOUR_UNIQUE_KNOWN_KEYS' USING ERRCODE='22023';
  END IF;
  IF (SELECT count(DISTINCT e.value->>'sort_order')
      FROM jsonb_array_elements(p_config->'sections') e(value)
      WHERE e.value->>'sort_order' ~ '^(0|1|2|3)$')=4 THEN
    -- Exact legacy four-row order contract; retain its existing favorites-row state.
    NULL;
  ELSIF (SELECT count(DISTINCT e.value->>'sort_order')
         FROM jsonb_array_elements(p_config->'sections') e(value)
         WHERE e.value->>'key' IN ('best_sellers','promotions','special_offers')
           AND e.value->>'sort_order' ~ '^(0|1|2)$')=3
        AND NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements(p_config->'sections') e(value)
          WHERE e.value->>'key'='discounts'
            AND (e.value->'active' IS DISTINCT FROM 'false'::jsonb
                 OR e.value->'show_view_more' IS DISTINCT FROM 'false'::jsonb
                 OR e.value->>'sort_order' IS DISTINCT FROM '99')
        ) THEN
    -- Favorites compatibility contract: hidden legacy row at 99, commercial rows at 0..2.
    NULL;
  ELSE
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_SECTION_ORDER_OR_FAVORITES_ROW_INVALID' USING ERRCODE='22023';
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
$function$
;

NOTIFY pgrst, 'reload schema';
COMMIT;
