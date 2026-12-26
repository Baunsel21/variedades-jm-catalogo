-- Regresión local en PostgreSQL scratch aislado; contiene solo remitentes y payloads sintéticos.
-- Se ejecuta como service_role y usa pg_sleep(61) real, fuera de una transacción global,
-- para probar que el sender lease permanece activo cuando vence el lease de fila de 60 s.
SET ROLE service_role;
CREATE TEMP TABLE wa_lease_test_state (
  sender_hash text NOT NULL,
  first_id bigint,
  second_id bigint,
  third_id bigint,
  first_token uuid,
  second_token uuid,
  third_token uuid,
  fourth_id bigint,
  fourth_token uuid,
  fourth_sender_hash text
);
INSERT INTO pg_temp.wa_lease_test_state(sender_hash)
VALUES ('test-wa-lease-' || gen_random_uuid()::text);

DO $invalid_inbox_is_quarantined$
DECLARE
  v_id bigint;
  v_sender text := 'test-wa-invalid-'||gen_random_uuid()::text;
  v_claimed integer;
  v_status text;
  v_payload jsonb;
  v_row_token uuid;
  v_row_lease_until timestamptz;
BEGIN
  -- '{}' es permitido por el CHECK (se usa al borrar PII tras completar), pero
  -- no es una envoltura descifrable para una fila pending.
  INSERT INTO public.whatsapp_ai_inbox
    (provider_event_id,sender_hash,message_type,payload,status,attempts,available_at,created_at)
  VALUES
    ('test-wa-invalid-payload-'||gen_random_uuid()::text,
     v_sender,'text','{}'::jsonb,
     'pending',0,clock_timestamp(),clock_timestamp())
  RETURNING id INTO v_id;

  SELECT count(*) INTO v_claimed
    FROM public.whatsapp_ai_claim_inbox(1,60) AS claimed
   WHERE claimed.id=v_id;
  SELECT status,payload,sender_lease_token,lease_until INTO v_status,v_payload,v_row_token,v_row_lease_until
    FROM public.whatsapp_ai_inbox WHERE id=v_id;
  IF v_claimed<>0 OR v_status<>'quarantined' OR v_payload IS DISTINCT FROM '{}'::jsonb
     OR v_row_token IS NOT NULL OR v_row_lease_until IS NOT NULL OR EXISTS (
       SELECT 1 FROM public.whatsapp_ai_sender_leases
        WHERE sender_hash=v_sender AND lease_until>clock_timestamp()
     ) THEN
    RAISE EXCEPTION 'FAIL: invalid inbox payload was claimed or left a sender lease active';
  END IF;
END;
$invalid_inbox_is_quarantined$;

DO $setup_first$
DECLARE
  v_sender text;
  v_id bigint;
  v_token uuid;
BEGIN
  SELECT sender_hash INTO v_sender FROM pg_temp.wa_lease_test_state;
  INSERT INTO public.whatsapp_ai_inbox
    (provider_event_id,sender_hash,message_type,payload,status,attempts,available_at,created_at)
  VALUES
    ('test-wa-first-' || gen_random_uuid()::text,v_sender,'text',jsonb_build_object('iv','synthetic','ciphertext','synthetic'),'pending',0,clock_timestamp(),clock_timestamp())
  RETURNING id INTO v_id;
  SELECT claimed.id,claimed.sender_lease_token INTO v_id,v_token
    FROM public.whatsapp_ai_claim_inbox(1,60) AS claimed WHERE claimed.id=v_id;
  IF v_id IS NULL OR v_token IS NULL THEN
    RAISE EXCEPTION 'FAIL: primer claim no obtuvo un token persistente';
  END IF;
  UPDATE pg_temp.wa_lease_test_state SET first_id=v_id,first_token=v_token;
END;
$setup_first$;

DO $setup_second$
DECLARE v_sender text; v_id bigint;
BEGIN
  SELECT sender_hash INTO v_sender FROM pg_temp.wa_lease_test_state;
  INSERT INTO public.whatsapp_ai_inbox
    (provider_event_id,sender_hash,message_type,payload,status,attempts,available_at,created_at)
  VALUES
    ('test-wa-second-' || gen_random_uuid()::text,v_sender,'text',jsonb_build_object('iv','synthetic','ciphertext','synthetic'),'pending',0,clock_timestamp(),clock_timestamp())
  RETURNING id INTO v_id;
  UPDATE pg_temp.wa_lease_test_state SET second_id=v_id;
