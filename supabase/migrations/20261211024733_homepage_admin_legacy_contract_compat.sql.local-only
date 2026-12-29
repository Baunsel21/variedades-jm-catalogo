-- Keep older Production admin editors working while the newer editor adds ticker controls.
-- The legacy getter omits only ticker; the v2 getter returns the complete protected config.
-- Legacy saves preserve the exact existing ticker object rather than resetting administrator copy.
BEGIN;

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
  FROM public.store_settings s
  WHERE s.id = 1;

  IF v_config IS NULL THEN
    RETURN NULL;
  END IF;

  RETURN v_config - 'ticker';
END
$function$;

CREATE OR REPLACE FUNCTION public.admin_get_homepage_config_v2()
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
  FROM public.store_settings s
  WHERE s.id = 1;

  RETURN v_config;
END
$function$;

REVOKE ALL ON FUNCTION public.admin_get_homepage_config_v2() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_get_homepage_config_v2() TO authenticated;

DO $migration$
DECLARE
  v_definition text;
  v_old text;
  v_new text;
BEGIN
  v_definition := pg_get_functiondef('public.admin_save_homepage_config(jsonb)'::regprocedure);

  v_old := $old$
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
$old$;

  IF position(v_old in v_definition) = 0 THEN
    RAISE EXCEPTION 'Could not locate the homepage ticker default block for legacy-save compatibility.';
  END IF;

  v_new := $new$
  IF jsonb_typeof(p_config) = 'object' AND NOT (p_config ? 'ticker') THEN
    p_config := jsonb_set(
      p_config,
      '{ticker}',
      COALESCE(
        (SELECT s.homepage_config->'ticker' FROM public.store_settings s WHERE s.id = 1),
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
    );
  END IF;
$new$;

  v_definition := replace(v_definition, v_old, v_new);
  EXECUTE v_definition;
END
$migration$;

NOTIFY pgrst, 'reload schema';
COMMIT;
