SET search_path = pg_catalog, public;
INSERT INTO auth.users(id) VALUES('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
INSERT INTO public.clients(id,user_id,name,phone) VALUES
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Ana María','300-555-0101');
INSERT INTO public.products(id,user_id,code,name,category,image_url) VALUES
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','PJM-01','Pijama Luna','Píjamas','main.webp'),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','ACC-01','Accesorio','Accesorios','accessory.webp');
INSERT INTO public.sales(id,user_id,product_id,client_id,product_code,product_name,quantity,sale_price,cost_price,sale_date,color,size,archived_at,created_at) VALUES
	  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cccccccc-cccc-4ccc-8ccc-cccccccccccc','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','PJM-01','Pijama Luna',1,60000,35000,'2026-12-24','Rojo','M',NULL,'2026-12-25T04:30:00Z'),
	  ('11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cccccccc-cccc-4ccc-8ccc-cccccccccccc','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','PJM-01','Venta POS archivada',1,60000,35000,'2026-12-24','Rojo','M','2026-12-25T06:00:00Z','2026-12-25T06:00:00Z');
-- El mismo UUID se reutiliza entre tablas fuente para comprobar identidad source+ID.
INSERT INTO public.web_orders(id,customer_name,customer_phone,customer_email,customer_city,customer_address,payment_method,subtotal,shipping,total,items,status,created_at,client_reference,inventory_reference) VALUES
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','Ana María','300-555-0101','ana@example.test','Cali','Calle 1','Contra entrega',120000,0,120000,
   '[{"product_id":"cccccccc-cccc-4ccc-8ccc-cccccccccccc","name":"Pijama Luna","code":"PJM-01","category":"Píjamas","color":"Rojo","size":"M","quantity":2,"price":60000}]'::jsonb,
	   'pendiente','2026-12-25T04:45:00Z','COD-REF-1','COD-INV-1'),
  ('ffffffff-ffff-4fff-8fff-ffffffffffff','Bruno','300-555-0102','bruno@example.test','Cali','Calle 2','Contra entrega',50000,0,50000,
   '[{"product_id":"dddddddd-dddd-4ddd-8ddd-dddddddddddd","name":"Accesorio","code":"ACC-01","category":"Accesorios","quantity":1,"price":50000}]'::jsonb,
	   'confirmado','2026-12-25T04:30:00Z','COD-REF-2','COD-INV-2');
INSERT INTO public.orders(id,reference,customer_name,phone,city,address,items,subtotal,shipping,total,payment_method,payment_status,transaction_id,coupon_code,coupon_discount_total,wompi_reconciliation_required,coupon_reconciliation_required,created_at,updated_at) VALUES
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','WOM-REF-1','Ana María','300-555-0101','Cali','Calle 1',
   '[{"product_id":"cccccccc-cccc-4ccc-8ccc-cccccccccccc","product_name":"Pijama Luna","product_code":"PJM-01","category":"Píjamas","quantity":1,"price":50000}]'::jsonb,
	   50000,10000,60000,'Wompi','APPROVED','tx-1',NULL,0,false,false,'2026-12-25T05:00:00Z','2026-12-25T05:01:00Z'),
	  ('12121212-1212-4121-8121-121212121212','WOM-ARCHIVED','Cliente archivado','300-555-0103','Cali','Calle 3','[]'::jsonb,1000,0,1000,'Wompi','APPROVED','tx-archived',NULL,0,false,false,'2026-12-25T09:00:00Z','2026-12-25T09:00:00Z');
INSERT INTO public.web_orders(id,customer_name,customer_phone,customer_email,customer_city,customer_address,payment_method,subtotal,shipping,total,items,status,created_at,client_reference,inventory_reference) VALUES
	  ('13131313-1313-4131-8131-131313131313','COD archivado','300-555-0104','cod-archive@example.test','Cali','Calle 4','Contraentrega',1000,0,1000,'[]'::jsonb,'pendiente','2026-12-25T10:00:00Z','COD-ARCHIVE-REF','COD-ARCHIVE-REF');
INSERT INTO public.admin_order_archive_entries(source,order_id,restored_at) VALUES
  ('cod','13131313-1313-4131-8131-131313131313',NULL),
  ('wompi','12121212-1212-4121-8121-121212121212',NULL);

SET request.jwt.claim.sub='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
SET test.is_store_admin='true';

DO $test$
DECLARE
  v_first jsonb;
  v_second jsonb;
  v_walk jsonb;
  v_filtered jsonb;
  v_filtered_count jsonb;
  v_options jsonb;
  v_keys integer;