END;
$setup_second$;

-- Espera real: la lease de fila de 60 segundos vence, pero la lease del remitente
-- debe bloquear un worker distinto durante su periodo mínimo de 120 segundos.
SELECT pg_sleep(61);

DO $blocked_after_sixty$
DECLARE
  v_sender text; v_claimed integer; v_lease_until timestamptz;
  v_first_id bigint; v_second_id bigint; v_first_status text; v_second_status text;
  v_token uuid;
BEGIN
  SELECT sender_hash,first_id,second_id,first_token
    INTO v_sender,v_first_id,v_second_id,v_token FROM pg_temp.wa_lease_test_state;
  SELECT count(*) INTO v_claimed
    FROM public.whatsapp_ai_claim_inbox(50,60) AS claimed
   WHERE claimed.sender_hash=v_sender;
  IF v_claimed<>0 THEN RAISE EXCEPTION 'FAIL: segundo worker reclamó el mismo remitente después de 61 s'; END IF;
  SELECT lease_until INTO v_lease_until FROM public.whatsapp_ai_sender_leases
   WHERE sender_hash=v_sender AND lease_token=v_token;
  IF v_lease_until<=clock_timestamp() THEN RAISE EXCEPTION 'FAIL: sender lease venció después de 61 s'; END IF;
  SELECT status INTO v_first_status FROM public.whatsapp_ai_inbox WHERE id=v_first_id;
  SELECT status INTO v_second_status FROM public.whatsapp_ai_inbox WHERE id=v_second_id;
  IF v_first_status<>'processing' OR v_second_status<>'pending' THEN
    RAISE EXCEPTION 'FAIL: los estados cambiaron durante el bloqueo tras 61 s: %, %',v_first_status,v_second_status;
  END IF;
  IF public.whatsapp_ai_renew_sender_lease(v_sender,v_token,1800) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'FAIL: el propietario no pudo renovar su lease después de más de 60 s';
  END IF;
END;
$blocked_after_sixty$;

DO $claim_second_worker$
DECLARE
  v_sender text; v_first_token uuid; v_second_id bigint; v_claimed_id bigint; v_new_token uuid;
  v_conversation jsonb; v_outbox jsonb; v_handoff jsonb; v_stale_result boolean;
