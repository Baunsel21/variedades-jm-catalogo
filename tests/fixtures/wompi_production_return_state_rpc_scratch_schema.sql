\set ON_ERROR_STOP on

-- Test-only subset of the already-reviewed Production catalog contract.
-- All values and rows are synthetic. This file runs only in a disposable local
-- PostgreSQL database; it does not connect to Supabase or Wompi.
DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='anon') THEN
    EXECUTE 'CREATE ROLE anon NOLOGIN';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='authenticated') THEN
    EXECUTE 'CREATE ROLE authenticated NOLOGIN';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='service_role') THEN
    EXECUTE 'CREATE ROLE service_role NOLOGIN';
  END IF;
END;
$roles$;

CREATE SCHEMA IF NOT EXISTS extensions AUTHORIZATION postgres;
CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
GRANT USAGE ON SCHEMA public,auth,extensions TO anon,authenticated,service_role;

-- Minimal inventory quantity sentinel. The candidate RPC must not change it.
CREATE TABLE public.products (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id),
  code text NOT NULL,
  name text NOT NULL,
  quantity integer NOT NULL CHECK (quantity >= 0)
);

-- Only the columns consumed by the candidate RPC plus the coupon fields needed
-- to snapshot and prove that payment/coupon reconciliation data stays intact.
CREATE TABLE public.orders (
  reference text PRIMARY KEY,
  items jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  subtotal bigint NOT NULL DEFAULT 0,
  shipping bigint NOT NULL DEFAULT 0,
  total bigint NOT NULL,
  payment_method text NOT NULL,
  payment_status text NOT NULL,
  city text,
  transaction_id text,
  phone text,
  coupon_id uuid,
  coupon_code text,
  coupon_discount_total bigint DEFAULT 0,
  wompi_reconciliation_required boolean NOT NULL DEFAULT false,
  coupon_reconciliation_required boolean NOT NULL DEFAULT false
);

CREATE TABLE public.inventory_reservations (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id uuid NOT NULL REFERENCES public.products(id),
  quantity integer NOT NULL CHECK (quantity > 0),
  reference text NOT NULL,
  status text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  color text,
  size text
);

-- Minimal coupon sentinels are included only for the explicit no-coupon-write
-- assertion; they are not RPC dependencies and contain synthetic rows only.
CREATE TABLE public.storefront_coupons (
  id uuid PRIMARY KEY,
  code text NOT NULL,
  discount_type text NOT NULL,
  discount_value bigint NOT NULL,
  minimum_subtotal bigint NOT NULL DEFAULT 0,
  global_limit integer,
  per_customer_limit integer,
  starts_at timestamptz,
  end_at timestamptz,
  enabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  CONSTRAINT storefront_coupons_discount_type_check
    CHECK (discount_type IN ('percent','fixed_amount')),
  CONSTRAINT storefront_coupons_discount_value_check
    CHECK ((discount_type='percent' AND discount_value BETWEEN 1 AND 100)
      OR (discount_type='fixed_amount' AND discount_value>0))
);
CREATE TABLE public.storefront_coupon_redemptions (
  id uuid PRIMARY KEY,
  coupon_id uuid NOT NULL REFERENCES public.storefront_coupons(id) ON DELETE RESTRICT,
  code text NOT NULL,
  channel text NOT NULL,
  reference text NOT NULL,
  customer_hash text NOT NULL,
  discount_total bigint NOT NULL,
  status text NOT NULL DEFAULT 'reserved',
  expires_at timestamptz NOT NULL,
  reconciliation_required boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  redeemed_at timestamptz,
  released_at timestamptz,
  released_attempt_reference text
);

