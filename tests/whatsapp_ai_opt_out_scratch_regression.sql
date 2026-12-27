-- Ejecutar solo en la base efímera creada por el runner PostgreSQL 17.
BEGIN;

DO $optout_regression$
DECLARE
  v_sender_hash text := repeat('a',64);
  v_token uuid := '11111111-1111-4111-8111-111111111111';
  v_second_token uuid := '22222222-2222-4222-8222-222222222222';
  v_third_token uuid := '33333333-3333-4333-8333-333333333333';
  v_confirmation_id bigint;
  v_normal_id bigint;
  v_result boolean;
  v_rejected boolean := false;
BEGIN
  -- Una salida creada antes de STOP debe quedar bloqueada cuando la baja se registre.
  INSERT INTO public.whatsapp_ai_outbox(
    inbox_id,dedupe_key,recipient_hash,recipient_ciphertext,payload,expires_at
  ) VALUES (
    NULL,'wa:synthetic-before-stop',v_sender_hash,
    '{"iv":"synthetic","ciphertext":"recipient"}'::text,
    '{"iv":"synthetic","ciphertext":"message"}'::jsonb,
    clock_timestamp()+interval '23 hours'
  ) RETURNING id INTO v_normal_id;

  INSERT INTO public.whatsapp_ai_inbox(
    id,provider_event_id,sender_hash,status,lease_until,sender_lease_token,payload
  ) VALUES (
    100,'wa-scratch-inbound-100',v_sender_hash,'processing',clock_timestamp()+interval '5 minutes',v_token,
    '{"iv":"synthetic","ciphertext":"event"}'::jsonb
  );
  UPDATE public.whatsapp_ai_sender_leases
     SET inbox_id=100,lease_token=v_token,lease_until=clock_timestamp()+interval '30 minutes'
   WHERE sender_hash=v_sender_hash;

  SELECT public.whatsapp_ai_complete_opt_out_inbox(
    100,v_sender_hash,v_token,'stop',clock_timestamp(),
    jsonb_build_object(
      'inbox_id',100,
      'dedupe_key','wa:synthetic-stop-100',
      'recipient_hash',v_sender_hash,
      'recipient_ciphertext','{"iv":"synthetic","ciphertext":"recipient"}',
      'payload',jsonb_build_object('iv','synthetic','ciphertext','confirmation'),
      'expires_at',(clock_timestamp()+interval '23 hours')::text,
      'allow_opt_out_confirmation',true
    )
  ) INTO v_result;
  IF v_result IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'FAIL: first STOP event did not complete atomically';
  END IF;
  IF (SELECT count(*) FROM public.whatsapp_ai_opt_outs WHERE sender_hash=v_sender_hash)<>1 THEN
    RAISE EXCEPTION 'FAIL: opt-out row was not persisted exactly once';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.whatsapp_ai_consent_events
     WHERE inbox_id=100 AND sender_hash=v_sender_hash
       AND action='opt_out' AND source='stop'
       AND consent_category='customer_initiated_support'
       AND consent_text_version='service-replies-v1'
  ) THEN
    RAISE EXCEPTION 'FAIL: STOP consent revocation evidence was not recorded';
  END IF;
  IF (SELECT count(*) FROM public.whatsapp_ai_outbox WHERE recipient_hash=v_sender_hash AND allow_opt_out_confirmation)<>1 THEN
    RAISE EXCEPTION 'FAIL: exactly one STOP acknowledgement must be queued';
  END IF;
  IF (SELECT status FROM public.whatsapp_ai_inbox WHERE id=100)<>'processed'
     OR (SELECT payload FROM public.whatsapp_ai_inbox WHERE id=100)<>'{}'::jsonb THEN
    RAISE EXCEPTION 'FAIL: STOP inbox payload was not scrubbed';
  END IF;

  SELECT id INTO v_confirmation_id
    FROM public.whatsapp_ai_outbox
   WHERE dedupe_key='wa:synthetic-stop-100';

  -- Una segunda BAJA de otro evento no genera una segunda confirmación.
  INSERT INTO public.whatsapp_ai_inbox(
    id,provider_event_id,sender_hash,status,lease_until,sender_lease_token,payload
  ) VALUES (
    101,'wa-scratch-inbound-101',v_sender_hash,'processing',clock_timestamp()+interval '5 minutes',v_second_token,
    '{"iv":"synthetic","ciphertext":"event"}'::jsonb
  );
  UPDATE public.whatsapp_ai_sender_leases
     SET inbox_id=101,lease_token=v_second_token,lease_until=clock_timestamp()+interval '30 minutes'
   WHERE sender_hash=v_sender_hash;

  SELECT public.whatsapp_ai_complete_opt_out_inbox(
    101,v_sender_hash,v_second_token,'baja',clock_timestamp(),
    jsonb_build_object(
      'inbox_id',101,
      'dedupe_key','wa:synthetic-stop-101',
      'recipient_hash',v_sender_hash,
      'recipient_ciphertext','{"iv":"synthetic","ciphertext":"recipient"}',
      'payload',jsonb_build_object('iv','synthetic','ciphertext','duplicate-confirmation'),
      'expires_at',(clock_timestamp()+interval '23 hours')::text,
      'allow_opt_out_confirmation',true
    )
  ) INTO v_result;
  IF v_result IS DISTINCT FROM true
     OR (SELECT count(*) FROM public.whatsapp_ai_outbox WHERE recipient_hash=v_sender_hash AND allow_opt_out_confirmation)<>1 THEN
    RAISE EXCEPTION 'FAIL: repeated STOP/BAJA created another acknowledgement';
  END IF;

  -- Las respuestas normales creadas después de la baja son rechazadas por trigger.
  BEGIN
    INSERT INTO public.whatsapp_ai_outbox(
      inbox_id,dedupe_key,recipient_hash,recipient_ciphertext,payload,expires_at
    ) VALUES (
      NULL,'wa:synthetic-after-stop',v_sender_hash,
      '{"iv":"synthetic","ciphertext":"recipient"}',
      '{"iv":"synthetic","ciphertext":"message"}',
      clock_timestamp()+interval '23 hours'
    );
  EXCEPTION WHEN raise_exception THEN
    v_rejected := position('opted out' IN SQLERRM)>0;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'FAIL: outbox trigger did not reject a normal outbound message after STOP';
  END IF;

  -- Incluso una salida normal que estaba pendiente antes de STOP se cuarentena y borra
  -- dentro de la misma transacción que registra la baja.
  IF NOT EXISTS (
    SELECT 1 FROM public.whatsapp_ai_outbox
     WHERE id=v_normal_id AND status='quarantined'
       AND payload='{}'::jsonb AND recipient_ciphertext=''
       AND last_error_code='customer_opted_out'
       AND lease_until IS NULL AND lease_token IS NULL
  ) THEN
    RAISE EXCEPTION 'FAIL: pre-existing normal outbox was not immediately quarantined and scrubbed';
  END IF;

  -- La única confirmación de baja sí puede iniciar el envío dentro de su ventana.
  UPDATE public.whatsapp_ai_outbox
     SET status='processing',lease_token=v_third_token,lease_until=clock_timestamp()+interval '5 minutes'
   WHERE id=v_confirmation_id;
  SELECT public.whatsapp_ai_begin_outbox_send(v_confirmation_id,v_third_token) INTO v_result;
  IF v_result IS DISTINCT FROM true
     OR (SELECT provider_status FROM public.whatsapp_ai_outbox WHERE id=v_confirmation_id)<>'sending' THEN
    RAISE EXCEPTION 'FAIL: the single opt-out acknowledgement was blocked';
  END IF;

  -- Mensajes entrantes posteriores se procesan sin contestar y se elimina su cuerpo.
  INSERT INTO public.whatsapp_ai_inbox(
    id,provider_event_id,sender_hash,status,lease_until,sender_lease_token,payload
  ) VALUES (
    102,'wa-scratch-inbound-102',v_sender_hash,'processing',clock_timestamp()+interval '5 minutes',v_second_token,
    '{"iv":"synthetic","ciphertext":"later-customer-message"}'::jsonb
  );
  UPDATE public.whatsapp_ai_sender_leases
     SET inbox_id=102,lease_token=v_second_token,lease_until=clock_timestamp()+interval '30 minutes'
   WHERE sender_hash=v_sender_hash;
  SELECT public.whatsapp_ai_complete_suppressed_inbox(102,v_sender_hash,v_second_token) INTO v_result;
  IF v_result IS DISTINCT FROM true
     OR (SELECT status FROM public.whatsapp_ai_inbox WHERE id=102)<>'processed'
     OR (SELECT payload FROM public.whatsapp_ai_inbox WHERE id=102)<>'{}'::jsonb
     OR (SELECT count(*) FROM public.whatsapp_ai_outbox WHERE recipient_hash=v_sender_hash)<>2 THEN
    RAISE EXCEPTION 'FAIL: later inbound message was not silently suppressed';
  END IF;

  RAISE NOTICE 'PASS STOP/BAJA: one acknowledgement, durable opt-out, outbound guard, old outbox quarantine and silent suppression.';
