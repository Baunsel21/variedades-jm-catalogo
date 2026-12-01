\set ON_ERROR_STOP on
DO $$
DECLARE
  v_result jsonb;
  v_before integer[];
  v_after integer[];
  v_function oid := 'public.admin_reorder_categories(bigint[])'::regprocedure;
BEGIN
  IF NOT has_function_privilege('authenticated', v_function, 'EXECUTE') THEN
    RAISE EXCEPTION 'authenticated must have EXECUTE';
  END IF;
  IF has_function_privilege('anon', v_function, 'EXECUTE') THEN
    RAISE EXCEPTION 'anon must not have EXECUTE';
  END IF;
  IF EXISTS (
    SELECT 1 FROM aclexplode((SELECT proacl FROM pg_proc WHERE oid=v_function))
    WHERE grantee=0 AND privilege_type='EXECUTE'
  ) THEN
    RAISE EXCEPTION 'PUBLIC must not have EXECUTE';
  END IF;
  IF NOT (SELECT prosecdef FROM pg_proc WHERE oid=v_function) THEN
    RAISE EXCEPTION 'function must remain SECURITY DEFINER';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p, unnest(p.proconfig) cfg
    WHERE p.oid=v_function AND cfg LIKE 'search_path=public, pg_temp%'
  ) THEN
    RAISE EXCEPTION 'fixed search_path missing';
  END IF;

  -- A logged-in non-admin must be rejected without changing any category.
  PERFORM set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',false);
  SELECT array_agg(sort_order ORDER BY id) INTO v_before FROM public.categories;
  v_result := public.admin_reorder_categories(ARRAY[30,10,20]::bigint[]);
  IF coalesce((v_result->>'success')::boolean,true) THEN RAISE EXCEPTION 'non-admin was accepted: %',v_result; END IF;
  SELECT array_agg(sort_order ORDER BY id) INTO v_after FROM public.categories;
  IF v_after IS DISTINCT FROM v_before THEN RAISE EXCEPTION 'non-admin changed category order'; END IF;

  PERFORM set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
  -- Reject malformed/stale lists, preserving the prior order after every call.
  SELECT array_agg(sort_order ORDER BY id) INTO v_before FROM public.categories;
  v_result := public.admin_reorder_categories(NULL::bigint[]);
  IF coalesce((v_result->>'success')::boolean,true) THEN RAISE EXCEPTION 'NULL list accepted'; END IF;
  v_result := public.admin_reorder_categories(ARRAY[]::bigint[]);
  IF coalesce((v_result->>'success')::boolean,true) THEN RAISE EXCEPTION 'empty list accepted'; END IF;
  v_result := public.admin_reorder_categories(ARRAY[10,NULL,30]::bigint[]);
  IF coalesce((v_result->>'success')::boolean,true) THEN RAISE EXCEPTION 'NULL id accepted'; END IF;
  v_result := public.admin_reorder_categories(ARRAY[10,10,30]::bigint[]);
  IF coalesce((v_result->>'success')::boolean,true) THEN RAISE EXCEPTION 'duplicate id accepted'; END IF;
  v_result := public.admin_reorder_categories(ARRAY[10,30]::bigint[]);
  IF coalesce((v_result->>'success')::boolean,true) THEN RAISE EXCEPTION 'incomplete list accepted'; END IF;
  v_result := public.admin_reorder_categories(ARRAY[10,20,999]::bigint[]);
  IF coalesce((v_result->>'success')::boolean,true) THEN RAISE EXCEPTION 'unknown id accepted'; END IF;
  SELECT array_agg(sort_order ORDER BY id) INTO v_after FROM public.categories;
  IF v_after IS DISTINCT FROM v_before THEN RAISE EXCEPTION 'invalid list changed category order'; END IF;

  -- Exact complete permutation succeeds and maps ordinal positions to sort_order.
  v_result := public.admin_reorder_categories(ARRAY[30,10,20]::bigint[]);
  IF NOT coalesce((v_result->>'success')::boolean,false) THEN RAISE EXCEPTION 'valid reorder failed: %',v_result; END IF;
  IF (SELECT sort_order FROM public.categories WHERE id=30) <> 100
     OR (SELECT sort_order FROM public.categories WHERE id=10) <> 200
     OR (SELECT sort_order FROM public.categories WHERE id=20) <> 300 THEN
    RAISE EXCEPTION 'valid reorder produced unexpected order values';
  END IF;
  IF (v_result->>'categories_updated')::integer <> 3 THEN
    RAISE EXCEPTION 'unexpected updated count: %',v_result;
  END IF;
END $$;
\echo 'PASS: category reorder migration, authorization, ACL, SECURITY DEFINER/search_path, invalid-list no-op guarantees, and exact atomic permutation.'