BEGIN
  v_first:=public.admin_list_sales_history_page(2,NULL);
  IF (v_first->>'limit')::integer<>2 OR jsonb_array_length(v_first->'rows')<>2 OR (v_first->>'has_more')::boolean IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'La primera página debe devolver 2 filas de 4 y conservar el cursor: %',v_first;
  END IF;
  IF v_first->'rows'->0->>'source'<>'wompi' OR v_first->'rows'->1->>'source'<>'cod' THEN
    RAISE EXCEPTION 'El orden global inicial por fecha no es determinista: %',v_first->'rows';
  END IF;
  IF v_first->'rows'->0->'row'->>'id' IS DISTINCT FROM v_first->'rows'->1->'row'->>'id' THEN
    RAISE EXCEPTION 'La fixture de identidad source+ID debe compartir el UUID entre tablas.';
  END IF;
  IF v_first->'next_cursor'->>'source'<>'cod' OR v_first->'next_cursor'->>'source_id'<>'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' THEN
    RAISE EXCEPTION 'El cursor de continuación no apunta a la última fila seleccionada: %',v_first->'next_cursor';
  END IF;

  v_second:=public.admin_list_sales_history_page(2,v_first->'next_cursor');
  IF jsonb_array_length(v_second->'rows')<>2 OR (v_second->>'has_more')::boolean IS DISTINCT FROM false OR jsonb_typeof(v_second->'next_cursor') IS DISTINCT FROM 'null' THEN
    RAISE EXCEPTION 'La segunda página debe terminar el recorrido de cuatro filas: %',v_second;
  END IF;
  IF v_second->'rows'->0->>'source'<>'cod' OR v_second->'rows'->1->>'source'<>'pos' THEN
    RAISE EXCEPTION 'El desempate fuente+ID no fue estable para timestamps iguales: %',v_second->'rows';
  END IF;
  IF v_second->'rows'->0->'row'->>'id'<>'ffffffff-ffff-4fff-8fff-ffffffffffff'
     OR v_second->'rows'->1->'row'->>'sale_date'<>'2026-12-24'
     OR v_second->'rows'->1->'row'->>'created_at'<>'2026-12-25T04:30:00+00:00'
     OR (v_second->'rows'->1->'row') ? 'operation_key' THEN
    RAISE EXCEPTION 'COD/POS no preservaron identidad o timestamps originales: %',v_second->'rows';
  END IF;
  v_walk:=(v_first->'rows')||(v_second->'rows');
  SELECT count(DISTINCT (item->>'source')||':'||(item->'row'->>'id')) INTO v_keys FROM jsonb_array_elements(v_walk) item;
  IF jsonb_array_length(v_walk)<>4 OR v_keys<>4 THEN
    RAISE EXCEPTION 'El recorrido keyset debe cubrir cuatro identidades sin duplicados ni omisiones: %',v_walk;
  END IF;
  IF (public.admin_count_sales_history()->>'total_count')::integer<>4 THEN
    RAISE EXCEPTION 'El conteo separado debe excluir POS archivado, COD archivado y Wompi archivado.';
  END IF;

  v_filtered:=public.admin_list_sales_history_page(
    100,NULL,'pijamá','2026-12-24','2026-12-24','2026-12-24','cod','cod:pendiente',
    'contra entrega','id:cccccccc-cccc-4ccc-8ccc-cccccccccccc','pijamas','ANA MARÍA','COD-REF-1'
  );
  v_filtered_count:=public.admin_count_sales_history(
    'pijamá','2026-12-24','2026-12-24','2026-12-24','cod','cod:pendiente',
    'contra entrega','id:cccccccc-cccc-4ccc-8ccc-cccccccccccc','pijamas','ANA MARÍA','COD-REF-1'
  );
  IF (v_filtered_count->>'total_count')::integer<>1 OR jsonb_array_length(v_filtered->'rows')<>1
     OR v_filtered->'rows'->0->>'source'<>'cod' OR (v_filtered->>'has_more')::boolean IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Los filtros AND no devolvieron solo el COD esperado: %, %',v_filtered,v_filtered_count;
  END IF;

  v_options:=public.admin_get_sales_history_filter_options();
  IF v_options->'source_counts'->>'pos'<>'1' OR v_options->'source_counts'->>'cod'<>'2' OR v_options->'source_counts'->>'wompi'<>'1' THEN
    RAISE EXCEPTION 'Los conteos por fuente no excluyeron archivados: %',v_options->'source_counts';
  END IF;
  IF NOT (v_options->'filter_options'->'products' @> '[{"value":"id:cccccccc-cccc-4ccc-8ccc-cccccccccccc"}]'::jsonb)
     OR NOT (v_options->'filter_options'->'categories' @> '[{"value":"pijamas"}]'::jsonb) THEN
    RAISE EXCEPTION 'Las facetas separadas de producto/categoría no se generaron desde registros activos: %',v_options->'filter_options';
  END IF;
END;
$test$;

DO $code_fallback$
DECLARE
  v_page jsonb;
  v_count jsonb;
  v_id uuid := 'abababab-abab-4bab-8bab-abababababab';
