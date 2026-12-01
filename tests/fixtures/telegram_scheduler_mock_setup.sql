-- Disposable local fixture only; pg_cron here is a SQL-only mock with no scheduler worker.
CREATE SCHEMA IF NOT EXISTS cron;
CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA cron;

-- Dummy values satisfy scheduler preconditions in this disposable database only.
-- They are not credentials and are never copied to any Supabase Vault.
INSERT INTO vault.secrets (name, secret, description)
VALUES
  ('sirevya_telegram_dispatch_secret', repeat('a', 64), 'Local PostgreSQL regression placeholder'),
  ('sirevya_telegram_project_url', 'https://sirevya-scratch.supabase.co', 'Local PostgreSQL regression placeholder')
ON CONFLICT (name) DO UPDATE
SET secret = EXCLUDED.secret,
    description = EXCLUDED.description;