END;
$optout_regression$;

DO $optin_regression$
DECLARE
  v_sender_hash text := repeat('a',64);
  v_token uuid := '44444444-4444-4444-8444-444444444444';
  v_dispatch_token uuid := '55555555-5555-4555-8555-555555555555';
  v_new_outbox_id bigint;
  v_result boolean;
BEGIN
  INSERT INTO public.whatsapp_ai_inbox(
    id,provider_event_id,sender_hash,status,lease_until,sender_lease_token,payload
  ) VALUES (
    103,'wa-scratch-optin-103',v_sender_hash,'processing',clock_timestamp()+interval '5 minutes',v_token,
    '{"iv":"synthetic","ciphertext":"customer-start-message"}'::jsonb
  );
  UPDATE public.whatsapp_ai_sender_leases
     SET inbox_id=103,lease_token=v_token,lease_until=clock_timestamp()+interval '30 minutes'
   WHERE sender_hash=v_sender_hash;

  SELECT public.whatsapp_ai_complete_opt_in_inbox(
    103,v_sender_hash,v_token,'customer_keyword_start',clock_timestamp(),
    jsonb_build_object(
      'inbox_id',103,
      'dedupe_key','wa:synthetic-start-103',
      'recipient_hash',v_sender_hash,
      'recipient_ciphertext','{"iv":"synthetic","ciphertext":"recipient"}',
      'payload',jsonb_build_object('iv','synthetic','ciphertext','service-reactivation-confirmation'),
      'expires_at',(clock_timestamp()+interval '23 hours')::text,
      'allow_opt_out_confirmation',false
    )
  ) INTO v_result;

  IF v_result IS DISTINCT FROM true
     OR EXISTS (SELECT 1 FROM public.whatsapp_ai_opt_outs WHERE sender_hash=v_sender_hash) THEN
    RAISE EXCEPTION 'FAIL: explicit customer START did not atomically remove the opt-out';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.whatsapp_ai_consent_events
     WHERE sender_hash=v_sender_hash
       AND action='opt_in'
       AND consent_category='customer_initiated_support'
       AND source='customer_keyword_start'
       AND consent_text_version='service-replies-v1'
  ) THEN
    RAISE EXCEPTION 'FAIL: explicit START consent evidence was not recorded';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.whatsapp_ai_outbox
     WHERE dedupe_key='wa:synthetic-start-103'
       AND allow_opt_out_confirmation=false
       AND recipient_hash=v_sender_hash
  ) THEN
    RAISE EXCEPTION 'FAIL: reactivation confirmation was not queued as a normal, customer-initiated service reply';
  END IF;

  -- Una vez reactivado, el guard vuelve a admitir respuestas de soporte nuevas.
  INSERT INTO public.whatsapp_ai_outbox(
    inbox_id,dedupe_key,recipient_hash,recipient_ciphertext,payload,expires_at
  ) VALUES (
    NULL,'wa:synthetic-after-start',v_sender_hash,
    '{"iv":"synthetic","ciphertext":"recipient"}',
    '{"iv":"synthetic","ciphertext":"service-reply"}',
    clock_timestamp()+interval '23 hours'
  ) RETURNING id INTO v_new_outbox_id;

  -- A normal outbound reply must wait while another inbound event is still pending.
  -- This ensures a queued STOP/BAJA is processed before an older reply is sent.
  INSERT INTO public.whatsapp_ai_inbox(id,provider_event_id,sender_hash,status,payload)
  VALUES (104,'wa-scratch-pending-104',v_sender_hash,'pending','{"iv":"synthetic","ciphertext":"incoming-event"}'::jsonb);
  UPDATE public.whatsapp_ai_outbox
     SET status='processing',
         lease_token=v_dispatch_token,
         lease_until=clock_timestamp()+interval '5 minutes'
   WHERE id=v_new_outbox_id;
  SELECT public.whatsapp_ai_begin_outbox_send(v_new_outbox_id,v_dispatch_token) INTO v_result;
  IF v_result IS DISTINCT FROM false
     OR (SELECT status FROM public.whatsapp_ai_outbox WHERE id=v_new_outbox_id)<>'retryable'
     OR (SELECT lease_token FROM public.whatsapp_ai_outbox WHERE id=v_new_outbox_id) IS NOT NULL
     OR (SELECT lease_until FROM public.whatsapp_ai_outbox WHERE id=v_new_outbox_id) IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL: dispatcher did not release and defer a normal reply while inbound work was pending';
  END IF;

  UPDATE public.whatsapp_ai_inbox
     SET status='processed',payload='{}'::jsonb,processed_at=clock_timestamp()
   WHERE id=104;
  UPDATE public.whatsapp_ai_outbox
     SET status='processing',lease_token=v_dispatch_token,lease_until=clock_timestamp()+interval '5 minutes'
   WHERE id=v_new_outbox_id;
  SELECT public.whatsapp_ai_begin_outbox_send(v_new_outbox_id,v_dispatch_token) INTO v_result;
  IF v_result IS DISTINCT FROM true
     OR (SELECT provider_status FROM public.whatsapp_ai_outbox WHERE id=v_new_outbox_id)<>'sending' THEN
    RAISE EXCEPTION 'FAIL: dispatcher did not resume after the inbound event was processed';
  END IF;

  IF (SELECT count(*) FROM public.whatsapp_ai_consent_events WHERE sender_hash=v_sender_hash)<>3
     OR (SELECT count(*) FROM public.whatsapp_ai_consent_events WHERE sender_hash=v_sender_hash AND action='opt_out')<>2
     OR (SELECT count(*) FROM public.whatsapp_ai_consent_events WHERE sender_hash=v_sender_hash AND action='opt_in')<>1 THEN
    RAISE EXCEPTION 'FAIL: consent audit must preserve both distinct STOP events and the later explicit START event';
  END IF;
  RAISE NOTICE 'PASS START: customer-initiated service consent recorded, opt-out cleared atomically and future service replies allowed.';
