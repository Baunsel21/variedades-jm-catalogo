DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END
$roles$;

CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE OR REPLACE FUNCTION auth.uid()
RETURNS uuid LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;

CREATE OR REPLACE FUNCTION public.is_store_admin()
RETURNS boolean LANGUAGE sql STABLE
AS $$ SELECT auth.uid()='10000000-0000-0000-0000-000000000001'::uuid $$;

INSERT INTO auth.users(id) VALUES ('10000000-0000-0000-0000-000000000001');
CREATE TABLE public.web_orders(id uuid PRIMARY KEY,payment_method text NOT NULL);
CREATE TABLE public.orders(id uuid PRIMARY KEY,payment_method text NOT NULL);
CREATE TABLE public.sirevya_telegram_outbox(dedupe_key text NOT NULL,status text NOT NULL);
