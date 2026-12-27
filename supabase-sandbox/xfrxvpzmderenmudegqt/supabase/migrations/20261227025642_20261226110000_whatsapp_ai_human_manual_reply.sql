-- PREPARACIÓN LOCAL únicamente. No aplicar ni desplegar sin reconciliar el historial y validar en PostgreSQL 17 scratch.
-- Encola respuestas manuales cifradas solo para el administrador asignado,
-- dentro de la ventana de servicio de 24 h. Nunca llama directamente a Meta.
BEGIN;

CREATE OR REPLACE FUNCTION public.whatsapp_ai_admin_enqueue_human_reply(
  p_queue_id bigint,
  p_admin_user_id uuid,
  p_payload jsonb,
  p_dedupe_key text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_queue public.whatsapp_ai_human_handoff_queue%ROWTYPE;
  v_conversation public.whatsapp_ai_conversations%ROWTYPE;
  v_expires_at timestamptz;
  v_inserted integer;
  v_existing_status text;
BEGIN
  IF p_queue_id IS NULL OR p_queue_id <= 0
     OR p_admin_user_id IS NULL
     OR p_dedupe_key IS NULL
     OR length(p_dedupe_key) NOT BETWEEN 12 AND 255
     OR p_dedupe_key !~ (
       '^wa-human:' || p_queue_id::text || ':' || p_admin_user_id::text ||
       ':[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
     )
     OR p_payload IS NULL
     OR jsonb_typeof(p_payload) <> 'object'
     OR NOT (p_payload ? 'iv')
     OR NOT (p_payload ? 'ciphertext')
     OR length(coalesce(p_payload->>'iv','')) NOT BETWEEN 1 AND 256
     OR length(coalesce(p_payload->>'ciphertext','')) NOT BETWEEN 1 AND 12000 THEN
    RETURN false;
  END IF;

  -- La fila de cola se bloquea para serializar envíos del mismo handoff.
  SELECT *
    INTO v_queue
    FROM public.whatsapp_ai_human_handoff_queue
   WHERE id = p_queue_id
     AND status = 'assigned'
     AND assigned_to = p_admin_user_id
     AND expires_at > clock_timestamp()
     AND recipient_ciphertext IS NOT NULL
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  -- La ventana se calcula desde el timestamp original del mensaje de Meta.
  SELECT *
    INTO v_conversation
    FROM public.whatsapp_ai_conversations
   WHERE sender_hash = v_queue.sender_hash
     AND human_handoff = true
     AND expires_at > clock_timestamp()
     AND last_activity_at > clock_timestamp() - interval '24 hours'
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  v_expires_at := v_conversation.last_activity_at + interval '24 hours';
  IF v_expires_at <= clock_timestamp() THEN
    RETURN false;
  END IF;

  INSERT INTO public.whatsapp_ai_outbox (
    inbox_id, dedupe_key, recipient_hash, recipient_ciphertext, payload, expires_at
  )
  VALUES (
    NULL, p_dedupe_key, v_queue.sender_hash,
    v_queue.recipient_ciphertext::text, p_payload, v_expires_at
  )
  ON CONFLICT (dedupe_key) DO NOTHING;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  IF v_inserted = 1 THEN
    RETURN true;
  END IF;

  -- El mismo request_id puede reintentarse sin crear una segunda salida.
  -- Una salida en cuarentena no se considera aceptada y requiere revisión.
  SELECT status
    INTO v_existing_status
    FROM public.whatsapp_ai_outbox
   WHERE dedupe_key = p_dedupe_key
     AND recipient_hash = v_queue.sender_hash
   FOR UPDATE;

  RETURN FOUND AND v_existing_status IN ('pending','processing','retryable','sent');
EXCEPTION
  WHEN unique_violation THEN
    RETURN false;
END;
$function$;

REVOKE ALL ON FUNCTION public.whatsapp_ai_admin_enqueue_human_reply(bigint,uuid,jsonb,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.whatsapp_ai_admin_enqueue_human_reply(bigint,uuid,jsonb,text)
  TO service_role;

COMMENT ON FUNCTION public.whatsapp_ai_admin_enqueue_human_reply(bigint,uuid,jsonb,text) IS
  'Queues an encrypted admin reply only for the assigned handoff owner within the inbound 24-hour service window. Idempotent per request key; no direct provider send.';

COMMIT;
