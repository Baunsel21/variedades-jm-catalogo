-- Sandbox-only read contract for the public catalog.
-- The applied 20261127133033 migration removed inventory cleanup from this getter.
-- Fail closed if the installed function has since regained any write-capable body.
DO $verify_catalog_source$
DECLARE
  v_getter oid;
  v_definition text;
BEGIN
  v_getter := pg_catalog.to_regprocedure('public.get_public_catalog()');
  IF v_getter IS NULL THEN
    RAISE EXCEPTION 'Falta public.get_public_catalog() en Sandbox; migración cancelada.';
  END IF;

  v_definition := pg_catalog.pg_get_functiondef(v_getter);
  IF position('public.cleanup_inventory_reservations()' IN v_definition) > 0
     OR v_definition ~* E'\\m(INSERT|UPDATE|DELETE|TRUNCATE|MERGE|EXECUTE|CALL|PERFORM)\\M' THEN
    RAISE EXCEPTION 'La RPC base del catálogo contiene una operación con efectos; no se instalará el contrato GET.';
  END IF;
END;
$verify_catalog_source$;

-- PostgREST permits GET/HEAD only for IMMUTABLE/STABLE RPCs. The verified
-- implementation reads products and live reservations and uses transaction-stable now().
ALTER FUNCTION public.get_public_catalog() STABLE;

CREATE OR REPLACE FUNCTION public.get_public_catalog_readonly()
RETURNS TABLE(
  id uuid,
  code text,
  name text,
  category text,
  quantity integer,
  sale_price numeric,
  image_url text,
  colors text[],
  sizes text[],
  variants jsonb
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $catalog_readonly$
  SELECT catalog_row.id,
         catalog_row.code,
         catalog_row.name,
         catalog_row.category,
         catalog_row.quantity,
         catalog_row.sale_price,
         catalog_row.image_url,
         catalog_row.colors,
         catalog_row.sizes,
         catalog_row.variants
    FROM public.get_public_catalog() AS catalog_row
   ORDER BY catalog_row.category ASC, catalog_row.name ASC;
$catalog_readonly$;
ALTER FUNCTION public.get_public_catalog_readonly() OWNER TO postgres;

REVOKE ALL ON FUNCTION public.get_public_catalog_readonly() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_public_catalog_readonly() TO anon, authenticated;

COMMENT ON FUNCTION public.get_public_catalog_readonly() IS
  'Sandbox-only GET/HEAD contract for the public catalog; delegates only to the verified read-only get_public_catalog().';

DO $verify_catalog_contract$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_catalog.pg_proc AS p
     WHERE p.oid = 'public.get_public_catalog()'::regprocedure
       AND p.provolatile = 's'
  ) THEN
    RAISE EXCEPTION 'La RPC base del catálogo no quedó marcada STABLE.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_catalog.pg_proc AS p
      CROSS JOIN LATERAL pg_catalog.pg_options_to_table(p.proconfig) AS option
     WHERE p.oid = 'public.get_public_catalog_readonly()'::regprocedure
       AND p.provolatile = 's'
       AND p.prosecdef
       AND option.option_name = 'search_path'
       AND replace(option.option_value, ' ', '') = 'pg_catalog,public,pg_temp'
  ) THEN
    RAISE EXCEPTION 'La RPC pública del catálogo no cumple el contrato STABLE SECURITY DEFINER.';
  END IF;

  IF NOT has_function_privilege('anon', 'public.get_public_catalog_readonly()', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.get_public_catalog_readonly()', 'EXECUTE')
     OR has_function_privilege('service_role', 'public.get_public_catalog_readonly()', 'EXECUTE') THEN
    RAISE EXCEPTION 'Los permisos de la RPC pública del catálogo no cumplen el contrato anon/authenticated.';
  END IF;
END;
$verify_catalog_contract$;