BEGIN
  SELECT sender_hash,first_token,second_id
    INTO v_sender,v_first_token,v_second_id FROM pg_temp.wa_lease_test_state;
  IF public.whatsapp_ai_release_sender_lease(v_sender,v_first_token) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'FAIL: el dueño no pudo liberar la lease';
  END IF;
  SELECT claimed.id,claimed.sender_lease_token INTO v_claimed_id,v_new_token
    FROM public.whatsapp_ai_claim_inbox(1,60) AS claimed WHERE claimed.id=v_second_id;
  IF v_claimed_id IS DISTINCT FROM v_second_id OR v_new_token IS NULL OR v_new_token=v_first_token THEN
    RAISE EXCEPTION 'FAIL: segundo worker no obtuvo una generación de token nueva';
  END IF;
  UPDATE pg_temp.wa_lease_test_state SET second_token=v_new_token;

  v_conversation:=jsonb_build_object(
    'sender_hash',v_sender,'state',jsonb_build_object('turnCount',1,'lastIntent','human','humanHandoff',true),
    'human_handoff',true,'last_activity_at',clock_timestamp(),'updated_at',clock_timestamp(),
    'expires_at',clock_timestamp()+interval '30 days'
  );
  v_outbox:=jsonb_build_object(
    'inbox_id',v_second_id,'dedupe_key','wa:test-event:'||v_second_id,'recipient_hash',v_sender,
    'recipient_ciphertext','{"iv":"synthetic","ciphertext":"synthetic"}',
    'payload',jsonb_build_object('iv','synthetic','ciphertext','synthetic'),
    'expires_at',clock_timestamp()+interval '1 day'
  );
  v_handoff:=jsonb_build_object(
    'inbox_id',v_second_id,'sender_hash',v_sender,
    'recipient_ciphertext',jsonb_build_object('iv','synthetic','ciphertext','synthetic'),
    'message_ciphertext',jsonb_build_object('iv','synthetic','ciphertext','synthetic'),
    'intent','human','reason','synthetic test','expires_at',clock_timestamp()+interval '30 days'
  );
  SELECT public.whatsapp_ai_complete_inbox(v_second_id,v_sender,v_first_token,'human',v_conversation,v_outbox,v_handoff)
    INTO v_stale_result;
  IF v_stale_result IS DISTINCT FROM false THEN RAISE EXCEPTION 'FAIL: complete aceptó el token del worker antiguo'; END IF;
  IF public.whatsapp_ai_retry_inbox(v_second_id,v_sender,v_first_token,60,false) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'FAIL: retry aceptó el token del worker antiguo';
  END IF;
  IF EXISTS (SELECT 1 FROM public.whatsapp_ai_conversations WHERE sender_hash=v_sender)
     OR EXISTS (SELECT 1 FROM public.whatsapp_ai_outbox WHERE inbox_id=v_second_id)
     OR EXISTS (SELECT 1 FROM public.whatsapp_ai_human_handoff_queue WHERE inbox_id=v_second_id) THEN
    RAISE EXCEPTION 'FAIL: token obsoleto dejó writes parciales';
  END IF;

  IF public.whatsapp_ai_complete_inbox(v_second_id,v_sender,v_new_token,'human',v_conversation,v_outbox,v_handoff) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'FAIL: complete no aceptó el token vigente';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.whatsapp_ai_inbox WHERE id=v_second_id AND status='processed' AND payload='{}'::jsonb AND sender_lease_token IS NULL)
     OR NOT EXISTS (SELECT 1 FROM public.whatsapp_ai_conversations WHERE sender_hash=v_sender AND human_handoff)
     OR NOT EXISTS (SELECT 1 FROM public.whatsapp_ai_outbox WHERE inbox_id=v_second_id AND status='pending')
     OR NOT EXISTS (SELECT 1 FROM public.whatsapp_ai_human_handoff_queue WHERE inbox_id=v_second_id AND status='open') THEN
    RAISE EXCEPTION 'FAIL: complete no confirmó conversación, outbox, handoff e inbox en conjunto';
  END IF;
  IF EXISTS (SELECT 1 FROM public.whatsapp_ai_sender_leases WHERE sender_hash=v_sender AND lease_token IS NOT NULL) THEN
    RAISE EXCEPTION 'FAIL: complete no liberó la lease del remitente';
  END IF;
END;
$claim_second_worker$;

DO $retry_current_worker$
DECLARE
  v_sender text; v_id bigint; v_claimed_id bigint; v_token uuid;
BEGIN
  SELECT sender_hash INTO v_sender FROM pg_temp.wa_lease_test_state;
  INSERT INTO public.whatsapp_ai_inbox
    (provider_event_id,sender_hash,message_type,payload,status,attempts,available_at,created_at)
  VALUES
    ('test-wa-third-' || gen_random_uuid()::text,v_sender,'text',jsonb_build_object('iv','synthetic','ciphertext','synthetic'),'pending',0,clock_timestamp(),clock_timestamp())
  RETURNING id INTO v_id;
  SELECT claimed.id,claimed.sender_lease_token INTO v_claimed_id,v_token
    FROM public.whatsapp_ai_claim_inbox(1,60) AS claimed WHERE claimed.id=v_id;
  IF v_claimed_id IS DISTINCT FROM v_id OR v_token IS NULL THEN RAISE EXCEPTION 'FAIL: no se obtuvo la tercera lease'; END IF;
  UPDATE pg_temp.wa_lease_test_state SET third_id=v_id,third_token=v_token;
  IF public.whatsapp_ai_retry_inbox(v_id,v_sender,v_token,5,false) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'FAIL: retry no aceptó el token vigente';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.whatsapp_ai_inbox WHERE id=v_id AND status='retryable' AND attempts=1 AND sender_lease_token IS NULL)
     OR EXISTS (SELECT 1 FROM public.whatsapp_ai_sender_leases WHERE sender_hash=v_sender AND lease_token IS NOT NULL) THEN
    RAISE EXCEPTION 'FAIL: retry no guardó retryable y liberó la lease';
  END IF;
  IF public.whatsapp_ai_retry_inbox(v_id,v_sender,v_token,5,false) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'FAIL: retry volvió a aceptar una lease ya liberada';
  END IF;
