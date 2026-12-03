\set ON_ERROR_STOP on
DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE service_role NOLOGIN BYPASSRLS; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid
LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION auth.uid() TO PUBLIC;

CREATE TABLE public.store_settings(
  id smallint PRIMARY KEY,
  admin_user_id uuid,
  storefront_coupons_enabled boolean NOT NULL DEFAULT true
);
CREATE TABLE public.products(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  code text NOT NULL,
  name text NOT NULL,
  category text NOT NULL,
  quantity integer NOT NULL DEFAULT 0,
  sale_price numeric NOT NULL DEFAULT 0
);
CREATE TABLE public.storefront_shipping_settings(
  id smallint PRIMARY KEY,
  national_shipping_cost bigint NOT NULL,
  free_shipping_threshold bigint,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
CREATE TABLE public.storefront_shipping_rules(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL,
  name text NOT NULL,
  priority integer NOT NULL DEFAULT 0,
  shipping_cost bigint NOT NULL,
  free_shipping_threshold bigint,
  enabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
CREATE TABLE public.storefront_shipping_rule_destinations(
  rule_id uuid NOT NULL REFERENCES public.storefront_shipping_rules(id) ON DELETE CASCADE,
  destination text NOT NULL,
  destination_key text NOT NULL,
  PRIMARY KEY(rule_id,destination_key)
);
CREATE TABLE public.storefront_coupons(id uuid PRIMARY KEY DEFAULT gen_random_uuid());
INSERT INTO auth.users(id) VALUES('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
INSERT INTO public.store_settings(id,admin_user_id,storefront_coupons_enabled)
VALUES(1,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true);
INSERT INTO public.storefront_shipping_settings(id,national_shipping_cost,free_shipping_threshold)
VALUES(1,12500,130000);
INSERT INTO public.products(id,user_id,code,name,category,quantity,sale_price) VALUES
('10000000-0000-4000-8000-000000000001','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','TEST-CAT-A','Test product A','TEST Categoría A',2,1000),
('10000000-0000-4000-8000-000000000002','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','TEST-CAT-B','Test product B','TEST Categoría B',3,2000);

CREATE OR REPLACE FUNCTION public.is_store_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,auth,pg_temp
AS $$ SELECT auth.uid() IS NOT NULL AND EXISTS(
  SELECT 1 FROM public.store_settings s WHERE s.id=1 AND s.admin_user_id=auth.uid()
) $$;
GRANT EXECUTE ON FUNCTION public.is_store_admin() TO authenticated;
CREATE OR REPLACE FUNCTION public.normalize_storefront_delivery_city(p_value text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog
AS $$ SELECT lower(btrim(coalesce(p_value,''))) $$;
CREATE OR REPLACE FUNCTION public.get_public_storefront_shipping_settings() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp
AS $$ SELECT jsonb_build_object('success',true,'national_shipping_cost',12500,'free_shipping_threshold',130000) $$;
