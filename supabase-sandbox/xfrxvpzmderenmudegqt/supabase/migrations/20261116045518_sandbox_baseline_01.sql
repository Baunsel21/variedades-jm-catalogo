SET search_path = pg_catalog, public;
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
GRANT USAGE ON SCHEMA public,extensions TO anon,authenticated,service_role;
CREATE TABLE public.inventory_reservations(
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  product_id uuid NOT NULL,
  quantity integer NOT NULL,
  reference text NOT NULL,
  status text DEFAULT 'PENDING'::text NOT NULL,
  expires_at timestamp with time zone NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  color text DEFAULT ''::text NOT NULL,
  size text DEFAULT ''::text NOT NULL
);
CREATE TABLE public.orders(
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  reference text NOT NULL,
  customer_name text,
  phone text,
  city text,
  address text,
  neighborhood text,
  items jsonb DEFAULT '[]'::jsonb NOT NULL,
  subtotal bigint DEFAULT 0 NOT NULL,
  shipping bigint DEFAULT 0 NOT NULL,
  total bigint DEFAULT 0 NOT NULL,
  payment_method text DEFAULT 'wompi'::text NOT NULL,
  payment_status text DEFAULT 'PENDING'::text NOT NULL,
  transaction_id text,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  order_status text DEFAULT 'NUEVO'::text NOT NULL,
  coupon_id uuid,
  coupon_code text,
  coupon_discount_total bigint DEFAULT 0,
  coupon_reconciliation_required boolean DEFAULT false NOT NULL,
  wompi_reconciliation_required boolean DEFAULT false NOT NULL
);
CREATE TABLE public.products(
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid DEFAULT auth.uid() NOT NULL,
  code text NOT NULL,
  name text NOT NULL,
  category text DEFAULT 'Otros'::text NOT NULL,
  quantity integer DEFAULT 0 NOT NULL,
  cost_price numeric(12,2) DEFAULT 0 NOT NULL,
  sale_price numeric(12,2) DEFAULT 0 NOT NULL,
  location text,
  image_url text,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  colors text[] DEFAULT '{}'::text[] NOT NULL,
  sizes text[] DEFAULT '{}'::text[] NOT NULL,
  variants jsonb DEFAULT '[]'::jsonb NOT NULL,
  description text DEFAULT ''::text NOT NULL,
  size_guide text DEFAULT ''::text NOT NULL,
  size_guide_image text DEFAULT ''::text NOT NULL
);
CREATE TABLE public.store_settings(
  id smallint DEFAULT 1 NOT NULL,
  online_payments_enabled boolean DEFAULT true NOT NULL,
  admin_user_id uuid,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_by uuid,
  storefront_coupons_enabled boolean DEFAULT true NOT NULL
);
CREATE TABLE public.storefront_cod_settings(
  id smallint DEFAULT 1 NOT NULL,
  enabled boolean DEFAULT true NOT NULL,
  allowed_cities text[] DEFAULT ARRAY['Cali'::text] NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_by uuid
);
CREATE TABLE public.storefront_coupon_redemptions(
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  coupon_id uuid NOT NULL,
  code text NOT NULL,
  channel text NOT NULL,
  reference text NOT NULL,
  customer_hash text NOT NULL,
  discount_total bigint NOT NULL,
  status text DEFAULT 'reserved'::text NOT NULL,
  expires_at timestamp with time zone NOT NULL,
  reconciliation_required boolean DEFAULT false NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  redeemed_at timestamp with time zone,
  released_at timestamp with time zone,
  released_attempt_reference text
);
CREATE TABLE public.storefront_coupons(
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  code text NOT NULL,
  discount_type text NOT NULL,
  discount_value bigint NOT NULL,
  minimum_subtotal bigint DEFAULT 0 NOT NULL,
  global_limit integer,
  per_customer_limit integer,
  starts_at timestamp with time zone,
  end_at timestamp with time zone,
  enabled boolean DEFAULT false NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_by uuid
);
CREATE TABLE public.storefront_product_combos(
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  product_a_id uuid,
  product_b_id uuid,
  title character varying(90) DEFAULT 'Completa el look'::character varying NOT NULL,
  message character varying(240) DEFAULT 'Combina estos productos para completar tu estilo.'::character varying NOT NULL,
  button_label character varying(32) DEFAULT 'Ver combinación'::character varying NOT NULL,
  enabled boolean DEFAULT false NOT NULL,
  start_at timestamp with time zone,
  end_at timestamp with time zone,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_by uuid,
  rule_type text DEFAULT 'product_pair'::text NOT NULL,
  category_a text,
  category_b text,
  discount_type text DEFAULT 'none'::text NOT NULL,
  discount_value numeric(12,2) DEFAULT 0 NOT NULL,
  combo_price numeric(12,2),
  display_location text DEFAULT 'home'::text NOT NULL,
  display_category text,
  priority integer DEFAULT 0 NOT NULL,
  time_zone text DEFAULT 'America/Bogota'::text NOT NULL
);
CREATE TABLE public.storefront_shipping_rule_destinations(
  rule_id uuid NOT NULL,
  destination text NOT NULL,
  destination_key text NOT NULL
);
CREATE TABLE public.storefront_shipping_rules(
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  scope text NOT NULL,
  name text NOT NULL,
  priority integer DEFAULT 0 NOT NULL,
  shipping_cost bigint NOT NULL,
  free_shipping_threshold bigint,
  enabled boolean DEFAULT false NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_by uuid
);
CREATE TABLE public.storefront_shipping_settings(
  id smallint DEFAULT 1 NOT NULL,
  national_shipping_cost bigint DEFAULT 15000 NOT NULL,
  free_shipping_threshold bigint,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_by uuid
);
CREATE TABLE public.storefront_wompi_checkout_locks(
  reference text NOT NULL,
  customer_phone_hash text NOT NULL,
  cart_hash text NOT NULL,
  status text DEFAULT 'active'::text NOT NULL,
  expires_at timestamp with time zone NOT NULL,
  checkout_claimed_at timestamp with time zone,
  transaction_id text,
  terminal_at timestamp with time zone,
  reconciliation_required boolean DEFAULT false NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.storefront_wompi_payment_attempts(
  attempt_reference text NOT NULL,
  wompi_reference text NOT NULL,
  is_legacy boolean DEFAULT false NOT NULL,
  order_reference text NOT NULL,
  attempt_number integer NOT NULL,
  environment text DEFAULT 'prod'::text NOT NULL,
  amount_in_cents bigint NOT NULL,
  currency text DEFAULT 'COP'::text NOT NULL,
  cart_hash text NOT NULL,
  customer_phone_hash text NOT NULL,
  status text DEFAULT 'INITIATED'::text NOT NULL,
  transaction_id text,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  verified_at timestamp with time zone,
  terminal_at timestamp with time zone,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.web_orders(
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  customer_name text NOT NULL,
  customer_cedula text NOT NULL,
  customer_phone text NOT NULL,
  customer_email text NOT NULL,
  customer_city text NOT NULL,
  customer_address text NOT NULL,
  customer_neighborhood text NOT NULL,
  note text,
  payment_method text DEFAULT 'Contra entrega'::text NOT NULL,
  subtotal numeric(12,2) DEFAULT 0 NOT NULL,
  shipping numeric(12,2) DEFAULT 0 NOT NULL,
  total numeric(12,2) DEFAULT 0 NOT NULL,
  items jsonb DEFAULT '[]'::jsonb NOT NULL,
  status text DEFAULT 'pendiente'::text NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  client_reference text,
  inventory_reference text,
  inventory_state text DEFAULT 'legacy'::text NOT NULL,
  discount_total numeric(12,2) DEFAULT 0 NOT NULL,
  coupon_id uuid,
  coupon_code text,
  coupon_discount_total numeric
);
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
CREATE OR REPLACE FUNCTION public._storefront_coupon_customer_hash(p_email text, p_phone text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  SELECT encode(
    extensions.digest(
      lower(btrim(coalesce(p_email,''))) || '|' || public._storefront_coupon_normalized_phone(p_phone),
      'sha256'
    ),
    'hex'
  );
$function$;
CREATE OR REPLACE FUNCTION public._storefront_coupons_are_enabled()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  SELECT coalesce((SELECT s.storefront_coupons_enabled
                     FROM public.store_settings AS s WHERE s.id=1),false);
$function$;
CREATE OR REPLACE FUNCTION public.normalize_storefront_delivery_city(p_value text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'pg_catalog'
AS $function$
  SELECT btrim(regexp_replace(
    regexp_replace(normalize(lower(btrim(coalesce(p_value,''))),NFD),U&'[\0300-\036f]','','g'),
    '[[:space:],.]+',' ','g'
  ));
$function$;
CREATE OR REPLACE FUNCTION public.sirevya_normalize_combo_category(p_value text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'pg_catalog'
AS $function$
  SELECT regexp_replace(translate(lower(btrim(coalesce(p_value,''))), 'áéíóúüñ', 'aeiouun'), '[[:space:]]+', ' ', 'g');
$function$;
CREATE OR REPLACE FUNCTION public.is_store_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT auth.uid() IS NOT NULL
     AND auth.uid() = (SELECT s.admin_user_id FROM public.store_settings AS s WHERE s.id = 1);
$function$;
ALTER TABLE public.inventory_reservations ADD CONSTRAINT inventory_reservations_pkey PRIMARY KEY (id);
ALTER TABLE public.inventory_reservations ADD CONSTRAINT inventory_reservations_quantity_check CHECK (quantity > 0);
ALTER TABLE public.orders ADD CONSTRAINT orders_pkey PRIMARY KEY (id);
ALTER TABLE public.orders ADD CONSTRAINT orders_reference_key UNIQUE (reference);
ALTER TABLE public.products ADD CONSTRAINT products_pkey PRIMARY KEY (id);
ALTER TABLE public.products ADD CONSTRAINT products_quantity_check CHECK (quantity >= 0);
ALTER TABLE public.store_settings ADD CONSTRAINT store_settings_id_check CHECK ((id = 1));
ALTER TABLE public.store_settings ADD CONSTRAINT store_settings_pkey PRIMARY KEY (id);
ALTER TABLE public.storefront_cod_settings ADD CONSTRAINT storefront_cod_settings_id_check CHECK (id = 1);
ALTER TABLE public.storefront_cod_settings ADD CONSTRAINT storefront_cod_settings_pkey PRIMARY KEY (id);
ALTER TABLE public.storefront_coupon_redemptions ADD CONSTRAINT storefront_coupon_redemptions_channel_check CHECK (channel = ANY (ARRAY['wompi'::text, 'cod'::text]));
ALTER TABLE public.storefront_coupon_redemptions ADD CONSTRAINT storefront_coupon_redemptions_channel_reference_uq UNIQUE (channel, reference);
ALTER TABLE public.storefront_coupon_redemptions ADD CONSTRAINT storefront_coupon_redemptions_code_check CHECK (length(code) >= 1 AND length(code) <= 64 AND code = upper(code) AND code ~ '^[A-Z0-9][A-Z0-9_-]{0,63}$'::text);
ALTER TABLE public.storefront_coupon_redemptions ADD CONSTRAINT storefront_coupon_redemptions_customer_hash_check CHECK (length(customer_hash) = 64);
ALTER TABLE public.storefront_coupon_redemptions ADD CONSTRAINT storefront_coupon_redemptions_discount_check CHECK (discount_total > 0);
ALTER TABLE public.storefront_coupon_redemptions ADD CONSTRAINT storefront_coupon_redemptions_pkey PRIMARY KEY (id);
ALTER TABLE public.storefront_coupon_redemptions ADD CONSTRAINT storefront_coupon_redemptions_reference_check CHECK (length(btrim(reference)) >= 1 AND length(btrim(reference)) <= 200);
ALTER TABLE public.storefront_coupon_redemptions ADD CONSTRAINT storefront_coupon_redemptions_status_check CHECK (status = ANY (ARRAY['reserved'::text, 'redeemed'::text, 'released'::text]));
ALTER TABLE public.storefront_coupons ADD CONSTRAINT storefront_coupons_code_check CHECK (length(code) >= 1 AND length(code) <= 64 AND code = upper(code) AND code ~ '^[A-Z0-9][A-Z0-9_-]{0,63}$'::text);
ALTER TABLE public.storefront_coupons ADD CONSTRAINT storefront_coupons_discount_type_check CHECK (discount_type = ANY (ARRAY['percent'::text, 'fixed_amount'::text]));
ALTER TABLE public.storefront_coupons ADD CONSTRAINT storefront_coupons_discount_value_check CHECK (discount_type = 'percent'::text AND discount_value >= 1 AND discount_value <= 100 OR discount_type = 'fixed_amount'::text AND discount_value > 0);
ALTER TABLE public.storefront_coupons ADD CONSTRAINT storefront_coupons_global_limit_check CHECK (global_limit IS NULL OR global_limit > 0);
ALTER TABLE public.storefront_coupons ADD CONSTRAINT storefront_coupons_minimum_subtotal_check CHECK (minimum_subtotal >= 0 AND minimum_subtotal <= 500000000);
ALTER TABLE public.storefront_coupons ADD CONSTRAINT storefront_coupons_per_customer_limit_check CHECK (per_customer_limit IS NULL OR per_customer_limit > 0);
ALTER TABLE public.storefront_coupons ADD CONSTRAINT storefront_coupons_pkey PRIMARY KEY (id);
ALTER TABLE public.storefront_coupons ADD CONSTRAINT storefront_coupons_window_check CHECK (end_at IS NULL OR starts_at IS NULL OR end_at > starts_at);
ALTER TABLE public.storefront_product_combos ADD CONSTRAINT storefront_product_combos_dates CHECK (start_at IS NULL OR end_at IS NULL OR start_at < end_at);
ALTER TABLE public.storefront_product_combos ADD CONSTRAINT storefront_product_combos_discount_fields_check CHECK ((discount_type = ANY (ARRAY['none'::text, 'percent'::text, 'fixed_amount'::text, 'combo_price'::text])) AND discount_value >= 0::numeric AND (discount_type <> 'percent'::text OR discount_value <= 100::numeric) AND (discount_type <> 'combo_price'::text OR combo_price IS NOT NULL AND combo_price >= 0::numeric) AND (discount_type = 'combo_price'::text OR combo_price IS NULL));
ALTER TABLE public.storefront_product_combos ADD CONSTRAINT storefront_product_combos_display_location_check CHECK ((display_location = ANY (ARRAY['home'::text, 'category'::text, 'both'::text])) AND (display_location = 'home'::text AND display_category IS NULL OR (display_location = ANY (ARRAY['category'::text, 'both'::text])) AND NULLIF(btrim(display_category), ''::text) IS NOT NULL));
ALTER TABLE public.storefront_product_combos ADD CONSTRAINT storefront_product_combos_distinct_products CHECK (product_a_id <> product_b_id);
ALTER TABLE public.storefront_product_combos ADD CONSTRAINT storefront_product_combos_pkey PRIMARY KEY (id);
ALTER TABLE public.storefront_product_combos ADD CONSTRAINT storefront_product_combos_priority_check CHECK (priority >= 0 AND priority <= 1000);
ALTER TABLE public.storefront_product_combos ADD CONSTRAINT storefront_product_combos_rule_fields_check CHECK (rule_type = 'product_pair'::text AND product_a_id IS NOT NULL AND product_b_id IS NOT NULL AND product_a_id <> product_b_id AND NULLIF(btrim(category_a), ''::text) IS NULL AND NULLIF(btrim(category_b), ''::text) IS NULL OR rule_type = 'category_pair'::text AND product_a_id IS NULL AND product_b_id IS NULL AND NULLIF(btrim(category_a), ''::text) IS NOT NULL AND NULLIF(btrim(category_b), ''::text) IS NOT NULL AND sirevya_normalize_combo_category(category_a) <> sirevya_normalize_combo_category(category_b));
ALTER TABLE public.storefront_product_combos ADD CONSTRAINT storefront_product_combos_time_zone_check CHECK (time_zone = 'America/Bogota'::text);
ALTER TABLE public.storefront_shipping_rule_destinations ADD CONSTRAINT storefront_shipping_rule_destinations_destination_check CHECK (length(btrim(destination)) >= 1 AND length(btrim(destination)) <= 80);
ALTER TABLE public.storefront_shipping_rule_destinations ADD CONSTRAINT storefront_shipping_rule_destinations_destination_key_check CHECK (length(btrim(destination_key)) >= 1 AND length(btrim(destination_key)) <= 80);
ALTER TABLE public.storefront_shipping_rule_destinations ADD CONSTRAINT storefront_shipping_rule_destinations_pkey PRIMARY KEY (rule_id, destination_key);
ALTER TABLE public.storefront_shipping_rules ADD CONSTRAINT storefront_shipping_rules_free_shipping_threshold_check CHECK (free_shipping_threshold IS NULL OR free_shipping_threshold >= 1 AND free_shipping_threshold <= 50000000);
ALTER TABLE public.storefront_shipping_rules ADD CONSTRAINT storefront_shipping_rules_name_check CHECK (length(btrim(name)) >= 1 AND length(btrim(name)) <= 80);
ALTER TABLE public.storefront_shipping_rules ADD CONSTRAINT storefront_shipping_rules_pkey PRIMARY KEY (id);
ALTER TABLE public.storefront_shipping_rules ADD CONSTRAINT storefront_shipping_rules_priority_check CHECK (priority >= 0 AND priority <= 1000);
ALTER TABLE public.storefront_shipping_rules ADD CONSTRAINT storefront_shipping_rules_scope_check CHECK (scope = ANY (ARRAY['city'::text, 'zone'::text]));
ALTER TABLE public.storefront_shipping_rules ADD CONSTRAINT storefront_shipping_rules_shipping_cost_check CHECK (shipping_cost >= 0 AND shipping_cost <= 5000000);
ALTER TABLE public.storefront_shipping_settings ADD CONSTRAINT storefront_shipping_settings_free_shipping_threshold_check CHECK (free_shipping_threshold IS NULL OR free_shipping_threshold >= 1 AND free_shipping_threshold <= 50000000);
ALTER TABLE public.storefront_shipping_settings ADD CONSTRAINT storefront_shipping_settings_id_check CHECK (id = 1);
ALTER TABLE public.storefront_shipping_settings ADD CONSTRAINT storefront_shipping_settings_national_shipping_cost_check CHECK (national_shipping_cost >= 0 AND national_shipping_cost <= 5000000);
ALTER TABLE public.storefront_shipping_settings ADD CONSTRAINT storefront_shipping_settings_pkey PRIMARY KEY (id);
ALTER TABLE public.storefront_wompi_checkout_locks ADD CONSTRAINT storefront_wompi_checkout_cart_hash_check CHECK (cart_hash ~ '^[0-9a-f]{64}$'::text);
ALTER TABLE public.storefront_wompi_checkout_locks ADD CONSTRAINT storefront_wompi_checkout_locks_pkey PRIMARY KEY (reference);
ALTER TABLE public.storefront_wompi_checkout_locks ADD CONSTRAINT storefront_wompi_checkout_phone_hash_check CHECK (customer_phone_hash ~ '^[0-9a-f]{64}$'::text);
ALTER TABLE public.storefront_wompi_checkout_locks ADD CONSTRAINT storefront_wompi_checkout_reference_check CHECK (length(btrim(reference)) >= 1 AND length(btrim(reference)) <= 120);
ALTER TABLE public.storefront_wompi_checkout_locks ADD CONSTRAINT storefront_wompi_checkout_status_check CHECK (status = ANY (ARRAY['active'::text, 'pending'::text, 'terminal_grace'::text, 'completed'::text, 'released'::text, 'expired'::text]));
ALTER TABLE public.storefront_wompi_payment_attempts ADD CONSTRAINT storefront_wompi_attempt_amount_ck CHECK (amount_in_cents > 0);
ALTER TABLE public.storefront_wompi_payment_attempts ADD CONSTRAINT storefront_wompi_attempt_cart_hash_ck CHECK (cart_hash ~ '^[0-9a-f]{64}$'::text);
ALTER TABLE public.storefront_wompi_payment_attempts ADD CONSTRAINT storefront_wompi_attempt_currency_ck CHECK (currency = 'COP'::text);
ALTER TABLE public.storefront_wompi_payment_attempts ADD CONSTRAINT storefront_wompi_attempt_environment_ck CHECK (environment = ANY (ARRAY['prod'::text, 'test'::text]));
ALTER TABLE public.storefront_wompi_payment_attempts ADD CONSTRAINT storefront_wompi_attempt_number_ck CHECK (attempt_number > 0);
ALTER TABLE public.storefront_wompi_payment_attempts ADD CONSTRAINT storefront_wompi_attempt_order_reference_ck CHECK (length(btrim(order_reference)) >= 1 AND length(btrim(order_reference)) <= 120);
ALTER TABLE public.storefront_wompi_payment_attempts ADD CONSTRAINT storefront_wompi_attempt_phone_hash_ck CHECK (customer_phone_hash ~ '^[0-9a-f]{64}$'::text);
ALTER TABLE public.storefront_wompi_payment_attempts ADD CONSTRAINT storefront_wompi_attempt_reference_ck CHECK (attempt_reference ~ '^SW-[A-F0-9]{32}$'::text);
ALTER TABLE public.storefront_wompi_payment_attempts ADD CONSTRAINT storefront_wompi_attempt_status_ck CHECK (status = ANY (ARRAY['INITIATED'::text, 'PENDING'::text, 'APPROVED'::text, 'DECLINED'::text, 'VOIDED'::text, 'ERROR'::text, 'APPROVED_LATE'::text]));
ALTER TABLE public.storefront_wompi_payment_attempts ADD CONSTRAINT storefront_wompi_external_reference_ck CHECK (wompi_reference ~ '^[A-Za-z0-9_-]{1,120}$'::text);
ALTER TABLE public.storefront_wompi_payment_attempts ADD CONSTRAINT storefront_wompi_payment_attempts_pkey PRIMARY KEY (attempt_reference);
ALTER TABLE public.web_orders ADD CONSTRAINT web_orders_pkey PRIMARY KEY (id);
ALTER TABLE public.inventory_reservations ADD CONSTRAINT inventory_reservations_product_id_fkey FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE;
ALTER TABLE public.products ADD CONSTRAINT products_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.store_settings ADD CONSTRAINT store_settings_admin_user_id_fkey FOREIGN KEY (admin_user_id) REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public.store_settings ADD CONSTRAINT store_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public.storefront_coupon_redemptions ADD CONSTRAINT storefront_coupon_redemptions_coupon_id_fkey FOREIGN KEY (coupon_id) REFERENCES storefront_coupons(id) ON DELETE RESTRICT;
ALTER TABLE public.storefront_coupons ADD CONSTRAINT storefront_coupons_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public.storefront_product_combos ADD CONSTRAINT storefront_product_combos_product_a_id_fkey FOREIGN KEY (product_a_id) REFERENCES products(id) ON DELETE CASCADE;
ALTER TABLE public.storefront_product_combos ADD CONSTRAINT storefront_product_combos_product_b_id_fkey FOREIGN KEY (product_b_id) REFERENCES products(id) ON DELETE CASCADE;
ALTER TABLE public.storefront_product_combos ADD CONSTRAINT storefront_product_combos_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public.storefront_shipping_rule_destinations ADD CONSTRAINT storefront_shipping_rule_destinations_rule_id_fkey FOREIGN KEY (rule_id) REFERENCES storefront_shipping_rules(id) ON DELETE CASCADE;
ALTER TABLE public.storefront_shipping_rules ADD CONSTRAINT storefront_shipping_rules_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public.storefront_shipping_settings ADD CONSTRAINT storefront_shipping_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES auth.users(id) ON DELETE SET NULL;
CREATE INDEX idx_inventory_reservations_expires ON public.inventory_reservations USING btree (expires_at);
CREATE INDEX idx_inventory_reservations_product ON public.inventory_reservations USING btree (product_id);
CREATE INDEX idx_inventory_reservations_reference ON public.inventory_reservations USING btree (reference);
CREATE INDEX inventory_reservations_active_idx ON public.inventory_reservations USING btree (product_id, status, expires_at);
CREATE INDEX inventory_reservations_reference_idx ON public.inventory_reservations USING btree (reference, status);
CREATE INDEX orders_order_status_idx ON public.orders USING btree (order_status);
CREATE INDEX orders_payment_status_idx ON public.orders USING btree (payment_status);
CREATE INDEX orders_reference_idx ON public.orders USING btree (reference);
CREATE INDEX orders_wompi_pending_phone_norm_idx ON public.orders USING btree (_storefront_coupon_normalized_phone(phone), created_at DESC, reference) WHERE ((lower(payment_method) = 'wompi'::text) AND (upper(payment_status) = 'PENDING'::text));
CREATE INDEX orders_wompi_reconciliation_phone_idx ON public.orders USING btree (_storefront_coupon_normalized_phone(phone)) WHERE ((lower(payment_method) = 'wompi'::text) AND ((wompi_reconciliation_required = true) OR (coupon_reconciliation_required = true)));
CREATE UNIQUE INDEX products_user_code_idx ON public.products USING btree (user_id, code);
CREATE INDEX store_settings_admin_user_id_idx ON public.store_settings USING btree (admin_user_id);
CREATE INDEX store_settings_updated_by_idx ON public.store_settings USING btree (updated_by);
CREATE INDEX storefront_coupon_redemptions_coupon_customer_idx ON public.storefront_coupon_redemptions USING btree (coupon_id, customer_hash, status, expires_at);
CREATE INDEX storefront_coupon_redemptions_coupon_status_idx ON public.storefront_coupon_redemptions USING btree (coupon_id, status, expires_at);
CREATE UNIQUE INDEX storefront_coupons_code_ci_uq ON public.storefront_coupons USING btree (lower(code));
CREATE INDEX storefront_coupons_enabled_window_idx ON public.storefront_coupons USING btree (enabled, starts_at, end_at);
CREATE INDEX storefront_product_combos_category_active_idx ON public.storefront_product_combos USING btree (enabled, category_a, category_b, created_at);
CREATE INDEX storefront_product_combos_display_idx ON public.storefront_product_combos USING btree (enabled, display_location, display_category, created_at);
CREATE INDEX storefront_product_combos_priority_calendar_idx ON public.storefront_product_combos USING btree (enabled, priority DESC, start_at, end_at, created_at, id);
CREATE INDEX storefront_product_combos_product_a_idx ON public.storefront_product_combos USING btree (product_a_id, enabled);
CREATE INDEX storefront_product_combos_product_b_idx ON public.storefront_product_combos USING btree (product_b_id);
CREATE INDEX storefront_product_combos_public_idx ON public.storefront_product_combos USING btree (enabled, start_at, end_at);
CREATE INDEX storefront_product_combos_updated_by_idx ON public.storefront_product_combos USING btree (updated_by);
CREATE INDEX storefront_shipping_rule_destinations_key_idx ON public.storefront_shipping_rule_destinations USING btree (destination_key, rule_id);
CREATE INDEX storefront_shipping_rules_enabled_priority_idx ON public.storefront_shipping_rules USING btree (enabled, scope, priority DESC, id);
CREATE UNIQUE INDEX storefront_wompi_attempt_current_wompi_reference_uq ON public.storefront_wompi_payment_attempts USING btree (wompi_reference) WHERE (is_legacy = false);
CREATE INDEX storefront_wompi_attempt_latest_idx ON public.storefront_wompi_payment_attempts USING btree (order_reference, attempt_number DESC);
CREATE INDEX storefront_wompi_attempt_legacy_reference_tx_idx ON public.storefront_wompi_payment_attempts USING btree (wompi_reference, transaction_id) WHERE (is_legacy = true);
CREATE UNIQUE INDEX storefront_wompi_attempt_open_order_uq ON public.storefront_wompi_payment_attempts USING btree (order_reference) WHERE (status = ANY (ARRAY['INITIATED'::text, 'PENDING'::text]));
CREATE UNIQUE INDEX storefront_wompi_attempt_order_number_uq ON public.storefront_wompi_payment_attempts USING btree (order_reference, attempt_number);
CREATE UNIQUE INDEX storefront_wompi_attempt_transaction_uq ON public.storefront_wompi_payment_attempts USING btree (transaction_id) WHERE (transaction_id IS NOT NULL);
CREATE UNIQUE INDEX storefront_wompi_checkout_active_phone_uq ON public.storefront_wompi_checkout_locks USING btree (customer_phone_hash) WHERE (status = ANY (ARRAY['active'::text, 'pending'::text, 'terminal_grace'::text]));
CREATE INDEX storefront_wompi_checkout_expiry_idx ON public.storefront_wompi_checkout_locks USING btree (expires_at) WHERE (status = ANY (ARRAY['active'::text, 'terminal_grace'::text]));
