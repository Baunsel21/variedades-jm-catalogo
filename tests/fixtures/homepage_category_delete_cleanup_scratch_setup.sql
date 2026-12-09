\set ON_ERROR_STOP on
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid
LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;

CREATE TABLE public.store_settings(
  id smallint PRIMARY KEY,
  admin_user_id uuid NOT NULL,
  homepage_config jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
INSERT INTO public.store_settings(id,admin_user_id,homepage_config)
VALUES (
  1,
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  '{
    "version": 1,
    "slide_interval_ms": 5000,
    "banners": [
      {"id":"11111111-1111-4111-8111-111111111111","title":"Banner a retirar","link_type":"category","link_category_id":"101","link_product_id":null,"link_section_key":null,"external_url":"","sort_order":0,"active":true},
      {"id":"22222222-2222-4222-8222-222222222222","title":"Banner a conservar","link_type":"category","link_category_id":"102","link_product_id":null,"link_section_key":null,"external_url":"","sort_order":1,"active":true}
    ],
    "categories": [
      {"category_id":"101","display_name":"Eliminar","active":true,"sort_order":0},
      {"category_id":"102","display_name":"Conservar","active":true,"sort_order":1}
    ],
    "sections": []
  }'::jsonb
);

CREATE FUNCTION public.is_store_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $$ SELECT auth.uid() IS NOT NULL AND EXISTS(SELECT 1 FROM public.store_settings s WHERE s.id=1 AND s.admin_user_id=auth.uid()) $$;

CREATE TABLE public.categories(id bigint PRIMARY KEY,name text NOT NULL);
INSERT INTO public.categories(id,name) VALUES (101,'Eliminar'),(102,'Conservar');
CREATE TABLE public.products(id uuid PRIMARY KEY,name text NOT NULL,category text);
INSERT INTO public.products(id,name,category)
VALUES ('33333333-3333-4333-8333-333333333333','Producto de control','Conservar');

CREATE FUNCTION public.admin_delete_category(p_name text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $function$
DECLARE v_user_id uuid:=auth.uid(); v_category_id public.categories.id%TYPE;
BEGIN
  IF NOT public.is_store_admin() THEN RETURN jsonb_build_object('success',false,'message','No tienes autorización.'); END IF;
  IF v_user_id IS NULL THEN RETURN jsonb_build_object('success',false,'message','Debes iniciar sesión.'); END IF;
  PERFORM pg_advisory_xact_lock(hashtext('jm_categories_order_lock'));
  SELECT c.id INTO v_category_id FROM public.categories c WHERE c.name=p_name FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'message','No se encontró la categoría.'); END IF;
  IF EXISTS(SELECT 1 FROM public.products p WHERE lower(trim(coalesce(p.category,'')))=lower(trim(p_name))) THEN
    RETURN jsonb_build_object('success',false,'message','No puedes eliminar esta categoría porque todavía tiene productos.');
  END IF;
  DELETE FROM public.categories WHERE id=v_category_id;
  RETURN jsonb_build_object('success',true,'message','Categoría eliminada.');
END;
$function$;
