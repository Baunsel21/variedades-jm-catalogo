-- Fixture sintético local únicamente; se ejecuta en una base efímera.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE SCHEMA auth;
CREATE TABLE auth.users (id uuid PRIMARY KEY);
GRANT USAGE ON SCHEMA auth TO service_role;
GRANT TEMP ON DATABASE sirevya_whatsapp_scratch TO service_role;
