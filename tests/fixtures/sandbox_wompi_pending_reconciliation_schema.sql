DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END;
$roles$;

CREATE TABLE public.storefront_wompi_payment_attempts(
  attempt_reference text PRIMARY KEY,
  wompi_reference text NOT NULL,
  is_legacy boolean NOT NULL DEFAULT false,
  order_reference text NOT NULL,
  attempt_number integer NOT NULL,
  environment text NOT NULL DEFAULT 'test',
  amount_in_cents bigint NOT NULL,
  currency text NOT NULL DEFAULT 'COP',
  cart_hash text NOT NULL DEFAULT 'cart-hash',
  customer_phone_hash text NOT NULL,
  status text NOT NULL DEFAULT 'INITIATED',
  transaction_id text,
  manual_disposition text,
  created_at timestamptz NOT NULL DEFAULT now(),
  verified_at timestamptz,
  terminal_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.orders(
  reference text PRIMARY KEY,
  payment_method text NOT NULL,
  payment_status text NOT NULL,
  total numeric(12,2) NOT NULL,
  transaction_id text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.storefront_wompi_checkout_locks(
  reference text PRIMARY KEY,
  status text NOT NULL,
  expires_at timestamptz NOT NULL,
  transaction_id text,
  reconciliation_required boolean NOT NULL DEFAULT false,
  customer_phone_hash text NOT NULL
);

CREATE TABLE public.inventory_reservations(
  reference text NOT NULL,
  status text NOT NULL,
  expires_at timestamptz NOT NULL,
  quantity integer NOT NULL
);

CREATE TABLE public.products(
  id text PRIMARY KEY,
  quantity integer NOT NULL
);
