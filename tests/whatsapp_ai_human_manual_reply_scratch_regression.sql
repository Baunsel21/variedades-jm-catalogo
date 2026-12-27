-- Scratch local exclusivamente en la base PostgreSQL 17 efímera del runner.
-- No usa cuentas reales, números, Meta, pedidos, inventario ni mensajes externos.
BEGIN;

DO $human_manual_reply_regression$
DECLARE
  v_admin uuid := '11111111-1111-4111-8111-111111111111';
  v_other_admin uuid := '22222222-2222-4222-8222-222222222222';
  v_sender_hash text := repeat('a',64);
  v_expired_sender_hash text := repeat('b',64);
  v_open_sender_hash text := repeat('c',64);
  v_queue_id bigint;
  v_expired_queue_id bigint;
  v_open_queue_id bigint;
  v_activity timestamptz := clock_timestamp()-interval '1 hour';
  v_request_id uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  v_payload jsonb := jsonb_build_object('iv','synthetic-iv','ciphertext','synthetic-encrypted-reply');
  v_recipient jsonb := jsonb_build_object('iv','synthetic-recipient-iv','ciphertext','synthetic-encrypted-recipient');
  v_key text;
  v_result boolean;
  v_count integer;
  v_expiry timestamptz;
  v_recipient_ciphertext text;
