DO $test$
DECLARE
  v_page oid := 'public._admin_sales_history_page_candidates(uuid,integer,boolean,timestamptz,text,uuid,text,text,text,date,date,date,text,text)'::regprocedure;
  v_source oid := 'public._admin_sales_history_source_records(uuid)'::regprocedure;
  v_admin_check oid := 'public.is_store_admin()'::regprocedure;
  v_oid oid;
  v_config text;
BEGIN
  FOREACH v_oid IN ARRAY ARRAY[v_page, v_source] LOOP
    SELECT coalesce(array_to_string(p.proconfig, ','), '')
      INTO v_config
    FROM pg_proc AS p
    WHERE p.oid = v_oid;

    IF v_config NOT LIKE '%search_path=pg_catalog, public%' THEN
      RAISE EXCEPTION 'Sales history helper % has no pinned search_path: %', v_oid::regprocedure, v_config;
    END IF;

    IF (SELECT p.prosecdef FROM pg_proc AS p WHERE p.oid = v_oid) THEN
      RAISE EXCEPTION 'Sales history helper % unexpectedly became SECURITY DEFINER', v_oid::regprocedure;
    END IF;

    IF has_function_privilege('anon', v_oid, 'EXECUTE')
       OR has_function_privilege('authenticated', v_oid, 'EXECUTE')
       OR has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'Sales history helper % unexpectedly grants direct API-role execution', v_oid::regprocedure;
    END IF;
  END LOOP;

  SELECT coalesce(array_to_string(p.proconfig, ','), '')
    INTO v_config
  FROM pg_proc AS p
  WHERE p.oid = v_admin_check;

  IF v_config NOT LIKE '%search_path=pg_catalog, public, pg_temp%' THEN
    RAISE EXCEPTION 'is_store_admin() has no pinned safe search_path: %', v_config;
  END IF;
END;
$test$;

SELECT 'PASS: sales history helpers have pinned search_path and remain SECURITY INVOKER with no direct API-role EXECUTE grants.' AS result;
