-- PREPARACIÓN LOCAL únicamente. No aplicar ni desplegar sin reconciliar el historial y validar en PostgreSQL 17 scratch.
-- La baja del cliente se conserva con un HMAC del remitente, nunca con el número en claro.
-- STOP/BAJA genera como máximo una confirmación dentro de la ventana iniciada por el cliente.
-- Las demás respuestas/outbox quedan bloqueadas después de registrar la baja.
BEGIN;

CREATE TABLE IF NOT EXISTS public.whatsapp_ai_opt_outs (
  sender_hash text PRIMARY KEY,
  opted_out_at timestamptz NOT NULL,
  source text NOT NULL CHECK (source IN ('stop','baja','unsubscribe')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (sender_hash ~ '^[0-9a-f]{64}
ALTER TABLE public.whatsapp_ai_opt_outs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.whatsapp_ai_opt_outs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.whatsapp_ai_opt_outs TO service_role;
ALTER TABLE public.whatsapp_ai_consent_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.whatsapp_ai_consent_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.whatsapp_ai_consent_events TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.whatsapp_ai_consent_events_id_seq TO service_role;

ALTER TABLE public.whatsapp_ai_outbox
  ADD COLUMN IF NOT EXISTS allow_opt_out_confirmation boolean NOT NULL DEFAULT false;

-- Defensa adicional: ninguna ruta de creación de outbox puede saltarse la baja,
-- salvo la confirmación única creada por la RPC fenced de STOP/BAJA.
CREATE OR REPLACE FUNCTION public.whatsapp_ai_guard_outbox_opt_out()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
BEGIN
  IF NEW.allow_opt_out_confirmation IS DISTINCT FROM true
     AND EXISTS (
       SELECT 1
         FROM public.whatsapp_ai_opt_outs AS opted_out
        WHERE opted_out.sender_hash = NEW.recipient_hash
     ) THEN
    RAISE EXCEPTION 'WhatsApp customer has opted out; outbound message rejected.';
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.whatsapp_ai_guard_outbox_opt_out()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS whatsapp_ai_outbox_opt_out_guard ON public.whatsapp_ai_outbox;
CREATE TRIGGER whatsapp_ai_outbox_opt_out_guard
  BEFORE INSERT OR UPDATE OF recipient_hash, allow_opt_out_confirmation
  ON public.whatsapp_ai_outbox
  FOR EACH ROW
  EXECUTE FUNCTION public.whatsapp_ai_guard_outbox_opt_out();

-- Completa el evento STOP/BAJA bajo el mismo lease fenced que protege inbox/outbox.
-- El primer evento crea una confirmación; las repeticiones nunca generan otra.
CREATE OR REPLACE FUNCTION public.whatsapp_ai_complete_opt_out_inbox(
  p_id bigint,
  p_sender_hash text,
  p_lease_token uuid,
  p_source text,
  p_opted_out_at timestamptz,
  p_outbox jsonb
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_locked_id bigint;
  v_rows integer;
  v_optout_rows integer;
  v_conversation_expiry timestamptz;
  v_outbox public.whatsapp_ai_outbox%ROWTYPE;
BEGIN
  IF p_id IS NULL OR p_sender_hash IS NULL OR p_sender_hash !~ '^[0-9a-f]{64}$'
     OR p_lease_token IS NULL
     OR p_source NOT IN ('stop','baja','unsubscribe')
     OR p_opted_out_at IS NULL
     OR p_opted_out_at > clock_timestamp() + interval '5 minutes'
     OR p_outbox IS NULL OR jsonb_typeof(p_outbox) <> 'object' THEN
    RETURN false;
  END IF;

  v_outbox := jsonb_populate_record(NULL::public.whatsapp_ai_outbox, p_outbox);
  IF v_outbox.inbox_id IS DISTINCT FROM p_id
     OR v_outbox.dedupe_key IS NULL OR v_outbox.dedupe_key = ''
     OR v_outbox.recipient_hash IS DISTINCT FROM p_sender_hash
     OR v_outbox.recipient_ciphertext IS NULL OR v_outbox.recipient_ciphertext = ''
     OR v_outbox.payload IS NULL
     OR jsonb_typeof(v_outbox.payload) <> 'object'
     OR NOT (v_outbox.payload ? 'iv') OR NOT (v_outbox.payload ? 'ciphertext')
     OR v_outbox.expires_at IS NULL
     OR v_outbox.allow_opt_out_confirmation IS DISTINCT FROM true
     OR v_outbox.expires_at <= clock_timestamp()
     OR v_outbox.expires_at > p_opted_out_at + interval '24 hours' THEN
    RETURN false;
  END IF;

  SELECT i.id INTO v_locked_id
    FROM public.whatsapp_ai_inbox AS i
    JOIN public.whatsapp_ai_sender_leases AS lease
      ON lease.sender_hash = i.sender_hash AND lease.inbox_id = i.id
   WHERE i.id = p_id
     AND i.sender_hash = p_sender_hash
     AND i.status = 'processing'
     AND i.lease_until > clock_timestamp()
     AND i.sender_lease_token = p_lease_token
     AND lease.lease_token = p_lease_token
     AND lease.lease_until > clock_timestamp()
   FOR UPDATE OF i, lease;
  IF NOT FOUND OR v_locked_id IS NULL THEN
    RETURN false;
  END IF;

  INSERT INTO public.whatsapp_ai_opt_outs(sender_hash, opted_out_at, source)
  VALUES (p_sender_hash, p_opted_out_at, p_source)
  ON CONFLICT (sender_hash) DO NOTHING;
  GET DIAGNOSTICS v_optout_rows = ROW_COUNT;

  IF v_optout_rows = 1 THEN
    INSERT INTO public.whatsapp_ai_consent_events(
      inbox_id, sender_hash, consent_category, action, source,
      consent_text_version, recorded_at
    ) VALUES (
      p_id, p_sender_hash, 'customer_initiated_support', 'opt_out', p_source,
      'service-replies-v1', p_opted_out_at
    );
    INSERT INTO public.whatsapp_ai_outbox(
      inbox_id, dedupe_key, recipient_hash, recipient_ciphertext,
      payload, expires_at, allow_opt_out_confirmation
    )
    VALUES (
      v_outbox.inbox_id, v_outbox.dedupe_key, v_outbox.recipient_hash,
      v_outbox.recipient_ciphertext, v_outbox.payload,
      v_outbox.expires_at, true
    )
    ON CONFLICT (dedupe_key) DO NOTHING;

    IF NOT EXISTS (
      SELECT 1 FROM public.whatsapp_ai_outbox
       WHERE dedupe_key = v_outbox.dedupe_key
         AND inbox_id = p_id
         AND recipient_hash = p_sender_hash
         AND allow_opt_out_confirmation = true
    ) THEN
      RAISE EXCEPTION 'WhatsApp opt-out confirmation outbox write could not be confirmed.';
    END IF;
  END IF;

  UPDATE public.whatsapp_ai_inbox
     SET status = 'processed',
         intent = 'opt_out',
         processed_at = clock_timestamp(),
         lease_until = NULL,
         sender_lease_token = NULL,
         payload = '{}'::jsonb
   WHERE id = p_id AND sender_hash = p_sender_hash
     AND status = 'processing'
     AND sender_lease_token = p_lease_token
     AND lease_until > clock_timestamp();
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'WhatsApp opt-out inbox lease expired before atomic completion.';
  END IF;

  UPDATE public.whatsapp_ai_sender_leases
     SET inbox_id = NULL,
         lease_token = NULL,
         lease_until = clock_timestamp(),
         updated_at = clock_timestamp()
   WHERE sender_hash = p_sender_hash
     AND inbox_id = p_id
     AND lease_token = p_lease_token
     AND lease_until > clock_timestamp();
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'WhatsApp opt-out sender lease expired before atomic completion.';
  END IF;

  RETURN true;
END;
$function$;

-- La reactivación requiere una palabra explícita del propio cliente.
-- Solo concede respuestas de soporte iniciadas por él; no campañas ni mensajes proactivos.
CREATE OR REPLACE FUNCTION public.whatsapp_ai_complete_opt_in_inbox(
  p_id bigint,
  p_sender_hash text,
  p_lease_token uuid,
  p_source text,
  p_consented_at timestamptz,
  p_outbox jsonb
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_locked_id bigint;
  v_rows integer;
  v_optout_rows integer;
  v_outbox public.whatsapp_ai_outbox%ROWTYPE;
BEGIN
  IF p_id IS NULL OR p_sender_hash IS NULL OR p_sender_hash !~ '^[0-9a-f]{64}-- el cuerpo descifrado. La baja permanece hasta obtener consentimiento nuevo
-- mediante un proceso administrativo explícito y auditable.
CREATE OR REPLACE FUNCTION public.whatsapp_ai_complete_suppressed_inbox(
  p_id bigint,
  p_sender_hash text,
  p_lease_token uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_locked_id bigint;
  v_rows integer;
BEGIN
  IF p_id IS NULL OR p_sender_hash IS NULL OR p_sender_hash !~ '^[0-9a-f]{64}$'
     OR p_lease_token IS NULL THEN
    RETURN false;
  END IF;

  SELECT i.id INTO v_locked_id
    FROM public.whatsapp_ai_inbox AS i
    JOIN public.whatsapp_ai_sender_leases AS lease
      ON lease.sender_hash = i.sender_hash AND lease.inbox_id = i.id
   WHERE i.id = p_id
     AND i.sender_hash = p_sender_hash
     AND i.status = 'processing'
     AND i.lease_until > clock_timestamp()
     AND i.sender_lease_token = p_lease_token
     AND lease.lease_token = p_lease_token
     AND lease.lease_until > clock_timestamp()
     AND EXISTS (
       SELECT 1 FROM public.whatsapp_ai_opt_outs AS opted_out
        WHERE opted_out.sender_hash = p_sender_hash
     )
   FOR UPDATE OF i, lease;
  IF NOT FOUND OR v_locked_id IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.whatsapp_ai_inbox
     SET status = 'processed',
         intent = 'opt_out_suppressed',
         processed_at = clock_timestamp(),
         lease_until = NULL,
         sender_lease_token = NULL,
         payload = '{}'::jsonb
   WHERE id = p_id AND sender_hash = p_sender_hash
     AND status = 'processing'
     AND sender_lease_token = p_lease_token
     AND lease_until > clock_timestamp();
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'WhatsApp suppressed inbox lease expired before completion.';
  END IF;

  UPDATE public.whatsapp_ai_sender_leases
     SET inbox_id = NULL,
         lease_token = NULL,
         lease_until = clock_timestamp(),
         updated_at = clock_timestamp()
   WHERE sender_hash = p_sender_hash
     AND inbox_id = p_id
     AND lease_token = p_lease_token
     AND lease_until > clock_timestamp();
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'WhatsApp suppressed sender lease expired before completion.';
  END IF;
  RETURN true;
END;
$function$;

-- Segunda barrera para mensajes que estaban en outbox antes de llegar STOP/BAJA.
-- Si la baja ya existe, se borra el contenido cifrado y se cuarentena esa fila.
CREATE OR REPLACE FUNCTION public.whatsapp_ai_begin_outbox_send(
  p_id bigint,
  p_lease_token uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_rows integer;
BEGIN
  IF p_id IS NULL OR p_lease_token IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.whatsapp_ai_outbox AS o
     SET provider_status = 'sending',
         last_http_status = NULL,
         last_error_code = NULL
   WHERE o.id = p_id
     AND o.status = 'processing'
     AND o.lease_token = p_lease_token
     AND o.lease_until > clock_timestamp()
     AND o.expires_at > clock_timestamp()
     AND o.provider_status IN ('not_sent','failed')
     AND (
       o.allow_opt_out_confirmation = true
       OR NOT EXISTS (
         SELECT 1 FROM public.whatsapp_ai_opt_outs AS opted_out
          WHERE opted_out.sender_hash = o.recipient_hash
       )
     );
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 1 THEN
    RETURN true;
  END IF;

  UPDATE public.whatsapp_ai_outbox AS o
     SET status = 'quarantined',
         provider_status = 'failed',
         last_error_code = 'customer_opted_out',
         payload = '{}'::jsonb,
         recipient_ciphertext = '',
         lease_until = NULL,
         lease_token = NULL
   WHERE o.id = p_id
     AND o.status = 'processing'
     AND o.lease_token = p_lease_token
     AND o.lease_until > clock_timestamp()
     AND o.expires_at > clock_timestamp()
     AND o.allow_opt_out_confirmation IS DISTINCT FROM true
     AND EXISTS (
       SELECT 1 FROM public.whatsapp_ai_opt_outs AS opted_out
        WHERE opted_out.sender_hash = o.recipient_hash
     );
  RETURN false;
END;
$function$;

REVOKE ALL ON FUNCTION public.whatsapp_ai_complete_opt_out_inbox(bigint,text,uuid,text,timestamptz,jsonb),
  public.whatsapp_ai_complete_suppressed_inbox(bigint,text,uuid),
  public.whatsapp_ai_complete_opt_in_inbox(bigint,text,uuid,text,timestamptz,jsonb),
  public.whatsapp_ai_guard_outbox_opt_out()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.whatsapp_ai_complete_opt_out_inbox(bigint,text,uuid,text,timestamptz,jsonb),
  public.whatsapp_ai_complete_suppressed_inbox(bigint,text,uuid),
  public.whatsapp_ai_complete_opt_in_inbox(bigint,text,uuid,text,timestamptz,jsonb)
  TO service_role;
REVOKE ALL ON FUNCTION public.whatsapp_ai_begin_outbox_send(bigint,uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.whatsapp_ai_begin_outbox_send(bigint,uuid)
  TO service_role;

COMMENT ON TABLE public.whatsapp_ai_opt_outs IS
  'Customer opt-outs keyed only by HMAC sender hash. STOP/BAJA blocks bot and manual outbound replies; no cleartext number or automatic re-subscribe.';
COMMENT ON COLUMN public.whatsapp_ai_outbox.allow_opt_out_confirmation IS
  'True only for the single service-window acknowledgement created atomically with a first STOP/BAJA event.';

COMMIT;
)
);

CREATE TABLE IF NOT EXISTS public.whatsapp_ai_consent_events (
  id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  inbox_id bigint NOT NULL UNIQUE,
  sender_hash text NOT NULL CHECK (sender_hash ~ '^[0-9a-f]{64}
ALTER TABLE public.whatsapp_ai_opt_outs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.whatsapp_ai_opt_outs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.whatsapp_ai_opt_outs TO service_role;

ALTER TABLE public.whatsapp_ai_outbox
  ADD COLUMN IF NOT EXISTS allow_opt_out_confirmation boolean NOT NULL DEFAULT false;

-- Defensa adicional: ninguna ruta de creación de outbox puede saltarse la baja,
-- salvo la confirmación única creada por la RPC fenced de STOP/BAJA.
CREATE OR REPLACE FUNCTION public.whatsapp_ai_guard_outbox_opt_out()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
BEGIN
  IF NEW.allow_opt_out_confirmation IS DISTINCT FROM true
     AND EXISTS (
       SELECT 1
         FROM public.whatsapp_ai_opt_outs AS opted_out
        WHERE opted_out.sender_hash = NEW.recipient_hash
     ) THEN
    RAISE EXCEPTION 'WhatsApp customer has opted out; outbound message rejected.';
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.whatsapp_ai_guard_outbox_opt_out()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS whatsapp_ai_outbox_opt_out_guard ON public.whatsapp_ai_outbox;
CREATE TRIGGER whatsapp_ai_outbox_opt_out_guard
  BEFORE INSERT OR UPDATE OF recipient_hash, allow_opt_out_confirmation
  ON public.whatsapp_ai_outbox
  FOR EACH ROW
  EXECUTE FUNCTION public.whatsapp_ai_guard_outbox_opt_out();

-- Completa el evento STOP/BAJA bajo el mismo lease fenced que protege inbox/outbox.
-- El primer evento crea una confirmación; las repeticiones nunca generan otra.
CREATE OR REPLACE FUNCTION public.whatsapp_ai_complete_opt_out_inbox(
  p_id bigint,
  p_sender_hash text,
  p_lease_token uuid,
  p_source text,
  p_opted_out_at timestamptz,
  p_outbox jsonb
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_locked_id bigint;
  v_rows integer;
  v_optout_rows integer;
  v_conversation_expiry timestamptz;
  v_outbox public.whatsapp_ai_outbox%ROWTYPE;
BEGIN
  IF p_id IS NULL OR p_sender_hash IS NULL OR p_sender_hash !~ '^[0-9a-f]{64}$'
     OR p_lease_token IS NULL
     OR p_source NOT IN ('stop','baja','unsubscribe')
     OR p_opted_out_at IS NULL
     OR p_opted_out_at > clock_timestamp() + interval '5 minutes'
     OR p_outbox IS NULL OR jsonb_typeof(p_outbox) <> 'object' THEN
    RETURN false;
  END IF;

  v_outbox := jsonb_populate_record(NULL::public.whatsapp_ai_outbox, p_outbox);
  IF v_outbox.inbox_id IS DISTINCT FROM p_id
     OR v_outbox.dedupe_key IS NULL OR v_outbox.dedupe_key = ''
     OR v_outbox.recipient_hash IS DISTINCT FROM p_sender_hash
     OR v_outbox.recipient_ciphertext IS NULL OR v_outbox.recipient_ciphertext = ''
     OR v_outbox.payload IS NULL
     OR jsonb_typeof(v_outbox.payload) <> 'object'
     OR NOT (v_outbox.payload ? 'iv') OR NOT (v_outbox.payload ? 'ciphertext')
     OR v_outbox.expires_at IS NULL
     OR v_outbox.allow_opt_out_confirmation IS DISTINCT FROM true
     OR v_outbox.expires_at <= clock_timestamp()
     OR v_outbox.expires_at > p_opted_out_at + interval '24 hours' THEN
    RETURN false;
  END IF;

  SELECT i.id INTO v_locked_id
    FROM public.whatsapp_ai_inbox AS i
    JOIN public.whatsapp_ai_sender_leases AS lease
      ON lease.sender_hash = i.sender_hash AND lease.inbox_id = i.id
   WHERE i.id = p_id
     AND i.sender_hash = p_sender_hash
     AND i.status = 'processing'
     AND i.lease_until > clock_timestamp()
     AND i.sender_lease_token = p_lease_token
     AND lease.lease_token = p_lease_token
     AND lease.lease_until > clock_timestamp()
   FOR UPDATE OF i, lease;
  IF NOT FOUND OR v_locked_id IS NULL THEN
    RETURN false;
  END IF;

  INSERT INTO public.whatsapp_ai_opt_outs(sender_hash, opted_out_at, source)
  VALUES (p_sender_hash, p_opted_out_at, p_source)
  ON CONFLICT (sender_hash) DO NOTHING;
  GET DIAGNOSTICS v_optout_rows = ROW_COUNT;

  IF v_optout_rows = 1 THEN
    INSERT INTO public.whatsapp_ai_outbox(
      inbox_id, dedupe_key, recipient_hash, recipient_ciphertext,
      payload, expires_at, allow_opt_out_confirmation
    )
    VALUES (
      v_outbox.inbox_id, v_outbox.dedupe_key, v_outbox.recipient_hash,
      v_outbox.recipient_ciphertext, v_outbox.payload,
      v_outbox.expires_at, true
    )
    ON CONFLICT (dedupe_key) DO NOTHING;

    IF NOT EXISTS (
      SELECT 1 FROM public.whatsapp_ai_outbox
       WHERE dedupe_key = v_outbox.dedupe_key
         AND inbox_id = p_id
         AND recipient_hash = p_sender_hash
         AND allow_opt_out_confirmation = true
    ) THEN
      RAISE EXCEPTION 'WhatsApp opt-out confirmation outbox write could not be confirmed.';
    END IF;
  END IF;

  UPDATE public.whatsapp_ai_inbox
     SET status = 'processed',
         intent = 'opt_out',
         processed_at = clock_timestamp(),
         lease_until = NULL,
         sender_lease_token = NULL,
         payload = '{}'::jsonb
   WHERE id = p_id AND sender_hash = p_sender_hash
     AND status = 'processing'
     AND sender_lease_token = p_lease_token
     AND lease_until > clock_timestamp();
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'WhatsApp opt-out inbox lease expired before atomic completion.';
  END IF;

  UPDATE public.whatsapp_ai_sender_leases
     SET inbox_id = NULL,
         lease_token = NULL,
         lease_until = clock_timestamp(),
         updated_at = clock_timestamp()
   WHERE sender_hash = p_sender_hash
     AND inbox_id = p_id
     AND lease_token = p_lease_token
     AND lease_until > clock_timestamp();
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'WhatsApp opt-out sender lease expired before atomic completion.';
  END IF;

  RETURN true;
END;
$function$;

-- Los mensajes posteriores a STOP/BAJA se consumen sin responder y sin conservar
-- el cuerpo descifrado. La baja permanece hasta obtener consentimiento nuevo
-- mediante un proceso administrativo explícito y auditable.
CREATE OR REPLACE FUNCTION public.whatsapp_ai_complete_suppressed_inbox(
  p_id bigint,
  p_sender_hash text,
  p_lease_token uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_locked_id bigint;
  v_rows integer;
BEGIN
  IF p_id IS NULL OR p_sender_hash IS NULL OR p_sender_hash !~ '^[0-9a-f]{64}$'
     OR p_lease_token IS NULL THEN
    RETURN false;
  END IF;

  SELECT i.id INTO v_locked_id
    FROM public.whatsapp_ai_inbox AS i
    JOIN public.whatsapp_ai_sender_leases AS lease
      ON lease.sender_hash = i.sender_hash AND lease.inbox_id = i.id
   WHERE i.id = p_id
     AND i.sender_hash = p_sender_hash
     AND i.status = 'processing'
     AND i.lease_until > clock_timestamp()
     AND i.sender_lease_token = p_lease_token
     AND lease.lease_token = p_lease_token
     AND lease.lease_until > clock_timestamp()
     AND EXISTS (
       SELECT 1 FROM public.whatsapp_ai_opt_outs AS opted_out
        WHERE opted_out.sender_hash = p_sender_hash
     )
   FOR UPDATE OF i, lease;
  IF NOT FOUND OR v_locked_id IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.whatsapp_ai_inbox
     SET status = 'processed',
         intent = 'opt_out_suppressed',
         processed_at = clock_timestamp(),
         lease_until = NULL,
         sender_lease_token = NULL,
         payload = '{}'::jsonb
   WHERE id = p_id AND sender_hash = p_sender_hash
     AND status = 'processing'
     AND sender_lease_token = p_lease_token
     AND lease_until > clock_timestamp();
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'WhatsApp suppressed inbox lease expired before completion.';
  END IF;

  UPDATE public.whatsapp_ai_sender_leases
     SET inbox_id = NULL,
         lease_token = NULL,
         lease_until = clock_timestamp(),
         updated_at = clock_timestamp()
   WHERE sender_hash = p_sender_hash
     AND inbox_id = p_id
     AND lease_token = p_lease_token
     AND lease_until > clock_timestamp();
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'WhatsApp suppressed sender lease expired before completion.';
  END IF;
  RETURN true;
END;
$function$;

-- Segunda barrera para mensajes que estaban en outbox antes de llegar STOP/BAJA.
-- Si la baja ya existe, se borra el contenido cifrado y se cuarentena esa fila.
CREATE OR REPLACE FUNCTION public.whatsapp_ai_begin_outbox_send(
  p_id bigint,
  p_lease_token uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_rows integer;
BEGIN
  IF p_id IS NULL OR p_lease_token IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.whatsapp_ai_outbox AS o
     SET provider_status = 'sending',
         last_http_status = NULL,
         last_error_code = NULL
   WHERE o.id = p_id
     AND o.status = 'processing'
     AND o.lease_token = p_lease_token
     AND o.lease_until > clock_timestamp()
     AND o.expires_at > clock_timestamp()
     AND o.provider_status IN ('not_sent','failed')
     AND (
       o.allow_opt_out_confirmation = true
       OR NOT EXISTS (
         SELECT 1 FROM public.whatsapp_ai_opt_outs AS opted_out
          WHERE opted_out.sender_hash = o.recipient_hash
       )
     );
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 1 THEN
    RETURN true;
  END IF;

  UPDATE public.whatsapp_ai_outbox AS o
     SET status = 'quarantined',
         provider_status = 'failed',
         last_error_code = 'customer_opted_out',
         payload = '{}'::jsonb,
         recipient_ciphertext = '',
         lease_until = NULL,
         lease_token = NULL
   WHERE o.id = p_id
     AND o.status = 'processing'
     AND o.lease_token = p_lease_token
     AND o.lease_until > clock_timestamp()
     AND o.expires_at > clock_timestamp()
     AND o.allow_opt_out_confirmation IS DISTINCT FROM true
     AND EXISTS (
       SELECT 1 FROM public.whatsapp_ai_opt_outs AS opted_out
        WHERE opted_out.sender_hash = o.recipient_hash
     );
  RETURN false;
END;
$function$;

REVOKE ALL ON FUNCTION public.whatsapp_ai_complete_opt_out_inbox(bigint,text,uuid,text,timestamptz,jsonb),
  public.whatsapp_ai_complete_suppressed_inbox(bigint,text,uuid),
  public.whatsapp_ai_guard_outbox_opt_out()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.whatsapp_ai_complete_opt_out_inbox(bigint,text,uuid,text,timestamptz,jsonb),
  public.whatsapp_ai_complete_suppressed_inbox(bigint,text,uuid)
  TO service_role;
REVOKE ALL ON FUNCTION public.whatsapp_ai_begin_outbox_send(bigint,uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.whatsapp_ai_begin_outbox_send(bigint,uuid)
  TO service_role;

COMMENT ON TABLE public.whatsapp_ai_opt_outs IS
  'Customer opt-outs keyed only by HMAC sender hash. STOP/BAJA blocks bot and manual outbound replies; no cleartext number or automatic re-subscribe.';
COMMENT ON COLUMN public.whatsapp_ai_outbox.allow_opt_out_confirmation IS
  'True only for the single service-window acknowledgement created atomically with a first STOP/BAJA event.';

COMMIT;
),
  consent_category text NOT NULL CHECK (consent_category = 'customer_initiated_support'),
  action text NOT NULL CHECK (action IN ('opt_in','opt_out')),
  source text NOT NULL CHECK (source IN ('stop','baja','unsubscribe','customer_keyword_start')),
  consent_text_version text NOT NULL CHECK (consent_text_version = 'service-replies-v1'),
  recorded_at timestamptz NOT NULL
);

ALTER TABLE public.whatsapp_ai_opt_outs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.whatsapp_ai_opt_outs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.whatsapp_ai_opt_outs TO service_role;

ALTER TABLE public.whatsapp_ai_outbox
  ADD COLUMN IF NOT EXISTS allow_opt_out_confirmation boolean NOT NULL DEFAULT false;

-- Defensa adicional: ninguna ruta de creación de outbox puede saltarse la baja,
-- salvo la confirmación única creada por la RPC fenced de STOP/BAJA.
CREATE OR REPLACE FUNCTION public.whatsapp_ai_guard_outbox_opt_out()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
BEGIN
  IF NEW.allow_opt_out_confirmation IS DISTINCT FROM true
     AND EXISTS (
       SELECT 1
         FROM public.whatsapp_ai_opt_outs AS opted_out
        WHERE opted_out.sender_hash = NEW.recipient_hash
     ) THEN
    RAISE EXCEPTION 'WhatsApp customer has opted out; outbound message rejected.';
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.whatsapp_ai_guard_outbox_opt_out()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS whatsapp_ai_outbox_opt_out_guard ON public.whatsapp_ai_outbox;
CREATE TRIGGER whatsapp_ai_outbox_opt_out_guard
  BEFORE INSERT OR UPDATE OF recipient_hash, allow_opt_out_confirmation
  ON public.whatsapp_ai_outbox
  FOR EACH ROW
  EXECUTE FUNCTION public.whatsapp_ai_guard_outbox_opt_out();

-- Completa el evento STOP/BAJA bajo el mismo lease fenced que protege inbox/outbox.
-- El primer evento crea una confirmación; las repeticiones nunca generan otra.
CREATE OR REPLACE FUNCTION public.whatsapp_ai_complete_opt_out_inbox(
  p_id bigint,
  p_sender_hash text,
  p_lease_token uuid,
  p_source text,
  p_opted_out_at timestamptz,
  p_outbox jsonb
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_locked_id bigint;
  v_rows integer;
  v_optout_rows integer;
  v_conversation_expiry timestamptz;
  v_outbox public.whatsapp_ai_outbox%ROWTYPE;
BEGIN
  IF p_id IS NULL OR p_sender_hash IS NULL OR p_sender_hash !~ '^[0-9a-f]{64}$'
     OR p_lease_token IS NULL
     OR p_source NOT IN ('stop','baja','unsubscribe')
     OR p_opted_out_at IS NULL
     OR p_opted_out_at > clock_timestamp() + interval '5 minutes'
     OR p_outbox IS NULL OR jsonb_typeof(p_outbox) <> 'object' THEN
    RETURN false;
  END IF;

  v_outbox := jsonb_populate_record(NULL::public.whatsapp_ai_outbox, p_outbox);
  IF v_outbox.inbox_id IS DISTINCT FROM p_id
     OR v_outbox.dedupe_key IS NULL OR v_outbox.dedupe_key = ''
     OR v_outbox.recipient_hash IS DISTINCT FROM p_sender_hash
     OR v_outbox.recipient_ciphertext IS NULL OR v_outbox.recipient_ciphertext = ''
     OR v_outbox.payload IS NULL
     OR jsonb_typeof(v_outbox.payload) <> 'object'
     OR NOT (v_outbox.payload ? 'iv') OR NOT (v_outbox.payload ? 'ciphertext')
     OR v_outbox.expires_at IS NULL
     OR v_outbox.allow_opt_out_confirmation IS DISTINCT FROM true
     OR v_outbox.expires_at <= clock_timestamp()
     OR v_outbox.expires_at > p_opted_out_at + interval '24 hours' THEN
    RETURN false;
  END IF;

  SELECT i.id INTO v_locked_id
    FROM public.whatsapp_ai_inbox AS i
    JOIN public.whatsapp_ai_sender_leases AS lease
      ON lease.sender_hash = i.sender_hash AND lease.inbox_id = i.id
   WHERE i.id = p_id
     AND i.sender_hash = p_sender_hash
     AND i.status = 'processing'
     AND i.lease_until > clock_timestamp()
     AND i.sender_lease_token = p_lease_token
     AND lease.lease_token = p_lease_token
     AND lease.lease_until > clock_timestamp()
   FOR UPDATE OF i, lease;
  IF NOT FOUND OR v_locked_id IS NULL THEN
    RETURN false;
  END IF;

  INSERT INTO public.whatsapp_ai_opt_outs(sender_hash, opted_out_at, source)
  VALUES (p_sender_hash, p_opted_out_at, p_source)
  ON CONFLICT (sender_hash) DO NOTHING;
  GET DIAGNOSTICS v_optout_rows = ROW_COUNT;

  IF v_optout_rows = 1 THEN
    INSERT INTO public.whatsapp_ai_outbox(
      inbox_id, dedupe_key, recipient_hash, recipient_ciphertext,
      payload, expires_at, allow_opt_out_confirmation
    )
    VALUES (
      v_outbox.inbox_id, v_outbox.dedupe_key, v_outbox.recipient_hash,
      v_outbox.recipient_ciphertext, v_outbox.payload,
      v_outbox.expires_at, true
    )
    ON CONFLICT (dedupe_key) DO NOTHING;

    IF NOT EXISTS (
      SELECT 1 FROM public.whatsapp_ai_outbox
       WHERE dedupe_key = v_outbox.dedupe_key
         AND inbox_id = p_id
         AND recipient_hash = p_sender_hash
         AND allow_opt_out_confirmation = true
    ) THEN
      RAISE EXCEPTION 'WhatsApp opt-out confirmation outbox write could not be confirmed.';
    END IF;
  END IF;

  UPDATE public.whatsapp_ai_inbox
     SET status = 'processed',
         intent = 'opt_out',
         processed_at = clock_timestamp(),
         lease_until = NULL,
         sender_lease_token = NULL,
         payload = '{}'::jsonb
   WHERE id = p_id AND sender_hash = p_sender_hash
     AND status = 'processing'
     AND sender_lease_token = p_lease_token
     AND lease_until > clock_timestamp();
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'WhatsApp opt-out inbox lease expired before atomic completion.';
  END IF;

  UPDATE public.whatsapp_ai_sender_leases
     SET inbox_id = NULL,
         lease_token = NULL,
         lease_until = clock_timestamp(),
         updated_at = clock_timestamp()
   WHERE sender_hash = p_sender_hash
     AND inbox_id = p_id
     AND lease_token = p_lease_token
     AND lease_until > clock_timestamp();
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'WhatsApp opt-out sender lease expired before atomic completion.';
  END IF;

  RETURN true;
END;
$function$;

-- Los mensajes posteriores a STOP/BAJA se consumen sin responder y sin conservar
-- el cuerpo descifrado. La baja permanece hasta obtener consentimiento nuevo
-- mediante un proceso administrativo explícito y auditable.
CREATE OR REPLACE FUNCTION public.whatsapp_ai_complete_suppressed_inbox(
  p_id bigint,
  p_sender_hash text,
  p_lease_token uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_locked_id bigint;
  v_rows integer;
BEGIN
  IF p_id IS NULL OR p_sender_hash IS NULL OR p_sender_hash !~ '^[0-9a-f]{64}$'
     OR p_lease_token IS NULL THEN
    RETURN false;
  END IF;

  SELECT i.id INTO v_locked_id
    FROM public.whatsapp_ai_inbox AS i
    JOIN public.whatsapp_ai_sender_leases AS lease
      ON lease.sender_hash = i.sender_hash AND lease.inbox_id = i.id
   WHERE i.id = p_id
     AND i.sender_hash = p_sender_hash
     AND i.status = 'processing'
     AND i.lease_until > clock_timestamp()
     AND i.sender_lease_token = p_lease_token
     AND lease.lease_token = p_lease_token
     AND lease.lease_until > clock_timestamp()
     AND EXISTS (
       SELECT 1 FROM public.whatsapp_ai_opt_outs AS opted_out
        WHERE opted_out.sender_hash = p_sender_hash
     )
   FOR UPDATE OF i, lease;
  IF NOT FOUND OR v_locked_id IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.whatsapp_ai_inbox
     SET status = 'processed',
         intent = 'opt_out_suppressed',
         processed_at = clock_timestamp(),
         lease_until = NULL,
         sender_lease_token = NULL,
         payload = '{}'::jsonb
   WHERE id = p_id AND sender_hash = p_sender_hash
     AND status = 'processing'
     AND sender_lease_token = p_lease_token
     AND lease_until > clock_timestamp();
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'WhatsApp suppressed inbox lease expired before completion.';
  END IF;

  UPDATE public.whatsapp_ai_sender_leases
     SET inbox_id = NULL,
         lease_token = NULL,
         lease_until = clock_timestamp(),
         updated_at = clock_timestamp()
   WHERE sender_hash = p_sender_hash
     AND inbox_id = p_id
     AND lease_token = p_lease_token
     AND lease_until > clock_timestamp();
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'WhatsApp suppressed sender lease expired before completion.';
  END IF;
  RETURN true;
END;
$function$;

-- Segunda barrera para mensajes que estaban en outbox antes de llegar STOP/BAJA.
-- Si la baja ya existe, se borra el contenido cifrado y se cuarentena esa fila.
CREATE OR REPLACE FUNCTION public.whatsapp_ai_begin_outbox_send(
  p_id bigint,
  p_lease_token uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_rows integer;
BEGIN
  IF p_id IS NULL OR p_lease_token IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.whatsapp_ai_outbox AS o
     SET provider_status = 'sending',
         last_http_status = NULL,
         last_error_code = NULL
   WHERE o.id = p_id
     AND o.status = 'processing'
     AND o.lease_token = p_lease_token
     AND o.lease_until > clock_timestamp()
     AND o.expires_at > clock_timestamp()
     AND o.provider_status IN ('not_sent','failed')
     AND (
       o.allow_opt_out_confirmation = true
       OR NOT EXISTS (
         SELECT 1 FROM public.whatsapp_ai_opt_outs AS opted_out
          WHERE opted_out.sender_hash = o.recipient_hash
       )
     );
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 1 THEN
    RETURN true;
  END IF;

  UPDATE public.whatsapp_ai_outbox AS o
     SET status = 'quarantined',
         provider_status = 'failed',
         last_error_code = 'customer_opted_out',
         payload = '{}'::jsonb,
         recipient_ciphertext = '',
         lease_until = NULL,
         lease_token = NULL
   WHERE o.id = p_id
     AND o.status = 'processing'
     AND o.lease_token = p_lease_token
     AND o.lease_until > clock_timestamp()
     AND o.expires_at > clock_timestamp()
     AND o.allow_opt_out_confirmation IS DISTINCT FROM true
     AND EXISTS (
       SELECT 1 FROM public.whatsapp_ai_opt_outs AS opted_out
        WHERE opted_out.sender_hash = o.recipient_hash
     );
  RETURN false;
END;
$function$;

REVOKE ALL ON FUNCTION public.whatsapp_ai_complete_opt_out_inbox(bigint,text,uuid,text,timestamptz,jsonb),
  public.whatsapp_ai_complete_suppressed_inbox(bigint,text,uuid),
  public.whatsapp_ai_guard_outbox_opt_out()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.whatsapp_ai_complete_opt_out_inbox(bigint,text,uuid,text,timestamptz,jsonb),
  public.whatsapp_ai_complete_suppressed_inbox(bigint,text,uuid)
  TO service_role;
REVOKE ALL ON FUNCTION public.whatsapp_ai_begin_outbox_send(bigint,uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.whatsapp_ai_begin_outbox_send(bigint,uuid)
  TO service_role;

COMMENT ON TABLE public.whatsapp_ai_opt_outs IS
  'Customer opt-outs keyed only by HMAC sender hash. STOP/BAJA blocks bot and manual outbound replies; no cleartext number or automatic re-subscribe.';
COMMENT ON COLUMN public.whatsapp_ai_outbox.allow_opt_out_confirmation IS
  'True only for the single service-window acknowledgement created atomically with a first STOP/BAJA event.';

COMMIT;

     OR p_lease_token IS NULL
     OR p_source IS DISTINCT FROM 'customer_keyword_start'
     OR p_consented_at IS NULL
     OR p_consented_at > clock_timestamp() + interval '5 minutes'
     OR p_outbox IS NULL OR jsonb_typeof(p_outbox) <> 'object' THEN
    RETURN false;
  END IF;

  v_outbox := jsonb_populate_record(NULL::public.whatsapp_ai_outbox, p_outbox);
  IF v_outbox.inbox_id IS DISTINCT FROM p_id
     OR v_outbox.dedupe_key IS NULL OR v_outbox.dedupe_key = ''
     OR v_outbox.recipient_hash IS DISTINCT FROM p_sender_hash
     OR v_outbox.recipient_ciphertext IS NULL OR v_outbox.recipient_ciphertext = ''
     OR v_outbox.payload IS NULL OR jsonb_typeof(v_outbox.payload) <> 'object'
     OR NOT (v_outbox.payload ? 'iv') OR NOT (v_outbox.payload ? 'ciphertext')
     OR v_outbox.expires_at IS NULL
     OR v_outbox.allow_opt_out_confirmation IS DISTINCT FROM false
     OR v_outbox.expires_at <= clock_timestamp()
     OR v_outbox.expires_at > p_consented_at + interval '24 hours' THEN
    RETURN false;
  END IF;

  SELECT i.id INTO v_locked_id
    FROM public.whatsapp_ai_inbox AS i
    JOIN public.whatsapp_ai_sender_leases AS lease
      ON lease.sender_hash = i.sender_hash AND lease.inbox_id = i.id
   WHERE i.id = p_id
     AND i.sender_hash = p_sender_hash
     AND i.status = 'processing'
     AND i.lease_until > clock_timestamp()
     AND i.sender_lease_token = p_lease_token
     AND lease.lease_token = p_lease_token
     AND lease.lease_until > clock_timestamp()
   FOR UPDATE OF i, lease;
  IF NOT FOUND OR v_locked_id IS NULL THEN
    RETURN false;
  END IF;

  DELETE FROM public.whatsapp_ai_opt_outs
   WHERE sender_hash = p_sender_hash;
  GET DIAGNOSTICS v_optout_rows = ROW_COUNT;
  IF v_optout_rows <> 1 THEN
    RETURN false;
  END IF;

  INSERT INTO public.whatsapp_ai_consent_events(
    inbox_id, sender_hash, consent_category, action, source,
    consent_text_version, recorded_at
  ) VALUES (
    p_id, p_sender_hash, 'customer_initiated_support', 'opt_in',
    'customer_keyword_start', 'service-replies-v1', p_consented_at
  );

  INSERT INTO public.whatsapp_ai_outbox(
    inbox_id, dedupe_key, recipient_hash, recipient_ciphertext,
    payload, expires_at, allow_opt_out_confirmation
  ) VALUES (
    v_outbox.inbox_id, v_outbox.dedupe_key, v_outbox.recipient_hash,
    v_outbox.recipient_ciphertext, v_outbox.payload, v_outbox.expires_at, false
  ) ON CONFLICT (dedupe_key) DO NOTHING;

  IF NOT EXISTS (
    SELECT 1 FROM public.whatsapp_ai_outbox
     WHERE dedupe_key = v_outbox.dedupe_key
       AND inbox_id = p_id
       AND recipient_hash = p_sender_hash
       AND allow_opt_out_confirmation = false
  ) THEN
    RAISE EXCEPTION 'WhatsApp customer opt-in confirmation outbox write could not be confirmed.';
  END IF;

  UPDATE public.whatsapp_ai_inbox
     SET status = 'processed',
         intent = 'opt_in',
         processed_at = clock_timestamp(),
         lease_until = NULL,
         sender_lease_token = NULL,
         payload = '{}'::jsonb
   WHERE id = p_id AND sender_hash = p_sender_hash
     AND status = 'processing'
     AND sender_lease_token = p_lease_token
     AND lease_until > clock_timestamp();
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'WhatsApp opt-in inbox lease expired before atomic completion.';
  END IF;

  UPDATE public.whatsapp_ai_sender_leases
     SET inbox_id = NULL,
         lease_token = NULL,
         lease_until = clock_timestamp(),
         updated_at = clock_timestamp()
   WHERE sender_hash = p_sender_hash
     AND inbox_id = p_id
     AND lease_token = p_lease_token
     AND lease_until > clock_timestamp();
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'WhatsApp opt-in sender lease expired before atomic completion.';
  END IF;
  RETURN true;
END;
$function$;

-- Los mensajes posteriores a STOP/BAJA se consumen sin responder y sin conservar
-- el cuerpo descifrado. La baja permanece hasta obtener consentimiento nuevo
-- mediante un proceso administrativo explícito y auditable.
CREATE OR REPLACE FUNCTION public.whatsapp_ai_complete_suppressed_inbox(
  p_id bigint,
  p_sender_hash text,
  p_lease_token uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_locked_id bigint;
  v_rows integer;
BEGIN
  IF p_id IS NULL OR p_sender_hash IS NULL OR p_sender_hash !~ '^[0-9a-f]{64}$'
     OR p_lease_token IS NULL THEN
    RETURN false;
  END IF;

  SELECT i.id INTO v_locked_id
    FROM public.whatsapp_ai_inbox AS i
    JOIN public.whatsapp_ai_sender_leases AS lease
      ON lease.sender_hash = i.sender_hash AND lease.inbox_id = i.id
   WHERE i.id = p_id
     AND i.sender_hash = p_sender_hash
     AND i.status = 'processing'
     AND i.lease_until > clock_timestamp()
     AND i.sender_lease_token = p_lease_token
     AND lease.lease_token = p_lease_token
     AND lease.lease_until > clock_timestamp()
     AND EXISTS (
       SELECT 1 FROM public.whatsapp_ai_opt_outs AS opted_out
        WHERE opted_out.sender_hash = p_sender_hash
     )
   FOR UPDATE OF i, lease;
  IF NOT FOUND OR v_locked_id IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.whatsapp_ai_inbox
     SET status = 'processed',
         intent = 'opt_out_suppressed',
         processed_at = clock_timestamp(),
         lease_until = NULL,
         sender_lease_token = NULL,
         payload = '{}'::jsonb
   WHERE id = p_id AND sender_hash = p_sender_hash
     AND status = 'processing'
     AND sender_lease_token = p_lease_token
     AND lease_until > clock_timestamp();
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'WhatsApp suppressed inbox lease expired before completion.';
  END IF;

  UPDATE public.whatsapp_ai_sender_leases
     SET inbox_id = NULL,
         lease_token = NULL,
         lease_until = clock_timestamp(),
         updated_at = clock_timestamp()
   WHERE sender_hash = p_sender_hash
     AND inbox_id = p_id
     AND lease_token = p_lease_token
     AND lease_until > clock_timestamp();
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'WhatsApp suppressed sender lease expired before completion.';
  END IF;
  RETURN true;
END;
$function$;

-- Segunda barrera para mensajes que estaban en outbox antes de llegar STOP/BAJA.
-- Si la baja ya existe, se borra el contenido cifrado y se cuarentena esa fila.
CREATE OR REPLACE FUNCTION public.whatsapp_ai_begin_outbox_send(
  p_id bigint,
  p_lease_token uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_rows integer;
BEGIN
  IF p_id IS NULL OR p_lease_token IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.whatsapp_ai_outbox AS o
     SET provider_status = 'sending',
         last_http_status = NULL,
         last_error_code = NULL
   WHERE o.id = p_id
     AND o.status = 'processing'
     AND o.lease_token = p_lease_token
     AND o.lease_until > clock_timestamp()
     AND o.expires_at > clock_timestamp()
     AND o.provider_status IN ('not_sent','failed')
     AND (
       o.allow_opt_out_confirmation = true
       OR NOT EXISTS (
         SELECT 1 FROM public.whatsapp_ai_opt_outs AS opted_out
          WHERE opted_out.sender_hash = o.recipient_hash
       )
     );
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 1 THEN
    RETURN true;
  END IF;

  UPDATE public.whatsapp_ai_outbox AS o
     SET status = 'quarantined',
         provider_status = 'failed',
         last_error_code = 'customer_opted_out',
         payload = '{}'::jsonb,
         recipient_ciphertext = '',
         lease_until = NULL,
         lease_token = NULL
   WHERE o.id = p_id
     AND o.status = 'processing'
     AND o.lease_token = p_lease_token
     AND o.lease_until > clock_timestamp()
     AND o.expires_at > clock_timestamp()
     AND o.allow_opt_out_confirmation IS DISTINCT FROM true
     AND EXISTS (
       SELECT 1 FROM public.whatsapp_ai_opt_outs AS opted_out
        WHERE opted_out.sender_hash = o.recipient_hash
     );
  RETURN false;
END;
$function$;

REVOKE ALL ON FUNCTION public.whatsapp_ai_complete_opt_out_inbox(bigint,text,uuid,text,timestamptz,jsonb),
  public.whatsapp_ai_complete_suppressed_inbox(bigint,text,uuid),
  public.whatsapp_ai_guard_outbox_opt_out()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.whatsapp_ai_complete_opt_out_inbox(bigint,text,uuid,text,timestamptz,jsonb),
  public.whatsapp_ai_complete_suppressed_inbox(bigint,text,uuid)
  TO service_role;
REVOKE ALL ON FUNCTION public.whatsapp_ai_begin_outbox_send(bigint,uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.whatsapp_ai_begin_outbox_send(bigint,uuid)
  TO service_role;

COMMENT ON TABLE public.whatsapp_ai_opt_outs IS
  'Customer opt-outs keyed only by HMAC sender hash. STOP/BAJA blocks bot and manual outbound replies; no cleartext number or automatic re-subscribe.';
COMMENT ON COLUMN public.whatsapp_ai_outbox.allow_opt_out_confirmation IS
  'True only for the single service-window acknowledgement created atomically with a first STOP/BAJA event.';

COMMIT;
)
);

CREATE TABLE IF NOT EXISTS public.whatsapp_ai_consent_events (
  id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  inbox_id bigint NOT NULL UNIQUE,
  sender_hash text NOT NULL CHECK (sender_hash ~ '^[0-9a-f]{64}
ALTER TABLE public.whatsapp_ai_opt_outs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.whatsapp_ai_opt_outs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.whatsapp_ai_opt_outs TO service_role;

ALTER TABLE public.whatsapp_ai_outbox
  ADD COLUMN IF NOT EXISTS allow_opt_out_confirmation boolean NOT NULL DEFAULT false;

-- Defensa adicional: ninguna ruta de creación de outbox puede saltarse la baja,
-- salvo la confirmación única creada por la RPC fenced de STOP/BAJA.
CREATE OR REPLACE FUNCTION public.whatsapp_ai_guard_outbox_opt_out()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
BEGIN
  IF NEW.allow_opt_out_confirmation IS DISTINCT FROM true
     AND EXISTS (
       SELECT 1
         FROM public.whatsapp_ai_opt_outs AS opted_out
        WHERE opted_out.sender_hash = NEW.recipient_hash
     ) THEN
    RAISE EXCEPTION 'WhatsApp customer has opted out; outbound message rejected.';
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.whatsapp_ai_guard_outbox_opt_out()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS whatsapp_ai_outbox_opt_out_guard ON public.whatsapp_ai_outbox;
CREATE TRIGGER whatsapp_ai_outbox_opt_out_guard
  BEFORE INSERT OR UPDATE OF recipient_hash, allow_opt_out_confirmation
  ON public.whatsapp_ai_outbox
  FOR EACH ROW
  EXECUTE FUNCTION public.whatsapp_ai_guard_outbox_opt_out();

-- Completa el evento STOP/BAJA bajo el mismo lease fenced que protege inbox/outbox.
-- El primer evento crea una confirmación; las repeticiones nunca generan otra.
CREATE OR REPLACE FUNCTION public.whatsapp_ai_complete_opt_out_inbox(
  p_id bigint,
  p_sender_hash text,
  p_lease_token uuid,
  p_source text,
  p_opted_out_at timestamptz,
  p_outbox jsonb
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_locked_id bigint;
  v_rows integer;
  v_optout_rows integer;
  v_conversation_expiry timestamptz;
  v_outbox public.whatsapp_ai_outbox%ROWTYPE;
BEGIN
  IF p_id IS NULL OR p_sender_hash IS NULL OR p_sender_hash !~ '^[0-9a-f]{64}$'
     OR p_lease_token IS NULL
     OR p_source NOT IN ('stop','baja','unsubscribe')
     OR p_opted_out_at IS NULL
     OR p_opted_out_at > clock_timestamp() + interval '5 minutes'
     OR p_outbox IS NULL OR jsonb_typeof(p_outbox) <> 'object' THEN
    RETURN false;
  END IF;

  v_outbox := jsonb_populate_record(NULL::public.whatsapp_ai_outbox, p_outbox);
  IF v_outbox.inbox_id IS DISTINCT FROM p_id
     OR v_outbox.dedupe_key IS NULL OR v_outbox.dedupe_key = ''
     OR v_outbox.recipient_hash IS DISTINCT FROM p_sender_hash
     OR v_outbox.recipient_ciphertext IS NULL OR v_outbox.recipient_ciphertext = ''
     OR v_outbox.payload IS NULL
     OR jsonb_typeof(v_outbox.payload) <> 'object'
     OR NOT (v_outbox.payload ? 'iv') OR NOT (v_outbox.payload ? 'ciphertext')
     OR v_outbox.expires_at IS NULL
     OR v_outbox.allow_opt_out_confirmation IS DISTINCT FROM true
     OR v_outbox.expires_at <= clock_timestamp()
     OR v_outbox.expires_at > p_opted_out_at + interval '24 hours' THEN
    RETURN false;
  END IF;

  SELECT i.id INTO v_locked_id
    FROM public.whatsapp_ai_inbox AS i
    JOIN public.whatsapp_ai_sender_leases AS lease
      ON lease.sender_hash = i.sender_hash AND lease.inbox_id = i.id
   WHERE i.id = p_id
     AND i.sender_hash = p_sender_hash
     AND i.status = 'processing'
     AND i.lease_until > clock_timestamp()
     AND i.sender_lease_token = p_lease_token
     AND lease.lease_token = p_lease_token
     AND lease.lease_until > clock_timestamp()
   FOR UPDATE OF i, lease;
  IF NOT FOUND OR v_locked_id IS NULL THEN
    RETURN false;
  END IF;

  INSERT INTO public.whatsapp_ai_opt_outs(sender_hash, opted_out_at, source)
  VALUES (p_sender_hash, p_opted_out_at, p_source)
  ON CONFLICT (sender_hash) DO NOTHING;
  GET DIAGNOSTICS v_optout_rows = ROW_COUNT;

  IF v_optout_rows = 1 THEN
    INSERT INTO public.whatsapp_ai_outbox(
      inbox_id, dedupe_key, recipient_hash, recipient_ciphertext,
      payload, expires_at, allow_opt_out_confirmation
    )
    VALUES (
      v_outbox.inbox_id, v_outbox.dedupe_key, v_outbox.recipient_hash,
      v_outbox.recipient_ciphertext, v_outbox.payload,
      v_outbox.expires_at, true
    )
    ON CONFLICT (dedupe_key) DO NOTHING;

    IF NOT EXISTS (
      SELECT 1 FROM public.whatsapp_ai_outbox
       WHERE dedupe_key = v_outbox.dedupe_key
         AND inbox_id = p_id
         AND recipient_hash = p_sender_hash
         AND allow_opt_out_confirmation = true
    ) THEN
      RAISE EXCEPTION 'WhatsApp opt-out confirmation outbox write could not be confirmed.';
    END IF;
  END IF;

  UPDATE public.whatsapp_ai_inbox
     SET status = 'processed',
         intent = 'opt_out',
         processed_at = clock_timestamp(),
         lease_until = NULL,
         sender_lease_token = NULL,
         payload = '{}'::jsonb
   WHERE id = p_id AND sender_hash = p_sender_hash
     AND status = 'processing'
     AND sender_lease_token = p_lease_token
     AND lease_until > clock_timestamp();
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'WhatsApp opt-out inbox lease expired before atomic completion.';
  END IF;

  UPDATE public.whatsapp_ai_sender_leases
     SET inbox_id = NULL,
         lease_token = NULL,
         lease_until = clock_timestamp(),
         updated_at = clock_timestamp()
   WHERE sender_hash = p_sender_hash
     AND inbox_id = p_id
     AND lease_token = p_lease_token
     AND lease_until > clock_timestamp();
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'WhatsApp opt-out sender lease expired before atomic completion.';
  END IF;

  RETURN true;
END;
$function$;

-- Los mensajes posteriores a STOP/BAJA se consumen sin responder y sin conservar
-- el cuerpo descifrado. La baja permanece hasta obtener consentimiento nuevo
-- mediante un proceso administrativo explícito y auditable.
CREATE OR REPLACE FUNCTION public.whatsapp_ai_complete_suppressed_inbox(
  p_id bigint,
  p_sender_hash text,
  p_lease_token uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_locked_id bigint;
  v_rows integer;
BEGIN
  IF p_id IS NULL OR p_sender_hash IS NULL OR p_sender_hash !~ '^[0-9a-f]{64}$'
     OR p_lease_token IS NULL THEN
    RETURN false;
  END IF;

  SELECT i.id INTO v_locked_id
    FROM public.whatsapp_ai_inbox AS i
    JOIN public.whatsapp_ai_sender_leases AS lease
      ON lease.sender_hash = i.sender_hash AND lease.inbox_id = i.id
   WHERE i.id = p_id
     AND i.sender_hash = p_sender_hash
     AND i.status = 'processing'
     AND i.lease_until > clock_timestamp()
     AND i.sender_lease_token = p_lease_token
     AND lease.lease_token = p_lease_token
     AND lease.lease_until > clock_timestamp()
     AND EXISTS (
       SELECT 1 FROM public.whatsapp_ai_opt_outs AS opted_out
        WHERE opted_out.sender_hash = p_sender_hash
     )
   FOR UPDATE OF i, lease;
  IF NOT FOUND OR v_locked_id IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.whatsapp_ai_inbox
     SET status = 'processed',
         intent = 'opt_out_suppressed',
         processed_at = clock_timestamp(),
         lease_until = NULL,
         sender_lease_token = NULL,
         payload = '{}'::jsonb
   WHERE id = p_id AND sender_hash = p_sender_hash
     AND status = 'processing'
     AND sender_lease_token = p_lease_token
     AND lease_until > clock_timestamp();
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'WhatsApp suppressed inbox lease expired before completion.';
  END IF;

  UPDATE public.whatsapp_ai_sender_leases
     SET inbox_id = NULL,
         lease_token = NULL,
         lease_until = clock_timestamp(),
         updated_at = clock_timestamp()
   WHERE sender_hash = p_sender_hash
     AND inbox_id = p_id
     AND lease_token = p_lease_token
     AND lease_until > clock_timestamp();
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'WhatsApp suppressed sender lease expired before completion.';
  END IF;
  RETURN true;
END;
$function$;

-- Segunda barrera para mensajes que estaban en outbox antes de llegar STOP/BAJA.
-- Si la baja ya existe, se borra el contenido cifrado y se cuarentena esa fila.
CREATE OR REPLACE FUNCTION public.whatsapp_ai_begin_outbox_send(
  p_id bigint,
  p_lease_token uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_rows integer;
BEGIN
  IF p_id IS NULL OR p_lease_token IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.whatsapp_ai_outbox AS o
     SET provider_status = 'sending',
         last_http_status = NULL,
         last_error_code = NULL
   WHERE o.id = p_id
     AND o.status = 'processing'
     AND o.lease_token = p_lease_token
     AND o.lease_until > clock_timestamp()
     AND o.expires_at > clock_timestamp()
     AND o.provider_status IN ('not_sent','failed')
     AND (
       o.allow_opt_out_confirmation = true
       OR NOT EXISTS (
         SELECT 1 FROM public.whatsapp_ai_opt_outs AS opted_out
          WHERE opted_out.sender_hash = o.recipient_hash
       )
     );
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 1 THEN
    RETURN true;
  END IF;

  UPDATE public.whatsapp_ai_outbox AS o
     SET status = 'quarantined',
         provider_status = 'failed',
         last_error_code = 'customer_opted_out',
         payload = '{}'::jsonb,
         recipient_ciphertext = '',
         lease_until = NULL,
         lease_token = NULL
   WHERE o.id = p_id
     AND o.status = 'processing'
     AND o.lease_token = p_lease_token
     AND o.lease_until > clock_timestamp()
     AND o.expires_at > clock_timestamp()
     AND o.allow_opt_out_confirmation IS DISTINCT FROM true
     AND EXISTS (
       SELECT 1 FROM public.whatsapp_ai_opt_outs AS opted_out
        WHERE opted_out.sender_hash = o.recipient_hash
     );
  RETURN false;
END;
$function$;

REVOKE ALL ON FUNCTION public.whatsapp_ai_complete_opt_out_inbox(bigint,text,uuid,text,timestamptz,jsonb),
  public.whatsapp_ai_complete_suppressed_inbox(bigint,text,uuid),
  public.whatsapp_ai_guard_outbox_opt_out()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.whatsapp_ai_complete_opt_out_inbox(bigint,text,uuid,text,timestamptz,jsonb),
  public.whatsapp_ai_complete_suppressed_inbox(bigint,text,uuid)
  TO service_role;
REVOKE ALL ON FUNCTION public.whatsapp_ai_begin_outbox_send(bigint,uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.whatsapp_ai_begin_outbox_send(bigint,uuid)
  TO service_role;

COMMENT ON TABLE public.whatsapp_ai_opt_outs IS
  'Customer opt-outs keyed only by HMAC sender hash. STOP/BAJA blocks bot and manual outbound replies; no cleartext number or automatic re-subscribe.';
COMMENT ON COLUMN public.whatsapp_ai_outbox.allow_opt_out_confirmation IS
  'True only for the single service-window acknowledgement created atomically with a first STOP/BAJA event.';

COMMIT;
),
  consent_category text NOT NULL CHECK (consent_category = 'customer_initiated_support'),
  action text NOT NULL CHECK (action IN ('opt_in','opt_out')),
  source text NOT NULL CHECK (source IN ('stop','baja','unsubscribe','customer_keyword_start')),
  consent_text_version text NOT NULL CHECK (consent_text_version = 'service-replies-v1'),
  recorded_at timestamptz NOT NULL
);

ALTER TABLE public.whatsapp_ai_opt_outs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.whatsapp_ai_opt_outs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.whatsapp_ai_opt_outs TO service_role;

ALTER TABLE public.whatsapp_ai_outbox
  ADD COLUMN IF NOT EXISTS allow_opt_out_confirmation boolean NOT NULL DEFAULT false;

-- Defensa adicional: ninguna ruta de creación de outbox puede saltarse la baja,
-- salvo la confirmación única creada por la RPC fenced de STOP/BAJA.
CREATE OR REPLACE FUNCTION public.whatsapp_ai_guard_outbox_opt_out()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
BEGIN
  IF NEW.allow_opt_out_confirmation IS DISTINCT FROM true
     AND EXISTS (
       SELECT 1
         FROM public.whatsapp_ai_opt_outs AS opted_out
        WHERE opted_out.sender_hash = NEW.recipient_hash
     ) THEN
    RAISE EXCEPTION 'WhatsApp customer has opted out; outbound message rejected.';
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.whatsapp_ai_guard_outbox_opt_out()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS whatsapp_ai_outbox_opt_out_guard ON public.whatsapp_ai_outbox;
CREATE TRIGGER whatsapp_ai_outbox_opt_out_guard
  BEFORE INSERT OR UPDATE OF recipient_hash, allow_opt_out_confirmation
  ON public.whatsapp_ai_outbox
  FOR EACH ROW
  EXECUTE FUNCTION public.whatsapp_ai_guard_outbox_opt_out();

-- Completa el evento STOP/BAJA bajo el mismo lease fenced que protege inbox/outbox.
-- El primer evento crea una confirmación; las repeticiones nunca generan otra.
CREATE OR REPLACE FUNCTION public.whatsapp_ai_complete_opt_out_inbox(
  p_id bigint,
  p_sender_hash text,
  p_lease_token uuid,
  p_source text,
  p_opted_out_at timestamptz,
  p_outbox jsonb
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_locked_id bigint;
  v_rows integer;
  v_optout_rows integer;
  v_conversation_expiry timestamptz;
  v_outbox public.whatsapp_ai_outbox%ROWTYPE;
BEGIN
  IF p_id IS NULL OR p_sender_hash IS NULL OR p_sender_hash !~ '^[0-9a-f]{64}$'
     OR p_lease_token IS NULL
     OR p_source NOT IN ('stop','baja','unsubscribe')
     OR p_opted_out_at IS NULL
     OR p_opted_out_at > clock_timestamp() + interval '5 minutes'
     OR p_outbox IS NULL OR jsonb_typeof(p_outbox) <> 'object' THEN
    RETURN false;
  END IF;

  v_outbox := jsonb_populate_record(NULL::public.whatsapp_ai_outbox, p_outbox);
  IF v_outbox.inbox_id IS DISTINCT FROM p_id
     OR v_outbox.dedupe_key IS NULL OR v_outbox.dedupe_key = ''
     OR v_outbox.recipient_hash IS DISTINCT FROM p_sender_hash
     OR v_outbox.recipient_ciphertext IS NULL OR v_outbox.recipient_ciphertext = ''
     OR v_outbox.payload IS NULL
     OR jsonb_typeof(v_outbox.payload) <> 'object'
     OR NOT (v_outbox.payload ? 'iv') OR NOT (v_outbox.payload ? 'ciphertext')
     OR v_outbox.expires_at IS NULL
     OR v_outbox.allow_opt_out_confirmation IS DISTINCT FROM true
     OR v_outbox.expires_at <= clock_timestamp()
     OR v_outbox.expires_at > p_opted_out_at + interval '24 hours' THEN
    RETURN false;
  END IF;

  SELECT i.id INTO v_locked_id
    FROM public.whatsapp_ai_inbox AS i
    JOIN public.whatsapp_ai_sender_leases AS lease
      ON lease.sender_hash = i.sender_hash AND lease.inbox_id = i.id
   WHERE i.id = p_id
     AND i.sender_hash = p_sender_hash
     AND i.status = 'processing'
     AND i.lease_until > clock_timestamp()
     AND i.sender_lease_token = p_lease_token
     AND lease.lease_token = p_lease_token
     AND lease.lease_until > clock_timestamp()
   FOR UPDATE OF i, lease;
  IF NOT FOUND OR v_locked_id IS NULL THEN
    RETURN false;
  END IF;

  INSERT INTO public.whatsapp_ai_opt_outs(sender_hash, opted_out_at, source)
  VALUES (p_sender_hash, p_opted_out_at, p_source)
  ON CONFLICT (sender_hash) DO NOTHING;
  GET DIAGNOSTICS v_optout_rows = ROW_COUNT;

  IF v_optout_rows = 1 THEN
    INSERT INTO public.whatsapp_ai_outbox(
      inbox_id, dedupe_key, recipient_hash, recipient_ciphertext,
      payload, expires_at, allow_opt_out_confirmation
    )
    VALUES (
      v_outbox.inbox_id, v_outbox.dedupe_key, v_outbox.recipient_hash,
      v_outbox.recipient_ciphertext, v_outbox.payload,
      v_outbox.expires_at, true
    )
    ON CONFLICT (dedupe_key) DO NOTHING;

    IF NOT EXISTS (
      SELECT 1 FROM public.whatsapp_ai_outbox
       WHERE dedupe_key = v_outbox.dedupe_key
         AND inbox_id = p_id
         AND recipient_hash = p_sender_hash
         AND allow_opt_out_confirmation = true
    ) THEN
      RAISE EXCEPTION 'WhatsApp opt-out confirmation outbox write could not be confirmed.';
    END IF;
  END IF;

  UPDATE public.whatsapp_ai_inbox
     SET status = 'processed',
         intent = 'opt_out',
         processed_at = clock_timestamp(),
         lease_until = NULL,
         sender_lease_token = NULL,
         payload = '{}'::jsonb
   WHERE id = p_id AND sender_hash = p_sender_hash
     AND status = 'processing'
     AND sender_lease_token = p_lease_token
     AND lease_until > clock_timestamp();
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'WhatsApp opt-out inbox lease expired before atomic completion.';
  END IF;

  UPDATE public.whatsapp_ai_sender_leases
     SET inbox_id = NULL,
         lease_token = NULL,
         lease_until = clock_timestamp(),
         updated_at = clock_timestamp()
   WHERE sender_hash = p_sender_hash
     AND inbox_id = p_id
     AND lease_token = p_lease_token
     AND lease_until > clock_timestamp();
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'WhatsApp opt-out sender lease expired before atomic completion.';
  END IF;

  RETURN true;
END;
$function$;

-- Los mensajes posteriores a STOP/BAJA se consumen sin responder y sin conservar
-- el cuerpo descifrado. La baja permanece hasta obtener consentimiento nuevo
-- mediante un proceso administrativo explícito y auditable.
CREATE OR REPLACE FUNCTION public.whatsapp_ai_complete_suppressed_inbox(
  p_id bigint,
  p_sender_hash text,
  p_lease_token uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_locked_id bigint;
  v_rows integer;
BEGIN
  IF p_id IS NULL OR p_sender_hash IS NULL OR p_sender_hash !~ '^[0-9a-f]{64}$'
     OR p_lease_token IS NULL THEN
    RETURN false;
  END IF;

  SELECT i.id INTO v_locked_id
    FROM public.whatsapp_ai_inbox AS i
    JOIN public.whatsapp_ai_sender_leases AS lease
      ON lease.sender_hash = i.sender_hash AND lease.inbox_id = i.id
   WHERE i.id = p_id
     AND i.sender_hash = p_sender_hash
     AND i.status = 'processing'
     AND i.lease_until > clock_timestamp()
     AND i.sender_lease_token = p_lease_token
     AND lease.lease_token = p_lease_token
     AND lease.lease_until > clock_timestamp()
     AND EXISTS (
       SELECT 1 FROM public.whatsapp_ai_opt_outs AS opted_out
        WHERE opted_out.sender_hash = p_sender_hash
     )
   FOR UPDATE OF i, lease;
  IF NOT FOUND OR v_locked_id IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.whatsapp_ai_inbox
     SET status = 'processed',
         intent = 'opt_out_suppressed',
         processed_at = clock_timestamp(),
         lease_until = NULL,
         sender_lease_token = NULL,
         payload = '{}'::jsonb
   WHERE id = p_id AND sender_hash = p_sender_hash
     AND status = 'processing'
     AND sender_lease_token = p_lease_token
     AND lease_until > clock_timestamp();
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'WhatsApp suppressed inbox lease expired before completion.';
  END IF;

  UPDATE public.whatsapp_ai_sender_leases
     SET inbox_id = NULL,
         lease_token = NULL,
         lease_until = clock_timestamp(),
         updated_at = clock_timestamp()
   WHERE sender_hash = p_sender_hash
     AND inbox_id = p_id
     AND lease_token = p_lease_token
     AND lease_until > clock_timestamp();
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'WhatsApp suppressed sender lease expired before completion.';
  END IF;
  RETURN true;
END;
$function$;

-- Segunda barrera para mensajes que estaban en outbox antes de llegar STOP/BAJA.
-- Si la baja ya existe, se borra el contenido cifrado y se cuarentena esa fila.
CREATE OR REPLACE FUNCTION public.whatsapp_ai_begin_outbox_send(
  p_id bigint,
  p_lease_token uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_rows integer;
BEGIN
  IF p_id IS NULL OR p_lease_token IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.whatsapp_ai_outbox AS o
     SET provider_status = 'sending',
         last_http_status = NULL,
         last_error_code = NULL
   WHERE o.id = p_id
     AND o.status = 'processing'
     AND o.lease_token = p_lease_token
     AND o.lease_until > clock_timestamp()
     AND o.expires_at > clock_timestamp()
     AND o.provider_status IN ('not_sent','failed')
     AND (
       o.allow_opt_out_confirmation = true
       OR NOT EXISTS (
         SELECT 1 FROM public.whatsapp_ai_opt_outs AS opted_out
          WHERE opted_out.sender_hash = o.recipient_hash
       )
     );
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 1 THEN
    RETURN true;
  END IF;

  UPDATE public.whatsapp_ai_outbox AS o
     SET status = 'quarantined',
         provider_status = 'failed',
         last_error_code = 'customer_opted_out',
         payload = '{}'::jsonb,
         recipient_ciphertext = '',
         lease_until = NULL,
         lease_token = NULL
   WHERE o.id = p_id
     AND o.status = 'processing'
     AND o.lease_token = p_lease_token
     AND o.lease_until > clock_timestamp()
     AND o.expires_at > clock_timestamp()
     AND o.allow_opt_out_confirmation IS DISTINCT FROM true
     AND EXISTS (
       SELECT 1 FROM public.whatsapp_ai_opt_outs AS opted_out
        WHERE opted_out.sender_hash = o.recipient_hash
     );
  RETURN false;
END;
$function$;

REVOKE ALL ON FUNCTION public.whatsapp_ai_complete_opt_out_inbox(bigint,text,uuid,text,timestamptz,jsonb),
  public.whatsapp_ai_complete_suppressed_inbox(bigint,text,uuid),
  public.whatsapp_ai_guard_outbox_opt_out()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.whatsapp_ai_complete_opt_out_inbox(bigint,text,uuid,text,timestamptz,jsonb),
  public.whatsapp_ai_complete_suppressed_inbox(bigint,text,uuid)
  TO service_role;
REVOKE ALL ON FUNCTION public.whatsapp_ai_begin_outbox_send(bigint,uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.whatsapp_ai_begin_outbox_send(bigint,uuid)
  TO service_role;

COMMENT ON TABLE public.whatsapp_ai_opt_outs IS
  'Customer opt-outs keyed only by HMAC sender hash. STOP/BAJA blocks bot and manual outbound replies; no cleartext number or automatic re-subscribe.';
COMMENT ON COLUMN public.whatsapp_ai_outbox.allow_opt_out_confirmation IS
  'True only for the single service-window acknowledgement created atomically with a first STOP/BAJA event.';

COMMIT;
