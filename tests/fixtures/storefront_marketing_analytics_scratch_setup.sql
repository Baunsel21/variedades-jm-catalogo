\set ON_ERROR_STOP on

-- Esquema mínimo completamente sintético para el RPC de métricas.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA auth;

CREATE FUNCTION auth.uid()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;

CREATE TABLE public.store_settings (
  id smallint PRIMARY KEY,
  admin_user_id uuid
);
INSERT INTO public.store_settings (id, admin_user_id)
VALUES (1, '11111111-1111-4111-8111-111111111111');
