-- Simulación local (PostgreSQL scratch, sin red) de Supabase Vault, pg_cron y pg_net para validar
-- docs/deployment/whatsapp-ai-scheduler-template-20261227.sql. No se usa en Producción ni Sandbox real.
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- Vault: misma forma que supabase_vault (secrets con id/name/description; decrypted_secrets como vista).
CREATE SCHEMA IF NOT EXISTS vault;
CREATE TABLE vault.secrets(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  secret text NOT NULL,
  name text UNIQUE,
  description text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE VIEW vault.decrypted_secrets AS
  SELECT id, name, description, secret AS decrypted_secret FROM vault.secrets;
CREATE FUNCTION vault.create_secret(new_secret text, new_name text, new_description text DEFAULT NULL,
                                    new_key_id uuid DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql AS $fn$
DECLARE v_id uuid;
BEGIN
  INSERT INTO vault.secrets(secret, name, description) VALUES(new_secret, new_name, new_description) RETURNING id INTO v_id;
  RETURN v_id;
END;
$fn$;
CREATE FUNCTION vault.update_secret(id uuid, new_secret text DEFAULT NULL, new_name text DEFAULT NULL,
                                    new_description text DEFAULT NULL, new_key_id uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql AS $fn$
BEGIN
  UPDATE vault.secrets SET secret = coalesce(new_secret, secret), name = coalesce(new_name, name),
         description = coalesce(new_description, description), updated_at = now()
   WHERE secrets.id = update_secret.id;
  IF NOT FOUND THEN RAISE EXCEPTION 'secret not found'; END IF;
END;
$fn$;

-- pg_cron.
CREATE SCHEMA IF NOT EXISTS cron;
CREATE TABLE cron.job(
  jobid bigserial PRIMARY KEY,
  jobname text NOT NULL,
  schedule text NOT NULL,
  command text NOT NULL,
  active boolean NOT NULL DEFAULT true
);
CREATE TABLE cron.job_run_details(
  jobid bigint, jobname text, status text, return_message text, start_time timestamptz DEFAULT now()
);
CREATE FUNCTION cron.schedule(p_jobname text, p_schedule text, p_command text) RETURNS bigint
LANGUAGE plpgsql AS $fn$
DECLARE v_id bigint;
BEGIN
  INSERT INTO cron.job(jobname, schedule, command) VALUES(p_jobname, p_schedule, p_command) RETURNING jobid INTO v_id;
  RETURN v_id;
END;
$fn$;
CREATE FUNCTION cron.schedule(p_jobname text, p_schedule text, p_command text, p_dbname text) RETURNS bigint
LANGUAGE sql AS $fn$ SELECT cron.schedule(p_jobname, p_schedule, p_command);
$fn$;
CREATE FUNCTION cron.unschedule(p_jobid bigint) RETURNS boolean
LANGUAGE plpgsql AS $fn$
BEGIN
  DELETE FROM cron.job WHERE jobid = p_jobid;
  RETURN FOUND;
END;
$fn$;
CREATE FUNCTION cron.unschedule(p_jobname text) RETURNS boolean
LANGUAGE plpgsql AS $fn$
BEGIN
  DELETE FROM cron.job WHERE jobname = p_jobname;
  RETURN FOUND;
END;
$fn$;

-- pg_net: registra cada POST en vez de hacer red.
CREATE SCHEMA IF NOT EXISTS net;
CREATE TABLE net.test_requests(id bigserial PRIMARY KEY, url text, body jsonb, params jsonb,
                               headers jsonb, timeout_ms integer, created_at timestamptz DEFAULT now());
CREATE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}'::jsonb, params jsonb DEFAULT '{}'::jsonb,
                              headers jsonb DEFAULT '{}'::jsonb, timeout_milliseconds integer DEFAULT 5000)
RETURNS bigint LANGUAGE plpgsql AS $fn$
DECLARE v_id bigint;
BEGIN
  INSERT INTO net.test_requests(url, body, params, headers, timeout_ms)
  VALUES(http_post.url, http_post.body, http_post.params, http_post.headers, http_post.timeout_milliseconds)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$fn$;

-- RPC de purga (stubs SECURITY DEFINER equivalentes por firma; solo registran la llamada).
CREATE TABLE public.test_purge_calls(fn text, batch integer, called_at timestamptz DEFAULT now());
CREATE FUNCTION public.whatsapp_ai_purge_expired(p_batch integer DEFAULT 500)
RETURNS TABLE(inbox_deleted integer, outbox_deleted integer, conversations_deleted integer)
LANGUAGE plpgsql SECURITY DEFINER AS $fn$
BEGIN INSERT INTO public.test_purge_calls VALUES('whatsapp_ai_purge_expired', p_batch); RETURN QUERY SELECT 0, 0, 0; END;
$fn$;
CREATE FUNCTION public.whatsapp_ai_purge_handoff_queue(p_batch integer DEFAULT 200) RETURNS integer
LANGUAGE sql SECURITY DEFINER AS $fn$ INSERT INTO public.test_purge_calls VALUES('whatsapp_ai_purge_handoff_queue', p_batch) RETURNING 0;
$fn$;
CREATE FUNCTION public.whatsapp_ai_purge_sender_leases(p_batch integer DEFAULT 200)
RETURNS TABLE(expired_leases_released integer, sender_hashes_deleted integer)
LANGUAGE plpgsql SECURITY DEFINER AS $fn$
BEGIN INSERT INTO public.test_purge_calls VALUES('whatsapp_ai_purge_sender_leases', p_batch); RETURN QUERY SELECT 0, 0; END;
$fn$;
CREATE FUNCTION public.whatsapp_ai_purge_provider_status_receipts(p_batch integer DEFAULT 500) RETURNS integer
LANGUAGE sql SECURITY DEFINER AS $fn$ INSERT INTO public.test_purge_calls VALUES('whatsapp_ai_purge_provider_status_receipts', p_batch) RETURNING 0;
$fn$;
