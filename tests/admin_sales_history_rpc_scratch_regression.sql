SET search_path = pg_catalog, public;
INSERT INTO auth.users(id) VALUES('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
INSERT INTO public.clients(id,user_id,name,phone) VALUES
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Ana María','300-555-0101');
INSERT INTO public.products(id,user_id,code,name,category,image_url) VALUES
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','PJM-01','Pijama Luna','Píjamas','main.webp'),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','ACC-01','Accesorio','Accesorios','accessory.webp');
INSERT INTO public.sales(id,user_id,product_id,client_id,product_code,product_name,quantity,sale_price,cost_price,sale_date,color,size,operation_key,archived_at,created_at) VALUES
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cccccccc-cccc-4ccc-8ccc-cccccccccccc','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','PJM-01','Pijama Luna',1,60000,35000,'2026-12-24','Rojo','M',NULL,NULL,'2026-12-25T04:30:00Z'),
  ('11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cccccccc-cccc-4ccc-8ccc-cccccccccccc','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','PJM-01','Venta POS archivada',1,60000,35000,'2026-12-24','Rojo','M',NULL,'2026-12-25T06:00:00Z','2026-12-25T06:00:00Z');
-- El mismo UUID se reutiliza entre tablas fuente para comprobar identidad source:id.
INSERT INTO public.web_orders(id,customer_name,customer_phone,customer_email,customer_city,customer_address,payment_method,subtotal,shipping,total,items,status,created_at,client_reference,inventory_reference,archived_at) VALUES
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','Ana María','300-555-0101','ana@example.test','Cali','Calle 1','Contra entrega',120000,0,120000,
   '[{"product_id":"cccccccc-cccc-4ccc-8ccc-cccccccccccc","name":"Pijama Luna","code":"PJM-01","category":"Píjamas","color":"Rojo","size":"M","quantity":2,"price":60000}]'::jsonb,
   'pendiente','2026-12-25T04:45:00Z','COD-REF-1','COD-INV-1',NULL),
  ('ffffffff-ffff-4fff-8fff-ffffffffffff','Bruno','300-555-0102','bruno@example.test','Cali','Calle 2','Contra entrega',50000,0,50000,
   '[{"product_id":"dddddddd-dddd-4ddd-8ddd-dddddddddddd","name":"Accesorio","code":"ACC-01","category":"Accesorios","quantity":1,"price":50000}]'::jsonb,
   'confirmado','2026-12-25T04:30:00Z','COD-REF-2','COD-INV-2',NULL);
INSERT INTO public.orders(id,reference,customer_name,phone,city,address,items,subtotal,shipping,total,payment_method,payment_status,transaction_id,coupon_code,coupon_discount_total,wompi_reconciliation_required,coupon_reconciliation_required,created_at,updated_at,archived_at) VALUES
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','WOM-REF-1','Ana María','300-555-0101','Cali','Calle 1',
   '[{"product_id":"cccccccc-cccc-4ccc-8ccc-cccccccccccc","product_name":"Pijama Luna","product_code":"PJM-01","category":"Píjamas","quantity":1,"price":50000}]'::jsonb,
   50000,10000,60000,'Wompi','APPROVED','tx-1',NULL,0,false,false,'2026-12-25T05:00:00Z','2026-12-25T05:01:00Z',NULL),
  ('12121212-1212-4121-8121-121212121212','WOM-ARCHIVED','Cliente archivado','300-555-0103','Cali','Calle 3','[]'::jsonb,1000,0,1000,'Wompi','APPROVED','tx-archived',NULL,0,false,false,'2026-12-25T09:00:00Z','2026-12-25T09:00:00Z',NULL);
INSERT INTO public.web_orders(id,customer_name,customer_phone,customer_email,customer_city,customer_address,payment_method,subtotal,shipping,total,items,status,created_at,client_reference,inventory_reference,archived_at) VALUES
  ('13131313-1313-4131-8131-131313131313','COD archivado','300-555-0104','cod-archive@example.test','Cali','Calle 4','Contra entrega',1000,0,1000,'[]'::jsonb,'pendiente','2026-12-25T10:00:00Z','COD-ARCHIVE-REF','COD-ARCHIVE-REF',NULL);
INSERT INTO public.admin_order_archive_entries(source,order_id,restored_at) VALUES
  ('cod','13131313-1313-4131-8131-131313131313',NULL),
  ('wompi','12121212-1212-4121-8121-121212121212',NULL);

SET request.jwt.claim.sub='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
SET test.is_store_admin='true';

