-- Scratch-only PostgreSQL regression. Run after the forward migration on a
-- disposable local database. This transaction temporarily enables the database
-- toggle only inside scratch, never creates a dispatcher/schedule, and rolls back.
BEGIN;

-- El scratch no instala pg_cron ni crea un scheduler; esta stub solo habilita
-- la prueba de la RPC de claim dentro de esta transacción desechable.
CREATE OR REPLACE FUNCTION public._sirevya_telegram_scheduler_ready()
RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;

CREATE SCHEMA telegram_scratch;
CREATE SEQUENCE telegram_scratch.outbox_insert_failures_seq START WITH 1;

CREATE OR REPLACE FUNCTION public.telegram_scratch_fail_outbox_insert()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  IF current_setting('test.telegram_fail_outbox_insert', true) = 'missing_table' THEN
    RAISE EXCEPTION 'SYNTHETIC_TELEGRAM_UNDEFINED_TABLE' USING ERRCODE = '42P01';
  END IF;
  IF current_setting('test.telegram_fail_outbox_insert', true) = 'missing_column' THEN
    RAISE EXCEPTION 'SYNTHETIC_TELEGRAM_UNDEFINED_COLUMN' USING ERRCODE = '42703';
  END IF;
  IF current_setting('test.telegram_fail_outbox_insert', true) = 'missing_function' THEN
    RAISE EXCEPTION 'SYNTHETIC_TELEGRAM_UNDEFINED_FUNCTION' USING ERRCODE = '42883';
  END IF;
  IF current_setting('test.telegram_fail_outbox_insert', true) = 'insufficient_privilege' THEN
    RAISE EXCEPTION 'SYNTHETIC_TELEGRAM_INSUFFICIENT_PRIVILEGE' USING ERRCODE = '42501';
  END IF;
  IF current_setting('test.telegram_fail_outbox_insert', true) = 'query_canceled' THEN
    RAISE EXCEPTION 'SYNTHETIC_TELEGRAM_QUERY_CANCELED' USING ERRCODE = '57014';
  END IF;
  IF current_setting('test.telegram_fail_outbox_insert', true) = 'data_exception' THEN
    RAISE EXCEPTION 'SYNTHETIC_TELEGRAM_DATA_EXCEPTION' USING ERRCODE = '22012';
  END IF;
  IF current_setting('test.telegram_fail_outbox_insert', true) = 'integrity_constraint' THEN
    RAISE EXCEPTION 'SYNTHETIC_TELEGRAM_INTEGRITY_CONSTRAINT' USING ERRCODE = '23514';
  END IF;
  IF current_setting('test.telegram_fail_outbox_insert', true) = 'unexpected' THEN
    RAISE EXCEPTION 'SYNTHETIC_TELEGRAM_UNEXPECTED_FAILURE' USING ERRCODE = 'P0002';
  END IF;
  IF current_setting('test.telegram_fail_outbox_insert', true) = 'deadlock_detected' THEN
    PERFORM nextval('telegram_scratch.outbox_insert_failures_seq'::regclass);
    RAISE EXCEPTION 'SYNTHETIC_TELEGRAM_DEADLOCK_DETECTED' USING ERRCODE = '40P01';
  END IF;
  IF current_setting('test.telegram_fail_outbox_insert', true) = 'lock_not_available' THEN
    PERFORM nextval('telegram_scratch.outbox_insert_failures_seq'::regclass);
    RAISE EXCEPTION 'SYNTHETIC_TELEGRAM_LOCK_NOT_AVAILABLE' USING ERRCODE = '55P03';
  END IF;
  RETURN NEW;
END
$function$;

CREATE TRIGGER telegram_scratch_fail_outbox_insert
BEFORE INSERT ON public.sirevya_telegram_outbox
FOR EACH ROW EXECUTE FUNCTION public.telegram_scratch_fail_outbox_insert();

UPDATE public.sirevya_telegram_notification_settings
   SET enabled = true
 WHERE id = 1;

