-- Persist the moving Home ticker copy in the existing protected homepage_config.
-- This does not change shipping calculations, COD eligibility, orders, inventory or payments.
BEGIN;

UPDATE public.store_settings
SET homepage_config = jsonb_set(
  homepage_config,
  '{ticker}',
  COALESCE(
    homepage_config->'ticker',
    jsonb_build_object(
      'enabled', true,
      'messages', jsonb_build_array(
        '✦ Envío gratis a todo Cali',
        '✦ Envío gratis a otras ciudades desde $130.000',
        '✦ Pago contra entrega en Cali',
        '✦ Compra segura'
      )
    )
  ),
  true
),
updated_at = now()
WHERE id = 1
  AND jsonb_typeof(homepage_config) = 'object';

DO $migration$
DECLARE
  v_definition text;
  v_old text;
BEGIN
  v_definition := pg_get_functiondef('public.admin_save_homepage_config(jsonb)'::regprocedure);

  -- Backward-compatible default for callers that still submit the previous homepage contract.
  v_old := '  IF p_config IS NULL OR jsonb_typeof(p_config) IS DISTINCT FROM ''object''';
  IF position(v_old in v_definition) = 0 THEN
    RAISE EXCEPTION 'Could not locate admin homepage root validation anchor for ticker.';
  END IF;
  v_definition := replace(v_definition, v_old, $replacement$
  IF jsonb_typeof(p_config) = 'object' AND NOT (p_config ? 'ticker') THEN
    p_config := jsonb_set(p_config, '{ticker}', jsonb_build_object(
      'enabled', true,
      'messages', jsonb_build_array(
        '✦ Envío gratis a todo Cali',
        '✦ Envío gratis a otras ciudades desde $130.000',
        '✦ Pago contra entrega en Cali',
        '✦ Compra segura'
      )
    ), true);
  END IF;

  IF p_config IS NULL OR jsonb_typeof(p_config) IS DISTINCT FROM 'object'
$replacement$);

  v_old := 'NOT IN (6,7)';
  IF position(v_old in v_definition) = 0 THEN
    RAISE EXCEPTION 'Could not locate the existing homepage root key count.';
  END IF;
  v_definition := replace(v_definition, v_old, 'NOT IN (7,8)');

  v_old := 'k.key NOT IN (''version'',''slide_interval_ms'',''banners'',''categories'',''sections'',''presentation'',''labels'')';
  IF position(v_old in v_definition) = 0 THEN
    RAISE EXCEPTION 'Could not locate the existing homepage root allowlist.';
  END IF;
  v_definition := replace(v_definition, v_old,
    'k.key NOT IN (''version'',''slide_interval_ms'',''banners'',''categories'',''sections'',''presentation'',''labels'',''ticker'')');

  v_old := '  IF p_config ? ''presentation'' AND EXISTS (';
  IF position(v_old in v_definition) = 0 THEN
    RAISE EXCEPTION 'Could not locate homepage ticker validation insertion point.';
  END IF;
  v_definition := replace(v_definition, v_old, $replacement$
  IF jsonb_typeof(p_config->'ticker') IS DISTINCT FROM 'object'
     OR (SELECT count(*) FROM jsonb_object_keys(p_config->'ticker')) <> 2
     OR NOT (p_config->'ticker' ?& ARRAY['enabled','messages']) THEN
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_TICKER_SHAPE_INVALID' USING ERRCODE='22023';
  END IF;
  IF jsonb_typeof(p_config->'ticker'->'enabled') IS DISTINCT FROM 'boolean'
     OR jsonb_typeof(p_config->'ticker'->'messages') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_TICKER_FIELD_INVALID' USING ERRCODE='22023';
  END IF;
  IF jsonb_array_length(p_config->'ticker'->'messages') > 10
     OR ((p_config->'ticker'->>'enabled')::boolean
         AND jsonb_array_length(p_config->'ticker'->'messages') < 1) THEN
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_TICKER_MESSAGE_COUNT_INVALID' USING ERRCODE='22023';
  END IF;
  FOR v_subitem IN
    SELECT e.value FROM jsonb_array_elements(p_config->'ticker'->'messages') e(value)
  LOOP
    IF jsonb_typeof(v_subitem.value) IS DISTINCT FROM 'string'
       OR char_length(btrim(v_subitem.value #>> '{}')) NOT BETWEEN 1 AND 120 THEN
      RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_TICKER_MESSAGE_INVALID' USING ERRCODE='22023';
    END IF;
  END LOOP;

  IF p_config ? 'presentation' AND EXISTS (
$replacement$);

  EXECUTE v_definition;
END;
$migration$;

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
  FROM public.store_settings s
  WHERE s.id = 1;

  IF v_config IS NULL THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'version', v_config->'version',
    'slide_interval_ms', v_config->'slide_interval_ms',
    'ticker', COALESCE(
      v_config->'ticker',
      jsonb_build_object(
        'enabled', true,
        'messages', jsonb_build_array(
          '✦ Envío gratis a todo Cali',
          '✦ Envío gratis a otras ciudades desde $130.000',
          '✦ Pago contra entrega en Cali',
          '✦ Compra segura'
        )
      )
    ),
    'banners', COALESCE((
      SELECT jsonb_agg(
        e.value || CASE
          WHEN c.name IS NULL THEN '{}'::jsonb
          ELSE jsonb_build_object('link_category_name', c.name)
        END
        ORDER BY (e.value->>'sort_order')::integer, e.value->>'id'
      )
      FROM jsonb_array_elements(v_config->'banners') e(value)
      LEFT JOIN public.categories c ON c.id = (e.value->>'link_category_id')::bigint
      WHERE e.value->'active' = 'true'::jsonb
    ), '[]'::jsonb),
    'presentation', COALESCE((
      SELECT jsonb_object_agg(m.key, m.value)
      FROM jsonb_each(COALESCE(v_config->'presentation', '{}'::jsonb)) m(key, value)
      WHERE EXISTS (
        SELECT 1
        FROM jsonb_array_elements(v_config->'banners') b(value)
        WHERE b.value->>'id' = m.key
          AND b.value->'active' = 'true'::jsonb
      )
    ), '{}'::jsonb),
    'categories', COALESCE((
      SELECT jsonb_agg(
        e.value || jsonb_build_object('category_name', c.name)
        ORDER BY (e.value->>'sort_order')::integer, e.value->>'category_id'
      )
      FROM jsonb_array_elements(v_config->'categories') e(value)
      JOIN public.categories c ON c.id = (e.value->>'category_id')::bigint
      WHERE e.value->'active' = 'true'::jsonb
    ), '[]'::jsonb),
    'sections', COALESCE((
      SELECT jsonb_agg(e.value ORDER BY (e.value->>'sort_order')::integer, e.value->>'key')
      FROM jsonb_array_elements(v_config->'sections') e(value)
      WHERE e.value->'active' = 'true'::jsonb
    ), '[]'::jsonb)
  );
END
$function$;

NOTIFY pgrst, 'reload schema';
COMMIT;