BEGIN
  INSERT INTO auth.users(id) VALUES (v_admin),(v_other_admin)
  ON CONFLICT (id) DO NOTHING;

  IF has_function_privilege('anon','public.whatsapp_ai_admin_enqueue_human_reply(bigint,uuid,jsonb,text)','EXECUTE')
     OR has_function_privilege('authenticated','public.whatsapp_ai_admin_enqueue_human_reply(bigint,uuid,jsonb,text)','EXECUTE')
     OR NOT has_function_privilege('service_role','public.whatsapp_ai_admin_enqueue_human_reply(bigint,uuid,jsonb,text)','EXECUTE') THEN
    RAISE EXCEPTION 'FAIL: human reply RPC grants are not restricted to service_role';
  END IF;

  INSERT INTO public.whatsapp_ai_conversations(
    sender_hash,state,human_handoff,last_activity_at,expires_at
  ) VALUES (
    v_sender_hash,'{}'::jsonb,true,v_activity,clock_timestamp()+interval '30 days'
  );

  INSERT INTO public.whatsapp_ai_human_handoff_queue(
    sender_hash,recipient_ciphertext,message_ciphertext,intent,reason,status,
    assigned_to,assigned_at,expires_at
  ) VALUES (
    v_sender_hash,v_recipient,
    jsonb_build_object('iv','synthetic-message-iv','ciphertext','synthetic-encrypted-inbound'),
    'human','customer_requested','assigned',v_admin,clock_timestamp(),clock_timestamp()+interval '30 days'
  ) RETURNING id INTO v_queue_id;

  v_key := 'wa-human:'||v_queue_id::text||':'||v_admin::text||':'||v_request_id::text;
  SELECT public.whatsapp_ai_admin_enqueue_human_reply(v_queue_id,v_admin,v_payload,v_key)
    INTO v_result;
  IF v_result IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'FAIL: assigned administrator could not enqueue a manual reply inside the service window';
  END IF;

  SELECT count(*),min(expires_at),min(recipient_ciphertext)
    INTO v_count,v_expiry,v_recipient_ciphertext
    FROM public.whatsapp_ai_outbox
   WHERE dedupe_key=v_key AND recipient_hash=v_sender_hash;
  IF v_count<>1
     OR v_expiry IS DISTINCT FROM v_activity+interval '24 hours'
     OR v_recipient_ciphertext IS DISTINCT FROM v_recipient::text
     OR NOT EXISTS (
       SELECT 1 FROM public.whatsapp_ai_outbox
        WHERE dedupe_key=v_key
          AND inbox_id IS NULL
          AND status='pending'
          AND provider_status='not_sent'
          AND payload=v_payload
     ) THEN
    RAISE EXCEPTION 'FAIL: manual reply outbox did not preserve encrypted payload/recipient or exact 24-hour expiry';
  END IF;

  -- El mismo request_id es idempotente: reintentar devuelve éxito sin crear otra salida.
  SELECT public.whatsapp_ai_admin_enqueue_human_reply(v_queue_id,v_admin,v_payload,v_key)
    INTO v_result;
  IF v_result IS DISTINCT FROM true
     OR (SELECT count(*) FROM public.whatsapp_ai_outbox WHERE dedupe_key=v_key)<>1 THEN
    RAISE EXCEPTION 'FAIL: retry of the same admin request created a duplicate outbox row';
  END IF;

  -- Un administrador diferente no puede responder al caso asignado a otra persona.
  SELECT public.whatsapp_ai_admin_enqueue_human_reply(
    v_queue_id,v_other_admin,v_payload,
    'wa-human:'||v_queue_id::text||':'||v_other_admin::text||':'||'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  ) INTO v_result;
  IF v_result IS DISTINCT FROM false
     OR (SELECT count(*) FROM public.whatsapp_ai_outbox WHERE recipient_hash=v_sender_hash)<>1 THEN
    RAISE EXCEPTION 'FAIL: unassigned administrator was able to enqueue a human reply';
  END IF;

  -- La conversación puede seguir viva en almacenamiento, pero la ventana de 24 h bloquea.
  INSERT INTO public.whatsapp_ai_conversations(
    sender_hash,state,human_handoff,last_activity_at,expires_at
  ) VALUES (
    v_expired_sender_hash,'{}'::jsonb,true,clock_timestamp()-interval '25 hours',
    clock_timestamp()+interval '30 days'
  );
  INSERT INTO public.whatsapp_ai_human_handoff_queue(
    sender_hash,recipient_ciphertext,message_ciphertext,intent,reason,status,
    assigned_to,assigned_at,expires_at
  ) VALUES (
    v_expired_sender_hash,v_recipient,v_recipient,'human','requested','assigned',
    v_admin,clock_timestamp(),clock_timestamp()+interval '30 days'
  ) RETURNING id INTO v_expired_queue_id;
  SELECT public.whatsapp_ai_admin_enqueue_human_reply(
    v_expired_queue_id,v_admin,v_payload,
    'wa-human:'||v_expired_queue_id::text||':'||v_admin::text||':'||'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
  ) INTO v_result;
  IF v_result IS DISTINCT FROM false
     OR EXISTS (SELECT 1 FROM public.whatsapp_ai_outbox WHERE recipient_hash=v_expired_sender_hash) THEN
    RAISE EXCEPTION 'FAIL: a manual reply was queued after the 24-hour customer-initiated service window';
  END IF;

  -- La cola expuesta como abierta/no asignada tampoco admite respuesta manual.
  INSERT INTO public.whatsapp_ai_conversations(
    sender_hash,state,human_handoff,last_activity_at,expires_at
  ) VALUES (
    v_open_sender_hash,'{}'::jsonb,true,clock_timestamp()-interval '1 hour',
    clock_timestamp()+interval '30 days'
  );
  INSERT INTO public.whatsapp_ai_human_handoff_queue(
    sender_hash,recipient_ciphertext,message_ciphertext,intent,reason,status,
    expires_at
  ) VALUES (
    v_open_sender_hash,v_recipient,v_recipient,'human','requested','open',
    clock_timestamp()+interval '30 days'
  ) RETURNING id INTO v_open_queue_id;
  SELECT public.whatsapp_ai_admin_enqueue_human_reply(
    v_open_queue_id,v_admin,v_payload,
    'wa-human:'||v_open_queue_id::text||':'||v_admin::text||':'||'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
  ) INTO v_result;
  IF v_result IS DISTINCT FROM false
     OR EXISTS (SELECT 1 FROM public.whatsapp_ai_outbox WHERE recipient_hash=v_open_sender_hash) THEN
    RAISE EXCEPTION 'FAIL: a reply was queued for an open, unassigned handoff';
  END IF;

  -- Si el request previo terminó en cuarentena, el mismo key no lo reporta como éxito.
  UPDATE public.whatsapp_ai_outbox SET status='quarantined',provider_status='unknown'
   WHERE dedupe_key=v_key;
  SELECT public.whatsapp_ai_admin_enqueue_human_reply(v_queue_id,v_admin,v_payload,v_key)
    INTO v_result;
  IF v_result IS DISTINCT FROM false
     OR (SELECT count(*) FROM public.whatsapp_ai_outbox WHERE dedupe_key=v_key)<>1 THEN
    RAISE EXCEPTION 'FAIL: retry treated a quarantined/uncertain manual reply as accepted or duplicated it';
  END IF;

  RAISE NOTICE 'PASS MANUAL HUMAN REPLY: service_role-only, assigned-owner enforcement, encrypted outbox, idempotent retry, exact 24-hour window, expired-window rejection and quarantined-outcome handling.';
END;
$human_manual_reply_regression$;

ROLLBACK;
