-- Synthetic PostgreSQL 17 fixture reproducing the real Sandbox (xfrxvpzmderenmudegqt)
-- contract needed by 20261129130000_sandbox_wompi_exceptional_approved_recovery.sql.
-- Columns, defaults, CHECKs, FKs and indexes were read from the Sandbox catalog on
-- 2026-11-29; reservation functions are copied verbatim from pg_get_functiondef.
-- No real data; never point this at Supabase.
DO $r$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $r$;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE SCHEMA IF NOT EXISTS auth;
CREATE TABLE IF NOT EXISTS auth.users (id uuid PRIMARY KEY);
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

CREATE TABLE public.products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  code text NOT NULL, name text NOT NULL, category text DEFAULT 'Otros',
  quantity integer NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  cost_price numeric(12,2), sale_price numeric(12,2), location text, image_url text,
  created_at timestamptz NOT NULL DEFAULT now(), colors text[], sizes text[],
  variants jsonb NOT NULL DEFAULT '[]'::jsonb, description text, size_guide text,
  size_guide_image text NOT NULL DEFAULT '',
  UNIQUE (user_id, code)
);
CREATE TABLE public.inventory_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  quantity integer NOT NULL CHECK (quantity > 0),
  reference text NOT NULL, status text NOT NULL DEFAULT 'PENDING',
  expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  color text NOT NULL DEFAULT '', size text NOT NULL DEFAULT ''
);
CREATE INDEX idx_inventory_reservations_expires ON public.inventory_reservations USING btree (expires_at);
CREATE INDEX idx_inventory_reservations_product ON public.inventory_reservations USING btree (product_id);
CREATE INDEX idx_inventory_reservations_reference ON public.inventory_reservations USING btree (reference);
CREATE INDEX inventory_reservations_active_idx ON public.inventory_reservations USING btree (product_id, status, expires_at);
CREATE INDEX inventory_reservations_reference_idx ON public.inventory_reservations USING btree (reference, status);
CREATE TABLE public.orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference text NOT NULL UNIQUE, customer_name text, phone text, city text, address text, neighborhood text,
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  subtotal bigint NOT NULL DEFAULT 0, shipping bigint NOT NULL DEFAULT 0, total bigint NOT NULL DEFAULT 0,
  payment_method text NOT NULL DEFAULT 'wompi', payment_status text NOT NULL DEFAULT 'PENDING',
  transaction_id text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  order_status text NOT NULL DEFAULT 'NUEVO', coupon_id uuid, coupon_code text, coupon_discount_total bigint DEFAULT 0,
  coupon_reconciliation_required boolean NOT NULL DEFAULT false,
  wompi_reconciliation_required boolean NOT NULL DEFAULT false
);
CREATE TABLE public.sirevya_wompi_inventory_reconciliation (
  transaction_id text PRIMARY KEY, reference text NOT NULL,
  amount_in_cents bigint NOT NULL CHECK (amount_in_cents > 0),
  currency text NOT NULL DEFAULT 'COP' CHECK (currency = 'COP'),
  verified_wompi_status text NOT NULL DEFAULT 'APPROVED' CHECK (verified_wompi_status = 'APPROVED'),
  reconciliation_status text NOT NULL DEFAULT 'NEEDS_REVIEW' CHECK (reconciliation_status = ANY (ARRAY['NEEDS_REVIEW','RESOLVED'])),
  reason text NOT NULL, details jsonb NOT NULL DEFAULT '{}'::jsonb,
  first_seen_at timestamptz NOT NULL DEFAULT now(), last_seen_at timestamptz NOT NULL DEFAULT now(), resolved_at timestamptz
);
CREATE TABLE public.storefront_wompi_checkout_requests (
  request_id uuid PRIMARY KEY,
  reference text NOT NULL CONSTRAINT storefront_wompi_request_reference_ck CHECK (reference ~ '^[A-Za-z0-9_-]{1,120}$'),
  snapshot_hash text NOT NULL CONSTRAINT storefront_wompi_request_snapshot_hash_ck CHECK (snapshot_hash ~ '^[0-9a-f]{64}$'),
  cart_hash text NOT NULL CONSTRAINT storefront_wompi_request_cart_hash_ck CHECK (cart_hash ~ '^[0-9a-f]{64}$'),
  customer_phone_hash text NOT NULL CONSTRAINT storefront_wompi_request_phone_hash_ck CHECK (customer_phone_hash ~ '^[0-9a-f]{64}$'),
  state text NOT NULL DEFAULT 'started' CONSTRAINT storefront_wompi_request_state_ck CHECK (state = ANY (ARRAY['started','lock_active','prepared','claimed','order_created','attempt_issued','published','cancelled','terminal','manual_recovery_required','no_transaction_verified'])),
  attempt_reference text,
  amount_in_cents bigint CONSTRAINT storefront_wompi_request_amount_ck CHECK (amount_in_cents IS NULL OR amount_in_cents > 0),
  order_created_by_request boolean NOT NULL DEFAULT false, expires_at timestamptz, published_at timestamptz,
  manual_verified_at timestamptz, cancel_requested_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.storefront_wompi_checkout_locks (
  reference text PRIMARY KEY CONSTRAINT storefront_wompi_checkout_reference_check CHECK (length(btrim(reference)) >= 1 AND length(btrim(reference)) <= 120),
  customer_phone_hash text NOT NULL CONSTRAINT storefront_wompi_checkout_phone_hash_check CHECK (customer_phone_hash ~ '^[0-9a-f]{64}$'),
  cart_hash text NOT NULL CONSTRAINT storefront_wompi_checkout_cart_hash_check CHECK (cart_hash ~ '^[0-9a-f]{64}$'),
  status text NOT NULL DEFAULT 'active' CONSTRAINT storefront_wompi_checkout_status_check CHECK (status = ANY (ARRAY['active','pending','terminal_grace','completed','released','expired'])),
  expires_at timestamptz NOT NULL, checkout_claimed_at timestamptz, transaction_id text, terminal_at timestamptz,
  reconciliation_required boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  checkout_request_id uuid CONSTRAINT storefront_wompi_lock_request_fk REFERENCES public.storefront_wompi_checkout_requests(request_id)
);
CREATE INDEX storefront_wompi_checkout_expiry_idx ON public.storefront_wompi_checkout_locks USING btree (expires_at) WHERE (status = ANY (ARRAY['active','terminal_grace']));
CREATE INDEX storefront_wompi_checkout_phone_status_idx ON public.storefront_wompi_checkout_locks USING btree (customer_phone_hash, status, expires_at);
CREATE TABLE public.storefront_wompi_payment_attempts (
  attempt_reference text PRIMARY KEY CONSTRAINT storefront_wompi_attempt_reference_ck CHECK (attempt_reference ~ '^SW-[A-F0-9]{32}$'),
  wompi_reference text NOT NULL CONSTRAINT storefront_wompi_external_reference_ck CHECK (wompi_reference ~ '^[A-Za-z0-9_-]{1,120}$'),
  is_legacy boolean NOT NULL DEFAULT false,
  order_reference text NOT NULL CONSTRAINT storefront_wompi_attempt_order_reference_ck CHECK (length(btrim(order_reference)) >= 1 AND length(btrim(order_reference)) <= 120),
  attempt_number integer NOT NULL CONSTRAINT storefront_wompi_attempt_number_ck CHECK (attempt_number > 0),
  environment text NOT NULL DEFAULT 'prod' CONSTRAINT storefront_wompi_attempt_environment_ck CHECK (environment = ANY (ARRAY['prod','test'])),
  amount_in_cents bigint NOT NULL CONSTRAINT storefront_wompi_attempt_amount_ck CHECK (amount_in_cents > 0),
  currency text NOT NULL DEFAULT 'COP' CONSTRAINT storefront_wompi_attempt_currency_ck CHECK (currency = 'COP'),
  cart_hash text NOT NULL CONSTRAINT storefront_wompi_attempt_cart_hash_ck CHECK (cart_hash ~ '^[0-9a-f]{64}$'),
  customer_phone_hash text NOT NULL CONSTRAINT storefront_wompi_attempt_phone_hash_ck CHECK (customer_phone_hash ~ '^[0-9a-f]{64}$'),
  status text NOT NULL DEFAULT 'INITIATED' CONSTRAINT storefront_wompi_attempt_status_ck CHECK (status = ANY (ARRAY['INITIATED','PENDING','APPROVED','DECLINED','VOIDED','ERROR','APPROVED_LATE','EXPIRED_BEFORE_SUBMISSION'])),
  transaction_id text, created_at timestamptz NOT NULL DEFAULT now(), verified_at timestamptz, terminal_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  checkout_request_id uuid CONSTRAINT storefront_wompi_attempt_request_fk REFERENCES public.storefront_wompi_checkout_requests(request_id),
  manual_disposition text CONSTRAINT storefront_wompi_manual_disposition_ck CHECK (manual_disposition IS NULL OR manual_disposition = ANY (ARRAY['NO_TRANSACTION_VERIFIED','EXPIRED_BEFORE_SUBMISSION'])),
  manual_verified_at timestamptz
);
CREATE UNIQUE INDEX storefront_wompi_attempt_current_wompi_reference_uq ON public.storefront_wompi_payment_attempts USING btree (wompi_reference) WHERE (is_legacy = false);
CREATE INDEX storefront_wompi_attempt_latest_idx ON public.storefront_wompi_payment_attempts USING btree (order_reference, attempt_number DESC);
CREATE UNIQUE INDEX storefront_wompi_attempt_order_number_uq ON public.storefront_wompi_payment_attempts USING btree (order_reference, attempt_number);
CREATE UNIQUE INDEX storefront_wompi_attempt_transaction_uq ON public.storefront_wompi_payment_attempts USING btree (transaction_id) WHERE (transaction_id IS NOT NULL);
CREATE UNIQUE INDEX storefront_wompi_attempt_open_order_uq ON public.storefront_wompi_payment_attempts USING btree (order_reference) WHERE ((status = ANY (ARRAY['INITIATED','PENDING'])) AND (manual_disposition IS NULL));
CREATE TABLE public.storefront_wompi_webhook_inbox (
  event_key text PRIMARY KEY CONSTRAINT storefront_wompi_webhook_inbox_key_ck CHECK (event_key ~ '^[0-9a-f]{64}$'),
  transaction_id text NOT NULL CONSTRAINT storefront_wompi_webhook_inbox_tx_ck CHECK (transaction_id ~ '^[A-Za-z0-9_-]{1,120}$'),
  wompi_reference text NOT NULL CONSTRAINT storefront_wompi_webhook_inbox_ref_ck CHECK (wompi_reference ~ '^[A-Za-z0-9_-]{1,120}$'),
  attempt_reference text CONSTRAINT storefront_wompi_webhook_inbox_attempt_ck CHECK (attempt_reference IS NULL OR attempt_reference ~ '^SW-[A-F0-9]{32}$'),
  order_reference text CONSTRAINT storefront_wompi_webhook_inbox_order_ck CHECK (order_reference IS NULL OR order_reference ~ '^(SBX-[A-Z0-9]{32}|JMRES-[A-Z0-9-]{20,120})$'),
  checkout_request_id uuid,
  provider_status text NOT NULL CONSTRAINT storefront_wompi_webhook_inbox_status_ck CHECK (length(provider_status) >= 1 AND length(provider_status) <= 40),
  amount_in_cents bigint NOT NULL CONSTRAINT storefront_wompi_webhook_inbox_amount_ck CHECK (amount_in_cents > 0),
  currency text NOT NULL CONSTRAINT storefront_wompi_webhook_inbox_currency_ck CHECK (currency = 'COP'),
  environment text NOT NULL CONSTRAINT storefront_wompi_webhook_inbox_environment_ck CHECK (environment = 'test'),
  event_timestamp text NOT NULL CONSTRAINT storefront_wompi_webhook_inbox_timestamp_ck CHECK (length(event_timestamp) >= 1 AND length(event_timestamp) <= 64),
  signature_checksum text NOT NULL CONSTRAINT storefront_wompi_webhook_inbox_checksum_ck CHECK (signature_checksum ~ '^[0-9a-f]{64}$'),
  processing_state text NOT NULL DEFAULT 'captured' CONSTRAINT storefront_wompi_webhook_inbox_processing_ck CHECK (processing_state = ANY (ARRAY['captured','bound','provider_verified','retryable','review','ignored','processed'])),
  last_error_code text CONSTRAINT storefront_wompi_webhook_inbox_error_ck CHECK (last_error_code IS NULL OR (length(last_error_code) >= 1 AND length(last_error_code) <= 100)),
  received_at timestamptz NOT NULL DEFAULT now(), provider_verified_at timestamptz, processed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX storefront_wompi_webhook_inbox_lookup_idx ON public.storefront_wompi_webhook_inbox USING btree (wompi_reference, environment, amount_in_cents, currency, transaction_id);
CREATE INDEX storefront_wompi_webhook_inbox_attempt_idx ON public.storefront_wompi_webhook_inbox USING btree (attempt_reference, received_at DESC) WHERE (attempt_reference IS NOT NULL);
DO $t$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['products','inventory_reservations','orders','sirevya_wompi_inventory_reconciliation',
    'storefront_wompi_checkout_requests','storefront_wompi_checkout_locks','storefront_wompi_payment_attempts','storefront_wompi_webhook_inbox'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END $t$;

-- Verbatim Sandbox definitions (pg_get_functiondef, 2026-11-29).
CREATE OR REPLACE FUNCTION public._storefront_coupon_normalized_phone(p_phone text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  SELECT CASE
    WHEN p.phone_digits ~ '^0057[0-9]{10}$' THEN substr(p.phone_digits,5)
    WHEN p.phone_digits ~ '^57[0-9]{10}$' THEN substr(p.phone_digits,3)
    ELSE p.phone_digits
  END
  FROM (SELECT regexp_replace(coalesce(p_phone,''),'[^0-9]','','g') AS phone_digits) AS p;
$function$;

CREATE OR REPLACE FUNCTION public.finalize_inventory_reservation(p_reference text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  r record;
  v_product public.products%ROWTYPE;
  v_variants jsonb;
  v_new_variants jsonb;
  v_total integer;
  v_stock integer;
  v_variant jsonb;
  v_legacy boolean;
  v_count integer := 0;
BEGIN
  IF COALESCE(trim(p_reference), '') = '' THEN
    RETURN jsonb_build_object('success', false, 'message', 'Referencia vacía');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('sirevya-ref:' || p_reference));

  FOR r IN
    SELECT ir.*
    FROM public.inventory_reservations ir
    WHERE ir.reference = p_reference
      AND ((ir.status = 'active' AND ir.expires_at > now())
        OR (ir.status = 'PENDING' AND ir.expires_at > now())
        OR ir.status = 'WHATSAPP_CONFIRMED')
    ORDER BY ir.product_id, COALESCE(ir.color, ''), COALESCE(ir.size, '')
    FOR UPDATE
  LOOP
    SELECT * INTO v_product
    FROM public.products p
    WHERE p.id = r.product_id
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'No existe el producto de la reserva %', r.id;
    END IF;
    v_legacy := upper(COALESCE(r.status, '')) IN ('PENDING', 'WHATSAPP_CONFIRMED');
    v_variants := COALESCE(v_product.variants, '[]'::jsonb);
    IF jsonb_typeof(v_variants) = 'array' AND jsonb_array_length(v_variants) > 0 THEN
      IF v_legacy THEN
        NULL;
      ELSE
        v_variant := NULL;
        SELECT GREATEST(0, COALESCE((x.value->>'stock')::integer, 0)), x.value
        INTO v_stock, v_variant
        FROM jsonb_array_elements(v_variants) AS x(value)
        WHERE lower(trim(COALESCE(x.value->>'color', ''))) = lower(trim(COALESCE(r.color, '')))
          AND lower(trim(COALESCE(x.value->>'size', ''))) = lower(trim(COALESCE(r.size, '')))
        LIMIT 1;
        IF v_variant IS NULL THEN
          RAISE EXCEPTION 'No se encontró la variante de color/talla del producto %', v_product.code;
        END IF;
        IF v_stock < r.quantity THEN
          RAISE EXCEPTION 'Stock insuficiente para finalizar %: disponibles %, solicitadas %', v_product.code, v_stock, r.quantity;
        END IF;
        SELECT COALESCE(jsonb_agg(
          CASE
            WHEN lower(trim(COALESCE(x.value->>'color', ''))) = lower(trim(COALESCE(r.color, '')))
             AND lower(trim(COALESCE(x.value->>'size', ''))) = lower(trim(COALESCE(r.size, '')))
            THEN jsonb_set(x.value, '{stock}', to_jsonb(GREATEST(0, COALESCE((x.value->>'stock')::integer, 0) - r.quantity)), true)
            ELSE x.value
          END ORDER BY x.ordinality), '[]'::jsonb)
        INTO v_new_variants
        FROM jsonb_array_elements(v_variants) WITH ORDINALITY AS x(value, ordinality);
        SELECT COALESCE(SUM(GREATEST(0, COALESCE((x.value->>'stock')::integer, 0))), 0)::integer
        INTO v_total
        FROM jsonb_array_elements(v_new_variants) AS x(value);
        UPDATE public.products
        SET variants = v_new_variants, quantity = v_total
        WHERE id = r.product_id;
      END IF;
    ELSIF NOT v_legacy THEN
      IF COALESCE(v_product.quantity, 0) < r.quantity THEN
        RAISE EXCEPTION 'Stock insuficiente para finalizar %', v_product.code;
      END IF;
      UPDATE public.products
      SET quantity = GREATEST(0, COALESCE(quantity, 0) - r.quantity)
      WHERE id = r.product_id;
    END IF;
    UPDATE public.inventory_reservations
    SET status = 'CONVERTED'
    WHERE id = r.id;
    v_count := v_count + 1;
  END LOOP;
  IF v_count = 0 THEN
    IF EXISTS (SELECT 1 FROM public.inventory_reservations WHERE reference = p_reference AND status = 'CONVERTED') THEN
      RETURN jsonb_build_object('success', true, 'already_finalized', true, 'reference', p_reference);
    END IF;
    RETURN jsonb_build_object('success', false, 'reference', p_reference, 'message', 'No hay una reserva vigente para finalizar; puede haber vencido o haberse liberado.');
  END IF;
  RETURN jsonb_build_object('success', true, 'reference', p_reference, 'items_finalized', v_count);
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('success', false, 'reference', p_reference, 'message', SQLERRM);
END;
$function$;

CREATE OR REPLACE FUNCTION public.confirm_inventory_reservation(p_reference text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
    RETURN public.finalize_inventory_reservation(p_reference);
END;
$function$;

CREATE OR REPLACE FUNCTION public.cleanup_inventory_reservations()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  r record;
  v_product public.products%ROWTYPE;
  v_variants jsonb;
  v_new_variants jsonb;
  v_total integer;
  v_found boolean;
BEGIN
  IF pg_catalog.current_setting('sirevya.inventory_cleanup_mode', true) IS DISTINCT FROM 'maintenance' THEN
    RETURN;
  END IF;

  UPDATE public.inventory_reservations
  SET status = 'EXPIRED'
  WHERE lower(COALESCE(status, '')) = 'active'
    AND expires_at <= now();
  FOR r IN
    SELECT ir.id, ir.product_id, ir.quantity, ir.color, ir.size
    FROM public.inventory_reservations ir
    WHERE upper(COALESCE(ir.status, '')) IN ('PENDING', 'WHATSAPP_RESERVED')
      AND ir.expires_at <= now()
    ORDER BY ir.product_id, ir.id
    FOR UPDATE SKIP LOCKED
  LOOP
    SELECT * INTO v_product FROM public.products p WHERE p.id = r.product_id FOR UPDATE;
    IF NOT FOUND THEN CONTINUE; END IF;
    v_variants := COALESCE(v_product.variants, '[]'::jsonb);
    v_found := false;
    IF jsonb_typeof(v_variants) = 'array'
       AND jsonb_array_length(v_variants) > 0
       AND (COALESCE(trim(r.color), '') <> '' OR COALESCE(trim(r.size), '') <> '') THEN
      SELECT EXISTS (
        SELECT 1 FROM jsonb_array_elements(v_variants) x(value)
        WHERE lower(trim(COALESCE(x.value->>'color', ''))) = lower(trim(COALESCE(r.color, '')))
          AND lower(trim(COALESCE(x.value->>'size', ''))) = lower(trim(COALESCE(r.size, '')))
      ) INTO v_found;
      IF NOT v_found THEN CONTINUE; END IF;
      SELECT COALESCE(jsonb_agg(
        CASE
          WHEN lower(trim(COALESCE(x.value->>'color', ''))) = lower(trim(COALESCE(r.color, '')))
           AND lower(trim(COALESCE(x.value->>'size', ''))) = lower(trim(COALESCE(r.size, '')))
          THEN jsonb_set(x.value, '{stock}', to_jsonb(GREATEST(0, COALESCE((x.value->>'stock')::integer, 0) + r.quantity)), true)
          ELSE x.value
        END ORDER BY x.ordinality), '[]'::jsonb)
      INTO v_new_variants
      FROM jsonb_array_elements(v_variants) WITH ORDINALITY x(value, ordinality);
      SELECT COALESCE(SUM(GREATEST(0, COALESCE((x.value->>'stock')::integer, 0))), 0)::integer
      INTO v_total FROM jsonb_array_elements(v_new_variants) x(value);
      UPDATE public.products SET variants = v_new_variants, quantity = v_total WHERE id = r.product_id;
    ELSE
      UPDATE public.products
      SET quantity = GREATEST(0, COALESCE(quantity, 0)) + GREATEST(0, r.quantity)
      WHERE id = r.product_id;
    END IF;
    UPDATE public.inventory_reservations
    SET status = 'EXPIRED'
    WHERE id = r.id
      AND upper(COALESCE(status, '')) IN ('PENDING', 'WHATSAPP_RESERVED');
  END LOOP;
END;
$function$;

CREATE OR REPLACE FUNCTION public.release_inventory_reservation(p_reference text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  update public.inventory_reservations
     set status = 'RELEASED'
   where reference = p_reference
     and lower(coalesce(status,'')) = 'active';
end;
$function$;

-- ACLs: finalizer postgres+service_role and cleanup/phone helper postgres-only (as read from Sandbox); confirm/release limited to service_role here.
REVOKE ALL ON FUNCTION public._storefront_coupon_normalized_phone(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.cleanup_inventory_reservations() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.finalize_inventory_reservation(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.confirm_inventory_reservation(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_inventory_reservation(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_inventory_reservation(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.confirm_inventory_reservation(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_inventory_reservation(text) TO service_role;
