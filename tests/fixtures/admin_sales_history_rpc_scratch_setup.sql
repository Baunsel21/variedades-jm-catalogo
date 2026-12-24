SET search_path = pg_catalog, public;
CREATE SCHEMA IF NOT EXISTS auth;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF; END $$;
GRANT USAGE ON SCHEMA public,auth TO anon,authenticated,service_role;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
CREATE OR REPLACE FUNCTION public.is_store_admin() RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT coalesce(current_setting('test.is_store_admin',true),'false')='true'
$$;

CREATE TABLE public.clients(
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  name text NOT NULL,
  phone text
);
CREATE TABLE public.products(
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  code text NOT NULL,
  name text NOT NULL,
  category text NOT NULL,
  image_url text
);
CREATE TABLE public.sales(
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  product_id uuid,
  client_id uuid,
  product_code text NOT NULL,
  product_name text NOT NULL,
  quantity integer NOT NULL,
  sale_price numeric(14,2) NOT NULL,
  cost_price numeric(14,2) NOT NULL,
  sale_date date NOT NULL,
  color text NOT NULL DEFAULT '',
  size text NOT NULL DEFAULT '',
  operation_key uuid,
  archived_at timestamptz,
  created_at timestamptz NOT NULL
);
CREATE TABLE public.web_orders(
  id uuid PRIMARY KEY,
  customer_name text NOT NULL,
  customer_phone text NOT NULL,
  customer_email text NOT NULL,
  customer_city text NOT NULL,
  customer_address text NOT NULL,
  payment_method text NOT NULL,
  subtotal numeric(12,2) NOT NULL,
  shipping numeric(12,2) NOT NULL,
  total numeric(12,2) NOT NULL,
  items jsonb NOT NULL,
  status text NOT NULL,
  created_at timestamptz NOT NULL,
  client_reference text,
  inventory_reference text,
  archived_at timestamptz
);
CREATE TABLE public.orders(
  id uuid PRIMARY KEY,
  reference text NOT NULL,
  customer_name text,
  phone text,
  city text,
  address text,
  items jsonb NOT NULL,
  subtotal bigint NOT NULL,
  shipping bigint NOT NULL,
  total bigint NOT NULL,
  payment_method text NOT NULL,
  payment_status text NOT NULL,
  transaction_id text,
  coupon_code text,
  coupon_discount_total bigint,
  wompi_reconciliation_required boolean NOT NULL DEFAULT false,
  coupon_reconciliation_required boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL,
  updated_at timestamptz,
  archived_at timestamptz
);
CREATE TABLE public.admin_order_archive_entries(
  source text NOT NULL,
  order_id uuid NOT NULL,
  restored_at timestamptz
);
CREATE OR REPLACE FUNCTION public._admin_order_archive_wompi_safe(
  p_reference text,p_payment_method text,p_payment_status text,p_transaction_id text,
  p_total bigint,p_wompi_reconciliation_required boolean,p_coupon_reconciliation_required boolean
) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$ SELECT true $$;
