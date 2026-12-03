-- Rechaza destinos que quedan vacíos después de normalizar, sin reemplazar
-- la implementación vigente de la cotización ni alterar la RPC con cupón.
BEGIN;

DO $preflight$
DECLARE
  v_rpc oid := to_regprocedure('public.get_storefront_cart_quote(jsonb,text)');
  v_impl oid := to_regprocedure('public._get_storefront_cart_quote_impl_sandbox_20261203(jsonb,text)');
  v_target oid;
  v_returns_jsonb boolean;
  v_security_definer boolean;
  v_default_count integer;
  v_config text[];
  v_definition text;
BEGIN
  IF to_regprocedure('public.normalize_storefront_delivery_city(text)') IS NULL
     OR (v_rpc IS NULL AND v_impl IS NULL) THEN
    RAISE EXCEPTION 'Falta la RPC de cotización Sandbox o su normalizador de ciudades; migración cancelada.';
  END IF;

  v_target := coalesce(v_rpc,v_impl);
  SELECT p.prorettype='jsonb'::regtype,
         p.prosecdef,
         p.pronargdefaults,
         p.proconfig
    INTO v_returns_jsonb,v_security_definer,v_default_count,v_config
    FROM pg_catalog.pg_proc AS p
   WHERE p.oid=v_target;

  IF v_returns_jsonb IS DISTINCT FROM true
     OR v_security_definer IS DISTINCT FROM true
     OR v_default_count IS DISTINCT FROM 1
     OR NOT ('search_path=public, pg_temp'=ANY(coalesce(v_config,ARRAY[]::text[]))) THEN
    RAISE EXCEPTION 'El contrato de get_storefront_cart_quote(jsonb,text) no coincide con Sandbox; migración cancelada.';
  END IF;

  v_definition:=pg_get_functiondef(v_target);
  IF v_definition NOT ILIKE '%normalize_storefront_delivery_city%' THEN
    RAISE EXCEPTION 'La cotización Sandbox no contiene el normalizador esperado; migración cancelada.';
  END IF;
END;
$preflight$;

-- El nombre interno es exclusivo de esta corrección. En una repetición de la
-- migración se conserva el cuerpo ya renombrado y solo se vuelve a asegurar el wrapper.
DO $rename_body$
BEGIN
  IF to_regprocedure('public._get_storefront_cart_quote_impl_sandbox_20261203(jsonb,text)') IS NULL THEN
    EXECUTE 'ALTER FUNCTION public.get_storefront_cart_quote(jsonb,text) RENAME TO _get_storefront_cart_quote_impl_sandbox_20261203';
  END IF;
END;
$rename_body$;

REVOKE ALL ON FUNCTION public._get_storefront_cart_quote_impl_sandbox_20261203(jsonb,text)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.get_storefront_cart_quote(
  p_items jsonb,
  p_city text DEFAULT ''::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public','pg_temp'
AS $function$
DECLARE
  v_normalized_city text;
BEGIN
  v_normalized_city:=public.normalize_storefront_delivery_city(p_city);
  IF coalesce(v_normalized_city,'')='' THEN
    RETURN jsonb_build_object(
      'success',false,
      'message','Selecciona tu ciudad para calcular el envío correctamente.'
    );
  END IF;

  RETURN public._get_storefront_cart_quote_impl_sandbox_20261203(p_items,p_city);
END;
$function$;

REVOKE ALL ON FUNCTION public.get_storefront_cart_quote(jsonb,text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_storefront_cart_quote(jsonb,text) TO anon;
GRANT EXECUTE ON FUNCTION public.get_storefront_cart_quote(jsonb,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_storefront_cart_quote(jsonb,text) TO service_role;

COMMIT;
