\set ON_ERROR_STOP on
CREATE EXTENSION IF NOT EXISTS pgcrypto;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END
$roles$;

CREATE SCHEMA auth;
CREATE SCHEMA storage;
GRANT USAGE ON SCHEMA auth TO anon,authenticated,service_role;
GRANT USAGE ON SCHEMA storage TO anon,authenticated,service_role;
GRANT USAGE ON SCHEMA public TO anon,authenticated,service_role;

CREATE TABLE auth.users(id uuid PRIMARY KEY);
INSERT INTO auth.users(id) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
CREATE FUNCTION auth.uid() RETURNS uuid
LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
GRANT EXECUTE ON FUNCTION auth.uid() TO PUBLIC;

CREATE TABLE public.store_settings(
  id smallint NOT NULL PRIMARY KEY,
  admin_user_id uuid NOT NULL REFERENCES auth.users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  storefront_coupons_enabled boolean NOT NULL DEFAULT true
);
INSERT INTO public.store_settings(id,admin_user_id)
VALUES (1,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
ALTER TABLE public.store_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.store_settings FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.is_store_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.store_settings s WHERE s.id=1 AND s.admin_user_id=auth.uid()
  )
$$;
REVOKE ALL ON FUNCTION public.is_store_admin() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.is_store_admin() TO authenticated;

-- Deliberately empty catalog tables: tests never invent product/category content.
CREATE TABLE public.categories(id bigint PRIMARY KEY,name text NOT NULL);
CREATE TABLE public.products(id uuid PRIMARY KEY,name text NOT NULL);

CREATE TABLE storage.buckets(
  id text PRIMARY KEY,
  name text NOT NULL UNIQUE,
  public boolean NOT NULL DEFAULT false,
  file_size_limit bigint,
  allowed_mime_types text[]
);
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
VALUES ('sirevya-sandbox-admin','sirevya-sandbox-admin',true,5242880,ARRAY['image/webp']::text[]);
CREATE TABLE storage.objects(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bucket_id text NOT NULL REFERENCES storage.buckets(id),
  name text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb
);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
GRANT INSERT ON storage.objects TO anon,authenticated;
CREATE FUNCTION storage.foldername(p_name text) RETURNS text[]
LANGUAGE sql IMMUTABLE STRICT
AS $$
  SELECT CASE WHEN array_length(string_to_array(p_name,'/'),1)>1
              THEN (string_to_array(p_name,'/'))[1:array_length(string_to_array(p_name,'/'),1)-1]
              ELSE ARRAY[]::text[] END
$$;
GRANT EXECUTE ON FUNCTION storage.foldername(text) TO anon,authenticated,service_role;