END;
$optin_regression$;

DO $enqueue_ordering_regression$
DECLARE
  v_sender_hash text := repeat('b',64);
BEGIN
  INSERT INTO public.whatsapp_ai_inbox(id,provider_event_id,sender_hash,status,payload)
  VALUES (105,'wa-scratch-first-inbound-105',v_sender_hash,'pending','{"iv":"synthetic","ciphertext":"first-inbound"}'::jsonb);

  IF NOT EXISTS (
    SELECT 1 FROM public.whatsapp_ai_sender_leases
     WHERE sender_hash=v_sender_hash
       AND inbox_id IS NULL
       AND lease_token IS NULL
       AND lease_until <= clock_timestamp()
  ) THEN
    RAISE EXCEPTION 'FAIL: inbound trigger did not seed and lock the first sender row';
  END IF;
  RAISE NOTICE 'PASS INBOUND ORDERING: first webhook event creates a dormant sender lease row used by dispatcher serialization.';
END;
$enqueue_ordering_regression$;


-- Una BAJA explícita recibida fuera de la ventana también debe bloquear futuras salidas.
-- No se encola confirmación porque el mensaje ya venció.
DO $expired_opt_out_regression$
DECLARE
  v_sender_hash text := repeat('c',64);
  v_token uuid := '66666666-6666-4666-8666-666666666666';
  v_second_token uuid := '77777777-7777-4777-8777-777777777777';
  v_third_token uuid := '88888888-8888-4888-8888-888888888888';
  v_result boolean;
