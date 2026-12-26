-- Solo datos sintéticos. Debe ejecutarse en la base WhatsApp scratch aislada.
-- Todas las filas de esta prueba se revierten al final.
BEGIN;

INSERT INTO auth.users(id)
VALUES
  ('11111111-1111-4111-8111-111111111111'),
  ('22222222-2222-4222-8222-222222222222')
ON CONFLICT(id) DO NOTHING;

DO $resume_success_and_clear_all_active_cases$
DECLARE
  v_admin uuid := '11111111-1111-4111-8111-111111111111';
  v_sender text := 'scratch-resume-success-'||gen_random_uuid()::text;
  v_inbox_1 bigint;
  v_inbox_2 bigint;
  v_queue_1 bigint;
  v_queue_2 bigint;
  v_result boolean;
  v_state jsonb;
  v_count integer;
BEGIN
  INSERT INTO public.whatsapp_ai_inbox(provider_event_id,sender_hash,message_type,payload,status,processed_at)
  VALUES ('scratch-resume-1-'||gen_random_uuid()::text,v_sender,'text','{}'::jsonb,'processed',clock_timestamp())
  RETURNING id INTO v_inbox_1;
  INSERT INTO public.whatsapp_ai_inbox(provider_event_id,sender_hash,message_type,payload,status,processed_at)
  VALUES ('scratch-resume-2-'||gen_random_uuid()::text,v_sender,'text','{}'::jsonb,'processed',clock_timestamp())
  RETURNING id INTO v_inbox_2;
  INSERT INTO public.whatsapp_ai_conversations(sender_hash,state,human_handoff,last_activity_at,expires_at,updated_at)
  VALUES (v_sender,jsonb_build_object('turnCount',4,'lastProductId','sku-preserved','lastIntent','human','humanHandoff',true,'lastActivityAt',clock_timestamp()),true,clock_timestamp(),clock_timestamp()+interval '30 days',clock_timestamp());
  INSERT INTO public.whatsapp_ai_human_handoff_queue(inbox_id,sender_hash,recipient_ciphertext,message_ciphertext,intent,reason,status,expires_at)
  VALUES
    (v_inbox_1,v_sender,jsonb_build_object('iv','synthetic','ciphertext','recipient-1'),jsonb_build_object('iv','synthetic','ciphertext','message-1'),'human','synthetic resume test','open',clock_timestamp()+interval '30 days')
  RETURNING id INTO v_queue_1;
  INSERT INTO public.whatsapp_ai_human_handoff_queue(inbox_id,sender_hash,recipient_ciphertext,message_ciphertext,intent,reason,status,assigned_to,assigned_at,expires_at)
  VALUES
    (v_inbox_2,v_sender,jsonb_build_object('iv','synthetic','ciphertext','recipient-2'),jsonb_build_object('iv','synthetic','ciphertext','message-2'),'human','synthetic follow-up','assigned',v_admin,clock_timestamp(),clock_timestamp()+interval '30 days')
  RETURNING id INTO v_queue_2;

  SELECT public.whatsapp_ai_admin_resume_handoff(v_queue_1,v_admin) INTO v_result;
  IF v_result IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAIL: authorized resume did not succeed'; END IF;
  SELECT state INTO v_state FROM public.whatsapp_ai_conversations WHERE sender_hash=v_sender;
  IF NOT EXISTS (SELECT 1 FROM public.whatsapp_ai_conversations WHERE sender_hash=v_sender AND human_handoff=false)
     OR v_state->>'humanHandoff'<>'false'
     OR v_state->>'lastProductId'<>'sku-preserved' THEN
    RAISE EXCEPTION 'FAIL: resume did not clear only handoff while preserving conversation context';
  END IF;
  SELECT count(*) INTO v_count FROM public.whatsapp_ai_human_handoff_queue
   WHERE sender_hash=v_sender AND status='resolved'
     AND recipient_ciphertext IS NULL AND message_ciphertext IS NULL
     AND assigned_to=v_admin AND assigned_at IS NOT NULL AND resolved_at IS NOT NULL;
  IF v_count<>2 THEN RAISE EXCEPTION 'FAIL: resume did not resolve and clear all active cases for the sender (%, %)',v_count,v_queue_2; END IF;
  IF public.whatsapp_ai_admin_resume_handoff(v_queue_1,v_admin) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'FAIL: a resolved request was resumed twice';
  END IF;
END;
$resume_success_and_clear_all_active_cases$;

DO $resume_rejects_other_admin_and_expired_case$
DECLARE
  v_admin uuid := '11111111-1111-4111-8111-111111111111';
  v_other uuid := '22222222-2222-4222-8222-222222222222';
  v_sender text := 'scratch-resume-conflict-'||gen_random_uuid()::text;
  v_expired_sender text := 'scratch-resume-expired-'||gen_random_uuid()::text;
  v_inbox bigint;
  v_queue bigint;
  v_result boolean;
