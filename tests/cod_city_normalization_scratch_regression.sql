\set ON_ERROR_STOP on

DO $cali$
BEGIN
  UPDATE public.storefront_cod_settings SET enabled=true,allowed_cities=ARRAY['Cali']::text[] WHERE id=1;
  IF NOT public.storefront_cod_city_allowed('Cali.')
     OR NOT public.storefront_cod_city_allowed(' Cali  ')
     OR NOT public.storefront_cod_city_allowed('Cali,')
     OR public.storefront_cod_city_allowed('Bogotá')
     OR public.storefront_cod_city_allowed('Palmira') THEN
    RAISE EXCEPTION 'TEST FAILED: final punctuation or whitespace incorrectly rejects the allowed Cali city';
  END IF;
END
$cali$;

DO $cali_configured_alias$
BEGIN
  UPDATE public.storefront_cod_settings SET allowed_cities=ARRAY['Santiago de Cali']::text[] WHERE id=1;
  IF NOT public.storefront_cod_city_allowed('Cali')
     OR NOT public.storefront_cod_city_allowed('Cali Valle del Cauca')
     OR NOT public.storefront_cod_city_allowed('Santiago de Cali') THEN
    RAISE EXCEPTION 'TEST FAILED: canonical Cali inputs must match a configured Cali alias';
  END IF;
  UPDATE public.storefront_cod_settings SET allowed_cities=ARRAY['Cali Valle del Cauca']::text[] WHERE id=1;
  IF NOT public.storefront_cod_city_allowed('Cali')
     OR NOT public.storefront_cod_city_allowed('Santiago de Cali') THEN
    RAISE EXCEPTION 'TEST FAILED: configured Cali Valle del Cauca alias must match canonical Cali inputs';
  END IF;
END
$cali_configured_alias$;

DO $bogota$
BEGIN
  UPDATE public.storefront_cod_settings SET allowed_cities=ARRAY['Bogotá']::text[] WHERE id=1;
  IF NOT public.storefront_cod_city_allowed('Bogotá.')
     OR NOT public.storefront_cod_city_allowed('Bogota')
     OR NOT public.storefront_cod_city_allowed(U&'Bogota\0301') THEN
    RAISE EXCEPTION 'TEST FAILED: Unicode or final punctuation incorrectly rejects the allowed Bogotá city';
  END IF;
END
$bogota$;

DO $other_and_wildcard$
BEGIN
  UPDATE public.storefront_cod_settings SET allowed_cities=ARRAY['__other__']::text[] WHERE id=1;
  IF NOT public.storefront_cod_city_allowed('Villa de Leyva')
     OR NOT public.storefront_cod_city_allowed('Palmira')
     OR public.storefront_cod_city_allowed('Bogotá')
     OR public.storefront_cod_city_allowed('Cali')
     OR public.storefront_cod_city_allowed('') THEN
    RAISE EXCEPTION 'TEST FAILED: __other__ behavior changed';
  END IF;
  UPDATE public.storefront_cod_settings SET allowed_cities=ARRAY['*']::text[] WHERE id=1;
  IF NOT public.storefront_cod_city_allowed('Cualquier municipio')
     OR NOT public.storefront_cod_city_allowed('Cali')
     OR NOT public.storefront_cod_city_allowed('Bogotá')
     OR public.storefront_cod_city_allowed('  ') THEN
    RAISE EXCEPTION 'TEST FAILED: wildcard behavior changed';
  END IF;
  UPDATE public.storefront_cod_settings SET enabled=false WHERE id=1;
  IF public.storefront_cod_city_allowed('Cali') THEN
    RAISE EXCEPTION 'TEST FAILED: disabled COD still accepts a city';
  END IF;
END
$other_and_wildcard$;

SELECT 'PASS cod_city_normalization_scratch_regression' AS result;
