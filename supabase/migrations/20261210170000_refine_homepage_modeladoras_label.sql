-- Align the third editorial collection label with its approved Bodys/modeladora artwork.
-- Only updates this exact seeded tile when it is still untouched by the administrator.
-- Does not change category records, products, stock, orders, checkout, payments, or secrets.

DO $refine_homepage_modeladoras$
DECLARE
  v_config jsonb;
  v_categories jsonb;
  v_updated integer := 0;
BEGIN
  SELECT s.homepage_config
    INTO v_config
  FROM public.store_settings AS s
  WHERE s.id = 1
  FOR UPDATE;

  IF NOT FOUND OR v_config IS NULL OR jsonb_typeof(v_config->'categories') <> 'array' THEN
    RAISE NOTICE 'HOMEPAGE_MODELADORAS_LABEL_SKIPPED_NO_CATEGORY_CONFIGURATION';
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.categories AS c
    WHERE c.id = 40 AND c.name = 'CINTURILLA'
  ) THEN
    RAISE NOTICE 'HOMEPAGE_MODELADORAS_LABEL_SKIPPED_CATEGORY_BASELINE_CHANGED';
    RETURN;
  END IF;

  -- Change only the exact original seeded tile. If an administrator has already
  -- renamed it, replaced its image, or changed the category id, preserve it.
  IF NOT EXISTS (
    SELECT 1
    FROM jsonb_array_elements(v_config->'categories') AS item(value)
    WHERE item.value->>'category_id' = '40'
      AND item.value->>'display_name' = 'Cinturillas'
      AND item.value->>'image_url' = 'https://sirevya.com.co/assets/editorial/sirevya-collection-bodys.webp'
  ) THEN
    RAISE NOTICE 'HOMEPAGE_MODELADORAS_LABEL_SKIPPED_ADMIN_CUSTOMIZATION';
    RETURN;
  END IF;

  SELECT jsonb_agg(
    CASE
      WHEN item.value->>'category_id' = '40'
       AND item.value->>'display_name' = 'Cinturillas'
       AND item.value->>'image_url' = 'https://sirevya.com.co/assets/editorial/sirevya-collection-bodys.webp'
      THEN jsonb_set(
        jsonb_set(item.value, '{display_name}', to_jsonb('Modeladoras'::text), true),
        '{alt_text}', to_jsonb('Colección de prendas modeladoras Sirevya'::text), true
      )
      ELSE item.value
    END
    ORDER BY item.ordinality
  )
  INTO v_categories
  FROM jsonb_array_elements(v_config->'categories') WITH ORDINALITY AS item(value, ordinality);

  UPDATE public.store_settings AS s
  SET homepage_config = jsonb_set(v_config, '{categories}', v_categories, false),
      updated_at = now()
  WHERE s.id = 1
    AND s.homepage_config = v_config;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated = 1 THEN
    RAISE NOTICE 'HOMEPAGE_MODELADORAS_LABEL_UPDATED';
  ELSE
    RAISE NOTICE 'HOMEPAGE_MODELADORAS_LABEL_SKIPPED_CONCURRENT_CONFIGURATION_CHANGE';
  END IF;
END
$refine_homepage_modeladoras$;

NOTIFY pgrst, 'reload schema';
