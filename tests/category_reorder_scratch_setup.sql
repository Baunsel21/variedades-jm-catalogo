\set ON_ERROR_STOP on
CREATE SCHEMA auth;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
END $$;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid
LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO authenticated;
GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated;

CREATE TABLE public.store_settings (
  id smallint PRIMARY KEY,
  admin_user_id uuid
);
INSERT INTO public.store_settings(id, admin_user_id)
VALUES (1, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');

CREATE TABLE public.categories (
  id bigint PRIMARY KEY,
  name text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0
);
INSERT INTO public.categories(id,name,sort_order) VALUES
  (10,'Corsés',100),(20,'Conjuntos',200),(30,'Bodys',300);

CREATE OR REPLACE FUNCTION public.is_store_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public','pg_temp'
AS $$ SELECT auth.uid() IS NOT NULL AND EXISTS (
  SELECT 1 FROM public.store_settings
  WHERE id=1 AND admin_user_id=auth.uid()
) $$;
GRANT EXECUTE ON FUNCTION public.is_store_admin() TO authenticated;

\echo 'Applying candidate migration is handled by the runner.'
