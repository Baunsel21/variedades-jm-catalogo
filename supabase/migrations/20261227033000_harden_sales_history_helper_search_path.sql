BEGIN;

-- Production has both helpers; Sandbox currently has no sales-history RPC set.
-- Guard each ALTER so the migration is safe in both environments without
-- creating or replacing any function and without changing caller privileges.
DO $migration$
BEGIN
  IF to_regprocedure('public._admin_sales_history_page_candidates(uuid,integer,boolean,timestamptz,text,uuid,text,text,text,date,date,date,text,text)') IS NOT NULL THEN
    ALTER FUNCTION public._admin_sales_history_page_candidates(
      uuid, integer, boolean, timestamptz, text, uuid, text, text, text,
      date, date, date, text, text
    ) SET search_path = pg_catalog, public;
  END IF;

  IF to_regprocedure('public._admin_sales_history_source_records(uuid)') IS NOT NULL THEN
    ALTER FUNCTION public._admin_sales_history_source_records(uuid)
      SET search_path = pg_catalog, public;
  END IF;

  -- Sandbox's is_store_admin() previously used public, pg_temp without
  -- pg_catalog first. Production already pins pg_catalog; leave it unchanged.
  IF to_regprocedure('public.is_store_admin()') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1
       FROM pg_proc AS p
       WHERE p.oid = to_regprocedure('public.is_store_admin()')
         AND coalesce(array_to_string(p.proconfig, ','), '') LIKE '%search_path=pg_catalog%'
     ) THEN
    ALTER FUNCTION public.is_store_admin()
      SET search_path = pg_catalog, public, pg_temp;
  END IF;
END;
$migration$;

COMMIT;