CREATE TABLE public.storefront_wompi_checkout_requests (
  request_id uuid PRIMARY KEY,
  reference text NOT NULL,
  snapshot_hash text NOT NULL,
  cart_hash text NOT NULL,
  customer_phone_hash text NOT NULL,
  state text NOT NULL DEFAULT 'started',
  attempt_reference text,
  amount_in_cents bigint,
  order_created_by_request boolean NOT NULL DEFAULT false,
  expires_at timestamptz,
  published_at timestamptz,
  manual_verified_at timestamptz,
  cancel_requested_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT storefront_wompi_request_reference_ck CHECK (reference ~ '^[A-Za-z0-9_-]{1,120}$'),
  CONSTRAINT storefront_wompi_request_snapshot_hash_ck CHECK (snapshot_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT storefront_wompi_request_cart_hash_ck CHECK (cart_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT storefront_wompi_request_phone_hash_ck CHECK (customer_phone_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT storefront_wompi_request_state_ck CHECK (state IN (
    'started','lock_active','prepared','claimed','order_created','attempt_issued','published',
    'cancelled','terminal','manual_recovery_required','no_transaction_verified'
  )),
  CONSTRAINT storefront_wompi_request_amount_ck CHECK (amount_in_cents IS NULL OR amount_in_cents > 0)
);
CREATE UNIQUE INDEX storefront_wompi_request_active_reference_uq
  ON public.storefront_wompi_checkout_requests(reference)
  WHERE state IN ('started','lock_active','prepared','claimed','order_created');
CREATE INDEX storefront_wompi_request_state_updated_idx
  ON public.storefront_wompi_checkout_requests(state,updated_at);

CREATE TABLE public.storefront_wompi_checkout_locks (
  reference text PRIMARY KEY,
  customer_phone_hash text NOT NULL,
  cart_hash text NOT NULL,
  status text NOT NULL DEFAULT 'active',
  expires_at timestamptz NOT NULL,
  checkout_claimed_at timestamptz,
  transaction_id text,
  terminal_at timestamptz,
  reconciliation_required boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  checkout_request_id uuid REFERENCES public.storefront_wompi_checkout_requests(request_id),
  CONSTRAINT storefront_wompi_checkout_reference_check CHECK (length(btrim(reference)) BETWEEN 1 AND 120),
  CONSTRAINT storefront_wompi_checkout_phone_hash_check CHECK (customer_phone_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT storefront_wompi_checkout_cart_hash_check CHECK (cart_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT storefront_wompi_checkout_status_check CHECK (status IN ('active','pending','terminal_grace','completed','released','expired'))
);
CREATE UNIQUE INDEX storefront_wompi_checkout_active_phone_uq
  ON public.storefront_wompi_checkout_locks(customer_phone_hash)
  WHERE status IN ('active','pending','terminal_grace');
CREATE INDEX storefront_wompi_checkout_expiry_idx
  ON public.storefront_wompi_checkout_locks(expires_at)
  WHERE status IN ('active','terminal_grace');

CREATE TABLE public.storefront_wompi_payment_attempts (
  attempt_reference text PRIMARY KEY,
  wompi_reference text NOT NULL,
  is_legacy boolean NOT NULL DEFAULT false,
  order_reference text NOT NULL,
  attempt_number integer NOT NULL,
  environment text NOT NULL DEFAULT 'prod',
  amount_in_cents bigint NOT NULL,
  currency text NOT NULL DEFAULT 'COP',
  cart_hash text NOT NULL,
  customer_phone_hash text NOT NULL,
  status text NOT NULL DEFAULT 'INITIATED',
  transaction_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  verified_at timestamptz,
  terminal_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  checkout_request_id uuid REFERENCES public.storefront_wompi_checkout_requests(request_id),
  manual_disposition text,
  manual_verified_at timestamptz,
  CONSTRAINT storefront_wompi_attempt_reference_ck CHECK (attempt_reference ~ '^SW-[A-F0-9]{32}$'),
  CONSTRAINT storefront_wompi_external_reference_ck CHECK (wompi_reference ~ '^[A-Za-z0-9_-]{1,120}$'),
  CONSTRAINT storefront_wompi_attempt_order_reference_ck CHECK (length(btrim(order_reference)) BETWEEN 1 AND 120),
  CONSTRAINT storefront_wompi_attempt_number_ck CHECK (attempt_number > 0),
  CONSTRAINT storefront_wompi_attempt_environment_ck CHECK (environment IN ('prod','test')),
  CONSTRAINT storefront_wompi_attempt_amount_ck CHECK (amount_in_cents > 0),
  CONSTRAINT storefront_wompi_attempt_currency_ck CHECK (currency = 'COP'),
  CONSTRAINT storefront_wompi_attempt_cart_hash_ck CHECK (cart_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT storefront_wompi_attempt_phone_hash_ck CHECK (customer_phone_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT storefront_wompi_attempt_status_ck CHECK (status IN ('INITIATED','PENDING','APPROVED','DECLINED','VOIDED','ERROR','APPROVED_LATE')),
  CONSTRAINT storefront_wompi_manual_disposition_ck CHECK (manual_disposition IS NULL OR manual_disposition='NO_TRANSACTION_VERIFIED')
);
CREATE UNIQUE INDEX storefront_wompi_attempt_order_number_uq
  ON public.storefront_wompi_payment_attempts(order_reference,attempt_number);
CREATE UNIQUE INDEX storefront_wompi_attempt_current_wompi_reference_uq
  ON public.storefront_wompi_payment_attempts(wompi_reference)
  WHERE is_legacy=false;
CREATE UNIQUE INDEX storefront_wompi_attempt_transaction_uq
  ON public.storefront_wompi_payment_attempts(transaction_id)
  WHERE transaction_id IS NOT NULL;
CREATE UNIQUE INDEX storefront_wompi_attempt_open_order_uq
  ON public.storefront_wompi_payment_attempts(order_reference)
  WHERE status IN ('INITIATED','PENDING') AND manual_disposition IS NULL;
CREATE INDEX storefront_wompi_attempt_request_idx
  ON public.storefront_wompi_payment_attempts(checkout_request_id,attempt_number DESC)
  WHERE checkout_request_id IS NOT NULL;

-- Match the existing RLS/revocation model. The RPC owner is postgres; the
-- caller service_role receives only RPC execution (plus baseline attempt SELECT).
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storefront_coupons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storefront_coupon_redemptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storefront_wompi_checkout_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storefront_wompi_checkout_locks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storefront_wompi_payment_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.products,public.orders,public.inventory_reservations,
  public.storefront_coupons,public.storefront_coupon_redemptions,
  public.storefront_wompi_checkout_requests,public.storefront_wompi_checkout_locks,
  public.storefront_wompi_payment_attempts
  FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON TABLE public.storefront_wompi_payment_attempts TO service_role;

CREATE FUNCTION public._storefront_coupon_normalized_phone(p_phone text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
  SELECT CASE
    WHEN p.phone_digits ~ '^0057[0-9]{10}$' THEN substr(p.phone_digits,5)
    WHEN p.phone_digits ~ '^57[0-9]{10}$' THEN substr(p.phone_digits,3)
    ELSE p.phone_digits
  END
  FROM (SELECT regexp_replace(coalesce(p_phone,''),'[^0-9]','','g') AS phone_digits) AS p;
$function$;
ALTER FUNCTION public._storefront_coupon_normalized_phone(text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public._storefront_coupon_normalized_phone(text)
  FROM PUBLIC,anon,authenticated,service_role;


-- Minimal baseline signatures let this isolated read-RPC scratch runner verify
-- the safe wrappers without pulling unrelated checkout business migrations.
CREATE FUNCTION public.publish_storefront_wompi_checkout_request(
  p_request_id uuid,p_snapshot_hash text,p_attempt_reference text,
  p_amount_in_cents bigint,p_expiration_time timestamptz
) RETURNS jsonb LANGUAGE sql SECURITY DEFINER
SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$ SELECT jsonb_build_object('success',false,'code','SCRATCH_BASE_PUBLISH_UNUSED'); $function$;
ALTER FUNCTION public.publish_storefront_wompi_checkout_request(uuid,text,text,bigint,timestamptz) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.publish_storefront_wompi_checkout_request(uuid,text,text,bigint,timestamptz)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.publish_storefront_wompi_checkout_request(uuid,text,text,bigint,timestamptz)
  TO service_role;

CREATE FUNCTION public.advance_storefront_wompi_checkout_request(
  p_request_id uuid,p_snapshot_hash text,p_step text,p_args jsonb
) RETURNS jsonb LANGUAGE sql SECURITY DEFINER
SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$ SELECT jsonb_build_object('success',false,'code','SCRATCH_BASE_ADVANCE_UNUSED'); $function$;
ALTER FUNCTION public.advance_storefront_wompi_checkout_request(uuid,text,text,jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.advance_storefront_wompi_checkout_request(uuid,text,text,jsonb)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.advance_storefront_wompi_checkout_request(uuid,text,text,jsonb)
  TO service_role;

CREATE FUNCTION public.start_storefront_wompi_checkout_request(
  p_request_id uuid,p_reference text,p_snapshot_hash text,p_cart_hash text,p_customer_phone_hash text
) RETURNS jsonb LANGUAGE sql SECURITY DEFINER
SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$ SELECT jsonb_build_object('success',false,'code','SCRATCH_BASE_START_UNUSED'); $function$;
ALTER FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text)
  TO service_role;
