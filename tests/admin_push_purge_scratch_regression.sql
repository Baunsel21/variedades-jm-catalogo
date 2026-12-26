DO $access_checks$
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='private.admin_push_subscriptions'::regclass) THEN
    RAISE EXCEPTION 'admin_push_subscriptions debe mantener RLS habilitado';
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='private.admin_push_outbox'::regclass) THEN
    RAISE EXCEPTION 'admin_push_outbox debe mantener RLS habilitado';
  END IF;
  IF has_schema_privilege('anon','private','USAGE') OR has_schema_privilege('authenticated','private','USAGE') THEN
    RAISE EXCEPTION 'roles públicos no deben usar private';
  END IF;
  IF has_table_privilege('anon','private.admin_push_subscriptions','SELECT')
     OR has_table_privilege('authenticated','private.admin_push_subscriptions','SELECT')
     OR has_table_privilege('anon','private.admin_push_outbox','SELECT')
     OR has_table_privilege('authenticated','private.admin_push_outbox','SELECT') THEN
    RAISE EXCEPTION 'roles públicos no deben leer suscripciones ni outbox Push';
  END IF;
  IF has_function_privilege('anon','public.admin_push_purge_expired_subscriptions(integer)','EXECUTE')
     OR has_function_privilege('authenticated','public.admin_push_purge_expired_subscriptions(integer)','EXECUTE')
     OR NOT has_function_privilege('service_role','public.admin_push_purge_expired_subscriptions(integer)','EXECUTE') THEN
    RAISE EXCEPTION 'la purga debe ser ejecutable solo por service_role';
  END IF;
END
$access_checks$;

INSERT INTO private.admin_push_subscriptions(admin_user_id,subscription_hash,subscription_envelope,encryption_key_version,expires_at,revoked_at)
VALUES
  ('10000000-0000-0000-0000-000000000001',repeat('1',64),jsonb_build_object('iv','synthetic','ciphertext','synthetic'),1,clock_timestamp()-interval '60 days',NULL),
  ('10000000-0000-0000-0000-000000000001',repeat('2',64),jsonb_build_object('iv','synthetic','ciphertext','synthetic'),1,clock_timestamp()-interval '20 days',NULL),
  ('10000000-0000-0000-0000-000000000001',repeat('3',64),jsonb_build_object('iv','synthetic','ciphertext','synthetic'),1,clock_timestamp()+interval '30 days',NULL),
  ('10000000-0000-0000-0000-000000000001',repeat('4',64),jsonb_build_object('iv','synthetic','ciphertext','synthetic'),1,NULL,NULL),
  ('10000000-0000-0000-0000-000000000001',repeat('5',64),jsonb_build_object('iv','synthetic','ciphertext','synthetic'),1,clock_timestamp()+interval '30 days',clock_timestamp()-interval '31 days'),
  ('10000000-0000-0000-0000-000000000001',repeat('6',64),jsonb_build_object('iv','synthetic','ciphertext','synthetic'),1,clock_timestamp()+interval '30 days',clock_timestamp()-interval '10 days'),
  ('10000000-0000-0000-0000-000000000001',repeat('7',64),jsonb_build_object('iv','synthetic','ciphertext','synthetic'),1,clock_timestamp()-interval '10 days',NULL);

INSERT INTO private.admin_push_outbox(subscription_id,event_key,payload,status,expires_at,lease_until)
SELECT id,'cascade-expired-1',jsonb_build_object('type','sirevya-admin-order'),'pending',clock_timestamp()+interval '1 day',NULL
  FROM private.admin_push_subscriptions WHERE subscription_hash=repeat('1',64);
INSERT INTO private.admin_push_outbox(subscription_id,event_key,payload,status,expires_at,lease_until)
SELECT id,'cascade-expired-2',jsonb_build_object('type','sirevya-admin-order'),'pending',clock_timestamp()+interval '1 day',NULL
  FROM private.admin_push_subscriptions WHERE subscription_hash=repeat('2',64);
INSERT INTO private.admin_push_outbox(subscription_id,event_key,payload,status,expires_at,lease_until)
SELECT id,'expired-live-pending',jsonb_build_object('type','sirevya-admin-order'),'pending',clock_timestamp()-interval '2 days',NULL
  FROM private.admin_push_subscriptions WHERE subscription_hash=repeat('3',64);
INSERT INTO private.admin_push_outbox(subscription_id,event_key,payload,status,expires_at,lease_until)
SELECT id,'expired-live-processing',jsonb_build_object('type','sirevya-admin-order'),'processing',clock_timestamp()-interval '2 days',clock_timestamp()+interval '5 minutes'
  FROM private.admin_push_subscriptions WHERE subscription_hash=repeat('3',64);
