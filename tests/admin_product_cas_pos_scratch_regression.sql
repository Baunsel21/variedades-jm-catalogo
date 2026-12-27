BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
DO $scratch_admin$
DECLARE
  v_product_id uuid := '11111111-1111-4111-8111-111111111111';
  v_request_id uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  v_snapshot jsonb;
  v_after jsonb;
  v_result jsonb;
  v_repeat jsonb;
  v_conflict jsonb;
  v_bad_patch jsonb;
  v_no_stock jsonb;
  v_new_sale jsonb;
  v_count integer;
  v_quantity integer;
BEGIN
  IF current_setting('server_version') !~ '^17\.' THEN
    RAISE EXCEPTION 'TEST FAILED: el scratch requiere PostgreSQL 17 nativo; server_version=%',current_setting('server_version');
  END IF;

  SELECT to_jsonb(p) INTO v_snapshot FROM public.products AS p WHERE p.id=v_product_id;
  IF v_snapshot IS NULL OR v_snapshot ? 'updated_at' THEN
    RAISE EXCEPTION 'TEST FAILED: fixture no refleja una fila products completa sin updated_at: %',v_snapshot;
  END IF;
  v_result := public.admin_update_product_if_unchanged_secure(
    v_product_id,v_snapshot,
    '{"name":"Producto sintético editado","category":"Novedades","colors":["Azul"],"sizes":["L"],"variants":[{"color":"Azul","size":"L","stock":2}],"quantity":2,"sale_price":31000}'::jsonb
  );
  IF v_result->>'success' IS DISTINCT FROM 'true'
     OR v_result->'product'->>'name' IS DISTINCT FROM 'Producto sintético editado'
     OR v_result->'product'->>'category' IS DISTINCT FROM 'Novedades'
     OR v_result->'product'->>'sale_price' IS DISTINCT FROM '31000' THEN
    RAISE EXCEPTION 'TEST FAILED: CAS válido no guardó/confirmó la fila: %',v_result;
  END IF;
  SELECT to_jsonb(p) INTO v_after FROM public.products AS p WHERE p.id=v_product_id;
  v_conflict := public.admin_update_product_if_unchanged_secure(
    v_product_id,v_snapshot,'{"category":"Cambio obsoleto"}'::jsonb
  );
  IF v_conflict->>'code' IS DISTINCT FROM 'CONFLICT' THEN
    RAISE EXCEPTION 'TEST FAILED: una edición basada en snapshot antiguo no fue rechazada: %',v_conflict;
  END IF;
  IF (SELECT category FROM public.products WHERE id=v_product_id) IS DISTINCT FROM 'Novedades' THEN
    RAISE EXCEPTION 'TEST FAILED: el conflicto sobrescribió una categoría confirmada.';
  END IF;
  v_bad_patch := public.admin_update_product_if_unchanged_secure(
    v_product_id,v_after,'{"user_id":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"}'::jsonb
  );
  IF v_bad_patch->>'code' IS DISTINCT FROM 'INVALID_PATCH' THEN
    RAISE EXCEPTION 'TEST FAILED: CAS permitió cambiar user_id: %',v_bad_patch;
  END IF;
  IF NOT has_function_privilege('authenticated','public.admin_update_product_if_unchanged_secure(uuid,jsonb,jsonb)','EXECUTE')
     OR has_function_privilege('anon','public.admin_update_product_if_unchanged_secure(uuid,jsonb,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED: permisos de CAS no son authenticated-only.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_proc
    WHERE oid = 'public.admin_update_product_if_unchanged_secure(uuid,jsonb,jsonb)'::regprocedure
      AND prosecdef AND proconfig @> ARRAY['search_path=pg_catalog, public, pg_temp']
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_proc
    WHERE oid = 'public.admin_register_inventory_sale_idempotent(uuid,uuid,integer,date,text,text)'::regprocedure
      AND prosecdef AND proconfig @> ARRAY['search_path=pg_catalog, public, pg_temp']
  ) THEN
    RAISE EXCEPTION 'TEST FAILED: las RPC SECURITY DEFINER deben fijar search_path con pg_catalog primero.';
  END IF;

  v_result := public.admin_register_inventory_sale_idempotent(
    v_request_id,v_product_id,1,current_date,'Azul','L'
  );
  v_repeat := public.admin_register_inventory_sale_idempotent(
    v_request_id,v_product_id,1,current_date,'Azul','L'
  );
  IF v_result->>'success' IS DISTINCT FROM 'true' OR v_repeat IS DISTINCT FROM v_result THEN
    RAISE EXCEPTION 'TEST FAILED: repetir el mismo request_id/payload no devolvió el mismo resultado: first %, repeat %',v_result,v_repeat;
  END IF;
  SELECT count(*) INTO v_count FROM public.sales WHERE product_id=v_product_id;
  SELECT quantity INTO v_quantity FROM public.products WHERE id=v_product_id;
  IF v_count<>1 OR v_quantity<>1 THEN
    RAISE EXCEPTION 'TEST FAILED: se duplicó venta POS o el stock cambió de forma inesperada; ventas %, quantity %',v_count,v_quantity;
  END IF;
  v_conflict := public.admin_register_inventory_sale_idempotent(
    v_request_id,v_product_id,2,current_date,'Azul','L'
  );
  IF v_conflict->>'code' IS DISTINCT FROM 'IDEMPOTENCY_KEY_REUSED' THEN
    RAISE EXCEPTION 'TEST FAILED: el mismo identificador aceptó un payload diferente: %',v_conflict;
  END IF;
  v_no_stock := public.admin_register_inventory_sale_idempotent(
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc',v_product_id,2,current_date,'Azul','L'
  );
  IF v_no_stock->>'code' IS DISTINCT FROM 'INSUFFICIENT_STOCK' THEN
    RAISE EXCEPTION 'TEST FAILED: se permitió una venta mayor al stock: %',v_no_stock;
  END IF;
  SELECT count(*) INTO v_count FROM public.sales WHERE product_id=v_product_id;
  IF v_count<>1 THEN RAISE EXCEPTION 'TEST FAILED: la operación sin stock insertó una venta.'; END IF;
  -- (El libro sirevya_private no es legible por authenticated; el runner comprueba
  -- que el fallo no dejó la clave bloqueada con una consulta del propietario.)

  v_new_sale := public.admin_register_inventory_sale_idempotent(
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd',v_product_id,1,current_date,'Azul','L'
  );
  IF v_new_sale->>'success' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'TEST FAILED: una operación nueva con request_id distinto y stock disponible falló: %',v_new_sale;
  END IF;
  SELECT count(*) INTO v_count FROM public.sales WHERE product_id=v_product_id;
  SELECT quantity INTO v_quantity FROM public.products WHERE id=v_product_id;
  IF v_count<>2 OR v_quantity<>0 THEN
    RAISE EXCEPTION 'TEST FAILED: ventas/stock finales no coinciden; ventas %, quantity %',v_count,v_quantity;
  END IF;
  IF has_function_privilege('anon','public.admin_register_inventory_sale_idempotent(uuid,uuid,integer,date,text,text)','EXECUTE')
     OR NOT has_function_privilege('authenticated','public.admin_register_inventory_sale_idempotent(uuid,uuid,integer,date,text,text)','EXECUTE')
     OR has_schema_privilege('authenticated','sirevya_private','USAGE')
     OR EXISTS (
       SELECT 1
       FROM pg_catalog.pg_class AS c
       JOIN pg_catalog.pg_namespace AS n ON n.oid=c.relnamespace
       WHERE n.nspname='sirevya_private'
         AND c.relname='admin_pos_sale_requests'
         AND has_table_privilege('authenticated',c.oid,'SELECT')
     ) THEN
    RAISE EXCEPTION 'TEST FAILED: esquema privado, tabla o grants POS quedan expuestos.';
  END IF;