BEGIN
  INSERT INTO public.whatsapp_ai_inbox(provider_event_id,sender_hash,message_type,payload,status,processed_at)
  VALUES ('scratch-resume-conflict-'||gen_random_uuid()::text,v_sender,'text','{}'::jsonb,'processed',clock_timestamp())
  RETURNING id INTO v_inbox;
  INSERT INTO public.whatsapp_ai_conversations(sender_hash,state,human_handoff,expires_at)
  VALUES (v_sender,jsonb_build_object('humanHandoff',true),true,clock_timestamp()+interval '30 days');
  INSERT INTO public.whatsapp_ai_human_handoff_queue(inbox_id,sender_hash,recipient_ciphertext,message_ciphertext,status,assigned_to,expires_at)
  VALUES (v_inbox,v_sender,jsonb_build_object('iv','synthetic','ciphertext','recipient'),jsonb_build_object('iv','synthetic','ciphertext','message'),'assigned',v_other,clock_timestamp()+interval '30 days')
  RETURNING id INTO v_queue;
  SELECT public.whatsapp_ai_admin_resume_handoff(v_queue,v_admin) INTO v_result;
  IF v_result IS DISTINCT FROM false
     OR NOT EXISTS (SELECT 1 FROM public.whatsapp_ai_conversations WHERE sender_hash=v_sender AND human_handoff=true)
     OR NOT EXISTS (SELECT 1 FROM public.whatsapp_ai_human_handoff_queue WHERE id=v_queue AND status='assigned' AND message_ciphertext IS NOT NULL) THEN
    RAISE EXCEPTION 'FAIL: resume changed a case owned by another admin';
  END IF;

  INSERT INTO public.whatsapp_ai_inbox(provider_event_id,sender_hash,message_type,payload,status,processed_at)
  VALUES ('scratch-resume-expired-'||gen_random_uuid()::text,v_expired_sender,'text','{}'::jsonb,'processed',clock_timestamp())
  RETURNING id INTO v_inbox;
  INSERT INTO public.whatsapp_ai_conversations(sender_hash,state,human_handoff,expires_at)
  VALUES (v_expired_sender,jsonb_build_object('humanHandoff',true),true,clock_timestamp()+interval '30 days');
  INSERT INTO public.whatsapp_ai_human_handoff_queue(inbox_id,sender_hash,recipient_ciphertext,message_ciphertext,status,expires_at)
  VALUES (v_inbox,v_expired_sender,jsonb_build_object('iv','synthetic','ciphertext','recipient'),jsonb_build_object('iv','synthetic','ciphertext','message'),'open',clock_timestamp()-interval '1 second')
  RETURNING id INTO v_queue;
  SELECT public.whatsapp_ai_admin_resume_handoff(v_queue,v_admin) INTO v_result;
  IF v_result IS DISTINCT FROM false
     OR NOT EXISTS (SELECT 1 FROM public.whatsapp_ai_conversations WHERE sender_hash=v_expired_sender AND human_handoff=true)
     OR NOT EXISTS (SELECT 1 FROM public.whatsapp_ai_human_handoff_queue WHERE id=v_queue AND status='open') THEN
    RAISE EXCEPTION 'FAIL: resume changed an expired request';
  END IF;
END;
$resume_rejects_other_admin_and_expired_case$;

DO $resume_rejects_active_worker_lease$
DECLARE
  v_admin uuid := '11111111-1111-4111-8111-111111111111';
  v_sender text := 'scratch-resume-leased-'||gen_random_uuid()::text;
  v_token uuid := gen_random_uuid();
  v_inbox bigint;
  v_queue bigint;
  v_result boolean;
BEGIN
  INSERT INTO public.whatsapp_ai_inbox(provider_event_id,sender_hash,message_type,payload,status,attempts,lease_until,sender_lease_token)
  VALUES ('scratch-resume-leased-'||gen_random_uuid()::text,v_sender,'text',jsonb_build_object('iv','synthetic','ciphertext','payload'),'processing',1,clock_timestamp()+interval '5 minutes',v_token)
  RETURNING id INTO v_inbox;
  INSERT INTO public.whatsapp_ai_sender_leases(sender_hash,inbox_id,lease_token,lease_until)
  VALUES (v_sender,v_inbox,v_token,clock_timestamp()+interval '5 minutes');
  INSERT INTO public.whatsapp_ai_conversations(sender_hash,state,human_handoff,expires_at)
  VALUES (v_sender,jsonb_build_object('humanHandoff',true),true,clock_timestamp()+interval '30 days');
  INSERT INTO public.whatsapp_ai_human_handoff_queue(inbox_id,sender_hash,recipient_ciphertext,message_ciphertext,status,expires_at)
  VALUES (v_inbox,v_sender,jsonb_build_object('iv','synthetic','ciphertext','recipient'),jsonb_build_object('iv','synthetic','ciphertext','message'),'open',clock_timestamp()+interval '30 days')
  RETURNING id INTO v_queue;
  SELECT public.whatsapp_ai_admin_resume_handoff(v_queue,v_admin) INTO v_result;
  IF v_result IS DISTINCT FROM false
     OR NOT EXISTS (SELECT 1 FROM public.whatsapp_ai_conversations WHERE sender_hash=v_sender AND human_handoff=true)
     OR NOT EXISTS (SELECT 1 FROM public.whatsapp_ai_human_handoff_queue WHERE id=v_queue AND status='open') THEN
    RAISE EXCEPTION 'FAIL: resume raced an active worker lease';
  END IF;
