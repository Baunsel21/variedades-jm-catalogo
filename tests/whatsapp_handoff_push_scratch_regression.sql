-- PostgreSQL 17 scratch only. Uses synthetic admin/subscription/handoff rows.
BEGIN;

DO $handoff_push_regression$
DECLARE
  v_admin uuid := '11111111-1111-4111-8111-111111111111';
  v_subscription_id bigint;
  v_outbox_id bigint;
  v_lease uuid;
  v_generation uuid;
  v_delivery text;
  v_envelope jsonb;
  v_result boolean;
  v_retry text;
  v_purged integer;
BEGIN
  INSERT INTO public.scratch_admin_users(user_id) VALUES (v_admin);
  INSERT INTO private.admin_push_subscriptions(
    admin_user_id,subscription_hash,subscription_envelope,encryption_key_version,
    subscription_generation,expires_at,revoked_at
  ) VALUES (
    v_admin,repeat('a',64),
    '{"iv":"synthetic","ciphertext":"synthetic-subscription"}'::jsonb,1,
    '22222222-2222-4222-8222-222222222222',
    clock_timestamp()+interval '30 days',NULL
  ) RETURNING id INTO v_subscription_id;

  -- Una solicitud abierta genera un único evento genérico para la suscripción activa.
  INSERT INTO public.whatsapp_ai_human_handoff_queue(inbox_id,sender_hash,status)
  VALUES (500,repeat('b',64),'open');
  IF (SELECT count(*) FROM private.whatsapp_handoff_push_outbox WHERE subscription_id=v_subscription_id)<>1 THEN
    RAISE EXCEPTION 'FAIL: open handoff did not enqueue exactly one admin Push event';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM private.whatsapp_handoff_push_outbox
     WHERE subscription_id=v_subscription_id
       AND payload='{"type":"sirevya-whatsapp-handoff"}'::jsonb
       AND event_key NOT LIKE '%'||repeat('b',64)||'%'
  ) THEN
    RAISE EXCEPTION 'FAIL: handoff Push payload/event key exposed customer data or was not generic';
  END IF;

  SELECT id,lease_token,subscription_generation
    INTO v_outbox_id,v_lease,v_generation
    FROM public.whatsapp_handoff_push_claim_outbox(10,300)
   WHERE subscription_id=v_subscription_id
   LIMIT 1;
  IF v_outbox_id IS NULL OR v_lease IS NULL OR v_generation IS NULL THEN
    RAISE EXCEPTION 'FAIL: handoff Push event was not claimed with fencing identity';
  END IF;

  SELECT delivery_state,subscription_envelope
    INTO v_delivery,v_envelope
    FROM public.whatsapp_handoff_push_get_delivery_subscription(v_outbox_id,v_lease);
  IF v_delivery IS DISTINCT FROM 'ready'
     OR v_envelope IS DISTINCT FROM '{"iv":"synthetic","ciphertext":"synthetic-subscription"}'::jsonb THEN
    RAISE EXCEPTION 'FAIL: active admin subscription was not authorized for generic handoff Push';
  END IF;

  SELECT public.whatsapp_handoff_push_finish_outbox(v_outbox_id,gen_random_uuid(),v_generation) INTO v_result;
  IF v_result IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'FAIL: wrong lease token finished the handoff Push event';
  END IF;
  SELECT public.whatsapp_handoff_push_finish_outbox(v_outbox_id,v_lease,v_generation) INTO v_result;
  IF v_result IS DISTINCT FROM true
     OR (SELECT status FROM private.whatsapp_handoff_push_outbox WHERE id=v_outbox_id)<>'accepted'
     OR (SELECT payload FROM private.whatsapp_handoff_push_outbox WHERE id=v_outbox_id)<>'{}'::jsonb THEN
    RAISE EXCEPTION 'FAIL: valid fenced finish did not clear the accepted payload';
  END IF;

  -- Un fallo temporal puede reintentarse; una cuarentena es terminal y borra payload.
  INSERT INTO public.whatsapp_ai_human_handoff_queue(inbox_id,sender_hash,status)
  VALUES (501,repeat('c',64),'open');
  SELECT id,lease_token,subscription_generation
    INTO v_outbox_id,v_lease,v_generation
    FROM public.whatsapp_handoff_push_claim_outbox(10,300)
   WHERE subscription_id=v_subscription_id
   LIMIT 1;
  IF v_outbox_id IS NULL THEN RAISE EXCEPTION 'FAIL: second handoff event was not claimed'; END IF;
  SELECT public.whatsapp_handoff_push_retry_outbox(v_outbox_id,v_lease,v_generation,5,false,'synthetic_retry') INTO v_retry;
  IF v_retry IS DISTINCT FROM 'retryable'
     OR (SELECT payload FROM private.whatsapp_handoff_push_outbox WHERE id=v_outbox_id)='{}'::jsonb THEN
    RAISE EXCEPTION 'FAIL: retryable handoff event was not retained safely';
  END IF;
  UPDATE private.whatsapp_handoff_push_outbox SET available_at=clock_timestamp() WHERE id=v_outbox_id;
  SELECT lease_token,subscription_generation
    INTO v_lease,v_generation
    FROM public.whatsapp_handoff_push_claim_outbox(10,300)
   WHERE id=v_outbox_id;
  SELECT public.whatsapp_handoff_push_retry_outbox(v_outbox_id,v_lease,gen_random_uuid(),60,true,'synthetic_terminal') INTO v_retry;
  IF v_retry IS DISTINCT FROM 'quarantined'
     OR (SELECT payload FROM private.whatsapp_handoff_push_outbox WHERE id=v_outbox_id)<>'{}'::jsonb THEN
    RAISE EXCEPTION 'FAIL: terminal handoff Push quarantine did not scrub payload';
  END IF;

  -- Una suscripción cuyo usuario dejó de ser administrador no recibe el aviso.
  DELETE FROM public.scratch_admin_users WHERE user_id=v_admin;
  INSERT INTO public.whatsapp_ai_human_handoff_queue(inbox_id,sender_hash,status)
  VALUES (502,repeat('d',64),'open');
  SELECT id,lease_token,subscription_generation
    INTO v_outbox_id,v_lease,v_generation
    FROM public.whatsapp_handoff_push_claim_outbox(10,300)
   WHERE subscription_id=v_subscription_id
   LIMIT 1;
  SELECT delivery_state
    INTO v_delivery
    FROM public.whatsapp_handoff_push_get_delivery_subscription(v_outbox_id,v_lease);
  IF v_delivery IS DISTINCT FROM 'quarantined'
     OR (SELECT payload FROM private.whatsapp_handoff_push_outbox WHERE id=v_outbox_id)<>'{}'::jsonb THEN
    RAISE EXCEPTION 'FAIL: unauthorized former admin subscription was not quarantined';
  END IF;

  -- Handoffs ya cerrados no generan eventos.
  INSERT INTO public.whatsapp_ai_human_handoff_queue(inbox_id,sender_hash,status)
  VALUES (503,repeat('e',64),'resolved');
  IF (SELECT count(*) FROM private.whatsapp_handoff_push_outbox WHERE event_key LIKE 'whatsapp-handoff:%')<>3 THEN
    RAISE EXCEPTION 'FAIL: closed handoff unexpectedly generated a Push event';
  END IF;

  -- Si un worker desaparece después de iniciar el envío, no se vuelve a enviar al vencer el lease.
  INSERT INTO public.whatsapp_ai_human_handoff_queue(inbox_id,sender_hash,status)
  VALUES (504,repeat('f',64),'open');
  SELECT id,lease_token
    INTO v_outbox_id,v_lease
    FROM public.whatsapp_handoff_push_claim_outbox(10,300)
   WHERE subscription_id=v_subscription_id
   LIMIT 1;
  UPDATE private.whatsapp_handoff_push_outbox
     SET lease_until=clock_timestamp()-interval '1 second'
   WHERE id=v_outbox_id;
  IF EXISTS (SELECT 1 FROM public.whatsapp_handoff_push_claim_outbox(10,300)) THEN
    RAISE EXCEPTION 'FAIL: expired processing Push lease was reclaimed and could duplicate a notification';
  END IF;
  IF (SELECT status FROM private.whatsapp_handoff_push_outbox WHERE id=v_outbox_id)<>'quarantined'
     OR (SELECT payload FROM private.whatsapp_handoff_push_outbox WHERE id=v_outbox_id)<>'{}'::jsonb THEN
    RAISE EXCEPTION 'FAIL: expired processing Push lease was not quarantined and scrubbed';
  END IF;

  INSERT INTO private.whatsapp_handoff_push_outbox(
    subscription_id,event_key,payload,status,expires_at
  ) VALUES (
    v_subscription_id,'expired-scratch-event','{"type":"sirevya-whatsapp-handoff"}'::jsonb,
    'pending',clock_timestamp()-interval '1 minute'
  );
  SELECT public.whatsapp_handoff_push_purge_expired(100) INTO v_purged;
  IF v_purged<>1 OR EXISTS (
    SELECT 1 FROM private.whatsapp_handoff_push_outbox WHERE event_key='expired-scratch-event'
  ) THEN
    RAISE EXCEPTION 'FAIL: bounded handoff Push expiry purge did not remove the expired event';
  END IF;

  RAISE NOTICE 'PASS WhatsApp handoff Push: generic payload, admin authorization, fenced claim/finish/retry, quarantine and bounded expiry purge.';
END;
$handoff_push_regression$;

ROLLBACK;