END
$scratch_admin$;
COMMIT;

BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
DO $scratch_unauthorized$
DECLARE
  v uuid := '11111111-1111-4111-8111-111111111111';
  v_result jsonb;
  v_snapshot jsonb;
  v_pos jsonb;
BEGIN
  SELECT to_jsonb(p) INTO v_snapshot FROM public.products p WHERE p.id=v;
  v_result := public.admin_update_product_if_unchanged_secure(v,v_snapshot,'{"name":"No autorizado"}'::jsonb);
  v_pos := public.admin_register_inventory_sale_idempotent(
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',v,1,current_date,'',''
  );
  IF v_result->>'code' IS DISTINCT FROM 'FORBIDDEN' OR v_pos->>'code' IS DISTINCT FROM 'FORBIDDEN' THEN
    RAISE EXCEPTION 'TEST FAILED: usuario no autorizado alcanzó una mutación: CAS %, POS %',v_result,v_pos;
  END IF;
  IF (SELECT name FROM public.products WHERE id=v) IS DISTINCT FROM 'Producto sintético editado'
     OR (SELECT quantity FROM public.products WHERE id=v)<>0 THEN
    RAISE EXCEPTION 'TEST FAILED: una operación no autorizada cambió el fixture.';
  END IF;
END
$scratch_unauthorized$;
COMMIT;

SELECT 'PASS admin_product_cas_pos_scratch_regression' AS result;
