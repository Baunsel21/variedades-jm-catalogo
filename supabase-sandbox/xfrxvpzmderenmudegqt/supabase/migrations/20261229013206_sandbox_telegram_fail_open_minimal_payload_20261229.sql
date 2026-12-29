-- Telegram-only forward migration: keep notification storage private/minimal and
-- isolate expected notification failures from the source order transaction.
-- Prerequisite: apply 20261213170000_telegram_dispatch_lock_quarantine.sql first,
-- along with the outbox, professional-payload and web-order-tracking migrations.
-- Preflight below verifies its lock/quarantine signatures, required columns and
-- status/error checks rather than trusting a migration-history row alone.
BEGIN;

DO $preflight$
BEGIN
  IF to_regclass('public.sirevya_telegram_outbox') IS NULL THEN
    RAISE EXCEPTION 'TELEGRAM_FAIL_OPEN_PREFLIGHT_OUTBOX_MISSING';
  END IF;
  IF to_regclass('public.orders') IS NULL OR to_regclass('public.web_orders') IS NULL THEN
    RAISE EXCEPTION 'TELEGRAM_FAIL_OPEN_PREFLIGHT_ORDER_TABLE_MISSING';
  END IF;
  IF to_regclass('public.sirevya_telegram_notification_settings') IS NULL
     OR to_regprocedure('public._sirevya_telegram_scheduler_ready()') IS NULL THEN
    RAISE EXCEPTION 'TELEGRAM_FAIL_OPEN_PREFLIGHT_SCHEDULER_PREREQUISITE_MISSING';
  END IF;
  IF to_regprocedure('public.claim_sirevya_telegram_notifications(integer,integer,uuid)') IS NULL
     OR to_regprocedure('public.quarantine_sirevya_telegram_notification(uuid,uuid,text)') IS NULL THEN
    RAISE EXCEPTION 'TELEGRAM_FAIL_OPEN_PREFLIGHT_20261213170000_SIGNATURE_MISSING';
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM pg_catalog.pg_constraint AS constraint_row
        WHERE constraint_row.conrelid = 'public.sirevya_telegram_outbox'::regclass
          AND constraint_row.conname = 'sirevya_telegram_outbox_status_check'
          AND constraint_row.contype = 'c'
          AND pg_catalog.pg_get_constraintdef(constraint_row.oid) ILIKE '%pending%'
          AND pg_catalog.pg_get_constraintdef(constraint_row.oid) ILIKE '%processing%'
          AND pg_catalog.pg_get_constraintdef(constraint_row.oid) ILIKE '%uncertain%'
     ) OR NOT EXISTS (
       SELECT 1 FROM pg_catalog.pg_constraint AS constraint_row
        WHERE constraint_row.conrelid = 'public.sirevya_telegram_outbox'::regclass
          AND constraint_row.conname = 'sirevya_telegram_outbox_last_error_code_check'
          AND constraint_row.contype = 'c'
          AND pg_catalog.pg_get_constraintdef(constraint_row.oid) ILIKE '%telegram_invalid_payload%'
          AND pg_catalog.pg_get_constraintdef(constraint_row.oid) ILIKE '%delivery_uncertain%'
     ) THEN
    RAISE EXCEPTION 'TELEGRAM_FAIL_OPEN_PREFLIGHT_20261213170000_CHECK_MISSING';
  END IF;
  IF (SELECT count(*) FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name = 'sirevya_telegram_outbox'
         AND column_name = ANY(ARRAY[
           'status','last_error_code','telegram_message_id','claim_token','lease_until',
           'next_attempt_at','source_table','source_id','event_type','payload','dedupe_key',
           'attempt_count','created_at'
         ]::text[])) <> 13
     OR (SELECT count(*) FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'sirevya_telegram_notification_settings'
            AND column_name = ANY(ARRAY[
              'enabled','dispatcher_ready','dispatch_lock_token','dispatch_lock_until'
            ]::text[])) <> 4 THEN
    RAISE EXCEPTION 'TELEGRAM_FAIL_OPEN_PREFLIGHT_20261213170000_COLUMN_MISSING';
  END IF;
  IF to_regprocedure('public._sirevya_telegram_clean_reference(text)') IS NULL
     OR to_regprocedure('public._sirevya_telegram_clean_text(text,integer)') IS NULL
     OR to_regprocedure('public._sirevya_telegram_safe_numeric(text)') IS NULL
     OR to_regprocedure('public._sirevya_telegram_safe_integer(text)') IS NULL
     OR to_regprocedure('public._sirevya_telegram_payload_key_count(jsonb)') IS NULL
     OR to_regprocedure('public._sirevya_telegram_reservation_product_summary(text)') IS NULL THEN
    RAISE EXCEPTION 'TELEGRAM_FAIL_OPEN_PREFLIGHT_HELPER_MISSING';
  END IF;
END
$preflight$;

