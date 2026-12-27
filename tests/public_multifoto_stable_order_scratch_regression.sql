DO $test$
DECLARE
 v_signature text; v_row jsonb; v_repeat jsonb; v_function oid := 'public.get_public_catalog_multifotos()'::regprocedure;
 v_settings text; v_volatility "char";
 v_expected jsonb := '["products/a/photo-1.webp","products/a/photo-2.webp","products/a/photo-3.webp"]'::jsonb;
BEGIN
 SELECT pg_get_function_result(v_function),coalesce(array_to_string(p.proconfig,','),''),p.provolatile
 INTO v_signature,v_settings,v_volatility FROM pg_proc AS p WHERE p.oid=v_function;
 IF v_settings NOT LIKE '%search_path=pg_catalog, public, pg_temp%' THEN RAISE EXCEPTION 'search_path inseguro: %',v_settings; END IF;
 IF NOT (SELECT p.prosecdef FROM pg_proc AS p WHERE p.oid=v_function) THEN RAISE EXCEPTION 'La RPC debe conservar SECURITY DEFINER.'; END IF;
 IF NOT has_function_privilege('anon',v_function,'EXECUTE') OR NOT has_function_privilege('authenticated',v_function,'EXECUTE')
 OR NOT has_function_privilege('service_role',v_function,'EXECUTE')
 OR EXISTS(SELECT 1 FROM pg_catalog.aclexplode((SELECT coalesce(proacl,acldefault('f',proowner)) FROM pg_proc WHERE oid=v_function)) AS acl WHERE acl.grantee=0 AND acl.privilege_type='EXECUTE') THEN
  RAISE EXCEPTION 'La RPC debe conservar EXECUTE anon/authenticated/service_role sin grant PUBLIC.';
 END IF;
 SELECT to_jsonb(result) INTO v_row FROM public.get_public_catalog_multifotos() AS result WHERE result.id='11111111-1111-4111-8111-111111111111';
 SELECT to_jsonb(result) INTO v_repeat FROM public.get_public_catalog_multifotos() AS result WHERE result.id='11111111-1111-4111-8111-111111111111';
 IF v_row IS NULL OR v_row->'image_paths' IS DISTINCT FROM v_expected OR v_repeat->'image_paths' IS DISTINCT FROM v_expected THEN
  RAISE EXCEPTION 'La galería no conservó el orden estable sort_order/created_at/id: %, %',v_row,v_repeat;
 END IF;
 IF v_signature='TABLE(id uuid, code text, name text, category text, quantity integer, sale_price numeric, image_url text, image_paths text[])' THEN
  IF v_volatility<>'v' OR NOT (v_row ?& ARRAY['id','code','name','category','quantity','sale_price','image_url','image_paths']) OR (SELECT count(*) FROM jsonb_object_keys(v_row))<>8 THEN
   RAISE EXCEPTION 'La firma/volatilidad Production cambió: %, %',v_signature,v_row;
  END IF;
 ELSIF v_signature='TABLE(id uuid, image_paths text[])' THEN
  IF v_volatility<>'s' OR NOT (v_row ?& ARRAY['id','image_paths']) OR (SELECT count(*) FROM jsonb_object_keys(v_row))<>2 THEN
   RAISE EXCEPTION 'La firma/volatilidad Sandbox cambió: %, %',v_signature,v_row;
  END IF;
 ELSE RAISE EXCEPTION 'Firma desconocida: %',v_signature;
 END IF;
END;
$test$;
SELECT 'PASS public_multifoto stable ordering and preserved environment contract' AS result;
