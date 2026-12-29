-- Sirevya homepage CTA style (PR #411).
-- Adds an optional root key `cta_style` = {"fill": "#rrggbb", "border": "#rrggbb"}
-- to the protected homepage_config so the editor can persist the wine-red hero
-- button colours. Defaults are #7b1730 (fill) and #5b1024 (border).
--
-- Compatibility:
--   * Legacy saves without `cta_style` keep the stored/default value (never reset).
--   * Stored rows without `cta_style` still return the defaults publicly.
--   * The function is only patched when its current definition matches the exact
--     Production definition (md5 637013403c20e505f5a89f4118f1ef25) or when the
--     patch was already applied (idempotent no-op).
-- Does not touch orders, inventory, shipping, COD, payments, Wompi, secrets or
-- any other function. CREATE OR REPLACE preserves owner, SECURITY DEFINER and ACLs.
BEGIN;

UPDATE public.store_settings
SET homepage_config = jsonb_set(
      homepage_config,
      '{cta_style}',
      COALESCE(homepage_config->'cta_style', jsonb_build_object('fill', '#7b1730', 'border', '#5b1024')),
      true
    ),
    updated_at = now()
WHERE id = 1
  AND jsonb_typeof(homepage_config) = 'object'
  AND NOT (homepage_config ? 'cta_style');

DO $migration$
DECLARE
  v_definition text;
  v_digest text;
  v_old text;
  v_count integer;
BEGIN
  v_definition := pg_get_functiondef('public.admin_save_homepage_config(jsonb)'::regprocedure);

  IF position('''cta_style''' in v_definition) > 0 THEN
    RAISE NOTICE 'admin_save_homepage_config already supports cta_style; no change.';
    RETURN;
  END IF;

  v_digest := pg_catalog.md5(v_definition);
  IF v_digest <> '637013403c20e505f5a89f4118f1ef25' THEN
    RAISE EXCEPTION 'Unexpected Production admin_save_homepage_config definition (md5 %); refusing to patch.', v_digest;
  END IF;

  -- 1. Root key count: allow 7..9 keys (cta_style is the ninth).
  v_old := 'NOT IN (7,8)';
  v_count := (length(v_definition) - length(replace(v_definition, v_old, ''))) / length(v_old);
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'Could not locate the unique homepage root key count anchor.';
  END IF;
  v_definition := replace(v_definition, v_old, 'NOT BETWEEN 6 AND 10');

  -- 2. Root key allowlist.
  v_old := '''presentation'',''labels'',''ticker'')';
  IF position(v_old in v_definition) = 0 THEN
    RAISE EXCEPTION 'Could not locate the homepage root allowlist anchor.';
  END IF;
  v_definition := replace(v_definition, v_old, '''presentation'',''labels'',''ticker'',''cta_style'')');

  -- 3. Legacy-save default: keep the stored value instead of resetting it.
  v_old := '  IF p_config IS NULL OR jsonb_typeof(p_config) IS DISTINCT FROM ''object''';
  IF position(v_old in v_definition) = 0 THEN
    RAISE EXCEPTION 'Could not locate the homepage root validation anchor for cta_style.';
  END IF;
  v_definition := replace(v_definition, v_old, $replacement$
  IF jsonb_typeof(p_config) = 'object' AND NOT (p_config ? 'cta_style') THEN
    p_config := jsonb_set(
      p_config,
      '{cta_style}',
      COALESCE(
        (SELECT s.homepage_config->'cta_style' FROM public.store_settings s WHERE s.id = 1),
        jsonb_build_object('fill', '#7b1730', 'border', '#5b1024')
      ),
      true
    );
  END IF;

  IF p_config IS NULL OR jsonb_typeof(p_config) IS DISTINCT FROM 'object'$replacement$);

  -- 4. Strict validation of the optional cta_style object.
  v_old := '  IF p_config ? ''presentation'' AND EXISTS (';
  IF position(v_old in v_definition) = 0 THEN
    RAISE EXCEPTION 'Could not locate the homepage cta_style validation insertion point.';
  END IF;
  v_definition := replace(v_definition, v_old, $replacement$
  IF jsonb_typeof(p_config->'cta_style') IS DISTINCT FROM 'object'
     OR (SELECT count(*) FROM jsonb_object_keys(p_config->'cta_style')) <> 2
     OR NOT (p_config->'cta_style' ?& ARRAY['fill','border']) THEN
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_CTA_STYLE_SHAPE_INVALID' USING ERRCODE='22023';
  END IF;
  IF jsonb_typeof(p_config->'cta_style'->'fill') IS DISTINCT FROM 'string'
     OR jsonb_typeof(p_config->'cta_style'->'border') IS DISTINCT FROM 'string'
     OR (p_config->'cta_style'->>'fill') !~ '^#[0-9a-f]{6}$'
     OR (p_config->'cta_style'->>'border') !~ '^#[0-9a-f]{6}$' THEN
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_CTA_STYLE_FIELD_INVALID' USING ERRCODE='22023';
  END IF;

  IF p_config ? 'presentation' AND EXISTS ($replacement$);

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
    'cta_style', jsonb_build_object(
      'fill', CASE WHEN v_config->'cta_style'->>'fill' ~ '^#[0-9a-f]{6}$' THEN v_config->'cta_style'->>'fill' ELSE '#7b1730' END,
      'border', CASE WHEN v_config->'cta_style'->>'border' ~ '^#[0-9a-f]{6}$' THEN v_config->'cta_style'->>'border' ELSE '#5b1024' END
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
