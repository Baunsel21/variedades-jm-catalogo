BEGIN;

-- The two helpers are SECURITY INVOKER and have no direct grants to API roles.
-- Pin their lookup path anyway: all relation/function references in their bodies
-- are schema-qualified, and pg_catalog remains first.
ALTER FUNCTION public._admin_sales_history_page_candidates(
  uuid, integer, boolean, timestamptz, text, uuid, text, text, text,
  date, date, date, text, text
) SET search_path = pg_catalog, public;

ALTER FUNCTION public._admin_sales_history_source_records(uuid)
  SET search_path = pg_catalog, public;

COMMIT;
