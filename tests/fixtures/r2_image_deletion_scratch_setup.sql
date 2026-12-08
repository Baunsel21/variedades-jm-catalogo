DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END;
$roles$;

CREATE SCHEMA auth;
CREATE FUNCTION auth.uid()
RETURNS uuid
LANGUAGE sql
STABLE
AS $function$
  SELECT NULLIF(current_setting('request.jwt.claim.sub',true),'')::uuid
$function$;

CREATE TABLE public.products (
  id text PRIMARY KEY,
  image_url text,
  size_guide_image text,
  variants jsonb
);
CREATE TABLE public.product_images (
  id text PRIMARY KEY,
  product_id text,
  image_path text
);
CREATE TABLE public.orders (
  id text PRIMARY KEY,
  payment_method text,
  items jsonb
);
CREATE TABLE public.web_orders (
  id text PRIMARY KEY,
  items jsonb
);
CREATE TABLE public.web_order_tracking (
  id text PRIMARY KEY,
  tracking_url text
);
CREATE TABLE public.store_settings (
  id integer PRIMARY KEY,
  homepage_config jsonb
);
CREATE TABLE public.storefront_promotion_settings (
  id integer PRIMARY KEY,
  button_url text,
  floating_buttons_config jsonb
);
CREATE TABLE public.admin_history_actions (
  id integer PRIMARY KEY,
  metadata jsonb
);
CREATE TABLE public.sales (
  id integer PRIMARY KEY,
  product_name text,
  archived_at timestamptz
);
CREATE TABLE public.sirevya_telegram_outbox (
  id integer PRIMARY KEY,
  payload jsonb
);

CREATE FUNCTION public.is_store_admin()
RETURNS boolean
LANGUAGE sql
STABLE
AS $function$
  SELECT auth.uid() = '11111111-1111-1111-1111-111111111111'::uuid
$function$;
