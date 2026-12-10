-- Seed the official storefront with the approved Manus editorial layout.
-- This is a one-time, conditional homepage configuration update only.
-- It does not change products, inventory, orders, checkout, payment settings, or secrets.

DO $production_editorial_homepage_seed$
DECLARE
  v_config jsonb;
  v_product_ids uuid[] := ARRAY[
    'c42fab6d-6579-4963-9602-f378eb99f347'::uuid,
    'f08c8e1a-4620-4a5c-884e-b3102d5f03e0'::uuid,
    'f084fb4b-e28b-4be2-9667-784706dbc563'::uuid,
    'c0fe3a66-b980-4ee3-894e-03e8321b1d4f'::uuid,
    '77d95eb7-2dff-45cd-8303-53333209c61f'::uuid,
    '21fe2ae4-e80f-4772-8626-a38f278a69a5'::uuid,
    '585e46f9-2c1b-4746-9835-967ffaeedc6b'::uuid,
    '4b76f2da-fd35-4904-9501-4f67dd1201f6'::uuid,
    '431009b8-cadb-4bc5-9202-97f506761305'::uuid,
    'b9a8d52a-4115-428b-a6f7-c66a451ada35'::uuid
  ];
  v_count integer;
BEGIN
  IF to_regclass('public.store_settings') IS NULL
     OR to_regclass('public.products') IS NULL
     OR to_regclass('public.categories') IS NULL THEN
    RAISE EXCEPTION 'PRODUCTION_EDITORIAL_HOMEPAGE_REQUIRED_TABLE_MISSING';
  END IF;

  SELECT s.homepage_config
    INTO v_config
  FROM public.store_settings AS s
  WHERE s.id = 1
  FOR UPDATE;

  IF v_config IS NULL THEN
    RAISE EXCEPTION 'PRODUCTION_EDITORIAL_HOMEPAGE_SINGLETON_CONFIG_REQUIRED';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.categories WHERE id = 7 AND name = 'CORSET')
     OR NOT EXISTS (SELECT 1 FROM public.categories WHERE id = 33 AND name = 'CAMISONES')
     OR NOT EXISTS (SELECT 1 FROM public.categories WHERE id = 40 AND name = 'CINTURILLA') THEN
    RAISE EXCEPTION 'PRODUCTION_EDITORIAL_HOMEPAGE_CATEGORY_BASELINE_CHANGED';
  END IF;

  SELECT count(*)
    INTO v_count
  FROM public.products AS p
  WHERE p.id = ANY(v_product_ids)
    AND p.quantity > 0
    AND COALESCE(btrim(p.image_url), '') <> '';

  IF v_count <> cardinality(v_product_ids) THEN
    RAISE EXCEPTION 'PRODUCTION_EDITORIAL_HOMEPAGE_FEATURED_PRODUCTS_NOT_AVAILABLE';
  END IF;

  -- Never overwrite content already configured by the store administrator.
  IF COALESCE(NULLIF(v_config->'banners', 'null'::jsonb), '[]'::jsonb) <> '[]'::jsonb
     OR COALESCE(NULLIF(v_config->'categories', 'null'::jsonb), '[]'::jsonb) <> '[]'::jsonb
     OR COALESCE(NULLIF(v_config->'presentation', 'null'::jsonb), '{}'::jsonb) <> '{}'::jsonb
     OR EXISTS (
       SELECT 1
       FROM jsonb_array_elements(
         CASE
           WHEN jsonb_typeof(v_config->'sections') = 'array' THEN v_config->'sections'
           ELSE '[]'::jsonb
         END
       ) AS section(value)
       WHERE section.value->>'key' <> 'favorites'
         AND section.value->'active' = 'true'::jsonb
     ) THEN
    RAISE NOTICE 'PRODUCTION_EDITORIAL_HOMEPAGE_SEED_SKIPPED_EXISTING_ADMIN_CONFIGURATION';
    RETURN;
  END IF;

  UPDATE public.store_settings
  SET homepage_config = jsonb_build_object(
    'version', 1,
    'slide_interval_ms', 7000,
    'banners', jsonb_build_array(
      jsonb_build_object(
        'id', 'b7d2c1a4-6e8f-4a10-9c33-202612101600',
        'title', 'Elegancia que se siente.',
        'subtitle', 'Corsets, lencería y modeladores. Diseñados para acompañar tu estilo.',
        'image_url', 'https://sirevya.com.co/assets/editorial/sirevya-hero-editorial.webp',
        'mobile_image_url', 'https://sirevya.com.co/assets/editorial/sirevya-hero-editorial.webp',
        'alt_text', 'Colección editorial Sirevya en tonos rubí',
        'button_label', 'Descubre la colección',
        'link_type', 'catalog',
        'link_product_id', NULL,
        'link_category_id', NULL,
        'link_section_key', NULL,
        'external_url', '',
        'sort_order', 0,
        'active', true
      )
    ),
    'presentation', jsonb_build_object(
      'b7d2c1a4-6e8f-4a10-9c33-202612101600',
      jsonb_build_object(
        'desktop', jsonb_build_object(
          'aspect_ratio', 'wide',
          'object_fit', 'cover',
          'object_position', '72% 50%'
        ),
        'mobile', jsonb_build_object(
          'aspect_ratio', 'portrait',
          'object_fit', 'cover',
          'object_position', '72% 50%'
        )
      )
    ),
    'categories', jsonb_build_array(
      jsonb_build_object(
        'category_id', '7',
        'display_name', 'Corsets',
        'image_url', 'https://sirevya.com.co/assets/editorial/sirevya-collection-corsets.webp',
        'alt_text', 'Colección de corsets Sirevya',
        'is_featured', true,
        'sort_order', 0,
        'active', true
      ),
      jsonb_build_object(
        'category_id', '33',
        'display_name', 'Lencería',
        'image_url', 'https://sirevya.com.co/assets/editorial/sirevya-collection-lingerie.webp',
        'alt_text', 'Colección de lencería Sirevya',
        'is_featured', true,
        'sort_order', 1,
        'active', true
      ),
      jsonb_build_object(
        'category_id', '40',
        'display_name', 'Cinturillas',
        'image_url', 'https://sirevya.com.co/assets/editorial/sirevya-collection-bodys.webp',
        'alt_text', 'Colección editorial de prendas modeladoras Sirevya',
        'is_featured', true,
        'sort_order', 2,
        'active', true
      )
    ),
    'sections', jsonb_build_array(
      jsonb_build_object(
        'key', 'best_sellers',
        'title', 'Nuestra selección',
        'active', true,
        'product_limit', 4,
        'show_view_more', true,
        'sort_order', 0,
        'layout', 'grid',
        'product_ids', jsonb_build_array(
          'c42fab6d-6579-4963-9602-f378eb99f347',
          'f08c8e1a-4620-4a5c-884e-b3102d5f03e0',
          'f084fb4b-e28b-4be2-9667-784706dbc563',
          'c0fe3a66-b980-4ee3-894e-03e8321b1d4f'
        )
      ),
      jsonb_build_object(
        'key', 'promotions',
        'title', 'Lencería',
        'active', true,
        'product_limit', 2,
        'show_view_more', true,
        'sort_order', 1,
        'layout', 'grid',
        'product_ids', jsonb_build_array(
          '77d95eb7-2dff-45cd-8303-53333209c61f',
          '21fe2ae4-e80f-4772-8626-a38f278a69a5'
        )
      ),
      jsonb_build_object(
        'key', 'favorites',
        'title', 'Favoritos',
        'active', false,
        'product_limit', 8,
        'show_view_more', false,
        'sort_order', 99,
        'layout', 'grid',
        'product_ids', '[]'::jsonb
      ),
      jsonb_build_object(
        'key', 'special_offers',
        'title', 'Cinturillas',
        'active', true,
        'product_limit', 4,
        'show_view_more', true,
        'sort_order', 2,
        'layout', 'grid',
        'product_ids', jsonb_build_array(
          '585e46f9-2c1b-4746-9835-967ffaeedc6b',
          '4b76f2da-fd35-4904-9501-4f67dd1201f6',
          '431009b8-cadb-4bc5-9202-97f506761305',
          'b9a8d52a-4115-428b-a6f7-c66a451ada35'
        )
      )
    )
  ),
  updated_at = now()
  WHERE id = 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PRODUCTION_EDITORIAL_HOMEPAGE_SINGLETON_UPDATE_FAILED';
  END IF;
END
$production_editorial_homepage_seed$;

NOTIFY pgrst, 'reload schema';
