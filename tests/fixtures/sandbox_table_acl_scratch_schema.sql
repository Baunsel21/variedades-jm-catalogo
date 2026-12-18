-- Isolated PostgreSQL 17 fixture that models the current Sandbox ACL baseline.
DO $roles$
BEGIN
  CREATE ROLE anon NOLOGIN;
EXCEPTION WHEN duplicate_object THEN NULL;
END
$roles$;
DO $roles$
BEGIN
  CREATE ROLE authenticated NOLOGIN;
EXCEPTION WHEN duplicate_object THEN NULL;
END
$roles$;
DO $roles$
BEGIN
  CREATE ROLE service_role NOLOGIN BYPASSRLS;
EXCEPTION WHEN duplicate_object THEN NULL;
END
$roles$;

CREATE SCHEMA IF NOT EXISTS auth;
CREATE OR REPLACE FUNCTION auth.uid()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
  SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;

CREATE OR REPLACE FUNCTION public.is_store_admin()
RETURNS boolean
LANGUAGE sql
STABLE
AS $$ SELECT true $$;

CREATE TABLE public.products (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL
);
CREATE TABLE public.inventory_reservations (
  id uuid PRIMARY KEY,
  status text NOT NULL
);
CREATE TABLE public.web_orders (
  id uuid PRIMARY KEY,
  status text NOT NULL
);

ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.web_orders ENABLE ROW LEVEL SECURITY;

CREATE POLICY products_own ON public.products
  FOR ALL TO authenticated
  USING (public.is_store_admin() AND user_id = auth.uid())
  WITH CHECK (public.is_store_admin() AND user_id = auth.uid());

CREATE POLICY "inventory reservations none" ON public.inventory_reservations
  FOR ALL TO anon, authenticated
  USING (false)
  WITH CHECK (false);

CREATE POLICY web_orders_authenticated_read ON public.web_orders
  FOR SELECT TO authenticated
  USING (public.is_store_admin());

CREATE POLICY web_orders_authenticated_update ON public.web_orders
  FOR UPDATE TO authenticated
  USING (public.is_store_admin())
  WITH CHECK (public.is_store_admin());

GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
-- Deliberately over-grant the fixture to model the live Sandbox ACL issue.
GRANT ALL PRIVILEGES ON TABLE public.products, public.inventory_reservations, public.web_orders TO PUBLIC;
INSERT INTO public.products VALUES ('00000000-0000-4000-8000-000000000001','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
INSERT INTO public.inventory_reservations VALUES ('00000000-0000-4000-8000-000000000002','EXPIRED');
INSERT INTO public.web_orders VALUES ('00000000-0000-4000-8000-000000000003','NUEVO');
