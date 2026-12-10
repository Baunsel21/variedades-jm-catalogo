-- Expand the homepage editor category limit. Existing configuration rows and order are unchanged.
BEGIN;
DO $migration$
DECLARE v_definition text; v_old text;
BEGIN
 IF to_regprocedure('public.admin_save_homepage_config(jsonb)') IS NULL THEN RAISE EXCEPTION 'SANDBOX_HOMEPAGE_CATEGORY_LIMIT_PREFLIGHT_ADMIN_RPC_MISSING'; END IF;
 IF (SELECT p.prosecdef FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure('public.admin_save_homepage_config(jsonb)')) IS DISTINCT FROM true
 OR NOT COALESCE((SELECT p.proconfig @> ARRAY['search_path=pg_catalog']::text[] FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure('public.admin_save_homepage_config(jsonb)')),false)
 THEN RAISE EXCEPTION 'SANDBOX_HOMEPAGE_CATEGORY_LIMIT_PREFLIGHT_ADMIN_RPC_SECURITY_MISMATCH'; END IF;
 v_definition:=pg_get_functiondef('public.admin_save_homepage_config(jsonb)'::regprocedure);
 v_old:='jsonb_array_length(p_config->''categories'')>100';
 IF position(v_old in v_definition)=0 THEN RAISE EXCEPTION 'SANDBOX_HOMEPAGE_CATEGORY_LIMIT_PREFLIGHT_EXPECTED_100_CATEGORY_GUARD_MISSING'; END IF;
 v_definition:=replace(v_definition,v_old,'jsonb_array_length(p_config->''categories'')>1000');
 EXECUTE v_definition;
END
$migration$;
COMMIT;