BEGIN
  INSERT INTO public.web_orders(id,customer_name,customer_phone,customer_email,customer_city,customer_address,
    payment_method,subtotal,shipping,total,items,status,created_at,client_reference,inventory_reference)
  VALUES(v_id,'Fallback sintético','300-555-0199','fallback@example.test','Cali','Calle sintética',
    'Contra entrega',120000,0,120000,
    '[{"product_code":"PJM-01","name":"Pijama Luna","quantity":1,"price":60000},
      {"product_code":"ACC-01","name":"Accesorio","category":"Accesorios","quantity":1,"price":60000}]'::jsonb,
    'pendiente','2026-12-25T07:00:00Z','COD-CODE-LOOKUP','COD-CODE-LOOKUP');

  v_page:=public.admin_list_sales_history_page(
    p_limit=>100,p_search=>'pijama luna',p_source=>'cod',
    p_product=>'id:cccccccc-cccc-4ccc-8ccc-cccccccccccc',p_category=>'accesorios'
  );
  v_count:=public.admin_count_sales_history(
    p_search=>'pijama luna',p_source=>'cod',
    p_product=>'id:cccccccc-cccc-4ccc-8ccc-cccccccccccc',p_category=>'accesorios'
  );
  IF jsonb_array_length(v_page->'rows')<>1
     OR v_page->'rows'->0->>'source'<>'cod'
     OR (v_count->>'total_count')::integer<>1 THEN
    RAISE EXCEPTION 'El fallback por product_code o los filtros independientes por item cambiaron: %, %',v_page,v_count;
  END IF;
  DELETE FROM public.web_orders WHERE id=v_id;
END;
$code_fallback$;

-- El scratch admite timestamps ausentes aunque el baseline de Production no esté completo
-- en las migraciones versionadas; la RPC debe conservar NULLS LAST y el cursor nulo.
ALTER TABLE public.sales ALTER COLUMN sale_date DROP NOT NULL;
ALTER TABLE public.sales ALTER COLUMN created_at DROP NOT NULL;
INSERT INTO public.sales(id,user_id,product_id,client_id,product_code,product_name,quantity,sale_price,cost_price,sale_date,color,size,archived_at,created_at) VALUES
	  ('22222222-2222-4222-8222-222222222222','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cccccccc-cccc-4ccc-8ccc-cccccccccccc','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','PJM-01','Venta POS sin fecha',1,60000,35000,NULL,'Rojo','M',NULL,NULL);
DO $null_cursor$
DECLARE
  v_first jsonb;
  v_second jsonb;
  v_third jsonb;
BEGIN
  v_first:=public.admin_list_sales_history_page(2,NULL);
  v_second:=public.admin_list_sales_history_page(2,v_first->'next_cursor');
  v_third:=public.admin_list_sales_history_page(2,v_second->'next_cursor');
  IF jsonb_array_length(v_third->'rows')<>1
     OR v_third->'rows'->0->>'source'<>'pos'
     OR v_third->'rows'->0->'row'->>'id'<>'22222222-2222-4222-8222-222222222222'
     OR jsonb_typeof(v_third->'rows'->0->'row'->'sale_date') IS DISTINCT FROM 'null'
     OR jsonb_typeof(v_third->'rows'->0->'row'->'created_at') IS DISTINCT FROM 'null'
     OR (v_third->>'has_more')::boolean IS DISTINCT FROM false
     OR jsonb_typeof(v_third->'next_cursor') IS DISTINCT FROM 'null' THEN
    RAISE EXCEPTION 'El recorrido debe incluir POS sin fechas al final y no inventar timestamps: %',v_third;
  END IF;
END;
$null_cursor$;

DO $acl$
DECLARE
  v_page regprocedure := 'public.admin_list_sales_history_page(integer,jsonb,text,date,date,date,text,text,text,text,text,text,text)'::regprocedure;
  v_count regprocedure := 'public.admin_count_sales_history(text,date,date,date,text,text,text,text,text,text,text)'::regprocedure;
  v_options regprocedure := 'public.admin_get_sales_history_filter_options()'::regprocedure;
  v_signature regprocedure;
BEGIN
  FOREACH v_signature IN ARRAY ARRAY[v_page,v_count,v_options] LOOP
    IF NOT has_function_privilege('authenticated',v_signature,'EXECUTE')
       OR has_function_privilege('anon',v_signature,'EXECUTE')
       OR has_function_privilege('service_role',v_signature,'EXECUTE')
       OR EXISTS (
         SELECT 1 FROM pg_proc p
         CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) AS a
         WHERE p.oid=v_signature AND a.grantee=0 AND a.privilege_type='EXECUTE'
       ) THEN
      RAISE EXCEPTION 'La RPC % debe estar limitada a authenticated y sin EXECUTE de PUBLIC/anon/service_role.',v_signature;
    END IF;
  END LOOP;
END;
$acl$;

SET test.is_store_admin='false';
DO $auth$
BEGIN
  PERFORM public.admin_list_sales_history_page(100,NULL);
  RAISE EXCEPTION 'Una sesión no administradora logró consultar las filas.';
EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
END;
$auth$;
DO $auth$
BEGIN
  PERFORM public.admin_count_sales_history();
  RAISE EXCEPTION 'Una sesión no administradora logró consultar el conteo.';
EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
END;
$auth$;
DO $auth$
BEGIN
  PERFORM public.admin_get_sales_history_filter_options();
  RAISE EXCEPTION 'Una sesión no administradora logró consultar las facetas.';
EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
END;
$auth$;

RESET request.jwt.claim.sub;
RESET test.is_store_admin;
