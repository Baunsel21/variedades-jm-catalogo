BEGIN;

DO $preflight$
BEGIN
  IF to_regclass('public.storefront_cod_settings') IS NULL
     OR to_regprocedure('public.normalize_storefront_delivery_city(text)') IS NULL
     OR to_regprocedure('public.storefront_cod_city_allowed(text)') IS NULL THEN
    RAISE EXCEPTION 'Sandbox COD city normalization prerequisites are missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute
     WHERE attrelid='public.storefront_cod_settings'::regclass
       AND attname='allowed_cities' AND attnum>0 AND NOT attisdropped
  ) THEN
    RAISE EXCEPTION 'Sandbox COD settings lack allowed_cities';
  END IF;
END
$preflight$;

CREATE OR REPLACE FUNCTION public.storefront_cod_city_allowed(p_city text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_enabled boolean;
  v_cities text[];
  v_key text;
  v_known text[]:=ARRAY['cali','bogota','medellin','barranquilla','cartagena','bucaramanga','pereira','armenia','manizales','cucuta','pasto']::text[];
BEGIN
  SELECT c.enabled,c.allowed_cities INTO v_enabled,v_cities
    FROM public.storefront_cod_settings AS c WHERE c.id=1;
  IF NOT coalesce(v_enabled,false) THEN RETURN false; END IF;
  v_key:=public.normalize_storefront_delivery_city(p_city);
  IF v_key IN ('santiago de cali','cali valle del cauca') THEN v_key:='cali'; END IF;
  IF v_key='' THEN RETURN false; END IF;
  IF '*'=ANY(coalesce(v_cities,ARRAY[]::text[])) THEN RETURN true; END IF;
  IF EXISTS (
    SELECT 1 FROM unnest(coalesce(v_cities,ARRAY[]::text[])) AS city_entry(city)
     WHERE CASE
       WHEN public.normalize_storefront_delivery_city(city_entry.city) IN ('santiago de cali','cali valle del cauca') THEN 'cali'
       ELSE public.normalize_storefront_delivery_city(city_entry.city)
     END = v_key
  ) THEN
    RETURN true;
  END IF;
  RETURN '__other__'=ANY(coalesce(v_cities,ARRAY[]::text[]))
     AND NOT(v_key=ANY(v_known));
END
$function$;

COMMIT;
