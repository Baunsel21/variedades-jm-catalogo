BEGIN;

-- Sandbox has no sales-history helpers; pin the administrator identity helper
-- before it is used by any SECURITY DEFINER administrative RPC.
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
