-- Fixture sintético local únicamente; se ejecuta en una base efímera PostgreSQL 17.
-- Los roles son globales al clúster, por lo que la creación debe tolerar varios
-- scratch databases secuenciales dentro del mismo servicio CI.
DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END
$roles$;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE SCHEMA IF NOT EXISTS auth;
CREATE TABLE IF NOT EXISTS auth.users (id uuid PRIMARY KEY);
GRANT USAGE ON SCHEMA auth TO service_role;
DO $database_grant$
BEGIN
  EXECUTE format('GRANT TEMP ON DATABASE %I TO service_role', current_database());
END
$database_grant$;