END;
$retry_current_worker$;

DO $setup_abandoned$
DECLARE v_sender text; v_id bigint; v_claimed_id bigint; v_token uuid;
BEGIN
  v_sender:='test-wa-abandoned-'||gen_random_uuid()::text;
  UPDATE pg_temp.wa_lease_test_state SET fourth_sender_hash=v_sender;
  INSERT INTO public.whatsapp_ai_inbox
    (provider_event_id,sender_hash,message_type,payload,status,attempts,available_at,created_at)
  VALUES
    ('test-wa-abandoned-'||gen_random_uuid()::text,v_sender,'text',jsonb_build_object('iv','synthetic','ciphertext','synthetic'),'pending',0,clock_timestamp(),clock_timestamp())
  RETURNING id INTO v_id;
  SELECT claimed.id,claimed.sender_lease_token INTO v_claimed_id,v_token
    FROM public.whatsapp_ai_claim_inbox(1,60) AS claimed WHERE claimed.id=v_id;
  IF v_claimed_id IS DISTINCT FROM v_id OR v_token IS NULL THEN
    RAISE EXCEPTION 'FAIL: abandoned lease test did not obtain a claim';
  END IF;
  UPDATE pg_temp.wa_lease_test_state SET fourth_id=v_id,fourth_token=v_token;
END;
$setup_abandoned$;

DO $permissions$
BEGIN
  IF NOT has_function_privilege('service_role','public.whatsapp_ai_complete_inbox(bigint,text,uuid,text,jsonb,jsonb,jsonb)','EXECUTE')
     OR NOT has_function_privilege('service_role','public.whatsapp_ai_retry_inbox(bigint,text,uuid,integer,boolean)','EXECUTE')
     OR NOT has_function_privilege('service_role','public.whatsapp_ai_renew_sender_lease(text,uuid,integer)','EXECUTE') THEN
    RAISE EXCEPTION 'FAIL: service_role lacks fenced WhatsApp RPC execute grants';
  END IF;
  IF to_regprocedure('public.whatsapp_ai_finish_inbox(bigint,text)') IS NOT NULL
     OR to_regprocedure('public.whatsapp_ai_retry_inbox(bigint,integer,boolean)') IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL: old unfenced inbox functions remain callable';
  END IF;
  IF has_table_privilege('service_role','public.whatsapp_ai_conversations','INSERT')
     OR has_table_privilege('service_role','public.whatsapp_ai_conversations','UPDATE')
     OR has_table_privilege('service_role','public.whatsapp_ai_outbox','INSERT')
     OR has_table_privilege('service_role','public.whatsapp_ai_outbox','UPDATE')
     OR has_table_privilege('service_role','public.whatsapp_ai_outbox','DELETE')
     OR has_table_privilege('service_role','public.whatsapp_ai_human_handoff_queue','INSERT')
     OR has_table_privilege('service_role','public.whatsapp_ai_inbox','UPDATE')
     OR has_table_privilege('service_role','public.whatsapp_ai_sender_leases','INSERT')
     OR has_table_privilege('service_role','public.whatsapp_ai_sender_leases','UPDATE')
     OR has_table_privilege('service_role','public.whatsapp_ai_sender_leases','DELETE') THEN
    RAISE EXCEPTION 'FAIL: direct service_role DML still bypasses sender fencing';
  END IF;
  IF NOT has_function_privilege('service_role','public.whatsapp_ai_claim_outbox_fenced(integer,integer)','EXECUTE')
     OR NOT has_function_privilege('service_role','public.whatsapp_ai_renew_outbox(bigint,uuid,integer)','EXECUTE')
     OR NOT has_function_privilege('service_role','public.whatsapp_ai_begin_outbox_send(bigint,uuid)','EXECUTE')
     OR NOT has_function_privilege('service_role','public.whatsapp_ai_accept_outbox(bigint,uuid,text,integer)','EXECUTE')
     OR NOT has_function_privilege('service_role','public.whatsapp_ai_retry_outbox(bigint,uuid,integer,boolean,text,integer,text)','EXECUTE') THEN
    RAISE EXCEPTION 'FAIL: service_role lacks fenced WhatsApp outbox RPC grants';
  END IF;
  IF has_function_privilege('service_role','public.whatsapp_ai_claim_outbox(integer,integer)','EXECUTE')
     OR has_function_privilege('service_role','public.whatsapp_ai_finish_outbox(bigint)','EXECUTE')
     OR has_function_privilege('service_role','public.whatsapp_ai_retry_outbox(bigint,integer,boolean)','EXECUTE')
     OR has_function_privilege('service_role','public.whatsapp_ai_accept_outbox(bigint,text,integer)','EXECUTE') THEN
    RAISE EXCEPTION 'FAIL: legacy unfenced outbox RPCs remain executable';
  END IF;