BEGIN
  INSERT INTO public.whatsapp_ai_inbox(
    id,provider_event_id,sender_hash,status,lease_until,sender_lease_token,payload
  ) VALUES (
    106,'wa-scratch-expired-stop-106',v_sender_hash,'processing',clock_timestamp()+interval '5 minutes',v_token,
    '{"iv":"synthetic","ciphertext":"expired-stop"}'::jsonb
  );
  UPDATE public.whatsapp_ai_sender_leases
     SET inbox_id=106,lease_token=v_token,lease_until=clock_timestamp()+interval '30 minutes'
   WHERE sender_hash=v_sender_hash;

  SELECT public.whatsapp_ai_complete_opt_out_inbox(
    106,v_sender_hash,v_token,'stop',clock_timestamp()-interval '25 hours',NULL
  ) INTO v_result;
  IF v_result IS DISTINCT FROM true
     OR NOT EXISTS (SELECT 1 FROM public.whatsapp_ai_opt_outs WHERE sender_hash=v_sender_hash)
     OR NOT EXISTS (
       SELECT 1 FROM public.whatsapp_ai_consent_events
        WHERE inbox_id=106 AND sender_hash=v_sender_hash AND action='opt_out' AND source='stop'
     )
     OR EXISTS (SELECT 1 FROM public.whatsapp_ai_outbox WHERE recipient_hash=v_sender_hash)
     OR (SELECT payload FROM public.whatsapp_ai_inbox WHERE id=106)<>'{}'::jsonb THEN
    RAISE EXCEPTION 'FAIL: expired STOP did not persist opt-out and scrub inbound without creating an acknowledgement';
  END IF;

  -- La reentrega de otra BAJA no genera confirmaciones duplicadas ni reabre envíos.
  INSERT INTO public.whatsapp_ai_inbox(
    id,provider_event_id,sender_hash,status,lease_until,sender_lease_token,payload
  ) VALUES (
    107,'wa-scratch-expired-stop-107',v_sender_hash,'processing',clock_timestamp()+interval '5 minutes',v_second_token,
    '{"iv":"synthetic","ciphertext":"duplicate-expired-stop"}'::jsonb
  );
  UPDATE public.whatsapp_ai_sender_leases
     SET inbox_id=107,lease_token=v_second_token,lease_until=clock_timestamp()+interval '30 minutes'
   WHERE sender_hash=v_sender_hash;
  SELECT public.whatsapp_ai_complete_opt_out_inbox(
    107,v_sender_hash,v_second_token,'baja',clock_timestamp()-interval '25 hours',NULL
  ) INTO v_result;
  IF v_result IS DISTINCT FROM true
     OR (SELECT count(*) FROM public.whatsapp_ai_consent_events WHERE sender_hash=v_sender_hash AND action='opt_out')<>2
     OR (SELECT opted_out_at FROM public.whatsapp_ai_opt_outs WHERE sender_hash=v_sender_hash)
          < (SELECT max(recorded_at) FROM public.whatsapp_ai_consent_events WHERE sender_hash=v_sender_hash AND action='opt_out')
     OR EXISTS (SELECT 1 FROM public.whatsapp_ai_outbox WHERE recipient_hash=v_sender_hash) THEN
    RAISE EXCEPTION 'FAIL: a later expired BAJA was not recorded monotonically or created an outbox message';
  END IF;

  -- Cualquier mensaje posterior queda consumido y borrado de forma silenciosa.
  INSERT INTO public.whatsapp_ai_inbox(
    id,provider_event_id,sender_hash,status,lease_until,sender_lease_token,payload
  ) VALUES (
    108,'wa-scratch-after-expired-stop-108',v_sender_hash,'processing',clock_timestamp()+interval '5 minutes',v_third_token,
    '{"iv":"synthetic","ciphertext":"later-message"}'::jsonb
  );
  UPDATE public.whatsapp_ai_sender_leases
     SET inbox_id=108,lease_token=v_third_token,lease_until=clock_timestamp()+interval '30 minutes'
   WHERE sender_hash=v_sender_hash;
  SELECT public.whatsapp_ai_complete_suppressed_inbox(108,v_sender_hash,v_third_token) INTO v_result;
  IF v_result IS DISTINCT FROM true
     OR (SELECT payload FROM public.whatsapp_ai_inbox WHERE id=108)<>'{}'::jsonb
     OR EXISTS (SELECT 1 FROM public.whatsapp_ai_outbox WHERE recipient_hash=v_sender_hash) THEN
    RAISE EXCEPTION 'FAIL: messages after an expired STOP were not silently suppressed';
  END IF;
  RAISE NOTICE 'PASS EXPIRED STOP: durable opt-out, duplicate-safe, no outbox, later inbound scrubbed.';
