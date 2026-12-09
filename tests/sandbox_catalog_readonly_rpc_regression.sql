DO $regression$
DECLARE
  v_base_rows jsonb;
  v_readonly_rows jsonb;
  v_base_volatility "char";
  v_result_count integer;
BEGIN
  SELECT p.provolatile
    INTO v_base_volatility
    FROM pg_catalog.pg_proc AS p
   WHERE p.oid = 'public.get_public_catalog()'::regprocedure;
  IF v_base_volatility IS DISTINCT FROM 's' THEN
    RAISE EXCEPTION 'La RPC base del catálogo no es STABLE.';
  END IF;

  SELECT jsonb_agg(to_jsonb(row_data) ORDER BY row_data.category, row_data.name, row_data.id)
    INTO v_base_rows
    FROM public.get_public_catalog() AS row_data;
  SELECT jsonb_agg(to_jsonb(row_data) ORDER BY row_data.category, row_data.name, row_data.id)
    INTO v_readonly_rows
    FROM public.get_public_catalog_readonly() AS row_data;
  IF v_readonly_rows IS DISTINCT FROM v_base_rows THEN
    RAISE EXCEPTION 'La RPC GET no conservó exactamente las filas y valores de la RPC base.';
  END IF;

  SELECT count(*) INTO v_result_count FROM public.get_public_catalog_readonly();
  IF v_result_count <> 2 THEN
    RAISE EXCEPTION 'La RPC GET devolvió % filas; se esperaban las dos filas scratch.', v_result_count;
  END IF;

  IF NOT has_function_privilege('anon', 'public.get_public_catalog_readonly()', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.get_public_catalog_readonly()', 'EXECUTE')
     OR has_function_privilege('service_role', 'public.get_public_catalog_readonly()', 'EXECUTE') THEN
    RAISE EXCEPTION 'El ACL de la RPC GET es demasiado amplio o bloquea los roles públicos esperados.';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM pg_catalog.pg_proc AS p
      CROSS JOIN LATERAL pg_catalog.aclexplode(
        COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))
      ) AS acl
     WHERE p.oid = 'public.get_public_catalog_readonly()'::regprocedure
       AND acl.grantee = 0
       AND acl.privilege_type = 'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'PUBLIC conserva EXECUTE sobre la RPC GET del catálogo.';
  END IF;
END;
$regression$;