DO $test$
DECLARE
  v_first jsonb;
  v_second jsonb;
  v_filtered jsonb;
  v_full jsonb;
BEGIN
  v_first:=public.admin_list_sales_history(2,0);
  IF (v_first->>'total_count')::integer<>4 OR jsonb_array_length(v_first->'rows')<>2 THEN
    RAISE EXCEPTION 'La primera página debe devolver exactamente dos de cuatro filas activas: %',v_first;
  END IF;
  IF v_first->'rows'->0->>'source'<>'wompi' OR v_first->'rows'->1->>'source'<>'cod' THEN
    RAISE EXCEPTION 'El orden global por created_at descendente no es determinista: %',v_first->'rows';
  END IF;
  IF v_first->'rows'->0->'row'->>'id' IS DISTINCT FROM v_first->'rows'->1->'row'->>'id' THEN
    RAISE EXCEPTION 'La fixture de identidad source+ID debe compartir el UUID entre tablas.';
  END IF;

  v_second:=public.admin_list_sales_history(2,2);
  IF (v_second->>'total_count')::integer<>4 OR jsonb_array_length(v_second->'rows')<>2 THEN
    RAISE EXCEPTION 'El offset 2 debe devolver la segunda página completa: %',v_second;
  END IF;
  IF v_second->'rows'->0->>'source'<>'cod' OR v_second->'rows'->1->>'source'<>'pos' THEN
    RAISE EXCEPTION 'El desempate fuente+ID no fue estable para timestamps iguales: %',v_second->'rows';
  END IF;
  IF v_second->'rows'->1->'row'->>'sale_date'<>'2026-12-24'
     OR v_second->'rows'->1->'row'->>'created_at'<>'2026-12-25T04:30:00+00:00' THEN
    RAISE EXCEPTION 'POS no conservó sale_date y created_at originales: %',v_second->'rows'->1->'row';
  END IF;

  v_filtered:=public.admin_list_sales_history(
    100,0,'pijamá','2026-12-24','2026-12-24','2026-12-24','cod','cod:pendiente',
    'contra entrega','id:cccccccc-cccc-4ccc-8ccc-cccccccccccc','pijamas','ANA MARÍA','COD-REF-1'
  );
  IF (v_filtered->>'total_count')::integer<>1 OR jsonb_array_length(v_filtered->'rows')<>1
     OR v_filtered->'rows'->0->>'source'<>'cod' THEN
    RAISE EXCEPTION 'Los filtros AND no devolvieron solo el COD esperado: %',v_filtered;
  END IF;

  v_full:=public.admin_list_sales_history(500,0);
  IF (v_full->>'limit')::integer<>100 OR jsonb_array_length(v_full->'rows')<>4 THEN
    RAISE EXCEPTION 'El límite RPC no se acotó a 100 o devolvió archivados: %',v_full;
  END IF;
  IF v_full->'source_counts'->>'pos'<>'1' OR v_full->'source_counts'->>'cod'<>'2' OR v_full->'source_counts'->>'wompi'<>'1' THEN
    RAISE EXCEPTION 'Los conteos por fuente no excluyeron archivados correctamente: %',v_full->'source_counts';
  END IF;
  IF NOT (v_full->'filter_options'->'products' @> '[{"value":"id:cccccccc-cccc-4ccc-8ccc-cccccccccccc"}]'::jsonb)
     OR NOT (v_full->'filter_options'->'categories' @> '[{"value":"pijamas"}]'::jsonb) THEN
    RAISE EXCEPTION 'Las facetas de producto/categoría no se generaron desde los registros activos: %',v_full->'filter_options';
  END IF;
END;
$test$;

DO $acl$
DECLARE v_signature regprocedure := 'public.admin_list_sales_history(integer,integer,text,date,date,date,text,text,text,text,text,text,text)'::regprocedure;
BEGIN
  IF NOT has_function_privilege('authenticated',v_signature,'EXECUTE')
     OR has_function_privilege('anon',v_signature,'EXECUTE')
     OR has_function_privilege('service_role',v_signature,'EXECUTE') THEN
    RAISE EXCEPTION 'Los grants de la RPC paginada no están limitados a authenticated.';
  END IF;
END;
$acl$;

SET test.is_store_admin='false';
DO $auth$
BEGIN
  PERFORM public.admin_list_sales_history(100,0);
  RAISE EXCEPTION 'Una sesión no administradora logró consultar el historial.';
EXCEPTION WHEN SQLSTATE '42501' THEN
  NULL;
END;
$auth$;

RESET request.jwt.claim.sub;
RESET test.is_store_admin;
