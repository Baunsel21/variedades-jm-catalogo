-- Preparación local únicamente. No aplicar ni desplegar hasta reconciliar historial.
-- Notificación Push genérica a administradores que ya dieron opt-in en el navegador.
-- No incluye teléfono, texto, remitente, inbox_id ni contenido del handoff.
BEGIN;

DO $payload_constraint$
DECLARE
  v_constraint record;
BEGIN
  FOR v_constraint IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid='private.admin_push_outbox'::regclass
       AND contype='c'
       AND pg_get_constraintdef(oid) LIKE '%sirevya-admin-order%'
  LOOP
    EXECUTE format('ALTER TABLE private.admin_push_outbox DROP CONSTRAINT %I',v_constraint.conname);
  END LOOP;
  ALTER TABLE private.admin_push_outbox
    ADD CONSTRAINT admin_push_outbox_payload_type_check
    CHECK (
      jsonb_typeof(payload)='object'
      AND payload->>'type' IN ('sirevya-admin-order','sirevya-whatsapp-handoff')
    );
END
$payload_constraint$;

CREATE OR REPLACE FUNCTION private.admin_push_capture_whatsapp_handoff()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,private,public,pg_temp
AS $function$
DECLARE
  v_key text;
BEGIN
  IF NEW.status IS DISTINCT FROM 'open'
     OR NEW.sender_hash IS NULL
     OR NEW.sender_hash !~ '^[0-9a-f]{64}$' THEN
    RETURN NEW;
  END IF;

  -- Hash de evento opaco: no se copia ningún dato de cliente al payload.
  v_key:='whatsapp-handoff:'||md5(NEW.sender_hash||':'||coalesce(NEW.inbox_id::text,NEW.id::text));
  INSERT INTO private.admin_push_outbox(subscription_id,event_key,payload,expires_at)
  SELECT s.id,v_key,jsonb_build_object('type','sirevya-whatsapp-handoff'),clock_timestamp()+interval '24 hours'
    FROM private.admin_push_subscriptions AS s
   WHERE s.revoked_at IS NULL
     AND (s.expires_at IS NULL OR s.expires_at>clock_timestamp())
  ON CONFLICT(subscription_id,event_key) DO NOTHING;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Push es opcional: una incidencia de notificación no puede impedir registrar el handoff.
  RAISE WARNING 'Sirevya WhatsApp handoff Push capture failed (SQLSTATE %).',SQLSTATE;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS zz_sirevya_admin_push_whatsapp_handoff_insert
  ON public.whatsapp_ai_human_handoff_queue;
CREATE TRIGGER zz_sirevya_admin_push_whatsapp_handoff_insert
  AFTER INSERT ON public.whatsapp_ai_human_handoff_queue
  FOR EACH ROW
  EXECUTE FUNCTION private.admin_push_capture_whatsapp_handoff();

REVOKE ALL ON FUNCTION private.admin_push_capture_whatsapp_handoff()
  FROM PUBLIC,anon,authenticated,service_role;

COMMENT ON FUNCTION private.admin_push_capture_whatsapp_handoff() IS
  'Best-effort generic Push notification for newly opened WhatsApp handoffs; only opted-in active admin subscriptions receive an opaque event, never customer data.';

COMMIT;