END;
$expired_opt_out_regression$;

-- START/INICIAR explícito también registra la reactivación fuera de ventana,
-- pero no genera respuesta ni cambia la ventana de mensajería saliente.
DO $expired_opt_in_regression$
DECLARE
  v_sender_hash text := repeat('d',64);
  v_token uuid := '99999999-9999-4999-8999-999999999999';
  v_result boolean;
BEGIN
  INSERT INTO public.whatsapp_ai_opt_outs(sender_hash,opted_out_at,source)
  VALUES (v_sender_hash,clock_timestamp()-interval '30 hours','stop');

  INSERT INTO public.whatsapp_ai_inbox(
    id,provider_event_id,sender_hash,status,lease_until,sender_lease_token,payload
  ) VALUES (
    109,'wa-scratch-expired-start-109',v_sender_hash,'processing',clock_timestamp()+interval '5 minutes',v_token,
    '{"iv":"synthetic","ciphertext":"expired-start"}'::jsonb
  );
  UPDATE public.whatsapp_ai_sender_leases
     SET inbox_id=109,lease_token=v_token,lease_until=clock_timestamp()+interval '30 minutes'
   WHERE sender_hash=v_sender_hash;

  SELECT public.whatsapp_ai_complete_opt_in_inbox(
    109,v_sender_hash,v_token,'customer_keyword_start',clock_timestamp()-interval '25 hours',NULL
  ) INTO v_result;
  IF v_result IS DISTINCT FROM true
     OR EXISTS (SELECT 1 FROM public.whatsapp_ai_opt_outs WHERE sender_hash=v_sender_hash)
     OR NOT EXISTS (
       SELECT 1 FROM public.whatsapp_ai_consent_events
        WHERE inbox_id=109 AND sender_hash=v_sender_hash
          AND action='opt_in' AND source='customer_keyword_start'
     )
     OR EXISTS (SELECT 1 FROM public.whatsapp_ai_outbox WHERE recipient_hash=v_sender_hash)
     OR (SELECT payload FROM public.whatsapp_ai_inbox WHERE id=109)<>'{}'::jsonb THEN
    RAISE EXCEPTION 'FAIL: expired START did not record customer reactivation without an outbound confirmation';
  END IF;
  RAISE NOTICE 'PASS EXPIRED START: opt-out removed, consent evidence stored, no outbox or expired-window reply.';
