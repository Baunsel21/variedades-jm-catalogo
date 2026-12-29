-- Esquema mínimo para probar la migración de readiness de Telegram en Sandbox.
-- Roles de Supabase necesarios para comprobar el REVOKE.
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = $r$anon$r$) THEN CREATE ROLE anon NOLOGIN; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = $r$authenticated$r$) THEN CREATE ROLE authenticated NOLOGIN; END IF; END $$;
CREATE TABLE public.products (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), code text, name text);
CREATE TABLE public.inventory_reservations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), reference text, product_id uuid, quantity integer);
CREATE FUNCTION public._sirevya_telegram_safe_integer(p_value text) RETURNS integer LANGUAGE sql IMMUTABLE AS $$ SELECT CASE WHEN p_value ~ '^-?[0-9]{1,9}$' THEN p_value::integer END $$;
CREATE OR REPLACE FUNCTION public._sirevya_telegram_safe_numeric(p_value text)
RETURNS numeric
LANGUAGE plpgsql
IMMUTABLE
PARALLEL SAFE
SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF NULLIF(btrim(p_value), '') IS NULL THEN RETURN NULL; END IF;
  RETURN btrim(p_value)::numeric;
EXCEPTION WHEN data_exception THEN
  RETURN NULL;
END;
$function$;
