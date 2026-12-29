-- Sandbox (xfrxvpzmderenmudegqt): equivalente exacto de Producción supabase/migrations/20261229080000_whatsapp_ai_meta_coexistence.sql
-- Integración Meta / WhatsApp Business Coexistence (Sirevya).
-- No activa envíos, no toca pedidos, inventario, Wompi ni el número de WhatsApp.
-- Añade: estado de conexión (sin tokens), RPC de Vault para las 6 credenciales
-- Meta (solo service_role), RPCs administrativas (is_store_admin) y genera,
-- si faltan, los dos valores aleatorios propios: VERIFY_TOKEN y PSEUDONYM_KEY.
BEGIN;

CREATE TABLE IF NOT EXISTS private.whatsapp_ai_meta_connection (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  app_id text CHECK (app_id IS NULL OR app_id ~ '^[0-9]{6,25}$'),
  config_id text CHECK (config_id IS NULL OR config_id ~ '^[0-9]{6,25}$'),
  waba_id text CHECK (waba_id IS NULL OR waba_id ~ '^[0-9]{6,25}$'),
  phone_number_id text CHECK (phone_number_id IS NULL OR phone_number_id ~ '^[0-9]{6,25}$'),
  display_phone_number text,
  verified_name text,
  is_on_biz_app boolean,
  platform_type text,
  graph_api_version text CHECK (graph_api_version IS NULL OR graph_api_version ~ '^v[0-9]{1,2}\.[0-9]{1,2}$'),
  onboarding_event text CHECK (onboarding_event IS NULL OR onboarding_event IN ('FINISH','FINISH_ONLY_WABA','FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING')),
  access_token_updated_at timestamptz,
  contacts_sync_requested_at timestamptz,
  history_sync_requested_at timestamptz,
  onboarded_by uuid,
  onboarded_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON private.whatsapp_ai_meta_connection FROM PUBLIC, anon, authenticated, service_role;
ALTER TABLE private.whatsapp_ai_meta_connection ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE private.whatsapp_ai_meta_connection IS
  'Estado de la conexión Meta (coexistencia). Solo IDs públicos; el token vive cifrado en Vault y no se registra aquí.';

-- Lectura de una de las 6 credenciales Meta desde Vault. Solo service_role.
CREATE OR REPLACE FUNCTION public.whatsapp_ai_meta_secret(p_name text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $fn$
DECLARE v_value text;
BEGIN
  IF p_name IS NULL OR p_name NOT IN (
    'WHATSAPP_VERIFY_TOKEN','WHATSAPP_APP_SECRET','WHATSAPP_ACCESS_TOKEN',
    'WHATSAPP_PHONE_NUMBER_ID','WHATSAPP_GRAPH_API_VERSION','WHATSAPP_PSEUDONYM_KEY') THEN
    RETURN NULL;
  END IF;
  IF to_regclass('vault.decrypted_secrets') IS NULL THEN RETURN NULL; END IF;
  SELECT decrypted_secret INTO v_value FROM vault.decrypted_secrets WHERE name = p_name LIMIT 1;
  RETURN v_value;
END;
$fn$;
REVOKE ALL ON FUNCTION public.whatsapp_ai_meta_secret(text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.whatsapp_ai_meta_secret(text) TO service_role;

-- Guardado de una credencial Meta en Vault (upsert). Solo service_role.
CREATE OR REPLACE FUNCTION public.whatsapp_ai_store_meta_secret(p_name text, p_value text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $fn$
BEGIN
  IF p_name IS NULL OR p_name NOT IN (
    'WHATSAPP_VERIFY_TOKEN','WHATSAPP_APP_SECRET','WHATSAPP_ACCESS_TOKEN',
    'WHATSAPP_PHONE_NUMBER_ID','WHATSAPP_GRAPH_API_VERSION','WHATSAPP_PSEUDONYM_KEY') THEN
    RETURN false;
  END IF;
  IF p_value IS NULL OR length(p_value) < 1 OR length(p_value) > 2048 THEN RETURN false; END IF;
  IF to_regclass('vault.secrets') IS NULL THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM vault.secrets WHERE name = p_name) THEN
    PERFORM vault.update_secret(
      (SELECT id FROM vault.secrets WHERE name = p_name LIMIT 1), p_value);
  ELSE
    PERFORM vault.create_secret(p_value, p_name, 'Sirevya Meta WhatsApp integration credential.');
  END IF;
  RETURN true;
END;
$fn$;
REVOKE ALL ON FUNCTION public.whatsapp_ai_store_meta_secret(text, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.whatsapp_ai_store_meta_secret(text, text) TO service_role;

-- Registro del resultado del Embedded Signup. Solo service_role. No guarda tokens.
CREATE OR REPLACE FUNCTION public.whatsapp_ai_record_meta_connection(p_data jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $fn$
DECLARE v_row private.whatsapp_ai_meta_connection;
BEGIN
  IF p_data IS NULL OR jsonb_typeof(p_data) <> 'object' THEN
    RAISE EXCEPTION 'WHATSAPP_META_CONNECTION_INVALID';
  END IF;
  INSERT INTO private.whatsapp_ai_meta_connection AS c (
    id, app_id, config_id, waba_id, phone_number_id, display_phone_number, verified_name,
    is_on_biz_app, platform_type, graph_api_version, onboarding_event,
    access_token_updated_at, contacts_sync_requested_at, history_sync_requested_at,
    onboarded_by, onboarded_at, updated_at)
  VALUES (
    1,
    nullif(p_data->>'app_id',''), nullif(p_data->>'config_id',''),
    nullif(p_data->>'waba_id',''), nullif(p_data->>'phone_number_id',''),
    nullif(p_data->>'display_phone_number',''), nullif(p_data->>'verified_name',''),
    (p_data->>'is_on_biz_app')::boolean, nullif(p_data->>'platform_type',''),
    nullif(p_data->>'graph_api_version',''), nullif(p_data->>'onboarding_event',''),
    CASE WHEN coalesce((p_data->>'access_token_stored')::boolean,false) THEN clock_timestamp() ELSE NULL END,
    CASE WHEN coalesce((p_data->>'contacts_sync_requested')::boolean,false) THEN clock_timestamp() ELSE NULL END,
    CASE WHEN coalesce((p_data->>'history_sync_requested')::boolean,false) THEN clock_timestamp() ELSE NULL END,
    nullif(p_data->>'onboarded_by','')::uuid, clock_timestamp(), clock_timestamp())
  ON CONFLICT (id) DO UPDATE SET
    app_id = coalesce(excluded.app_id, c.app_id),
    config_id = coalesce(excluded.config_id, c.config_id),
    waba_id = coalesce(excluded.waba_id, c.waba_id),
    phone_number_id = coalesce(excluded.phone_number_id, c.phone_number_id),
    display_phone_number = coalesce(excluded.display_phone_number, c.display_phone_number),
    verified_name = coalesce(excluded.verified_name, c.verified_name),
    is_on_biz_app = coalesce(excluded.is_on_biz_app, c.is_on_biz_app),
    platform_type = coalesce(excluded.platform_type, c.platform_type),
    graph_api_version = coalesce(excluded.graph_api_version, c.graph_api_version),
    onboarding_event = coalesce(excluded.onboarding_event, c.onboarding_event),
    access_token_updated_at = coalesce(excluded.access_token_updated_at, c.access_token_updated_at),
    contacts_sync_requested_at = coalesce(c.contacts_sync_requested_at, excluded.contacts_sync_requested_at),
    history_sync_requested_at = coalesce(c.history_sync_requested_at, excluded.history_sync_requested_at),
    onboarded_by = coalesce(excluded.onboarded_by, c.onboarded_by),
    updated_at = clock_timestamp()
  RETURNING * INTO v_row;
  RETURN jsonb_build_object(
    'waba_id', v_row.waba_id,
    'phone_number_id', v_row.phone_number_id,
    'display_phone_number', v_row.display_phone_number,
    'verified_name', v_row.verified_name,
    'is_on_biz_app', v_row.is_on_biz_app,
    'platform_type', v_row.platform_type,
    'graph_api_version', v_row.graph_api_version,
    'onboarded_at', v_row.onboarded_at);
END;
$fn$;
REVOKE ALL ON FUNCTION public.whatsapp_ai_record_meta_connection(jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.whatsapp_ai_record_meta_connection(jsonb) TO service_role;

-- Administración (is_store_admin). Guarda App ID y Configuration ID del Embedded Signup.
CREATE OR REPLACE FUNCTION public.admin_save_whatsapp_meta_app(p_app_id text, p_config_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $fn$
BEGIN
  IF coalesce(public.is_store_admin(), false) IS NOT TRUE THEN
    RAISE EXCEPTION 'WHATSAPP_META_ADMIN_REQUIRED' USING ERRCODE = '42501';
  END IF;
  IF p_app_id IS NULL OR p_app_id !~ '^[0-9]{6,25}$' THEN
    RAISE EXCEPTION 'WHATSAPP_META_APP_ID_INVALID';
  END IF;
  IF p_config_id IS NOT NULL AND p_config_id <> '' AND p_config_id !~ '^[0-9]{6,25}$' THEN
    RAISE EXCEPTION 'WHATSAPP_META_CONFIG_ID_INVALID';
  END IF;
  INSERT INTO private.whatsapp_ai_meta_connection AS c (id, app_id, config_id, updated_at)
  VALUES (1, p_app_id, nullif(p_config_id, ''), clock_timestamp())
  ON CONFLICT (id) DO UPDATE SET
    app_id = excluded.app_id,
    config_id = coalesce(excluded.config_id, c.config_id),
    updated_at = clock_timestamp();
  RETURN jsonb_build_object('app_id', p_app_id, 'config_id', nullif(p_config_id, ''));
END;
$fn$;
REVOKE ALL ON FUNCTION public.admin_save_whatsapp_meta_app(text, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_save_whatsapp_meta_app(text, text) TO authenticated;

-- Estado para el panel administrativo. Solo indica qué credenciales existen; nunca sus valores.
CREATE OR REPLACE FUNCTION public.admin_get_whatsapp_meta_status()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $fn$
DECLARE v_row private.whatsapp_ai_meta_connection; v_names text[] := '{}';
BEGIN
  IF coalesce(public.is_store_admin(), false) IS NOT TRUE THEN
    RAISE EXCEPTION 'WHATSAPP_META_ADMIN_REQUIRED' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_row FROM private.whatsapp_ai_meta_connection WHERE id = 1;
  IF to_regclass('vault.decrypted_secrets') IS NOT NULL THEN
    SELECT coalesce(array_agg(name ORDER BY name), '{}') INTO v_names
      FROM vault.decrypted_secrets
     WHERE name IN ('WHATSAPP_VERIFY_TOKEN','WHATSAPP_APP_SECRET','WHATSAPP_ACCESS_TOKEN',
                    'WHATSAPP_PHONE_NUMBER_ID','WHATSAPP_GRAPH_API_VERSION','WHATSAPP_PSEUDONYM_KEY');
  END IF;
  RETURN jsonb_build_object(
    'app_id', v_row.app_id,
    'config_id', v_row.config_id,
    'waba_id', v_row.waba_id,
    'phone_number_id', v_row.phone_number_id,
    'display_phone_number', v_row.display_phone_number,
    'verified_name', v_row.verified_name,
    'is_on_biz_app', v_row.is_on_biz_app,
    'platform_type', v_row.platform_type,
    'graph_api_version', v_row.graph_api_version,
    'onboarded_at', v_row.onboarded_at,
    'secrets_present', to_jsonb(v_names));
END;
$fn$;
REVOKE ALL ON FUNCTION public.admin_get_whatsapp_meta_status() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_get_whatsapp_meta_status() TO authenticated;

-- Valores aleatorios propios (no dependen de Meta). Se generan una sola vez.
DO $secrets$
BEGIN
  IF to_regclass('vault.secrets') IS NULL THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'WHATSAPP_VERIFY_TOKEN') THEN
    PERFORM vault.create_secret(encode(extensions.gen_random_bytes(24), 'hex'),
      'WHATSAPP_VERIFY_TOKEN', 'Sirevya: verify token del webhook de Meta (se escribe igual en Meta).');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'WHATSAPP_PSEUDONYM_KEY') THEN
    PERFORM vault.create_secret(encode(extensions.gen_random_bytes(32), 'base64'),
      'WHATSAPP_PSEUDONYM_KEY', 'Sirevya: clave HMAC para seudonimizar remitentes de WhatsApp.');
  END IF;
END;
$secrets$;

COMMIT;
