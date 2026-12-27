BEGIN;

-- Favoritos fue eliminado del storefront y de la configuración activa.
-- Este default también debe quedar limpio para que una nueva fila de tienda
-- nunca vuelva a introducir la sección editorial retirada.
ALTER TABLE public.store_settings
  ALTER COLUMN homepage_config SET DEFAULT jsonb_build_object(
    'banners', '[]'::jsonb,
    'version', 1,
    'sections', jsonb_build_array(
      jsonb_build_object(
        'key', 'best_sellers',
        'title', 'Más vendidos',
        'active', false,
        'layout', 'rail',
        'sort_order', 0,
        'product_ids', '[]'::jsonb,
        'product_limit', 8,
        'show_view_more', true
      ),
      jsonb_build_object(
        'key', 'promotions',
        'title', 'Promociones',
        'active', false,
        'layout', 'rail',
        'sort_order', 1,
        'product_ids', '[]'::jsonb,
        'product_limit', 8,
        'show_view_more', true
      ),
      jsonb_build_object(
        'key', 'special_offers',
        'title', 'Ofertas especiales',
        'active', false,
        'layout', 'rail',
        'sort_order', 2,
        'product_ids', '[]'::jsonb,
        'product_limit', 8,
        'show_view_more', true
      )
    ),
    'categories', '[]'::jsonb,
    'slide_interval_ms', 7000
  );

DO $verify$
DECLARE
  v_default text;
BEGIN
  SELECT pg_get_expr(d.adbin, d.adrelid)
    INTO v_default
    FROM pg_attrdef d
    JOIN pg_class c ON c.oid=d.adrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace
    JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum=d.adnum
   WHERE n.nspname='public'
     AND c.relname='store_settings'
     AND a.attname='homepage_config';

  IF v_default IS NULL OR position('favorites' in lower(v_default)) > 0 THEN
    RAISE EXCEPTION 'Favoritos sigue presente en el default de homepage_config.';
  END IF;
END;
$verify$;

COMMIT;
