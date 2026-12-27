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
END;
$migration$;

COMMIT;
