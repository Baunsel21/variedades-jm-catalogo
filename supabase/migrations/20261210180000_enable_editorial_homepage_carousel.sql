-- Add one approved Corsets slide so the configured hero is a working carousel.
-- This runs only against the untouched one-slide seed. Administrator changes win.
-- Does not modify categories, products, inventory, orders, payments, or secrets.

DO $enable_editorial_homepage_carousel$
DECLARE
  v_config jsonb;
  v_banners jsonb;
  v_presentation jsonb;
  v_updated integer := 0;
  v_new_banner_id constant text := 'd3b1c2a4-6e8f-4a10-9c33-202612101800';
BEGIN
  SELECT s.homepage_config
    INTO v_config
  FROM public.store_settings AS s
  WHERE s.id = 1
  FOR UPDATE;

  IF NOT FOUND OR v_config IS NULL OR jsonb_typeof(v_config->'banners') <> 'array' THEN
    RAISE NOTICE 'HOMEPAGE_CAROUSEL_SKIPPED_NO_BANNER_CONFIGURATION';
    RETURN;
  END IF;

  IF jsonb_array_length(v_config->'banners') <> 1 THEN
    RAISE NOTICE 'HOMEPAGE_CAROUSEL_SKIPPED_ADMIN_HAS_CUSTOM_BANNERS';
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.categories AS c
    WHERE c.id = 7 AND c.name = 'CORSET'
  ) THEN
    RAISE NOTICE 'HOMEPAGE_CAROUSEL_SKIPPED_CATEGORY_BASELINE_CHANGED';
    RETURN;
  END IF;

  -- Only extend the exact original hero banner. Never replace a custom slide.
  IF (v_config->'banners'->0->>'id') IS DISTINCT FROM 'b7d2c1a4-6e8f-4a10-9c33-202612101600'
     OR (v_config->'banners'->0->>'title') IS DISTINCT FROM 'Elegancia que se siente.'
     OR (v_config->'banners'->0->>'image_url') IS DISTINCT FROM 'https://sirevya.com.co/assets/editorial/sirevya-hero-editorial.webp'
     OR (v_config->'banners'->0->'active') IS DISTINCT FROM 'true'::jsonb
     OR (v_config->'banners'->0->>'link_type') IS DISTINCT FROM 'catalog' THEN
    RAISE NOTICE 'HOMEPAGE_CAROUSEL_SKIPPED_ADMIN_CUSTOMIZED_HERO';
    RETURN;
  END IF;

  v_banners := jsonb_build_array(
    v_config->'banners'->0,
    jsonb_build_object(
      'id', v_new_banner_id,
      'title', 'Corsets para cada estilo.',
      'subtitle', 'Descubre nuestra colección y elige tu favorito.',
      'image_url', 'https://sirevya.com.co/assets/editorial/sirevya-collection-corsets.webp',
      'mobile_image_url', 'https://sirevya.com.co/assets/editorial/sirevya-collection-corsets.webp',
      'alt_text', 'Colección editorial de corsets Sirevya',
      'button_label', 'Ver corsets',
      'link_type', 'category',
      'link_product_id', NULL,
      'link_category_id', '7',
      'link_section_key', NULL,
      'external_url', '',
      'sort_order', 1,
      'active', true
    )
  );

  v_presentation := COALESCE(v_config->'presentation', '{}'::jsonb);
  v_presentation := jsonb_set(
    v_presentation,
    ARRAY[v_new_banner_id],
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
    ),
    true
  );

  UPDATE public.store_settings AS s
  SET homepage_config = jsonb_set(
        jsonb_set(v_config, '{banners}', v_banners, false),
        '{presentation}', v_presentation, true
      ),
      updated_at = now()
  WHERE s.id = 1
    AND s.homepage_config = v_config;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated = 1 THEN
    RAISE NOTICE 'HOMEPAGE_CAROUSEL_SECOND_CORSETS_SLIDE_ADDED';
  ELSE
    RAISE NOTICE 'HOMEPAGE_CAROUSEL_SKIPPED_CONCURRENT_CONFIGURATION_CHANGE';
  END IF;
END
$enable_editorial_homepage_carousel$;

NOTIFY pgrst, 'reload schema';