END;
$expired_opt_in_regression$;


-- Consentimientos de Meta fuera de orden: un STOP anterior no puede anular un START posterior.
DO $stale_stop_after_newer_start$
DECLARE
  v_sender_hash text := repeat('e',64);
  v_token uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  v_result boolean;
BEGIN
  INSERT INTO public.whatsapp_ai_inbox(id,provider_event_id,sender_hash,status,payload)
  VALUES (110,'wa-scratch-prior-start-110',v_sender_hash,'processed','{}'::jsonb);
  INSERT INTO public.whatsapp_ai_consent_events(
    inbox_id,sender_hash,consent_category,action,source,consent_text_version,recorded_at
  ) VALUES (
    110,v_sender_hash,'customer_initiated_support','opt_in','customer_keyword_start',
    'service-replies-v1',clock_timestamp()-interval '24 hours'
  );

  INSERT INTO public.whatsapp_ai_inbox(
    id,provider_event_id,sender_hash,status,lease_until,sender_lease_token,payload
  ) VALUES (
    111,'wa-scratch-stale-stop-111',v_sender_hash,'processing',
    clock_timestamp()+interval '5 minutes',v_token,
    '{"iv":"synthetic","ciphertext":"delayed-old-stop"}'::jsonb
  );
  UPDATE public.whatsapp_ai_sender_leases
     SET inbox_id=111,lease_token=v_token,lease_until=clock_timestamp()+interval '30 minutes'
   WHERE sender_hash=v_sender_hash;

  SELECT public.whatsapp_ai_complete_opt_out_inbox(
    111,v_sender_hash,v_token,'stop',clock_timestamp()-interval '25 hours',NULL
  ) INTO v_result;
  IF v_result IS DISTINCT FROM true
     OR EXISTS (SELECT 1 FROM public.whatsapp_ai_opt_outs WHERE sender_hash=v_sender_hash)
     OR (SELECT count(*) FROM public.whatsapp_ai_consent_events WHERE sender_hash=v_sender_hash)<>1
     OR EXISTS (SELECT 1 FROM public.whatsapp_ai_outbox WHERE recipient_hash=v_sender_hash)
     OR (SELECT status FROM public.whatsapp_ai_inbox WHERE id=111)<>'processed'
     OR (SELECT payload FROM public.whatsapp_ai_inbox WHERE id=111)<>'{}'::jsonb
     OR (SELECT intent FROM public.whatsapp_ai_inbox WHERE id=111)<>'opt_out_stale_suppressed' THEN
    RAISE EXCEPTION 'FAIL: delayed STOP older than a recorded START changed consent or was not scrubbed';
  END IF;
  RAISE NOTICE 'PASS STALE STOP: older STOP cannot reverse newer START; inbound is scrubbed with no outbox.';