INSERT INTO private.admin_push_outbox(subscription_id,event_key,payload,status,expires_at,lease_until)
SELECT id,'expired-subscription-active-lease',jsonb_build_object('type','sirevya-admin-order'),'processing',clock_timestamp()-interval '2 days',clock_timestamp()+interval '5 minutes'
  FROM private.admin_push_subscriptions WHERE subscription_hash=repeat('7',64);

DO $purge_batches$
DECLARE v_subscriptions integer; v_outbox integer;
BEGIN
  SELECT subscriptions_deleted,outbox_deleted INTO v_subscriptions,v_outbox
    FROM public.admin_push_purge_expired_subscriptions(1);
  IF v_subscriptions<>1 OR v_outbox<>1 THEN
    RAISE EXCEPTION 'primer lote inesperado: subscriptions %, outbox %',v_subscriptions,v_outbox;
  END IF;
  IF EXISTS (SELECT 1 FROM private.admin_push_subscriptions WHERE subscription_hash=repeat('1',64))
     OR NOT EXISTS (SELECT 1 FROM private.admin_push_subscriptions WHERE subscription_hash=repeat('2',64))
     OR NOT EXISTS (SELECT 1 FROM private.admin_push_outbox WHERE event_key='expired-live-processing')
     OR NOT EXISTS (SELECT 1 FROM private.admin_push_outbox WHERE event_key='expired-subscription-active-lease') THEN
    RAISE EXCEPTION 'el primer lote no respetó límite, cascada o lease activo';
  END IF;

  SELECT subscriptions_deleted,outbox_deleted INTO v_subscriptions,v_outbox
    FROM public.admin_push_purge_expired_subscriptions(100);
  IF v_subscriptions<>3 OR v_outbox<>0 THEN
    RAISE EXCEPTION 'segundo lote inesperado: subscriptions %, outbox %',v_subscriptions,v_outbox;
  END IF;
  IF EXISTS (SELECT 1 FROM private.admin_push_subscriptions WHERE subscription_hash IN (repeat('2',64),repeat('5',64),repeat('6',64)))
     OR NOT EXISTS (SELECT 1 FROM private.admin_push_subscriptions WHERE subscription_hash=repeat('3',64))
     OR NOT EXISTS (SELECT 1 FROM private.admin_push_subscriptions WHERE subscription_hash=repeat('4',64))
     OR NOT EXISTS (SELECT 1 FROM private.admin_push_subscriptions WHERE subscription_hash=repeat('7',64)) THEN
    RAISE EXCEPTION 'la purga eliminó una suscripción vigente, desconocida o con lease activo';
  END IF;

  UPDATE private.admin_push_outbox SET lease_until=clock_timestamp()-interval '1 second'
   WHERE event_key IN ('expired-live-processing','expired-subscription-active-lease');
  SELECT subscriptions_deleted,outbox_deleted INTO v_subscriptions,v_outbox
    FROM public.admin_push_purge_expired_subscriptions(100);
  IF v_subscriptions<>1 OR v_outbox<>2 THEN
    RAISE EXCEPTION 'tercer lote inesperado al terminar los leases: subscriptions %, outbox %',v_subscriptions,v_outbox;
  END IF;
  IF EXISTS (SELECT 1 FROM private.admin_push_subscriptions WHERE subscription_hash=repeat('7',64))
     OR EXISTS (SELECT 1 FROM private.admin_push_outbox WHERE event_key IN ('expired-live-processing','expired-subscription-active-lease')) THEN
    RAISE EXCEPTION 'los eventos/suscripción vencidos no se purgaron después del lease';
  END IF;
END
$purge_batches$;

INSERT INTO private.admin_push_outbox(subscription_id,event_key,payload)
SELECT id,'synthetic-retry-event',jsonb_build_object('type','sirevya-admin-order')
  FROM private.admin_push_subscriptions WHERE subscription_hash=repeat('3',64);
