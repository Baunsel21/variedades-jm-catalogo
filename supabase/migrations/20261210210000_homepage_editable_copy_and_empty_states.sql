-- Make every storefront homepage heading/action copy configurable and allow an editable empty state per block.
-- Existing commercial prices, products, stock, orders and payment settings are not changed.
BEGIN;

UPDATE public.store_settings
SET homepage_config = jsonb_set(
  jsonb_set(
    homepage_config,
    '{labels}',
    COALESCE(homepage_config->'labels', jsonb_build_object(
      'collections_title', 'Nuestras Colecciones',
      'view_more_label', 'Ver más',
      'product_image_placeholder', 'Imagen pendiente'
    )),
    true
  ),
  '{sections}',
  COALESCE((
    SELECT jsonb_agg(
      CASE WHEN s.value ? 'empty_message' THEN s.value
           ELSE s.value || jsonb_build_object(
             'empty_message',
             CASE WHEN s.value->>'key' = 'discounts'
               THEN 'Pronto encontrarás aquí descuentos especiales.'
               ELSE ''
             END
           )
      END
      ORDER BY s.ordinality
    )
    FROM jsonb_array_elements(homepage_config->'sections') WITH ORDINALITY AS s(value, ordinality)
  ), '[]'::jsonb),
  true
),
updated_at = now()
WHERE id = 1
  AND jsonb_typeof(homepage_config) = 'object'
  AND jsonb_typeof(homepage_config->'sections') = 'array';

DO $migration$
DECLARE
  v_definition text;
  v_old text;
BEGIN
  v_definition := pg_get_functiondef('public.admin_save_homepage_config(jsonb)'::regprocedure);

  v_old := 'NOT IN (5,6)';
  IF position(v_old in v_definition) = 0 THEN RAISE EXCEPTION 'Could not locate admin homepage root key count.'; END IF;
  v_definition := replace(v_definition, v_old, 'NOT IN (6,7)');

  -- Add backwards-compatible defaults before applying the existing strict contract.
  v_old := '  IF p_config IS NULL OR jsonb_typeof(p_config) IS DISTINCT FROM ''object''';
  IF position(v_old in v_definition) = 0 THEN
    RAISE EXCEPTION 'Could not locate admin homepage RPC root validation anchor.';
  END IF;
  v_definition := replace(v_definition, v_old, $replacement$
  IF jsonb_typeof(p_config) = 'object' AND NOT (p_config ? 'labels') THEN
    p_config := jsonb_set(p_config, '{labels}', jsonb_build_object(
      'collections_title', 'Nuestras Colecciones',
      'view_more_label', 'Ver más',
      'product_image_placeholder', 'Imagen pendiente'
    ), true);
  END IF;
  IF jsonb_typeof(p_config) = 'object' AND jsonb_typeof(p_config->'sections') = 'array' THEN
    p_config := jsonb_set(p_config, '{sections}', COALESCE((
      SELECT jsonb_agg(
        CASE WHEN s.value ? 'empty_message' THEN s.value
             ELSE s.value || jsonb_build_object(
               'empty_message',
               CASE WHEN s.value->>'key' = 'discounts'
                 THEN 'Pronto encontrarás aquí descuentos especiales.'
                 ELSE ''
               END
             )
        END
        ORDER BY s.ordinality
      )
      FROM jsonb_array_elements(p_config->'sections') WITH ORDINALITY AS s(value, ordinality)
    ), '[]'::jsonb), true);
  END IF;

  IF p_config IS NULL OR jsonb_typeof(p_config) IS DISTINCT FROM 'object'
$replacement$);

  v_old := 'k.key NOT IN (''version'',''slide_interval_ms'',''banners'',''categories'',''sections'',''presentation'')';
  IF position(v_old in v_definition) = 0 THEN RAISE EXCEPTION 'Could not locate admin homepage RPC root allowlist.'; END IF;
  v_definition := replace(v_definition, v_old,
    'k.key NOT IN (''version'',''slide_interval_ms'',''banners'',''categories'',''sections'',''presentation'',''labels'')');

  v_old := '  IF p_config ? ''presentation'' AND EXISTS (';
  IF position(v_old in v_definition) = 0 THEN RAISE EXCEPTION 'Could not locate homepage presentation validation anchor.'; END IF;
  v_definition := replace(v_definition, v_old, $replacement$
  IF jsonb_typeof(p_config->'labels') IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_LABELS_INVALID' USING ERRCODE='22023';
  END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p_config->'labels')) <> 3
     OR NOT (p_config->'labels' ?& ARRAY['collections_title','view_more_label','product_image_placeholder']) THEN
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_LABELS_INVALID' USING ERRCODE='22023';
  END IF;
  IF jsonb_typeof(p_config->'labels'->'collections_title') IS DISTINCT FROM 'string'
     OR char_length(p_config->'labels'->>'collections_title') NOT BETWEEN 1 AND 80
     OR jsonb_typeof(p_config->'labels'->'view_more_label') IS DISTINCT FROM 'string'
     OR char_length(p_config->'labels'->>'view_more_label') NOT BETWEEN 1 AND 40
     OR jsonb_typeof(p_config->'labels'->'product_image_placeholder') IS DISTINCT FROM 'string'
     OR char_length(p_config->'labels'->>'product_image_placeholder') NOT BETWEEN 1 AND 40 THEN
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_LABELS_INVALID' USING ERRCODE='22023';
  END IF;

  IF p_config ? 'presentation' AND EXISTS (
$replacement$);

  v_old := '(SELECT count(*) FROM jsonb_object_keys(v_item))<>9 ELSE true END)';
  IF position(v_old in v_definition) = 0 THEN RAISE EXCEPTION 'Could not locate section shape count.'; END IF;
  v_definition := replace(v_definition, v_old,
    '(SELECT count(*) FROM jsonb_object_keys(v_item))<>10 ELSE true END)');

  v_old := 'ARRAY[''key'',''title'',''active'',''product_limit'',''show_view_more'',''sort_order'',''layout'',''product_ids'',''compare_prices'']';
  IF position(v_old in v_definition) = 0 THEN RAISE EXCEPTION 'Could not locate section key list.'; END IF;
  v_definition := replace(v_definition, v_old,
    'ARRAY[''key'',''title'',''active'',''product_limit'',''show_view_more'',''sort_order'',''layout'',''product_ids'',''compare_prices'',''empty_message'']');

  v_old := 'OR jsonb_typeof(v_item->''compare_prices'')<>''object'' THEN';
  IF position(v_old in v_definition) = 0 THEN RAISE EXCEPTION 'Could not locate section field validation.'; END IF;
  v_definition := replace(v_definition, v_old,
    'OR jsonb_typeof(v_item->''compare_prices'')<>''object'''
    || ' OR jsonb_typeof(v_item->''empty_message'')<>''string'''
    || ' OR char_length(v_item->>''empty_message'')>160 THEN');

  EXECUTE v_definition;
END;
$migration$;

NOTIFY pgrst, 'reload schema';
COMMIT;