END;
$stale_stop_after_newer_start$;

-- Un START anterior a una BAJA más reciente tampoco puede borrar la baja.
DO $stale_start_after_newer_stop$
DECLARE
  v_sender_hash text := repeat('f',64);
  v_token uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  v_stop_at timestamptz := clock_timestamp()-interval '24 hours';
  v_result boolean;
BEGIN
  INSERT INTO public.whatsapp_ai_opt_outs(sender_hash,opted_out_at,source)
  VALUES (v_sender_hash,v_stop_at,'stop');
  INSERT INTO public.whatsapp_ai_inbox(id,provider_event_id,sender_hash,status,payload)
  VALUES (112,'wa-scratch-prior-stop-112',v_sender_hash,'processed','{}'::jsonb);
  INSERT INTO public.whatsapp_ai_consent_events(
    inbox_id,sender_hash,consent_category,action,source,consent_text_version,recorded_at
  ) VALUES (
    112,v_sender_hash,'customer_initiated_support','opt_out','stop',
    'service-replies-v1',clock_timestamp()-interval '24 hours'
  );

  INSERT INTO public.whatsapp_ai_inbox(
    id,provider_event_id,sender_hash,status,lease_until,sender_lease_token,payload
  ) VALUES (
    113,'wa-scratch-stale-start-113',v_sender_hash,'processing',
    clock_timestamp()+interval '5 minutes',v_token,
    '{"iv":"synthetic","ciphertext":"delayed-old-start"}'::jsonb
  );
  UPDATE public.whatsapp_ai_sender_leases
     SET inbox_id=113,lease_token=v_token,lease_until=clock_timestamp()+interval '30 minutes'
   WHERE sender_hash=v_sender_hash;

  SELECT public.whatsapp_ai_complete_opt_in_inbox(
    113,v_sender_hash,v_token,'customer_keyword_start',clock_timestamp()-interval '25 hours',NULL
  ) INTO v_result;
  IF v_result IS DISTINCT FROM true
     OR NOT EXISTS (
       SELECT 1 FROM public.whatsapp_ai_opt_outs
        WHERE sender_hash=v_sender_hash AND opted_out_at=v_stop_at AND source='stop'
     )
     OR (SELECT count(*) FROM public.whatsapp_ai_consent_events WHERE sender_hash=v_sender_hash)<>1
     OR EXISTS (SELECT 1 FROM public.whatsapp_ai_outbox WHERE recipient_hash=v_sender_hash)
     OR (SELECT status FROM public.whatsapp_ai_inbox WHERE id=113)<>'processed'
     OR (SELECT payload FROM public.whatsapp_ai_inbox WHERE id=113)<>'{}'::jsonb
     OR (SELECT intent FROM public.whatsapp_ai_inbox WHERE id=113)<>'opt_in_stale_suppressed' THEN
    RAISE EXCEPTION 'FAIL: delayed START older than a recorded STOP changed consent or was not scrubbed';
  END IF;
  RAISE NOTICE 'PASS STALE START: older START cannot reverse newer STOP; inbound is scrubbed with no outbox.';
END;
$stale_start_after_newer_stop$;

ROLLBACK;