END;
$resume_rejects_active_worker_lease$;

DO $stale_worker_completion_cannot_overwrite_resume$
DECLARE
  v_sender text := 'scratch-resume-version-'||gen_random_uuid()::text;
  v_token uuid := gen_random_uuid();
  v_inbox bigint;
  v_base_updated_at timestamptz := clock_timestamp();
  v_result boolean;
  v_conversation jsonb;
  v_outbox jsonb;
BEGIN
  INSERT INTO public.whatsapp_ai_inbox(provider_event_id,sender_hash,message_type,payload,status,attempts,lease_until,sender_lease_token)
  VALUES ('scratch-resume-version-'||gen_random_uuid()::text,v_sender,'text',jsonb_build_object('iv','synthetic','ciphertext','payload'),'processing',1,clock_timestamp()+interval '5 minutes',v_token)
  RETURNING id INTO v_inbox;
  INSERT INTO public.whatsapp_ai_sender_leases(sender_hash,inbox_id,lease_token,lease_until)
  VALUES (v_sender,v_inbox,v_token,clock_timestamp()+interval '5 minutes');
  INSERT INTO public.whatsapp_ai_conversations(sender_hash,state,human_handoff,last_activity_at,expires_at,updated_at)
  VALUES (v_sender,jsonb_build_object('turnCount',1,'lastIntent','human','humanHandoff',true),true,clock_timestamp(),clock_timestamp()+interval '30 days',v_base_updated_at);

  -- Simula una reanudación administrativa posterior a la lectura de la versión base.
  UPDATE public.whatsapp_ai_conversations
     SET state=jsonb_build_object('turnCount',1,'lastIntent','human','humanHandoff',false),
         human_handoff=false,updated_at=v_base_updated_at+interval '1 second'
   WHERE sender_hash=v_sender;
  v_conversation:=jsonb_build_object(
    'sender_hash',v_sender,'state',jsonb_build_object('turnCount',2,'lastIntent','price','humanHandoff',true),
    'human_handoff',true,'last_activity_at',clock_timestamp(),'updated_at',clock_timestamp(),
    'expires_at',clock_timestamp()+interval '30 days','base_updated_at',v_base_updated_at
  );
  v_outbox:=jsonb_build_object(
    'inbox_id',v_inbox,'dedupe_key','scratch-resume-stale:'||v_inbox,'recipient_hash',v_sender,
    'recipient_ciphertext','{"iv":"synthetic","ciphertext":"recipient"}',
    'payload',jsonb_build_object('iv','synthetic','ciphertext','payload'),
    'expires_at',clock_timestamp()+interval '1 day'
  );
  SELECT public.whatsapp_ai_complete_inbox(v_inbox,v_sender,v_token,'price',v_conversation,v_outbox,NULL)
    INTO v_result;
  IF v_result IS DISTINCT FROM false
     OR NOT EXISTS (SELECT 1 FROM public.whatsapp_ai_conversations WHERE sender_hash=v_sender AND human_handoff=false AND state->>'humanHandoff'='false')
     OR NOT EXISTS (SELECT 1 FROM public.whatsapp_ai_inbox WHERE id=v_inbox AND status='processing')
     OR EXISTS (SELECT 1 FROM public.whatsapp_ai_outbox WHERE inbox_id=v_inbox) THEN
    RAISE EXCEPTION 'FAIL: stale worker completion overwrote resumed state or made partial writes';
  END IF;
END;
$stale_worker_completion_cannot_overwrite_resume$;

DO $resume_rpc_permissions$
DECLARE v_security_definer boolean; v_config text[];
BEGIN
  IF NOT has_function_privilege('service_role','public.whatsapp_ai_admin_resume_handoff(bigint,uuid)','EXECUTE')
     OR has_function_privilege('anon','public.whatsapp_ai_admin_resume_handoff(bigint,uuid)','EXECUTE')
     OR has_function_privilege('authenticated','public.whatsapp_ai_admin_resume_handoff(bigint,uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'FAIL: resume RPC execute grants are not service_role-only';
  END IF;
  SELECT p.prosecdef,p.proconfig INTO v_security_definer,v_config
    FROM pg_catalog.pg_proc AS p
   WHERE p.oid='public.whatsapp_ai_admin_resume_handoff(bigint,uuid)'::regprocedure;
  IF v_security_definer IS DISTINCT FROM true OR NOT ('search_path=pg_catalog, public, pg_temp'=ANY(v_config)) THEN
    RAISE EXCEPTION 'FAIL: resume RPC is not SECURITY DEFINER with a fixed safe search_path';
  END IF;
END;
$resume_rpc_permissions$;

ROLLBACK;
