\set ON_ERROR_STOP on
CREATE EXTENSION IF NOT EXISTS pgcrypto;
DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE service_role NOLOGIN BYPASSRLS; EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE SCHEMA auth;
CREATE SCHEMA storage;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
INSERT INTO auth.users(id) VALUES
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
CREATE FUNCTION auth.uid() RETURNS uuid
LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION auth.uid() TO PUBLIC;

CREATE TABLE public.store_settings(
 id smallint NOT NULL PRIMARY KEY,
 admin_user_id uuid NOT NULL REFERENCES auth.users(id),
 updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid,
 storefront_coupons_enabled boolean NOT NULL DEFAULT true
);
INSERT INTO public.store_settings(id,admin_user_id,updated_by)
VALUES (1,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',NULL);
ALTER TABLE public.store_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.store_settings FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.is_store_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $$
 SELECT auth.uid() IS NOT NULL AND EXISTS(
   SELECT 1 FROM public.store_settings s WHERE s.id=1 AND s.admin_user_id=auth.uid()
 )
$$;
GRANT EXECUTE ON FUNCTION public.is_store_admin() TO authenticated;

CREATE TABLE public.categories(id bigint PRIMARY KEY,name text NOT NULL);
INSERT INTO public.categories(id,name) VALUES (101,'Category A'),(102,'Category B'),(103,'Category Hidden');
CREATE TABLE public.products(id uuid PRIMARY KEY,name text NOT NULL);
INSERT INTO public.products(id,name) VALUES
 ('11111111-1111-4111-8111-111111111111','Product A'),
 ('22222222-2222-4222-8222-222222222222','Product B');

CREATE TABLE storage.buckets(
 id text PRIMARY KEY,
 name text NOT NULL,
 public boolean NOT NULL DEFAULT false
);
INSERT INTO storage.buckets(id,name,public)
VALUES ('sirevya-sandbox-admin','sirevya-sandbox-admin',true),
       ('other-public-bucket','Other public bucket',true);
CREATE TABLE storage.objects(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 bucket_id text NOT NULL REFERENCES storage.buckets(id),
 name text NOT NULL,
 metadata jsonb NOT NULL DEFAULT '{}'::jsonb
);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION storage.foldername(p_name text) RETURNS text[]
LANGUAGE sql IMMUTABLE STRICT
AS $$ SELECT CASE WHEN array_length(string_to_array(p_name,'/'),1)>1
                  THEN (string_to_array(p_name,'/'))[1:array_length(string_to_array(p_name,'/'),1)-1]
                  ELSE ARRAY[]::text[] END $$;
GRANT USAGE ON SCHEMA storage TO anon,authenticated,service_role;
GRANT INSERT ON storage.objects TO authenticated;
GRANT EXECUTE ON FUNCTION storage.foldername(text) TO authenticated;
GRANT USAGE ON SCHEMA public TO anon,authenticated,service_role;
