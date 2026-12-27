-- PREPARACIÓN LOCAL únicamente. Aplicar solo después de reconciliar historial y validar en PostgreSQL 17 scratch.
-- Serializa cada inserción inbound con whatsapp_ai_begin_outbox_send usando el mismo
-- sender_leases row lock. Así el dispatcher puede decidir quién se linealiza primero:
-- el evento entrante o el inicio de la salida normal.
BEGIN;

CREATE OR REPLACE FUNCTION public.whatsapp_ai_serialize_inbox_enqueue()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
BEGIN
  IF NEW.sender_hash IS NULL OR NEW.sender_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'WhatsApp inbox sender hash is invalid.';
  END IF;

  -- A sender with an existing outbox must already have a lease row. Creating a
  -- dormant row also makes the first inbound event participate in the same lock.
  INSERT INTO public.whatsapp_ai_sender_leases(
    sender_hash, inbox_id, lease_token, lease_until
  )
  VALUES (
    NEW.sender_hash, NULL, NULL, clock_timestamp()
  )
  ON CONFLICT (sender_hash) DO NOTHING;

  PERFORM 1
    FROM public.whatsapp_ai_sender_leases
   WHERE sender_hash = NEW.sender_hash
   FOR UPDATE;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.whatsapp_ai_serialize_inbox_enqueue()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS whatsapp_ai_inbox_enqueue_serialization ON public.whatsapp_ai_inbox;
CREATE TRIGGER whatsapp_ai_inbox_enqueue_serialization
  BEFORE INSERT ON public.whatsapp_ai_inbox
  FOR EACH ROW
  EXECUTE FUNCTION public.whatsapp_ai_serialize_inbox_enqueue();

COMMENT ON FUNCTION public.whatsapp_ai_serialize_inbox_enqueue() IS
  'Serializes inbound inbox persistence with outbound send-start for each HMAC sender.';

COMMIT;