DO $regression$
DECLARE
  v_order_id uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0001';
  v_web_id uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0002';
  v_failure_order_id uuid := 'cccccccc-cccc-4ccc-8ccc-cccccccc0003';
  v_failure_web_id uuid := 'dddddddd-dddd-4ddd-8ddd-dddddddd0004';
  v_canceled_order_id uuid := '12121212-1212-4121-8121-121212120007';
  v_unexpected_order_id uuid := '13131313-1313-4131-8131-131313130008';
  v_tracking_web_id uuid := 'eeeeeeee-eeee-4eee-8eee-eeeeeeee0005';
  v_tracking_id uuid := 'ffffffff-ffff-4fff-8fff-ffffffff0006';
  v_deleted_id uuid;
  v_payload jsonb;
  v_attempts bigint;
  v_claim_source_table text;
  v_claim_source_id text;
  v_claim_payload jsonb;
  v_dispatch_lock_token uuid := '11111111-1111-4111-8111-111111111111';
BEGIN
  IF public._sirevya_telegram_is_expected_notification_error('42P01') IS DISTINCT FROM false
     OR public._sirevya_telegram_is_expected_notification_error('42703') IS DISTINCT FROM false
     OR public._sirevya_telegram_is_expected_notification_error('42883') IS DISTINCT FROM false
     OR public._sirevya_telegram_is_expected_notification_error('42501') IS DISTINCT FROM false
     OR public._sirevya_telegram_is_expected_notification_error('22012') IS DISTINCT FROM false
     OR public._sirevya_telegram_is_expected_notification_error('23514') IS DISTINCT FROM false
     OR public._sirevya_telegram_is_expected_notification_error('23505') IS DISTINCT FROM false
     OR public._sirevya_telegram_is_expected_notification_error('40P01') IS DISTINCT FROM true
     OR public._sirevya_telegram_is_expected_notification_error('55P03') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Telegram SQLSTATE classification must allow only explicit transient lock-contention states.';
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_catalog.pg_class WHERE oid='public.sirevya_telegram_notification_failure_signals'::regclass)
     OR has_table_privilege('anon','public.sirevya_telegram_notification_failure_signals','SELECT')
     OR has_table_privilege('authenticated','public.sirevya_telegram_notification_failure_signals','SELECT')
     OR has_table_privilege('service_role','public.sirevya_telegram_notification_failure_signals','SELECT') THEN
    RAISE EXCEPTION 'Telegram failure signal table is not RLS-protected/private.';
  END IF;

  PERFORM set_config('test.telegram_fail_outbox_insert', 'false', true);

  BEGIN
    INSERT INTO public.sirevya_telegram_outbox (
      dedupe_key, event_type, source_table, source_id, payload
    ) VALUES (
      'synthetic:validator-must-reject-pii', 'order.created', 'orders', 'synthetic-validator',
      jsonb_build_object(
        'reference', 'SYNTH-VALIDATOR-001',
        'customer_name', 'SYNTHETIC-VALIDATOR-NAME',
        'customer_phone', 'SYNTHETIC-VALIDATOR-PHONE',
        'customer_cedula', 'SYNTHETIC-VALIDATOR-DOCUMENT',
        'customer_email', 'synthetic-validator@example.test',
        'city', 'SYNTHETIC-VALIDATOR-CITY',
        'delivery_address', 'SYNTHETIC-VALIDATOR-ADDRESS'
      )
    );
    RAISE EXCEPTION 'outbox accepted a payload with personal data';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  BEGIN
    INSERT INTO public.sirevya_telegram_outbox (
      dedupe_key, event_type, source_table, source_id, payload
    ) VALUES (
      'synthetic:validator-must-reject-embedded-reference-pii', 'order.created', 'orders', 'synthetic-ref-phone',
      jsonb_build_object('reference', 'ORDER-3001112233', 'payment_method', 'Wompi')
    );
    RAISE EXCEPTION 'outbox accepted a phone number embedded in a reference';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  BEGIN
    INSERT INTO public.sirevya_telegram_outbox (
      dedupe_key, event_type, source_table, source_id, payload
    ) VALUES (
      'synthetic:validator-must-reject-semantic-value', 'order.created', 'orders', 'synthetic-semantic-invalid',
      jsonb_build_object('reference', 'SYNTH-SEMANTIC-01', 'payment_method', 'unknown tender', 'total_cop', '12345')
    );
    RAISE EXCEPTION 'outbox accepted semantically invalid payment and amount values';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  BEGIN
    INSERT INTO public.sirevya_telegram_outbox (
      dedupe_key, event_type, source_table, source_id, payload
    ) VALUES (
      'synthetic:validator-must-reject-embedded-tracking-pii', 'order.tracking_updated', 'web_orders', 'synthetic-track-phone',
      jsonb_build_object('reference', 'TRACK-TEST-01', 'tracking_number', 'GUIA-3001112233')
    );
    RAISE EXCEPTION 'outbox accepted a phone number embedded in a tracking number';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  BEGIN
    INSERT INTO public.sirevya_telegram_outbox (
      dedupe_key, event_type, source_table, source_id, payload
    ) VALUES (
      'synthetic:validator-must-reject-embedded-product-pii', 'reservation.created', 'inventory_reservations', 'synthetic-product-email',
      jsonb_build_object(
        'reference', 'RES-TEST-01', 'reservation_status', 'ACTIVE',
        'products', jsonb_build_array(jsonb_build_object(
          'name', 'Producto para customer: ana@example.test', 'quantity', 1
        )),
        'total_units', 1
      )
    );
    RAISE EXCEPTION 'outbox accepted an email embedded in product text';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  -- A row inserted under the historical migration has been reduced to a small,
  -- PII-free payload by the forward migration.
  SELECT payload INTO STRICT v_payload
    FROM public.sirevya_telegram_outbox
   WHERE dedupe_key = 'synthetic:legacy-telegram-pii';
  IF v_payload <> jsonb_build_object(
       'reference', 'SYNTH-LEGACY-ORDER-01',
       'payment_method', 'Wompi',
       'payment_status', 'PENDING',
       'order_status', 'NUEVO',
       'total_cop', 12345
     ) THEN
    RAISE EXCEPTION 'legacy order payload was not reduced to the minimal allowlisted fields: %', v_payload;
  END IF;
  IF v_payload::text ILIKE '%SYNTHETIC-LEGACY-%'
     OR v_payload::text ILIKE '%synthetic-legacy@example.test%' THEN
    RAISE EXCEPTION 'legacy order payload still contains a synthetic PII sentinel';
  END IF;
  SELECT payload INTO STRICT v_payload
    FROM public.sirevya_telegram_outbox
   WHERE dedupe_key = 'synthetic:legacy-telegram-tracking-pii';
  IF v_payload <> '{}'::jsonb THEN
    RAISE EXCEPTION 'legacy tracking payload containing embedded PII was not scrubbed: %', v_payload;
  END IF;
  SELECT payload INTO STRICT v_payload
    FROM public.sirevya_telegram_outbox
   WHERE dedupe_key = 'synthetic:legacy-telegram-product-pii';
  IF v_payload <> '{}'::jsonb THEN
    RAISE EXCEPTION 'legacy product text containing embedded PII was not scrubbed: %', v_payload;
  END IF;

  -- Clean order.created payload: input PII and arbitrary order items never enter
  -- the Telegram outbox.
  INSERT INTO public.orders (
    id, reference, customer_name, phone, city, address, neighborhood, items,
    subtotal, shipping, total, payment_method, payment_status, order_status
  ) VALUES (
    v_order_id, 'SYNTH-ORDER-PII-001', 'SYNTHETIC-NAME-001', 'SYNTHETIC-PHONE-001',
    'SYNTHETIC-CITY-001', 'SYNTHETIC-ADDRESS-001', 'SYNTHETIC-NEIGHBORHOOD-001',
    jsonb_build_array(jsonb_build_object('qty', 1, 'name', 'Synthetic item')),
    10000, 0, 10000, 'Wompi', 'PENDING', 'NUEVO'
  );
  SELECT payload INTO STRICT v_payload
    FROM public.sirevya_telegram_outbox
   WHERE dedupe_key = 'order:' || v_order_id::text || ':created';
  IF v_payload <> jsonb_build_object(
       'reference', 'SYNTH-ORDER-PII-001',
       'payment_method', 'Wompi',
       'payment_status', 'PENDING',
       'order_status', 'NUEVO',
       'total_cop', 10000
     ) THEN
    RAISE EXCEPTION 'new order payload is not minimal: %', v_payload;
  END IF;
  IF v_payload::text ILIKE '%SYNTHETIC-%' THEN
    RAISE EXCEPTION 'new order payload contains a synthetic personal-data sentinel: %', v_payload;
  END IF;

  -- The web-order trigger excludes every customer/contact/document field too.
  INSERT INTO public.web_orders (
    id, customer_name, customer_cedula, customer_phone, customer_email,
    customer_city, customer_address, customer_neighborhood, note,
    payment_method, payment_status, subtotal, shipping, total, status,
    client_reference, items
  ) VALUES (
    v_web_id, 'SYNTHETIC-NAME-002', 'SYNTHETIC-DOCUMENT-002', 'SYNTHETIC-PHONE-002',
    'synthetic-002@example.test', 'SYNTHETIC-CITY-002', 'SYNTHETIC-ADDRESS-002',
    'SYNTHETIC-NEIGHBORHOOD-002', 'SYNTHETIC-NOTE-002',
    'PSE', 'PENDING', 22000, 0, 22000, 'NUEVO', 'SYNTH-WEB-ORDER-002',
    jsonb_build_array(jsonb_build_object('qty', 1, 'name', 'Synthetic web item'))
  );
  SELECT payload INTO STRICT v_payload
    FROM public.sirevya_telegram_outbox
   WHERE dedupe_key = 'web-order:' || v_web_id::text || ':created';
  IF v_payload <> jsonb_build_object(
       'reference', 'SYNTH-WEB-ORDER-002',
       'payment_method', 'PSE',
       'payment_status', 'PENDING',
       'order_status', 'NUEVO',
       'total_cop', 22000
     ) THEN
    RAISE EXCEPTION 'new web-order payload is not minimal: %', v_payload;
  END IF;
  IF v_payload::text ILIKE '%SYNTHETIC-%'
     OR v_payload::text ILIKE '%synthetic-002@example.test%' THEN
    RAISE EXCEPTION 'new web-order payload contains synthetic PII: %', v_payload;
  END IF;

  -- Six synthetic candidates already exist (three legacy, two from the COD/PSE
  -- source checks, and this web order), while production intentionally caps a
  -- claim at five. Make the target oldest so this assertion tests source metadata,
  -- not which unrelated queue rows win the bounded claim.
  UPDATE public.sirevya_telegram_outbox
     SET next_attempt_at=clock_timestamp()-interval '1 minute'
   WHERE dedupe_key='web-order:' || v_web_id::text || ':created';

  UPDATE public.sirevya_telegram_notification_settings
     SET enabled=true,dispatcher_ready=true,dispatch_lock_token=v_dispatch_lock_token,
         dispatch_lock_until=clock_timestamp()+interval '5 minutes'
   WHERE id=1;
  SELECT claimed.source_table,claimed.source_id,claimed.payload
    INTO v_claim_source_table,v_claim_source_id,v_claim_payload
    FROM public.claim_sirevya_telegram_notifications(5,600,v_dispatch_lock_token) AS claimed
   WHERE claimed.event_type='order.created' AND claimed.source_table='web_orders'
     AND claimed.source_id=v_web_id::text;
  IF v_claim_source_table IS DISTINCT FROM 'web_orders'
     OR v_claim_source_id IS DISTINCT FROM v_web_id::text
     OR v_claim_payload IS DISTINCT FROM v_payload
     OR v_claim_payload ? 'admin_order_id' THEN
    RAISE EXCEPTION 'claim RPC did not return a PII-minimized payload plus safe source id: table %, source %, payload %, expected %',
      v_claim_source_table, v_claim_source_id, v_claim_payload, v_payload;
  END IF;

  -- Only the explicitly transient lock-contention errors are fail-open. Orders
  -- and web orders must still INSERT/UPDATE/DELETE successfully, including a
  -- tracking row whose Telegram observer shares the same unavailable outbox.
  PERFORM set_config('test.telegram_fail_outbox_insert', 'lock_not_available', true);
  INSERT INTO public.orders (
    id, reference, customer_name, total, payment_method, payment_status, order_status
  ) VALUES (
    '17171717-1717-4171-8171-171717170017', 'SYNTH-LOCK-NOT-AVAILABLE-017',
    'Synthetic lock contention test', 17000, 'Wompi', 'PENDING', 'NUEVO'
  );
  IF NOT EXISTS (SELECT 1 FROM public.orders WHERE id='17171717-1717-4171-8171-171717170017') THEN
    RAISE EXCEPTION 'source INSERT was lost after synthetic lock_not_available';
  END IF;
  PERFORM set_config('test.telegram_fail_outbox_insert', 'deadlock_detected', true);
  INSERT INTO public.orders (
    id, reference, customer_name, phone, address, total, payment_method,
    payment_status, order_status
  ) VALUES (
    v_failure_order_id, 'SYNTH-FAIL-OPEN-ORDER-003', 'SYNTHETIC-FAIL-NAME',
    'SYNTHETIC-FAIL-PHONE', 'SYNTHETIC-FAIL-ADDRESS', 30000, 'Wompi', 'PENDING', 'NUEVO'
  );
  IF NOT EXISTS (SELECT 1 FROM public.orders WHERE id = v_failure_order_id) THEN
    RAISE EXCEPTION 'order INSERT was lost after synthetic outbox failure';
  END IF;

  UPDATE public.orders
     SET payment_status = 'APPROVED', order_status = 'ENVIADO'
   WHERE id = v_failure_order_id;
  IF NOT EXISTS (
    SELECT 1 FROM public.orders
     WHERE id = v_failure_order_id AND payment_status = 'APPROVED' AND order_status = 'ENVIADO'
  ) THEN
    RAISE EXCEPTION 'order UPDATE was lost after synthetic outbox failure';
  END IF;

  UPDATE public.orders SET order_status = 'CANCELLED' WHERE id = v_failure_order_id;
  IF NOT EXISTS (
    SELECT 1 FROM public.orders WHERE id = v_failure_order_id AND order_status = 'CANCELLED'
  ) THEN
    RAISE EXCEPTION 'order cancellation was lost after synthetic enqueue failure';
  END IF;

  DELETE FROM public.orders WHERE id = v_failure_order_id RETURNING id INTO v_deleted_id;
  IF v_deleted_id IS DISTINCT FROM v_failure_order_id
     OR EXISTS (SELECT 1 FROM public.orders WHERE id = v_failure_order_id) THEN
    RAISE EXCEPTION 'order DELETE did not return/remove OLD order after synthetic outbox failure';
  END IF;

  INSERT INTO public.web_orders (
    id, customer_name, customer_cedula, customer_phone, customer_email,
    customer_address, total, payment_method, payment_status, status, client_reference
  ) VALUES (
    v_failure_web_id, 'SYNTHETIC-FAIL-WEB-NAME', 'SYNTHETIC-FAIL-DOCUMENT',
    'SYNTHETIC-FAIL-WEB-PHONE', 'synthetic-fail@example.test', 'SYNTHETIC-FAIL-WEB-ADDRESS',
    40000, 'Wompi', 'PENDING', 'NUEVO', 'SYNTH-FAIL-OPEN-WEB-004'
  );
  IF NOT EXISTS (SELECT 1 FROM public.web_orders WHERE id = v_failure_web_id) THEN
    RAISE EXCEPTION 'web_order INSERT was lost after synthetic outbox failure';
  END IF;

  UPDATE public.web_orders SET status = 'CANCELLED' WHERE id = v_failure_web_id;
  IF NOT EXISTS (SELECT 1 FROM public.web_orders WHERE id = v_failure_web_id AND status = 'CANCELLED') THEN
    RAISE EXCEPTION 'web_order UPDATE was lost after synthetic outbox failure';
  END IF;

  DELETE FROM public.storefront_change_log WHERE entity_id = v_failure_web_id;
  DELETE FROM public.web_orders WHERE id = v_failure_web_id RETURNING id INTO v_deleted_id;
  IF v_deleted_id IS DISTINCT FROM v_failure_web_id
     OR EXISTS (SELECT 1 FROM public.web_orders WHERE id = v_failure_web_id) THEN
    RAISE EXCEPTION 'web_order DELETE did not return/remove OLD row after synthetic outbox failure';
  END IF;

  INSERT INTO public.web_orders (
    id, customer_name, customer_cedula, customer_phone, customer_email,
    customer_address, total, payment_method, payment_status, status, client_reference
  ) VALUES (
    v_tracking_web_id, 'SYNTHETIC-TRACK-NAME', 'SYNTHETIC-TRACK-DOCUMENT',
    'SYNTHETIC-TRACK-PHONE', 'synthetic-track@example.test', 'SYNTHETIC-TRACK-ADDRESS',
    50000, 'PSE', 'APPROVED', 'ENVIADO', 'SYNTH-TRACK-005'
  );
  INSERT INTO public.web_order_tracking (
    id, web_order_id, carrier_name, tracking_number, tracking_url
  ) VALUES (
    v_tracking_id, v_tracking_web_id, 'Transportadora sintética', 'GUIA-SINTETICA-005',
    'https://carrier.example.test/track/GUIA-SINTETICA-005'
  );
  IF NOT EXISTS (
    SELECT 1 FROM public.web_order_tracking
     WHERE id = v_tracking_id AND tracking_number = 'GUIA-SINTETICA-005'
  ) THEN
    RAISE EXCEPTION 'tracking INSERT was lost after synthetic outbox failure';
  END IF;
  UPDATE public.web_order_tracking SET tracking_number = 'GUIA-SINTETICA-006' WHERE id = v_tracking_id;
  IF NOT EXISTS (
    SELECT 1 FROM public.web_order_tracking
     WHERE id = v_tracking_id AND tracking_number = 'GUIA-SINTETICA-006'
  ) THEN
    RAISE EXCEPTION 'tracking UPDATE was lost after synthetic outbox failure';
  END IF;
  DELETE FROM public.web_order_tracking WHERE id = v_tracking_id RETURNING id INTO v_deleted_id;
  IF v_deleted_id IS DISTINCT FROM v_tracking_id
     OR EXISTS (SELECT 1 FROM public.web_order_tracking WHERE id = v_tracking_id) THEN
    RAISE EXCEPTION 'tracking DELETE did not return/remove OLD row';
  END IF;

  SELECT last_value INTO v_attempts FROM telegram_scratch.outbox_insert_failures_seq;
  IF v_attempts < 5 THEN
    RAISE EXCEPTION 'the deliberate outbox INSERT failure trigger was not exercised enough; attempts=%', v_attempts;
  END IF;
  IF coalesce((SELECT sum(occurrences) FROM public.sirevya_telegram_notification_failure_signals
                WHERE sqlstate='40P01' AND source_kind IN ('orders','web_orders','web_order_tracking')),0)<5 THEN
    RAISE EXCEPTION 'expected deadlock-detected signal count is missing or too small';
  END IF;
  IF coalesce((SELECT sum(occurrences) FROM public.sirevya_telegram_notification_failure_signals
                WHERE sqlstate='55P03' AND source_kind IN ('orders','web_orders','web_order_tracking')),0)<1 THEN
    RAISE EXCEPTION 'expected lock-not-available signal is missing';
  END IF;
  IF EXISTS (SELECT 1 FROM public.sirevya_telegram_notification_failure_signals
              WHERE sqlstate IN ('22012','23514','23505','42P01','42703','42883','42501')) THEN
    RAISE EXCEPTION 'data, constraint, schema and privilege errors must not be recorded as swallowed fail-open events';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM public.sirevya_telegram_outbox
     WHERE payload::text ILIKE '%SYNTHETIC-%'
        OR payload::text ILIKE '%synthetic-%@example.test%'
  ) THEN
    RAISE EXCEPTION 'a synthetic PII sentinel reached the Telegram outbox';
  END IF;

  -- OTHERS does not catch QUERY_CANCELED (57014). A cancel-like error inside the
  -- notification trigger can therefore abort this source INSERT; do not claim a
  -- hard fail-open guarantee for statement_timeout/client cancellation.
  PERFORM set_config('test.telegram_fail_outbox_insert', 'query_canceled', true);
  BEGIN
    INSERT INTO public.orders (
      id, reference, customer_name, total, payment_method, payment_status, order_status
    ) VALUES (
      v_canceled_order_id, 'SYNTH-CANCEL-007', 'Synthetic cancellation test',
      7000, 'Wompi', 'PENDING', 'NUEVO'
    );
    RAISE EXCEPTION 'QUERY_CANCELED was unexpectedly swallowed by the Telegram trigger';
  EXCEPTION WHEN query_canceled THEN
    NULL;
  END;
  IF EXISTS (SELECT 1 FROM public.orders WHERE id = v_canceled_order_id) THEN
    RAISE EXCEPTION 'the source INSERT unexpectedly survived QUERY_CANCELED';
  END IF;

  -- Unknown application SQLSTATEs are not swallowed: they are rethrown and the
  -- source statement rolls back rather than claiming a notification succeeded.
  PERFORM set_config('test.telegram_fail_outbox_insert', 'unexpected', true);
  BEGIN
    INSERT INTO public.orders (
      id, reference, customer_name, total, payment_method, payment_status, order_status
    ) VALUES (
      v_unexpected_order_id, 'SYNTH-UNEXPECTED-008', 'Synthetic unexpected error test',
      8000, 'Wompi', 'PENDING', 'NUEVO'
    );
    RAISE EXCEPTION 'unexpected notification failure was swallowed';
  EXCEPTION WHEN SQLSTATE 'P0002' THEN
    NULL;
  END;
  IF EXISTS (SELECT 1 FROM public.orders WHERE id = v_unexpected_order_id) THEN
    RAISE EXCEPTION 'the source INSERT unexpectedly survived an unclassified notification error';
  END IF;

  -- Data exceptions (class 22) and integrity-constraint failures (class 23) are
  -- persistent source/data errors, not transient lock contention; both propagate.
  PERFORM set_config('test.telegram_fail_outbox_insert', 'data_exception', true);
  BEGIN
    INSERT INTO public.orders(id,reference,total,payment_method,payment_status,order_status)
    VALUES ('15151515-1515-4151-8151-151515150015','SYNTH-DATA-ERROR-015',15000,'Wompi','PENDING','NUEVO');
    RAISE EXCEPTION 'data_exception was unexpectedly swallowed';
  EXCEPTION WHEN SQLSTATE '22012' THEN NULL;
  END;
  IF EXISTS (SELECT 1 FROM public.orders WHERE id='15151515-1515-4151-8151-151515150015') THEN
    RAISE EXCEPTION 'source INSERT survived a data_exception notification failure';
  END IF;

  PERFORM set_config('test.telegram_fail_outbox_insert', 'integrity_constraint', true);
  BEGIN
    INSERT INTO public.orders(id,reference,total,payment_method,payment_status,order_status)
    VALUES ('16161616-1616-4161-8161-161616160016','SYNTH-CONSTRAINT-016',16000,'Wompi','PENDING','NUEVO');
    RAISE EXCEPTION 'integrity-constraint failure was unexpectedly swallowed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  IF EXISTS (SELECT 1 FROM public.orders WHERE id='16161616-1616-4161-8161-161616160016') THEN
    RAISE EXCEPTION 'source INSERT survived an integrity-constraint notification failure';
  END IF;

  -- Missing objects and permissions must escape both the enqueue helper and the
  -- source trigger; silently continuing would hide a broken deployment.
  PERFORM set_config('test.telegram_fail_outbox_insert', 'missing_table', true);
  BEGIN
    INSERT INTO public.orders(id,reference,total,payment_method,payment_status,order_status)
    VALUES ('14141414-1414-4141-8141-141414140011','SYNTH-MISSING-TABLE-011',11000,'Wompi','PENDING','NUEVO');
    RAISE EXCEPTION 'undefined_table was unexpectedly swallowed';
  EXCEPTION WHEN undefined_table THEN NULL;
  END;
  IF EXISTS (SELECT 1 FROM public.orders WHERE id='14141414-1414-4141-8141-141414140011') THEN
    RAISE EXCEPTION 'source INSERT survived an undefined_table notification failure';
  END IF;

  PERFORM set_config('test.telegram_fail_outbox_insert', 'missing_column', true);
  BEGIN
    INSERT INTO public.orders(id,reference,total,payment_method,payment_status,order_status)
    VALUES ('14141414-1414-4141-8141-141414140012','SYNTH-MISSING-COLUMN-012',12000,'Wompi','PENDING','NUEVO');
    RAISE EXCEPTION 'undefined_column was unexpectedly swallowed';
  EXCEPTION WHEN undefined_column THEN NULL;
  END;
  IF EXISTS (SELECT 1 FROM public.orders WHERE id='14141414-1414-4141-8141-141414140012') THEN
    RAISE EXCEPTION 'source INSERT survived an undefined_column notification failure';
  END IF;

  PERFORM set_config('test.telegram_fail_outbox_insert', 'missing_function', true);
  BEGIN
    INSERT INTO public.orders(id,reference,total,payment_method,payment_status,order_status)
    VALUES ('14141414-1414-4141-8141-141414140013','SYNTH-MISSING-FUNCTION-013',13000,'Wompi','PENDING','NUEVO');
    RAISE EXCEPTION 'undefined_function was unexpectedly swallowed';
  EXCEPTION WHEN undefined_function THEN NULL;
  END;
  IF EXISTS (SELECT 1 FROM public.orders WHERE id='14141414-1414-4141-8141-141414140013') THEN
    RAISE EXCEPTION 'source INSERT survived an undefined_function notification failure';
  END IF;

  PERFORM set_config('test.telegram_fail_outbox_insert', 'insufficient_privilege', true);
  BEGIN
    INSERT INTO public.orders(id,reference,total,payment_method,payment_status,order_status)
    VALUES ('14141414-1414-4141-8141-141414140014','SYNTH-PRIVILEGE-014',14000,'Wompi','PENDING','NUEVO');
    RAISE EXCEPTION 'insufficient_privilege was unexpectedly swallowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  IF EXISTS (SELECT 1 FROM public.orders WHERE id='14141414-1414-4141-8141-141414140014') THEN
    RAISE EXCEPTION 'source INSERT survived an insufficient_privilege notification failure';
  END IF;
END
$regression$;

ROLLBACK;
\echo 'telegram_notifications_fail_open_scratch_regression: PASS (synthetic rows rolled back; no dispatcher or network)'
