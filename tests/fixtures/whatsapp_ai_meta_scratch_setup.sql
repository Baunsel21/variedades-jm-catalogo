-- Setup desechable para la migración de coexistencia Meta.
-- Emula Vault (schema vault + create_secret/update_secret/decrypted_secrets),
-- is_store_admin() y los roles anon/authenticated/service_role de Supabase.
DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END;
$roles$;
CREATE SCHEMA IF NOT EXISTS private;
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto SCHEMA extensions;
GRANT USAGE ON SCHEMA extensions TO PUBLIC;
CREATE SCHEMA IF NOT EXISTS vault;
CREATE TABLE IF NOT EXISTS vault.secrets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text UNIQUE,
  secret text NOT NULL,
  description text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE OR REPLACE VIEW vault.decrypted_secrets AS
  SELECT id, name, secret AS decrypted_secret, description, created_at, updated_at FROM vault.secrets;
CREATE OR REPLACE FUNCTION vault.create_secret(secret text, name text, description text DEFAULT NULL)
RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO vault.secrets(name, secret, description) VALUES (name, secret, description) RETURNING id;
$$;
CREATE OR REPLACE FUNCTION vault.update_secret(id uuid, secret text, name text DEFAULT NULL, description text DEFAULT NULL)
RETURNS void LANGUAGE sql AS $$
  UPDATE vault.secrets SET secret = $2, name = coalesce($3, name),
    description = coalesce($4, description), updated_at = now() WHERE id = $1;
$$;
-- Secreto ya existente (no debe regenerarse ni sobreescribirse).
INSERT INTO vault.secrets(name, secret) VALUES ('OTRO_SECRETO_AJENO', 'no-tocar') ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.is_store_admin()
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT coalesce(current_setting('sirevya.test.is_admin', true), 'off') = 'on';
$$;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_store_admin() TO anon, authenticated, service_role;