-- El botón admin debe usar el UUID ya guardado como metadato de origen, no
-- volver a incluirlo dentro del payload de notificación minimizado.
DROP FUNCTION public.claim_sirevya_telegram_notifications(integer,integer,uuid);
CREATE FUNCTION public.claim_sirevya_telegram_notifications(
  p_limit integer,
  p_lease_seconds integer,
  p_dispatch_lock_token uuid
)
RETURNS TABLE(id uuid,event_type text,payload jsonb,attempt_count integer,claim_token uuid,source_table text,source_id text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
BEGIN
  IF p_dispatch_lock_token IS NULL OR NOT public._sirevya_telegram_scheduler_ready() THEN
    RETURN;
  END IF;
  PERFORM 1
    FROM public.sirevya_telegram_notification_settings AS settings
   WHERE settings.id=1 AND settings.enabled IS TRUE
     AND settings.dispatcher_ready IS TRUE
     AND settings.dispatch_lock_token=p_dispatch_lock_token
     AND settings.dispatch_lock_until>clock_timestamp()
   FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  UPDATE public.sirevya_telegram_outbox AS stranded
     SET status='uncertain',lease_until=NULL,claim_token=NULL,
         last_error_code='delivery_uncertain',last_error_at=now()
   WHERE stranded.status='processing' AND stranded.lease_until<=now();

  RETURN QUERY
  WITH candidates AS (
    SELECT o.id FROM public.sirevya_telegram_outbox AS o
     WHERE o.status='pending' AND o.next_attempt_at<=now() AND o.attempt_count<7
     ORDER BY o.next_attempt_at,o.created_at
     FOR UPDATE SKIP LOCKED
     LIMIT least(greatest(coalesce(p_limit,5),1),5)
  )
  UPDATE public.sirevya_telegram_outbox AS o
     SET status='processing',attempt_count=least(o.attempt_count+1,10),
         lease_until=now()+make_interval(secs=>least(greatest(coalesce(p_lease_seconds,600),30),600)),
         claim_token=gen_random_uuid()
    FROM candidates AS c WHERE o.id=c.id
  RETURNING o.id,o.event_type,o.payload,o.attempt_count::integer,o.claim_token,o.source_table,o.source_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.claim_sirevya_telegram_notifications(integer,integer,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_sirevya_telegram_notifications(integer,integer,uuid) TO service_role;

-- Text is permitted only when it is short, single-line data and does not resemble
-- common contact/document/address PII. This deliberately errs toward suppressing
-- ambiguous operational text rather than forwarding it to a private chat.
CREATE OR REPLACE FUNCTION public._sirevya_telegram_text_has_pii(p_value text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path TO 'pg_catalog'
AS $function$
  SELECT coalesce(
    p_value ~* '[[:alnum:]._%+-]+@[[:alnum:]][[:alnum:].-]*\.[[:alpha:]]{2,}'
    OR p_value ~* '(^|[^0-9])(\+?57[[:space:]().-]*)?3[0-9]{2}[[:space:]().-]*[0-9]{3}[[:space:]().-]*[0-9]{4}([^0-9]|$)'
    OR p_value ~* '(^|[^[:alnum:]])(cc|c[eé]dula|documento|identificaci[oó]n|dni|nit|tel|tel[eé]fono|phone|email|correo|address|direcci[oó]n|domicilio|customer|cliente)([^[:alnum:]]|$)'
    OR p_value ~* '(^|[^[:alnum:]])(calle|carrera|carr|cra|avenida|av|diagonal|transversal|cll)[[:space:]]+[0-9]'
    , false)
$function$;
REVOKE ALL ON FUNCTION public._sirevya_telegram_text_has_pii(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._sirevya_telegram_text_is_safe(p_value text, p_max integer)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT p_value IS NOT NULL
     AND char_length(p_value) <= greatest(0, least(coalesce(p_max, 0), 500))
     AND p_value !~ '[[:cntrl:]]'
     AND NOT public._sirevya_telegram_text_has_pii(p_value)
$function$;
REVOKE ALL ON FUNCTION public._sirevya_telegram_text_is_safe(text,integer) FROM PUBLIC, anon, authenticated;

-- Isolate only the explicitly transient lock-contention states used by this
-- enqueue boundary. Data/constraint (22/23), schema (42), privilege (42501),
-- cancellation, unknown application and fatal backend errors must propagate.
CREATE OR REPLACE FUNCTION public._sirevya_telegram_is_expected_notification_error(p_sqlstate text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path TO 'pg_catalog'
AS $function$
  SELECT coalesce(
    p_sqlstate IN ('40P01', '55P03'),
    false)
$function$;
REVOKE ALL ON FUNCTION public._sirevya_telegram_is_expected_notification_error(text) FROM PUBLIC, anon, authenticated;

-- Durable aggregate diagnostics contain only SQLSTATE, a coarse source category,
-- and a daily count. They never store order IDs, payloads, exception text, or PII.
CREATE TABLE IF NOT EXISTS public.sirevya_telegram_notification_failure_signals (
  bucket_date date NOT NULL,
  sqlstate text NOT NULL CHECK (sqlstate ~ '^[0-9A-Z]{5}$'),
  source_kind text NOT NULL CHECK (source_kind IN ('orders','web_orders','web_order_tracking','inventory_reservations','products','inventory_movements','other')),
  occurrences bigint NOT NULL DEFAULT 1 CHECK (occurrences > 0),
  last_observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (bucket_date,sqlstate,source_kind)
);
ALTER TABLE public.sirevya_telegram_notification_failure_signals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sirevya_telegram_notification_failure_signals FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public._record_sirevya_telegram_notification_failure(p_sqlstate text,p_source_kind text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
DECLARE
  v_source_kind text;
BEGIN
  IF NOT public._sirevya_telegram_is_expected_notification_error(p_sqlstate) THEN RETURN; END IF;
  v_source_kind:=CASE p_source_kind
    WHEN 'orders' THEN 'orders'
    WHEN 'web_orders' THEN 'web_orders'
    WHEN 'web_order_tracking' THEN 'web_order_tracking'
    WHEN 'inventory_reservations' THEN 'inventory_reservations'
    WHEN 'products' THEN 'products'
    WHEN 'inventory_movements' THEN 'inventory_movements'
    ELSE 'other'
  END;
  BEGIN
    INSERT INTO public.sirevya_telegram_notification_failure_signals
      (bucket_date,sqlstate,source_kind,occurrences,last_observed_at)
    VALUES
      ((clock_timestamp() AT TIME ZONE 'UTC')::date,p_sqlstate,v_source_kind,1,clock_timestamp())
    ON CONFLICT (bucket_date,sqlstate,source_kind) DO UPDATE
      SET occurrences=public.sirevya_telegram_notification_failure_signals.occurrences+1,
          last_observed_at=EXCLUDED.last_observed_at;
    DELETE FROM public.sirevya_telegram_notification_failure_signals
     WHERE bucket_date < (clock_timestamp() AT TIME ZONE 'UTC')::date-90;
  EXCEPTION WHEN OTHERS THEN
    -- Diagnostics must never turn the fail-open boundary into a source-write failure.
    NULL;
  END;
END
$function$;
REVOKE ALL ON FUNCTION public._record_sirevya_telegram_notification_failure(text,text) FROM PUBLIC,anon,authenticated,service_role;

-- Validate both the payload shape and the meaning of each permitted value. The
-- consumer still applies the same redaction heuristics to historical RPC rows.
CREATE OR REPLACE FUNCTION public._sirevya_telegram_payload_is_allowed(p_payload jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
PARALLEL SAFE
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_key text;
  v_line_key text;
  v_value text;
  v_max integer;
  v_line jsonb;
  v_line_value jsonb;
BEGIN
  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
  IF public._sirevya_telegram_payload_key_count(p_payload) > 29 THEN RETURN false; END IF;

  FOR v_key IN SELECT pg_catalog.jsonb_object_keys(p_payload) LOOP
    IF v_key <> ALL (ARRAY[
      'reference', 'order_reference', 'inventory_reference',
      'payment_method', 'payment_status', 'order_status',
      'reservation_status', 'subtotal_cop', 'shipping_cop', 'total_cop',
      'products', 'total_units', 'omitted_products',
      'product_code', 'product_name', 'movement_type', 'quantity',
      'created_at', 'discount_cop', 'coupon_code', 'coupon_discount_cop',
      'delivery_mode', 'carrier_name', 'tracking_number'
    ]::text[]) THEN
      RETURN false;
    END IF;
  END LOOP;

  FOREACH v_key IN ARRAY ARRAY['reference','order_reference','inventory_reference']::text[] LOOP
    IF p_payload ? v_key THEN
      IF jsonb_typeof(p_payload->v_key) IS DISTINCT FROM 'string' THEN RETURN false; END IF;
      v_value := p_payload->>v_key;
      IF NOT public._sirevya_telegram_text_is_safe(v_value, 80)
         OR v_value !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$'
         OR v_value ~* '^JMCOD([-_.].*)?$'
         OR v_value ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RETURN false;
      END IF;
    END IF;
  END LOOP;

  FOREACH v_key IN ARRAY ARRAY[
    'payment_method','payment_status','order_status','reservation_status','movement_type',
    'product_code','product_name','created_at','coupon_code','delivery_mode',
    'carrier_name','tracking_number'
  ]::text[] LOOP
    IF p_payload ? v_key THEN
      IF jsonb_typeof(p_payload->v_key) IS DISTINCT FROM 'string' THEN RETURN false; END IF;
      v_value := p_payload->>v_key;
      v_max := CASE v_key
        WHEN 'payment_method' THEN 40
        WHEN 'payment_status' THEN 32
        WHEN 'order_status' THEN 32
        WHEN 'reservation_status' THEN 32
        WHEN 'movement_type' THEN 32
        WHEN 'product_code' THEN 60
        WHEN 'product_name' THEN 100
        WHEN 'created_at' THEN 40
        WHEN 'coupon_code' THEN 64
        WHEN 'delivery_mode' THEN 40
        WHEN 'carrier_name' THEN 80
        ELSE 120
      END;
      IF NOT public._sirevya_telegram_text_is_safe(v_value, v_max) THEN RETURN false; END IF;
      IF v_key = 'payment_method'
         AND lower(btrim(v_value)) <> ALL (ARRAY[
           'wompi','pse','tarjeta','card','nequi','contra entrega','contraentrega',
           'cash_on_delivery','cash on delivery','cod','transferencia','efectivo','sin especificar'
         ]::text[]) THEN RETURN false; END IF;
      IF v_key = 'payment_status'
         AND upper(btrim(v_value)) <> ALL (ARRAY[
           'PENDING','APPROVED','CONFIRMED','DECLINED','REJECTED','FAILED','ERROR',
           'VOIDED','CANCELLED','CANCELED','INITIATED','PROCESSING','PAID','UNPAID',
           'EXPIRED','REFUNDED','PARTIALLY_REFUNDED','PENDIENTE','APROBADO','APROBADA',
           'RECHAZADO','RECHAZADA','FALLIDO','FALLIDA','PAGADO','PAGADA','EN_PROCESO'
         ]::text[]) THEN RETURN false; END IF;
      IF v_key = 'order_status'
         AND upper(btrim(v_value)) <> ALL (ARRAY[
           'NEW','NUEVO','PENDING','PENDIENTE','PROCESSING','PREPARANDO','PREPARING','PREPARATION',
           'EN_PREPARACION','EN PROCESO','READY','LISTO','LISTA','SHIPPED','SENT','ENVIADO','ENVIADA',
           'DESPACHADO','DESPACHADA','IN_TRANSIT','EN_TRANSITO','DELIVERED','ENTREGADO',
           'ENTREGADA','CANCELLED','CANCELED','CANCELADO','CANCELADA','ANULADO','ANULADA',
           'CONFIRMED','APPROVED','PAID','EN_CAMINO'
         ]::text[]) THEN RETURN false; END IF;
      IF v_key = 'reservation_status'
         AND upper(btrim(v_value)) <> ALL (ARRAY[
           'ACTIVE','RESERVED','RELEASED','EXPIRED','CONVERTED','WHATSAPP_RESERVED','WHATSAPP_CONFIRMED'
         ]::text[]) THEN RETURN false; END IF;
      IF v_key = 'movement_type' AND v_value !~ '^[A-Za-z][A-Za-z0-9_-]{0,31}$' THEN RETURN false; END IF;
      IF v_key = 'product_code'
         AND (v_value !~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,59}$'
              OR v_value ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN RETURN false; END IF;
      IF v_key = 'created_at'
         AND v_value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})?$' THEN RETURN false; END IF;
      IF v_key = 'coupon_code' AND v_value !~ '^[A-Za-z0-9_-]{1,64}$' THEN RETURN false; END IF;
      IF v_key = 'tracking_number'
         AND (v_value !~ '^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,119}$'
              OR v_value ~* 'https?://') THEN RETURN false; END IF;
    END IF;
  END LOOP;

  FOREACH v_key IN ARRAY ARRAY[
    'subtotal_cop','shipping_cop','total_cop','discount_cop','coupon_discount_cop',
    'total_units','omitted_products','quantity'
  ]::text[] LOOP
    IF p_payload ? v_key THEN
      IF jsonb_typeof(p_payload->v_key) IS DISTINCT FROM 'number' THEN RETURN false; END IF;
      v_value := p_payload->>v_key;
      IF v_key = 'quantity' AND v_value ~ '^-' THEN
        IF v_value !~ '^-[0-9]{1,10}$' THEN RETURN false; END IF;
        IF v_value::numeric < -2147483648 THEN RETURN false; END IF;
      ELSE
        IF v_value !~ '^(0|[1-9][0-9]{0,9})$' THEN RETURN false; END IF;
        IF v_value::numeric > 2147483647 THEN RETURN false; END IF;
      END IF;
    END IF;
  END LOOP;

  IF p_payload ? 'products' THEN
    IF jsonb_typeof(p_payload->'products') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
    IF jsonb_array_length(p_payload->'products') > 50 THEN RETURN false; END IF;
    FOR v_line IN SELECT value FROM pg_catalog.jsonb_array_elements(p_payload->'products') AS product_line(value) LOOP
      IF jsonb_typeof(v_line) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
      IF public._sirevya_telegram_payload_key_count(v_line) > 5 THEN RETURN false; END IF;
      FOR v_line_key IN SELECT pg_catalog.jsonb_object_keys(v_line) LOOP
        IF v_line_key <> ALL (ARRAY['code','name','quantity','variant','unit_price_cop']::text[]) THEN
          RETURN false;
        END IF;
        v_line_value := v_line->v_line_key;
        IF v_line_key IN ('code','name','variant') THEN
          IF jsonb_typeof(v_line_value) IS DISTINCT FROM 'string' THEN RETURN false; END IF;
          v_value := v_line->>v_line_key;
          v_max := CASE v_line_key WHEN 'code' THEN 60 WHEN 'name' THEN 100 ELSE 80 END;
          IF NOT public._sirevya_telegram_text_is_safe(v_value, v_max) THEN RETURN false; END IF;
          IF v_line_key = 'code'
             AND (v_value !~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,59}$'
                  OR v_value ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN RETURN false; END IF;
        ELSIF v_line_key = 'quantity' THEN
          IF jsonb_typeof(v_line_value) IS DISTINCT FROM 'number'
             OR v_line->>'quantity' !~ '^[1-9][0-9]{0,9}$' THEN RETURN false; END IF;
          IF (v_line->>'quantity')::numeric > 2147483647 THEN RETURN false; END IF;
        ELSIF v_line_key = 'unit_price_cop' THEN
          IF jsonb_typeof(v_line_value) IS DISTINCT FROM 'number'
             OR v_line->>'unit_price_cop' !~ '^(0|[1-9][0-9]{0,9})$' THEN RETURN false; END IF;
          IF (v_line->>'unit_price_cop')::numeric > 2147483647 THEN RETURN false; END IF;
        END IF;
      END LOOP;
    END LOOP;
  END IF;
  RETURN true;
END
$function$;
REVOKE ALL ON FUNCTION public._sirevya_telegram_payload_is_allowed(jsonb) FROM PUBLIC, anon, authenticated;

ALTER TABLE public.sirevya_telegram_outbox
  DROP CONSTRAINT IF EXISTS sirevya_telegram_outbox_payload_check;

-- Sanitize previously queued/sent/dead events as well as future events. Order
-- messages retain only the commercial reference and fields needed to act on the
-- event; tracking notices retain only the reference and carrier/guide metadata.
UPDATE public.sirevya_telegram_outbox AS outbox
   SET payload = CASE
     WHEN outbox.source_table IN ('orders', 'web_orders')
          AND outbox.event_type = 'order.created' THEN
       jsonb_strip_nulls(jsonb_build_object(
         'reference', coalesce(outbox.payload->'reference', outbox.payload->'order_reference'),
         'payment_method', outbox.payload->'payment_method',
         'payment_status', outbox.payload->'payment_status',
         'order_status', outbox.payload->'order_status',
         'total_cop', outbox.payload->'total_cop'
       ))
     WHEN outbox.source_table IN ('orders', 'web_orders')
          AND outbox.event_type LIKE 'payment.%' THEN
       jsonb_strip_nulls(jsonb_build_object(
         'reference', coalesce(outbox.payload->'reference', outbox.payload->'order_reference'),
         'payment_method', outbox.payload->'payment_method',
         'payment_status', outbox.payload->'payment_status',
         'total_cop', outbox.payload->'total_cop'
       ))
     WHEN outbox.source_table = 'web_orders'
          AND outbox.event_type IN ('order.tracking_created', 'order.tracking_updated') THEN
       jsonb_strip_nulls(jsonb_build_object(
         'reference', coalesce(outbox.payload->'reference', outbox.payload->'order_reference'),
         'carrier_name', outbox.payload->'carrier_name',
         'tracking_number', outbox.payload->'tracking_number'
       ))
     WHEN outbox.source_table IN ('orders', 'web_orders') THEN
       jsonb_strip_nulls(jsonb_build_object(
         'reference', coalesce(outbox.payload->'reference', outbox.payload->'order_reference'),
         'order_status', outbox.payload->'order_status'
       ))
     ELSE outbox.payload - ARRAY[
       'customer_name', 'customer_phone', 'customer_cedula', 'customer_document',
       'customer_email', 'customer_address', 'customer_neighborhood', 'customer_city',
       'name_customer', 'phone', 'email', 'address', 'neighborhood', 'city',
       'cedula', 'document', 'identification', 'note', 'delivery_address', 'admin_order_id', 'tracking_url'
     ]::text[]
   END
 WHERE outbox.payload ?| ARRAY[
         'customer_name', 'customer_phone', 'customer_cedula', 'customer_document',
         'customer_email', 'customer_address', 'customer_neighborhood', 'customer_city',
         'name_customer', 'phone', 'email', 'address', 'neighborhood', 'city',
         'cedula', 'document', 'identification', 'note', 'delivery_address', 'admin_order_id', 'tracking_url',
         'created_at', 'subtotal_cop', 'shipping_cop', 'discount_cop', 'coupon_code',
         'coupon_discount_cop', 'delivery_mode', 'products', 'total_units', 'omitted_products'
       ]::text[]
    OR (outbox.source_table IN ('orders', 'web_orders') AND outbox.event_type IN (
         'order.created', 'order.cancelled', 'order.status_changed', 'order.shipped',
       'order.delivered', 'order.tracking_created', 'order.tracking_updated'
       ));

-- Any historical value that fails the semantic/PII gate is blanked as a whole;
-- retaining only a syntactically valid subset could leave embedded PII behind.
UPDATE public.sirevya_telegram_outbox AS outbox
   SET payload = '{}'::jsonb
 WHERE NOT public._sirevya_telegram_payload_is_allowed(outbox.payload);

ALTER TABLE public.sirevya_telegram_outbox
  ADD CONSTRAINT sirevya_telegram_outbox_payload_check CHECK (
    public._sirevya_telegram_payload_is_allowed(payload)
  );

-- All enqueue callers share this boundary. A missing/disabled queue remains a
-- no-op; only transient lock contention is isolated. Schema, permission, data and
-- constraint failures are re-raised instead of being treated as successful work.
CREATE OR REPLACE FUNCTION public._enqueue_sirevya_telegram_notification(
  p_dedupe_key text,
  p_event_type text,
  p_source_table text,
  p_source_id text,
  p_payload jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_error_state text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.sirevya_telegram_notification_settings
    WHERE id = 1 AND enabled IS TRUE
  ) THEN
    RETURN;
  END IF;

  INSERT INTO public.sirevya_telegram_outbox (
    dedupe_key, event_type, source_table, source_id, payload
  ) VALUES (
    left(p_dedupe_key, 300), p_event_type, p_source_table, left(p_source_id, 128), p_payload
  )
  ON CONFLICT (dedupe_key) DO NOTHING;
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_error_state = RETURNED_SQLSTATE;
  IF public._sirevya_telegram_is_expected_notification_error(v_error_state) THEN
    PERFORM public._record_sirevya_telegram_notification_failure(v_error_state,p_source_table);
    -- Roll back only this queue subtransaction for transient lock contention.
    RETURN;
  END IF;
  RAISE;
END;
$function$;
REVOKE ALL ON FUNCTION public._enqueue_sirevya_telegram_notification(text,text,text,text,jsonb) FROM PUBLIC, anon, authenticated;

-- Orders and web_orders use only the current row for INSERT/UPDATE events. DELETE
-- has no matching Telegram event type and is deliberately notification-free.
CREATE OR REPLACE FUNCTION public._capture_sirevya_telegram_order_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_row jsonb;
  v_old jsonb;
  v_id text;
  v_reference text;
  v_method text;
  v_payment_status text;
  v_order_status text;
  v_total numeric;
  v_old_payment_status text;
  v_old_order_status text;
  v_payment_event text;
  v_order_event text;
  v_payload jsonb;
  v_error_state text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  v_row := to_jsonb(NEW);
  v_id := coalesce(v_row->>'id', '');
  v_reference := public._sirevya_telegram_clean_reference(
    coalesce(v_row->>'reference', v_row->>'client_reference', v_row->>'order_reference', v_row->>'inventory_reference', '')
  );
  v_method := CASE lower(btrim(coalesce(v_row->>'payment_method', '')))
    WHEN 'wompi' THEN 'Wompi'
    WHEN 'pse' THEN 'PSE'
    WHEN 'tarjeta' THEN 'Tarjeta'
    WHEN 'nequi' THEN 'Nequi'
    WHEN 'contra entrega' THEN 'Contra entrega'
    WHEN 'contraentrega' THEN 'Contra entrega'
    WHEN 'cash_on_delivery' THEN 'Contra entrega'
    WHEN 'cash on delivery' THEN 'Contra entrega'
    WHEN 'cod' THEN 'Contra entrega'
    ELSE 'sin especificar'
  END;
  v_payment_status := public._sirevya_telegram_clean_text(upper(v_row->>'payment_status'), 32);
  v_order_status := public._sirevya_telegram_clean_text(upper(coalesce(v_row->>'order_status', v_row->>'status')), 32);
  v_total := public._sirevya_telegram_safe_numeric(v_row->>'total');
  v_payload := jsonb_strip_nulls(jsonb_build_object(
    'reference', v_reference,
    'payment_method', v_method,
    'payment_status', nullif(v_payment_status, ''),
    'order_status', nullif(v_order_status, ''),
    'total_cop', v_total
  ));

  IF TG_OP = 'INSERT' THEN
    PERFORM public._enqueue_sirevya_telegram_notification(
      'order:' || v_id || ':created', 'order.created', TG_TABLE_NAME, v_id, v_payload
    );
    IF TG_TABLE_NAME = 'orders'
       AND v_payment_status = 'PENDING'
       AND v_method <> 'Contra entrega' THEN
      PERFORM public._enqueue_sirevya_telegram_notification(
        'order:' || v_id || ':payment:PENDING', 'payment.pending', TG_TABLE_NAME, v_id,
        jsonb_strip_nulls(jsonb_build_object(
          'reference', v_reference,
          'payment_method', v_method,
          'payment_status', v_payment_status,
          'total_cop', v_total
        ))
      );
    END IF;
    RETURN NEW;
  END IF;

  v_old := to_jsonb(OLD);
  v_old_payment_status := public._sirevya_telegram_clean_text(upper(v_old->>'payment_status'), 32);
  v_old_order_status := public._sirevya_telegram_clean_text(upper(coalesce(v_old->>'order_status', v_old->>'status')), 32);

  IF TG_TABLE_NAME = 'orders' AND v_payment_status IS DISTINCT FROM v_old_payment_status THEN
    v_payment_event := CASE v_payment_status
      WHEN 'PENDING' THEN 'payment.pending'
      WHEN 'APPROVED' THEN 'payment.approved'
      WHEN 'DECLINED' THEN 'payment.rejected'
      WHEN 'REJECTED' THEN 'payment.rejected'
      WHEN 'FAILED' THEN 'payment.rejected'
      WHEN 'ERROR' THEN 'payment.error'
      WHEN 'VOIDED' THEN 'payment.voided'
      WHEN 'CANCELLED' THEN 'payment.voided'
      WHEN 'CANCELED' THEN 'payment.voided'
      ELSE NULL
    END;
    IF v_payment_event IS NOT NULL
       AND NOT (v_method = 'Contra entrega' AND v_payment_event = 'payment.pending') THEN
      PERFORM public._enqueue_sirevya_telegram_notification(
        'order:' || v_id || ':payment:' || v_payment_status,
        v_payment_event, TG_TABLE_NAME, v_id,
        jsonb_strip_nulls(jsonb_build_object(
          'reference', v_reference,
          'payment_method', v_method,
          'payment_status', nullif(v_payment_status, ''),
          'total_cop', v_total
        ))
      );
    END IF;
  END IF;

  IF TG_TABLE_NAME = 'orders' AND v_order_status IS DISTINCT FROM v_old_order_status THEN
    IF v_order_status IN ('CANCELLED','CANCELED','CANCELADO','CANCELADA','ANULADO','ANULADA') THEN
      PERFORM public._enqueue_sirevya_telegram_notification(
        'order:' || v_id || ':cancelled', 'order.cancelled', TG_TABLE_NAME, v_id,
        jsonb_strip_nulls(jsonb_build_object('reference', v_reference, 'order_status', v_order_status))
      );
    ELSIF v_order_status IS NOT NULL THEN
      v_order_event := CASE
        WHEN v_order_status IN ('DELIVERED','ENTREGADO','ENTREGADA') THEN 'order.delivered'
        WHEN v_order_status IN ('SHIPPED','SENT','ENVIADO','ENVIADA','DESPACHADO','DESPACHADA','IN_TRANSIT','EN_TRANSITO') THEN 'order.shipped'
        ELSE 'order.status_changed'
      END;
      PERFORM public._enqueue_sirevya_telegram_notification(
        'order:' || v_id || ':status:' || v_order_status || ':' || txid_current()::text,
        v_order_event, TG_TABLE_NAME, v_id,
        jsonb_strip_nulls(jsonb_build_object('reference', v_reference, 'order_status', v_order_status))
      );
    END IF;
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_error_state = RETURNED_SQLSTATE;
  IF NOT public._sirevya_telegram_is_expected_notification_error(v_error_state) THEN RAISE; END IF;
  PERFORM public._record_sirevya_telegram_notification_failure(v_error_state,TG_TABLE_NAME);
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public._capture_sirevya_telegram_order_event() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._capture_sirevya_telegram_web_order_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_row jsonb;
  v_old jsonb;
  v_id text;
  v_reference text;
  v_method text;
  v_status text;
  v_total numeric;
  v_old_status text;
  v_order_event text;
  v_payload jsonb;
  v_error_state text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  v_row := to_jsonb(NEW);
  v_id := coalesce(v_row->>'id', '');
  v_reference := public._sirevya_telegram_clean_reference(
    coalesce(v_row->>'client_reference', v_row->>'reference', v_row->>'inventory_reference', '')
  );
  v_method := CASE lower(btrim(coalesce(v_row->>'payment_method', '')))
    WHEN 'wompi' THEN 'Wompi'
    WHEN 'pse' THEN 'PSE'
    WHEN 'tarjeta' THEN 'Tarjeta'
    WHEN 'nequi' THEN 'Nequi'
    WHEN 'contra entrega' THEN 'Contra entrega'
    WHEN 'contraentrega' THEN 'Contra entrega'
    WHEN 'cash_on_delivery' THEN 'Contra entrega'
    WHEN 'cash on delivery' THEN 'Contra entrega'
    WHEN 'cod' THEN 'Contra entrega'
    ELSE 'sin especificar'
  END;
  v_status := public._sirevya_telegram_clean_text(upper(v_row->>'status'), 32);
  v_total := public._sirevya_telegram_safe_numeric(v_row->>'total');
  v_payload := jsonb_strip_nulls(jsonb_build_object(
    'reference', v_reference,
    'payment_method', v_method,
    'payment_status', public._sirevya_telegram_clean_text(upper(v_row->>'payment_status'), 32),
    'order_status', nullif(v_status, ''),
    'total_cop', v_total
  ));

  IF TG_OP = 'INSERT' THEN
    PERFORM public._enqueue_sirevya_telegram_notification(
      'web-order:' || v_id || ':created', 'order.created', 'web_orders', v_id, v_payload
    );
    RETURN NEW;
  END IF;

  v_old := to_jsonb(OLD);
  v_old_status := public._sirevya_telegram_clean_text(upper(v_old->>'status'), 32);
  IF v_status IS DISTINCT FROM v_old_status THEN
    IF v_status IN ('CANCELLED','CANCELED','CANCELADO','CANCELADA','ANULADO','ANULADA') THEN
      PERFORM public._enqueue_sirevya_telegram_notification(
        'web-order:' || v_id || ':cancelled', 'order.cancelled', 'web_orders', v_id,
        jsonb_strip_nulls(jsonb_build_object('reference', v_reference, 'order_status', v_status))
      );
    ELSIF v_status IS NOT NULL THEN
      v_order_event := CASE
        WHEN v_status IN ('DELIVERED','ENTREGADO','ENTREGADA') THEN 'order.delivered'
        WHEN v_status IN ('SHIPPED','SENT','ENVIADO','ENVIADA','DESPACHADO','DESPACHADA','IN_TRANSIT','EN_TRANSITO') THEN 'order.shipped'
        ELSE 'order.status_changed'
      END;
      PERFORM public._enqueue_sirevya_telegram_notification(
        'web-order:' || v_id || ':status:' || v_status || ':' || txid_current()::text,
        v_order_event, 'web_orders', v_id,
        jsonb_strip_nulls(jsonb_build_object('reference', v_reference, 'order_status', v_status))
      );
    END IF;
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_error_state = RETURNED_SQLSTATE;
  IF NOT public._sirevya_telegram_is_expected_notification_error(v_error_state) THEN RAISE; END IF;
  PERFORM public._record_sirevya_telegram_notification_failure(v_error_state,TG_TABLE_NAME);
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public._capture_sirevya_telegram_web_order_event() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS sirevya_telegram_orders_event ON public.orders;
CREATE TRIGGER sirevya_telegram_orders_event
AFTER INSERT OR UPDATE OR DELETE ON public.orders
FOR EACH ROW EXECUTE FUNCTION public._capture_sirevya_telegram_order_event();

DROP TRIGGER IF EXISTS sirevya_telegram_web_orders_event ON public.web_orders;
CREATE TRIGGER sirevya_telegram_web_orders_event
AFTER INSERT OR UPDATE OR DELETE ON public.web_orders
FOR EACH ROW EXECUTE FUNCTION public._capture_sirevya_telegram_web_order_event();

-- Tracking notices keep only operational guide metadata, never order/customer
-- contact details, addresses, an order UUID, or an arbitrary tracking URL.
DO $tracking_preflight$
BEGIN
  IF to_regclass('public.web_order_tracking') IS NOT NULL
     AND to_regprocedure('public._capture_sirevya_telegram_tracking_event()') IS NOT NULL THEN
    NULL;
  ELSIF to_regclass('public.web_order_tracking') IS NOT NULL THEN
    RAISE EXCEPTION 'TELEGRAM_FAIL_OPEN_PREFLIGHT_TRACKING_FUNCTION_MISSING';
  END IF;
END
$tracking_preflight$;

CREATE OR REPLACE FUNCTION public._capture_sirevya_telegram_tracking_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_order jsonb;
  v_order_id text;
  v_reference text;
  v_event_type text;
  v_payload jsonb;
  v_error_state text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  IF to_regclass('public.sirevya_telegram_outbox') IS NULL
     OR to_regprocedure('public._enqueue_sirevya_telegram_notification(text,text,text,text,jsonb)') IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND
     (NEW.carrier_name, NEW.tracking_number, NEW.tracking_url)
       IS NOT DISTINCT FROM (OLD.carrier_name, OLD.tracking_number, OLD.tracking_url) THEN
    RETURN NEW;
  END IF;

  v_order_id := coalesce(NEW.web_order_id::text, '');
  SELECT to_jsonb(o) INTO v_order FROM public.web_orders AS o WHERE o.id = NEW.web_order_id;
  IF v_order IS NULL THEN
    RETURN NEW;
  END IF;
  v_reference := public._sirevya_telegram_clean_reference(
    coalesce(v_order->>'client_reference', v_order->>'reference', v_order->>'inventory_reference', '')
  );
  v_event_type := CASE WHEN TG_OP = 'INSERT' THEN 'order.tracking_created' ELSE 'order.tracking_updated' END;
  v_payload := jsonb_strip_nulls(jsonb_build_object(
    'reference', v_reference,
    'carrier_name', public._sirevya_telegram_clean_text(NEW.carrier_name, 80),
    'tracking_number', public._sirevya_telegram_clean_text(NEW.tracking_number, 120)
  ));
  PERFORM public._enqueue_sirevya_telegram_notification(
    'web-order:' || v_order_id || ':tracking:' || v_event_type || ':' ||
      md5(coalesce(NEW.carrier_name, '') || '|' || coalesce(NEW.tracking_number, '')),
    v_event_type, 'web_orders', v_order_id, v_payload
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_error_state = RETURNED_SQLSTATE;
  IF NOT public._sirevya_telegram_is_expected_notification_error(v_error_state) THEN RAISE; END IF;
  PERFORM public._record_sirevya_telegram_notification_failure(v_error_state,'web_order_tracking');
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public._capture_sirevya_telegram_tracking_event() FROM PUBLIC, anon, authenticated, service_role;

DO $tracking_trigger$
BEGIN
  IF to_regclass('public.web_order_tracking') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS web_order_tracking_telegram_after_write ON public.web_order_tracking;
    CREATE TRIGGER web_order_tracking_telegram_after_write
    AFTER INSERT OR UPDATE OR DELETE ON public.web_order_tracking
    FOR EACH ROW EXECUTE FUNCTION public._capture_sirevya_telegram_tracking_event();
  END IF;
END
$tracking_trigger$;

-- The reservation observer is disabled by the later reservation-noise migration;
-- keep its dormant refresh helper fail-open and free of customer fields in case a
-- controlled rollback/recovery path invokes it.
CREATE OR REPLACE FUNCTION public._refresh_sirevya_telegram_reservation_event(
  p_reference text,
  p_event_type text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_reference text := public._sirevya_telegram_clean_reference(p_reference);
  v_summary jsonb;
  v_payload jsonb;
  v_order_reference text;
  v_inventory_reference text;
  v_payment_method text;
  v_payment_status text;
  v_order_status text;
  v_total numeric;
  v_reservation_status text;
  v_order_found boolean := false;
  v_error_state text;
BEGIN
  IF p_event_type NOT IN (
    'reservation.created', 'reservation.released', 'reservation.expired',
    'reservation.whatsapp_reserved', 'reservation.whatsapp_confirmed'
  ) OR v_reference IS NULL THEN
    RETURN;
  END IF;

  v_summary := public._sirevya_telegram_reservation_product_summary(p_reference);
  v_reservation_status := CASE p_event_type
    WHEN 'reservation.released' THEN 'RELEASED'
    WHEN 'reservation.expired' THEN 'EXPIRED'
    WHEN 'reservation.whatsapp_reserved' THEN 'WHATSAPP_RESERVED'
    WHEN 'reservation.whatsapp_confirmed' THEN 'WHATSAPP_CONFIRMED'
    ELSE NULL
  END;
  IF v_reservation_status IS NULL THEN
    SELECT public._sirevya_telegram_clean_text(r.status, 32)
      INTO v_reservation_status
      FROM public.inventory_reservations AS r
     WHERE r.reference = p_reference
     ORDER BY r.id::text
     LIMIT 1;
  END IF;

  SELECT
    public._sirevya_telegram_clean_reference(o.reference),
    public._sirevya_telegram_clean_text(o.payment_method, 40),
    public._sirevya_telegram_clean_text(o.payment_status, 32),
    public._sirevya_telegram_clean_text(o.order_status, 32),
    public._sirevya_telegram_safe_numeric(o.total::text)
    INTO v_order_reference, v_payment_method, v_payment_status, v_order_status, v_total
    FROM public.orders AS o
   WHERE o.reference = p_reference
   ORDER BY o.created_at DESC
   LIMIT 1;
  v_order_found := FOUND;

  IF NOT v_order_found THEN
    SELECT
      public._sirevya_telegram_clean_reference(w.client_reference),
      public._sirevya_telegram_clean_reference(w.inventory_reference),
      public._sirevya_telegram_clean_text(w.payment_method, 40),
      NULL::text,
      public._sirevya_telegram_clean_text(w.status, 32),
      public._sirevya_telegram_safe_numeric(w.total::text)
      INTO v_order_reference, v_inventory_reference, v_payment_method,
           v_payment_status, v_order_status, v_total
      FROM public.web_orders AS w
     WHERE w.inventory_reference = p_reference
     ORDER BY w.created_at DESC
     LIMIT 1;
  END IF;

  v_payload := jsonb_strip_nulls(jsonb_build_object(
    'reference', v_reference,
    'order_reference', nullif(v_order_reference, ''),
    'inventory_reference', nullif(v_inventory_reference, ''),
    'payment_method', nullif(v_payment_method, ''),
    'payment_status', nullif(v_payment_status, ''),
    'order_status', nullif(v_order_status, ''),
    'total_cop', v_total,
    'reservation_status', nullif(v_reservation_status, ''),
    'products', v_summary->'products',
    'total_units', v_summary->'total_units',
    'omitted_products', v_summary->'omitted_products'
  ));

  UPDATE public.sirevya_telegram_outbox AS outbox
     SET payload = v_payload
   WHERE outbox.dedupe_key = 'reservation:' || v_reference || ':' || p_event_type
     AND outbox.event_type = p_event_type
     AND outbox.status = 'pending';
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_error_state = RETURNED_SQLSTATE;
  IF public._sirevya_telegram_is_expected_notification_error(v_error_state) THEN
    PERFORM public._record_sirevya_telegram_notification_failure(v_error_state,'inventory_reservations');
    RETURN;
  END IF;
  RAISE;
END;
$function$;
REVOKE ALL ON FUNCTION public._refresh_sirevya_telegram_reservation_event(text,text) FROM PUBLIC, anon, authenticated;

-- Inventory observers also use the shared fail-open enqueue boundary. The final
-- guard isolates only classified notification errors and re-raises unexpected ones.
CREATE OR REPLACE FUNCTION public._capture_sirevya_telegram_product_stock_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_event text;
  v_data jsonb;
  v_code text;
  v_name text;
  v_error_state text;
BEGIN
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  v_data := to_jsonb(NEW);
  IF coalesce(OLD.quantity, 0) > 0 AND coalesce(NEW.quantity, 0) <= 0 THEN
    v_event := 'inventory.stockout';
  ELSIF coalesce(OLD.quantity, 0) <= 0 AND coalesce(NEW.quantity, 0) > 0 THEN
    v_event := 'inventory.restocked';
  ELSE
    RETURN NEW;
  END IF;
  v_code := left(regexp_replace(coalesce(v_data->>'code', ''), '[[:cntrl:]]', '', 'g'), 60);
  v_name := left(regexp_replace(coalesce(v_data->>'name', ''), '[[:cntrl:]]', '', 'g'), 80);
  PERFORM public._enqueue_sirevya_telegram_notification(
    'product:' || coalesce(v_data->>'id', '') || ':' || v_event || ':' || txid_current()::text,
    v_event, 'products', coalesce(v_data->>'id', ''),
    jsonb_build_object('product_code', nullif(v_code, ''), 'product_name', nullif(v_name, ''), 'quantity', coalesce(NEW.quantity, 0))
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_error_state = RETURNED_SQLSTATE;
  IF NOT public._sirevya_telegram_is_expected_notification_error(v_error_state) THEN RAISE; END IF;
  PERFORM public._record_sirevya_telegram_notification_failure(v_error_state,'products');
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public._capture_sirevya_telegram_product_stock_event() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._capture_sirevya_telegram_inventory_movement()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_data jsonb;
  v_code text;
  v_name text;
  v_type text;
  v_quantity integer;
  v_error_state text;
BEGIN
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  v_data := to_jsonb(NEW);
  v_code := left(regexp_replace(coalesce(v_data->>'product_code', ''), '[[:cntrl:]]', '', 'g'), 60);
  v_name := left(regexp_replace(coalesce(v_data->>'product_name', ''), '[[:cntrl:]]', '', 'g'), 80);
  v_type := left(regexp_replace(coalesce(v_data->>'type', ''), '[^A-Za-z0-9_ -]', '', 'g'), 32);
  v_quantity := public._sirevya_telegram_safe_integer(v_data->>'quantity');
  PERFORM public._enqueue_sirevya_telegram_notification(
    'inventory-movement:' || coalesce(v_data->>'id', ''),
    'inventory.movement', 'inventory_movements', coalesce(v_data->>'id', ''),
    jsonb_build_object(
      'product_code', nullif(v_code, ''),
      'product_name', nullif(v_name, ''),
      'movement_type', nullif(v_type, ''),
      'quantity', v_quantity
    )
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_error_state = RETURNED_SQLSTATE;
  IF NOT public._sirevya_telegram_is_expected_notification_error(v_error_state) THEN RAISE; END IF;
  PERFORM public._record_sirevya_telegram_notification_failure(v_error_state,'inventory_movements');
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public._capture_sirevya_telegram_inventory_movement() FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