END;
$permissions$;

RESET ROLE;
DO $abandoned_lease_recovery$
DECLARE
  v_sender text; v_id bigint; v_token uuid; v_released integer; v_deleted integer;
  v_fk_blocked boolean := false; v_status text; v_inbox_token uuid;
BEGIN
  SELECT fourth_sender_hash,fourth_id,fourth_token
    INTO v_sender,v_id,v_token FROM pg_temp.wa_lease_test_state WHERE fourth_id IS NOT NULL;
  UPDATE public.whatsapp_ai_sender_leases
     SET lease_until=clock_timestamp()-interval '1 second'
   WHERE sender_hash=v_sender AND inbox_id=v_id AND lease_token=v_token;
  UPDATE public.whatsapp_ai_inbox
     SET lease_until=clock_timestamp()-interval '1 second'
   WHERE id=v_id AND sender_lease_token=v_token;

  BEGIN
    DELETE FROM public.whatsapp_ai_inbox WHERE id=v_id;
  EXCEPTION WHEN foreign_key_violation THEN
    v_fk_blocked:=true;
  END;
  IF NOT v_fk_blocked THEN RAISE EXCEPTION 'FAIL: inbox DELETE bypassed sender lease FK RESTRICT'; END IF;

  SELECT expired_leases_released INTO v_released
    FROM public.whatsapp_ai_purge_sender_leases(100);
  IF v_released<>1 THEN RAISE EXCEPTION 'FAIL: abandoned lease was not released'; END IF;
  SELECT status,sender_lease_token INTO v_status,v_inbox_token
    FROM public.whatsapp_ai_inbox WHERE id=v_id;
  IF v_status<>'retryable' OR v_inbox_token IS NOT NULL
     OR NOT EXISTS (SELECT 1 FROM public.whatsapp_ai_sender_leases
                     WHERE sender_hash=v_sender AND inbox_id IS NULL AND lease_token IS NULL) THEN
    RAISE EXCEPTION 'FAIL: recovery violated inbox state or sender lease CHECK';
  END IF;

  UPDATE public.whatsapp_ai_sender_leases
     SET updated_at=clock_timestamp()-interval '31 days'
   WHERE sender_hash=v_sender AND inbox_id IS NULL AND lease_token IS NULL;
  SELECT sender_hashes_deleted INTO v_deleted
    FROM public.whatsapp_ai_purge_sender_leases(100);
  IF v_deleted<>1 OR EXISTS (SELECT 1 FROM public.whatsapp_ai_sender_leases WHERE sender_hash=v_sender) THEN
    RAISE EXCEPTION 'FAIL: sender_hash tombstone did not expire after its TTL';
  END IF;
END;
$abandoned_lease_recovery$;

SELECT 'PASS: service_role; claim blocked after real pg_sleep(61); heartbeat renewal; stale token rejected; abandoned lease recovered; FK/CHECK and sender_hash TTL; outbox DML fenced.' AS whatsapp_sender_lease_regression;
