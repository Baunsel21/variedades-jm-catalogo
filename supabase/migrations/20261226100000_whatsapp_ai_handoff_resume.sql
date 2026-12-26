-- PREPARACIÓN LOCAL para PR #321. No aplicar en Production/Sandbox ni desplegar.
-- Reanuda la automatización y cierra la cola activa del remitente de forma atómica.
-- El worker envía base_updated_at y una finalización obsoleta no puede volver a pausar la conversación.
BEGIN;

CREATE OR REPLACE FUNCTION public.whatsapp_ai_complete_inbox(
  p_id bigint,
  p_sender_hash text,
  p_lease_token uuid,
  p_intent text,
  p_conversation jsonb,
  p_outbox jsonb,
  p_handoff jsonb DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_locked_id bigint;
  v_rows integer;
  v_expected_updated_at timestamptz;
  v_conversation public.whatsapp_ai_conversations%ROWTYPE;
  v_outbox public.whatsapp_ai_outbox%ROWTYPE;
  v_handoff public.whatsapp_ai_human_handoff_queue%ROWTYPE;
BEGIN
  IF p_id IS NULL OR p_sender_hash IS NULL OR p_sender_hash='' OR p_lease_token IS NULL
     OR p_conversation IS NULL OR jsonb_typeof(p_conversation)<>'object'
     OR p_outbox IS NULL OR jsonb_typeof(p_outbox)<>'object' THEN
    RETURN false;
  END IF;
  v_expected_updated_at := NULLIF(p_conversation->>'base_updated_at','')::timestamptz;
  v_conversation := jsonb_populate_record(NULL::public.whatsapp_ai_conversations,p_conversation);
  v_outbox := jsonb_populate_record(NULL::public.whatsapp_ai_outbox,p_outbox);
  IF v_conversation.sender_hash IS DISTINCT FROM p_sender_hash
     OR v_conversation.state IS NULL
     OR v_conversation.human_handoff IS NULL
     OR v_conversation.last_activity_at IS NULL
     OR v_conversation.updated_at IS NULL
     OR v_conversation.expires_at IS NULL
     OR v_outbox.inbox_id IS DISTINCT FROM p_id
     OR v_outbox.dedupe_key IS NULL OR v_outbox.dedupe_key=''
     OR v_outbox.recipient_hash IS DISTINCT FROM p_sender_hash
     OR v_outbox.recipient_ciphertext IS NULL OR v_outbox.recipient_ciphertext=''
     OR v_outbox.payload IS NULL OR v_outbox.expires_at IS NULL THEN
    RETURN false;
  END IF;
  IF p_handoff IS NOT NULL THEN
    IF jsonb_typeof(p_handoff)<>'object' THEN RETURN false; END IF;
    v_handoff := jsonb_populate_record(NULL::public.whatsapp_ai_human_handoff_queue,p_handoff);
    IF v_handoff.inbox_id IS DISTINCT FROM p_id
       OR v_handoff.sender_hash IS DISTINCT FROM p_sender_hash
       OR v_handoff.recipient_ciphertext IS NULL
       OR v_handoff.message_ciphertext IS NULL THEN
      RETURN false;
    END IF;
  END IF;

  SELECT i.id INTO v_locked_id
    FROM public.whatsapp_ai_inbox AS i
    JOIN public.whatsapp_ai_sender_leases AS lease
      ON lease.sender_hash=i.sender_hash AND lease.inbox_id=i.id
   WHERE i.id=p_id
     AND i.sender_hash=p_sender_hash
     AND i.status='processing'
     AND i.lease_until>clock_timestamp()
     AND i.sender_lease_token=p_lease_token
     AND lease.lease_token=p_lease_token
     AND lease.lease_until>clock_timestamp()
   FOR UPDATE OF i,lease;
  IF NOT FOUND OR v_locked_id IS NULL THEN
    RETURN false;
  END IF;

  -- Compare-and-set against the version the worker actually read. An admin resume
  -- or another conversation write after that read makes this completion retryable.
  INSERT INTO public.whatsapp_ai_conversations AS current_conversation
    (sender_hash,state,human_handoff,last_activity_at,expires_at,updated_at)
  VALUES
    (v_conversation.sender_hash,v_conversation.state,v_conversation.human_handoff,
     v_conversation.last_activity_at,v_conversation.expires_at,v_conversation.updated_at)
  ON CONFLICT (sender_hash) DO UPDATE
    SET state=EXCLUDED.state,
        human_handoff=EXCLUDED.human_handoff,
        last_activity_at=EXCLUDED.last_activity_at,
        expires_at=EXCLUDED.expires_at,
        updated_at=EXCLUDED.updated_at
    WHERE current_conversation.updated_at IS NOT DISTINCT FROM v_expected_updated_at;
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  IF v_rows<>1 THEN
    RETURN false;
  END IF;

  IF p_handoff IS NOT NULL THEN
    INSERT INTO public.whatsapp_ai_human_handoff_queue
      (inbox_id,sender_hash,recipient_ciphertext,message_ciphertext,intent,reason,expires_at)
    VALUES
      (v_handoff.inbox_id,v_handoff.sender_hash,v_handoff.recipient_ciphertext,
       v_handoff.message_ciphertext,left(coalesce(v_handoff.intent,'human'),40),
       left(coalesce(v_handoff.reason,'not_verifiable'),80),coalesce(v_handoff.expires_at,clock_timestamp()+interval '30 days'))
    ON CONFLICT (inbox_id) DO NOTHING;
    IF NOT EXISTS (
      SELECT 1 FROM public.whatsapp_ai_human_handoff_queue
       WHERE inbox_id=p_id AND sender_hash=p_sender_hash
    ) THEN
      RAISE EXCEPTION 'WhatsApp handoff write could not be confirmed.';
    END IF;
  END IF;

  INSERT INTO public.whatsapp_ai_outbox
    (inbox_id,dedupe_key,recipient_hash,recipient_ciphertext,payload,expires_at)
  VALUES
    (v_outbox.inbox_id,v_outbox.dedupe_key,v_outbox.recipient_hash,
     v_outbox.recipient_ciphertext,v_outbox.payload,v_outbox.expires_at)
  ON CONFLICT (dedupe_key) DO NOTHING;
  IF NOT EXISTS (
    SELECT 1 FROM public.whatsapp_ai_outbox
     WHERE dedupe_key=v_outbox.dedupe_key AND inbox_id=p_id
  ) THEN
    RAISE EXCEPTION 'WhatsApp outbox write could not be confirmed for this inbox event.';
  END IF;

  UPDATE public.whatsapp_ai_inbox
     SET status='processed',
         intent=left(coalesce(p_intent,''),40),
         processed_at=clock_timestamp(),
         lease_until=NULL,
         sender_lease_token=NULL,
         payload='{}'::jsonb
   WHERE id=p_id AND sender_hash=p_sender_hash AND status='processing'
     AND sender_lease_token=p_lease_token AND lease_until>clock_timestamp();
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  IF v_rows<>1 THEN
    RAISE EXCEPTION 'WhatsApp inbox lease expired before atomic completion.';
  END IF;

  UPDATE public.whatsapp_ai_sender_leases
     SET inbox_id=NULL,lease_token=NULL,lease_until=clock_timestamp(),updated_at=clock_timestamp()
   WHERE sender_hash=p_sender_hash AND inbox_id=p_id AND lease_token=p_lease_token
     AND lease_until>clock_timestamp();
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  IF v_rows<>1 THEN
    RAISE EXCEPTION 'WhatsApp sender lease expired before atomic completion.';
  END IF;
  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.whatsapp_ai_admin_resume_handoff(
  p_queue_id bigint,
  p_admin_user_id uuid
)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_sender_hash text;
  v_status text;
  v_assigned_to uuid;
  v_state jsonb;
  v_rows integer;
BEGIN
  IF p_queue_id IS NULL OR p_admin_user_id IS NULL THEN
    RETURN false;
  END IF;
  SELECT q.sender_hash,q.status,q.assigned_to
    INTO v_sender_hash,v_status,v_assigned_to
    FROM public.whatsapp_ai_human_handoff_queue AS q
   WHERE q.id=p_queue_id
     AND q.status IN ('open','assigned')
     AND q.expires_at>v_now
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  IF v_status='assigned' AND v_assigned_to IS NOT NULL AND v_assigned_to IS DISTINCT FROM p_admin_user_id THEN
    RETURN false;
  END IF;

  -- Serialize against all existing active cases for this sender. Do not close a
  -- case assigned to a different admin, and do not race an in-flight worker lease.
  PERFORM 1
    FROM public.whatsapp_ai_human_handoff_queue AS q
   WHERE q.sender_hash=v_sender_hash
     AND q.status IN ('open','assigned')
     AND q.expires_at>v_now
   ORDER BY q.id
   FOR UPDATE;
  IF EXISTS (
    SELECT 1 FROM public.whatsapp_ai_human_handoff_queue AS q
     WHERE q.sender_hash=v_sender_hash
       AND q.status IN ('open','assigned')
       AND q.expires_at>v_now
       AND q.assigned_to IS NOT NULL
       AND q.assigned_to IS DISTINCT FROM p_admin_user_id
  ) THEN
    RETURN false;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.whatsapp_ai_sender_leases AS lease
     WHERE lease.sender_hash=v_sender_hash
       AND lease.inbox_id IS NOT NULL
       AND lease.lease_token IS NOT NULL
       AND lease.lease_until>v_now
  ) THEN
    RETURN false;
  END IF;

  SELECT c.state INTO v_state
    FROM public.whatsapp_ai_conversations AS c
   WHERE c.sender_hash=v_sender_hash
     AND c.expires_at>v_now
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  UPDATE public.whatsapp_ai_conversations
     SET state=(coalesce(v_state,'{}'::jsonb)-'humanHandoff')||jsonb_build_object('humanHandoff',false),
         human_handoff=false,
         updated_at=v_now
   WHERE sender_hash=v_sender_hash
     AND expires_at>v_now;
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  IF v_rows<>1 THEN
    RETURN false;
  END IF;

  UPDATE public.whatsapp_ai_human_handoff_queue
     SET status='resolved',
         assigned_to=coalesce(assigned_to,p_admin_user_id),
         assigned_at=coalesce(assigned_at,v_now),
         resolved_at=v_now,
         updated_at=v_now,
         recipient_ciphertext=NULL,
         message_ciphertext=NULL
   WHERE sender_hash=v_sender_hash
     AND status IN ('open','assigned')
     AND expires_at>v_now;
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  IF v_rows<1 THEN
    RAISE EXCEPTION 'WhatsApp handoff queue changed during atomic resume.';
  END IF;
  RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION public.whatsapp_ai_admin_resume_handoff(bigint,uuid)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.whatsapp_ai_admin_resume_handoff(bigint,uuid)
  TO service_role;

COMMENT ON FUNCTION public.whatsapp_ai_complete_inbox(bigint,text,uuid,text,jsonb,jsonb,jsonb) IS
  'Completes an inbox event only for its active sender lease and conversation version; queue, outbox and inbox writes remain atomic.';
COMMENT ON FUNCTION public.whatsapp_ai_admin_resume_handoff(bigint,uuid) IS
  'Service-role RPC called only after application admin authentication; atomically resolves active encrypted cases and clears human handoff state.';

COMMIT;
