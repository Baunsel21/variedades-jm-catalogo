\set ON_ERROR_STOP on
CREATE TABLE public.storefront_cod_settings(
  id smallint PRIMARY KEY,
  enabled boolean NOT NULL,
  allowed_cities text[] NOT NULL DEFAULT ARRAY[]::text[]
);
INSERT INTO public.storefront_cod_settings(id,enabled,allowed_cities)
VALUES (1,true,ARRAY['Cali']::text[]);

CREATE OR REPLACE FUNCTION public.normalize_storefront_delivery_city(p_value text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path TO 'pg_catalog'
AS $function$
  SELECT btrim(regexp_replace(
    regexp_replace(normalize(lower(btrim(coalesce(p_value,''))),NFD),U&'[\0300-\036f]','','g'),
    '[[:space:],.]+',' ','g'
  ));
$function$;

CREATE OR REPLACE FUNCTION public.storefront_cod_city_allowed(p_city text)
RETURNS boolean LANGUAGE sql STABLE AS $function$ SELECT true $function$;
