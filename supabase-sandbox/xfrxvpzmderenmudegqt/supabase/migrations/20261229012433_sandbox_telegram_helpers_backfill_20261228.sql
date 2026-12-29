-- Sandbox-only readiness migration (Sirevya). Project: xfrxvpzmderenmudegqt.
--
-- Sandbox lacks the private Telegram helpers created in Production by
-- 20261111010000_telegram_notifications_professional_payload.sql. Without them
-- _capture_sirevya_telegram_tracking_event returns early (it guards with
-- to_regprocedure), so Sandbox never enqueues order.tracking_* events, and the
-- preflight of 20261225020000_telegram_notifications_fail_open_minimal_payload
-- fails (TELEGRAM_FAIL_OPEN_PREFLIGHT_*_MISSING).
--
-- The four helpers are recreated verbatim from the Production migration so that
-- md5(prosrc) matches Production exactly (verified by
-- tests/sandbox_telegram_helpers_backfill_pg17_regression.sh). CREATE OR REPLACE
-- keeps this migration idempotent; it does not touch tables, triggers, cron or data.
BEGIN;

DO $preflight$
BEGIN
  IF to_regclass('public.products') IS NULL
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'code')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'name') THEN
    RAISE EXCEPTION 'TELEGRAM_HELPERS_PREFLIGHT_PRODUCTS_MISSING';
  END IF;
  IF to_regclass('public.inventory_reservations') IS NULL
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'inventory_reservations' AND column_name = 'reference')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'inventory_reservations' AND column_name = 'product_id')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'inventory_reservations' AND column_name = 'quantity') THEN
    RAISE EXCEPTION 'TELEGRAM_HELPERS_PREFLIGHT_INVENTORY_RESERVATIONS_MISSING';
  END IF;
  IF to_regprocedure('public._sirevya_telegram_safe_integer(text)') IS NULL THEN
    RAISE EXCEPTION 'TELEGRAM_HELPERS_PREFLIGHT_SAFE_INTEGER_MISSING';
  END IF;
  IF to_regprocedure('public._sirevya_telegram_safe_numeric(text)') IS NULL THEN
    RAISE EXCEPTION 'TELEGRAM_HELPERS_PREFLIGHT_SAFE_NUMERIC_MISSING';
  END IF;
END
$preflight$;

CREATE OR REPLACE FUNCTION public._sirevya_telegram_clean_text(p_value text, p_max integer)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path TO 'pg_catalog'
AS $function$
  SELECT left(
    btrim(
      regexp_replace(
        regexp_replace(coalesce(p_value, ''), '[[:cntrl:]]', ' ', 'g'),
        '[[:space:]]+', ' ', 'g'
      )
    ),
    greatest(0, least(coalesce(p_max, 100), 500))
  )
$function$;
REVOKE ALL ON FUNCTION public._sirevya_telegram_clean_text(text, integer) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public._sirevya_telegram_clean_reference(p_value text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path TO 'pg_catalog'
AS $function$
  SELECT CASE
    WHEN v_reference = '' THEN NULL
    WHEN v_reference ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN NULL
    ELSE v_reference
  END
  FROM (
    SELECT left(
      regexp_replace(btrim(coalesce(p_value, '')), '[^A-Za-z0-9._-]', '', 'g'),
      80
    ) AS v_reference
  ) AS cleaned
$function$;
REVOKE ALL ON FUNCTION public._sirevya_telegram_clean_reference(text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public._sirevya_telegram_order_product_summary(p_items jsonb)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
PARALLEL SAFE
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_item jsonb;
  v_products jsonb := '[]'::jsonb;
  v_code text;
  v_name text;
  v_variant text;
  v_quantity integer;
  v_unit_price numeric;
  v_total_units bigint := 0;
  v_product_count integer := 0;
  v_omitted_products bigint := 0;
BEGIN
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
    RETURN jsonb_build_object('products', v_products, 'total_units', 0, 'omitted_products', 0);
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) AS item(value) LOOP
    v_quantity := public._sirevya_telegram_safe_integer(v_item->>'qty');
    IF v_quantity IS NULL OR v_quantity < 1 THEN
      CONTINUE;
    END IF;
    v_code := public._sirevya_telegram_clean_text(v_item->>'code', 60);
    v_name := public._sirevya_telegram_clean_text(v_item->>'name', 100);
    v_variant := public._sirevya_telegram_clean_text(
      concat_ws(' / ', NULLIF(btrim(v_item->>'color'), ''), NULLIF(btrim(v_item->>'size'), '')),
      80
    );
    v_unit_price := public._sirevya_telegram_safe_numeric(
      coalesce(v_item->>'unit_price_cop', v_item->>'unit_price', v_item->>'price', v_item->>'sale_price')
    );
    IF v_unit_price < 0 OR trunc(v_unit_price) <> v_unit_price OR v_unit_price > 2147483647 THEN
      v_unit_price := NULL;
    END IF;
    v_total_units := v_total_units + v_quantity;
    IF v_product_count < 50 THEN
      v_products := v_products || jsonb_build_array(
        jsonb_strip_nulls(jsonb_build_object(
          'code', NULLIF(v_code, ''),
          'name', NULLIF(v_name, ''),
          'quantity', v_quantity,
          'variant', NULLIF(v_variant, ''),
          'unit_price_cop', v_unit_price
        ))
      );
      v_product_count := v_product_count + 1;
    ELSE
      v_omitted_products := v_omitted_products + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'products', v_products,
    'total_units', v_total_units,
    'omitted_products', v_omitted_products
  );
END
$function$;
REVOKE ALL ON FUNCTION public._sirevya_telegram_order_product_summary(jsonb) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public._sirevya_telegram_reservation_product_summary(p_reference text)
RETURNS jsonb
LANGUAGE sql
STABLE
PARALLEL SAFE
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  WITH reservation_lines AS (
    SELECT
      r.id::text AS line_id,
      r.quantity,
      jsonb_strip_nulls(jsonb_build_object(
        'code', NULLIF(public._sirevya_telegram_clean_text(p.code, 60), ''),
        'name', NULLIF(public._sirevya_telegram_clean_text(p.name, 100), ''),
        'quantity', r.quantity
      )) AS product_line
    FROM public.inventory_reservations AS r
    LEFT JOIN public.products AS p ON p.id = r.product_id
    WHERE r.reference = p_reference
  ), ranked_lines AS (
    SELECT
      line_id,
      quantity,
      product_line,
      row_number() OVER (ORDER BY line_id) AS line_number
    FROM reservation_lines
  )
  SELECT jsonb_build_object(
    'products', coalesce(
      jsonb_agg(product_line ORDER BY line_number) FILTER (WHERE line_number <= 50),
      '[]'::jsonb
    ),
    'total_units', coalesce(sum(CASE WHEN quantity > 0 THEN quantity ELSE 0 END), 0),
    'omitted_products', count(*) FILTER (WHERE line_number > 50)
  )
  FROM ranked_lines
$function$;
REVOKE ALL ON FUNCTION public._sirevya_telegram_reservation_product_summary(text) FROM PUBLIC, anon, authenticated;
COMMIT;