DO $retry_dedupe$
DECLARE v_id bigint; v_claimed bigint; v_ok boolean; v_attempts integer;
BEGIN
  SELECT id INTO v_id FROM private.admin_push_outbox WHERE event_key='synthetic-retry-event';
  SELECT id INTO v_claimed FROM public.admin_push_claim_outbox(1,60);
  IF v_claimed IS DISTINCT FROM v_id THEN RAISE EXCEPTION 'no se reclamó el evento sintético esperado'; END IF;
  SELECT public.admin_push_retry_outbox(v_id,5,false,'synthetic_temporary_failure') INTO v_ok;
  IF v_ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'falló la transición a retryable'; END IF;
  UPDATE private.admin_push_outbox SET available_at=clock_timestamp()-interval '1 second' WHERE id=v_id;
  SELECT id INTO v_claimed FROM public.admin_push_claim_outbox(1,60);
  IF v_claimed IS DISTINCT FROM v_id THEN RAISE EXCEPTION 'no se reclamó el retry'; END IF;
  SELECT attempts INTO v_attempts FROM private.admin_push_outbox WHERE id=v_id;
  IF v_attempts<>2 THEN RAISE EXCEPTION 'contador de intentos inesperado: %',v_attempts; END IF;
  SELECT public.admin_push_finish_outbox(v_id) INTO v_ok;
  IF v_ok IS DISTINCT FROM true OR NOT EXISTS (
    SELECT 1 FROM private.admin_push_outbox WHERE id=v_id AND status='accepted' AND payload='{}'::jsonb
  ) THEN RAISE EXCEPTION 'el cierre aceptado no limpió el payload genérico'; END IF;
  INSERT INTO private.admin_push_outbox(subscription_id,event_key,payload)
  SELECT id,'synthetic-retry-event',jsonb_build_object('type','sirevya-admin-order')
    FROM private.admin_push_subscriptions WHERE subscription_hash=repeat('3',64)
  ON CONFLICT(subscription_id,event_key) DO NOTHING;
  IF (SELECT count(*) FROM private.admin_push_outbox WHERE event_key='synthetic-retry-event')<>1 THEN
    RAISE EXCEPTION 'el dedupe subscription_id+event_key permitió un duplicado';
  END IF;
END
$retry_dedupe$;

INSERT INTO public.sirevya_telegram_outbox(dedupe_key,status) VALUES
  ('web-order:30000000-0000-0000-0000-000000000001:created','pending'),
  ('web-order:30000000-0000-0000-0000-000000000002:created','failed'),
  ('order:30000000-0000-0000-0000-000000000003:created','pending');
INSERT INTO public.web_orders(id,payment_method) VALUES
  ('30000000-0000-0000-0000-000000000001','contra entrega'),
  ('30000000-0000-0000-0000-000000000002','contra entrega');
INSERT INTO public.orders(id,payment_method) VALUES ('30000000-0000-0000-0000-000000000003','wompi');

DO $trigger_contract$
DECLARE v_expected text;
BEGIN
  v_expected:='order:cod:'||md5('web_orders:30000000-0000-0000-0000-000000000001');
  IF EXISTS (SELECT 1 FROM private.admin_push_outbox WHERE event_key=v_expected) THEN
    RAISE EXCEPTION 'Push duplicó el evento Telegram que ya estaba pendiente';
  END IF;
  v_expected:='order:cod:'||md5('web_orders:30000000-0000-0000-0000-000000000002');
  IF NOT EXISTS (
    SELECT 1 FROM private.admin_push_outbox o
    JOIN private.admin_push_subscriptions s ON s.id=o.subscription_id
    WHERE s.subscription_hash=repeat('3',64) AND o.event_key=v_expected
      AND o.payload='{"type":"sirevya-admin-order"}'::jsonb
  ) THEN RAISE EXCEPTION 'Push no fue independiente del estado Telegram fallido'; END IF;
  v_expected:='order:wompi:'||md5('orders:30000000-0000-0000-0000-000000000003');
  IF EXISTS (SELECT 1 FROM private.admin_push_outbox WHERE event_key=v_expected) THEN
    RAISE EXCEPTION 'Push duplicó el evento Wompi que Telegram tenía pendiente';
  END IF;
END
$trigger_contract$;

CREATE OR REPLACE FUNCTION private.admin_push_test_fail_insert()
RETURNS trigger LANGUAGE plpgsql
AS $function$ BEGIN RAISE EXCEPTION 'synthetic_push_outbox_failure'; END $function$;
CREATE TRIGGER admin_push_test_fail_insert BEFORE INSERT ON private.admin_push_outbox
FOR EACH ROW EXECUTE FUNCTION private.admin_push_test_fail_insert();
INSERT INTO public.web_orders(id,payment_method) VALUES ('30000000-0000-0000-0000-000000000004','contra entrega');
DROP TRIGGER admin_push_test_fail_insert ON private.admin_push_outbox;
DROP FUNCTION private.admin_push_test_fail_insert();
DO $fail_open$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.web_orders WHERE id='30000000-0000-0000-0000-000000000004') THEN
    RAISE EXCEPTION 'un fallo Push revirtió la creación sintética del pedido';
  END IF;
  IF EXISTS (SELECT 1 FROM private.admin_push_outbox WHERE event_key='order:cod:'||md5('web_orders:30000000-0000-0000-0000-000000000004')) THEN
    RAISE EXCEPTION 'el fallo sintético dejó un evento Push parcialmente persistido';
  END IF;
END
$fail_open$;

SELECT 'PASS admin_push_purge_scratch_regression: TTL/revocados por lotes, leases activos, RLS/grants, dedupe/retry, COD/Wompi, Telegram y trigger fail-open; únicamente fixtures sintéticos.' AS result;
