\set ON_ERROR_STOP on

DO $acl$
DECLARE
  v_fn regprocedure;
  v_table regclass;
  v_privilege text;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY[
    'public.admin_adjust_inventory_movement_secure(uuid,text,integer,text,text,text,uuid)'::regprocedure,
    'public.admin_register_inventory_sale_secure(uuid,integer,date,text,text,uuid)'::regprocedure,
    'public.admin_delete_product_secure(uuid)'::regprocedure,
    'public.admin_update_web_order_status_secure(uuid,text)'::regprocedure,
    'public.admin_upsert_product_cost(uuid,text,numeric,numeric,numeric,date)'::regprocedure,
    'public.admin_preview_history_archive(text,date,date)'::regprocedure,
    'public.admin_archive_sales(text)'::regprocedure,
    'public.admin_archive_sales(date,date,text)'::regprocedure,
    'public.admin_archive_expenses(date,date,text)'::regprocedure,
    'public.admin_restore_latest_sales_archive()'::regprocedure,
    'public.admin_restore_latest_expenses_archive()'::regprocedure
  ] LOOP
    IF (SELECT prosecdef FROM pg_proc WHERE oid=v_fn::oid) IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'TEST FAILED: % no es SECURITY DEFINER',v_fn;
    END IF;
    IF has_function_privilege('authenticated',v_fn,'EXECUTE') IS DISTINCT FROM true
       OR has_function_privilege('anon',v_fn,'EXECUTE') IS DISTINCT FROM false
       OR has_function_privilege('service_role',v_fn,'EXECUTE') IS DISTINCT FROM false THEN
      RAISE EXCEPTION 'TEST FAILED: ACL no mínimo de %',v_fn;
    END IF;
  END LOOP;
  IF has_table_privilege('authenticated','public.web_orders','UPDATE')
     OR has_table_privilege('authenticated','public.web_orders','INSERT')
     OR has_table_privilege('authenticated','public.web_orders','DELETE') THEN
    RAISE EXCEPTION 'TEST FAILED: escritura directa en web_orders continúa permitida';
  END IF;
  IF has_table_privilege('authenticated','public.inventory_movements','INSERT')
     OR has_table_privilege('authenticated','public.inventory_movements','UPDATE')
     OR has_table_privilege('authenticated','public.inventory_movements','DELETE') THEN
    RAISE EXCEPTION 'TEST FAILED: escritura directa en inventory_movements continúa permitida';
  END IF;
  IF has_function_privilege('authenticated','public._sirevya_finalize_cod_inventory_reference(text)','EXECUTE')
     OR has_function_privilege('authenticated','public._sirevya_release_cod_inventory_reference(text)','EXECUTE')
     OR has_function_privilege('authenticated','public._sirevya_reserved_quantity(uuid,text,text,boolean)','EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED: un helper interno se expuso a authenticated';
  END IF;
  IF has_function_privilege('anon','public._sirevya_record_product_cost_history()','EXECUTE')
     OR has_function_privilege('authenticated','public._sirevya_record_product_cost_history()','EXECUTE')
     OR has_function_privilege('service_role','public._sirevya_record_product_cost_history()','EXECUTE')
     OR has_function_privilege('anon','public._sirevya_expense_supplier_owner()','EXECUTE')
     OR has_function_privilege('authenticated','public._sirevya_expense_supplier_owner()','EXECUTE')
     OR has_function_privilege('service_role','public._sirevya_expense_supplier_owner()','EXECUTE')
     OR has_function_privilege('service_role','public._sirevya_history_range_valid(date,date)','EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED: service_role puede ejecutar un helper financiero interno';
  END IF;
  FOREACH v_table IN ARRAY ARRAY[
    'public.orders'::regclass,
    'public.store_settings'::regclass,
    'public.storefront_cod_settings'::regclass,
    'public.storefront_product_combos'::regclass,
    'public.storefront_shipping_rule_destinations'::regclass,
    'public.storefront_shipping_rules'::regclass,
    'public.storefront_shipping_settings'::regclass,
    'public.storefront_wompi_payment_attempts'::regclass
  ] LOOP
    FOREACH v_privilege IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'] LOOP
      IF has_table_privilege('anon',v_table,v_privilege)
         OR has_table_privilege('authenticated',v_table,v_privilege) THEN
        RAISE EXCEPTION 'TEST FAILED: % conserva % para anon/authenticated',v_table,v_privilege;
      END IF;
    END LOOP;
  END LOOP;
END;
$acl$;

-- Semilla deliberadamente cruzada solo en scratch para probar que RLS protege perfiles cuyo producto pertenece a otro usuario.
INSERT INTO public.product_cost_profiles(user_id,product_id,variant_key,purchase_cost,import_cost,other_cost,effective_from)
VALUES('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','10000000-0000-4000-8000-000000000013','',123,4,5,current_date);

-- La ausencia de un usuario autenticado/admin no produce efectos.
BEGIN;
SET LOCAL ROLE authenticated;
RESET request.jwt.claim.sub;
DO $unauthorized$
DECLARE v jsonb;
BEGIN
  v:=public.admin_adjust_inventory_movement_secure('10000000-0000-4000-8000-000000000001','entrada',1,'no admin','','','40000000-0000-4000-8000-000000000001');
  IF v->>'success'<>'false' OR v->>'code'<>'ADMIN_REQUIRED' THEN RAISE EXCEPTION 'TEST FAILED: movimiento sin admin: %',v; END IF;
  v:=public.admin_register_inventory_sale_secure('10000000-0000-4000-8000-000000000001',1,current_date,'','', '40000000-0000-4000-8000-000000000002');
  IF v->>'success'<>'false' OR v->>'code'<>'ADMIN_REQUIRED' THEN RAISE EXCEPTION 'TEST FAILED: venta sin admin: %',v; END IF;
  v:=public.admin_delete_product_secure('10000000-0000-4000-8000-000000000004');
  IF v->>'success'<>'false' OR v->>'code'<>'ADMIN_REQUIRED' THEN RAISE EXCEPTION 'TEST FAILED: borrado sin admin: %',v; END IF;
  v:=public.admin_update_web_order_status_secure('30000000-0000-4000-8000-000000000001','confirmado');
  IF v->>'success'<>'false' OR v->>'code'<>'ORDER_STATUS_UNAUTHORIZED' THEN RAISE EXCEPTION 'TEST FAILED: estado sin admin: %',v; END IF;
END;
$unauthorized$;
ROLLBACK;

-- Todos los cambios de prueba ocurren dentro de una base scratch descartable.
BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
DO $functional$
DECLARE
  v jsonb;
  v2 jsonb;
  v_supplier uuid;
  v_sale_count integer;
  v_cost_count integer;
  v_blocked boolean := false;
  v_affected integer := 0;
BEGIN
  -- POS: stock, venta y ledger son atómicos; repetición no descuenta de nuevo.
  v:=public.admin_register_inventory_sale_secure('10000000-0000-4000-8000-000000000001',2,current_date,'','', '40000000-0000-4000-8000-000000000001');
  IF v->>'success'<>'true' THEN RAISE EXCEPTION 'TEST FAILED: venta POS: %',v; END IF;
  v2:=public.admin_register_inventory_sale_secure('10000000-0000-4000-8000-000000000001',2,current_date,'','', '40000000-0000-4000-8000-000000000001');
  IF v2->>'success'<>'true' OR v2->>'idempotent_replay'<>'true' THEN RAISE EXCEPTION 'TEST FAILED: replay POS: %',v2; END IF;

  -- Ajuste: una salida válida se registra una sola vez; stock reservado no se consume.
  v:=public.admin_adjust_inventory_movement_secure('10000000-0000-4000-8000-000000000001','salida',3,'Ajuste TEST','','','40000000-0000-4000-8000-000000000003');
  IF v->>'success'<>'true' THEN RAISE EXCEPTION 'TEST FAILED: movimiento válido: %',v; END IF;
  v2:=public.admin_adjust_inventory_movement_secure('10000000-0000-4000-8000-000000000001','salida',3,'Ajuste TEST','','','40000000-0000-4000-8000-000000000003');
  IF v2->>'success'<>'true' OR v2->>'idempotent_replay'<>'true' THEN RAISE EXCEPTION 'TEST FAILED: replay movimiento: %',v2; END IF;
  v:=public.admin_adjust_inventory_movement_secure('10000000-0000-4000-8000-000000000001','salida',2,'Excede TEST','','','40000000-0000-4000-8000-000000000004');
  IF v->>'success'<>'false' OR v->>'code'<>'INSUFFICIENT_UNRESERVED_STOCK' THEN RAISE EXCEPTION 'TEST FAILED: salida sobre disponible: %',v; END IF;
  v:=public.admin_adjust_inventory_movement_secure('10000000-0000-4000-8000-000000000001','ajuste',3,'Bajo reserva','','','40000000-0000-4000-8000-000000000005');
  IF v->>'success'<>'false' OR v->>'code'<>'ADJUSTMENT_BELOW_RESERVED_STOCK' THEN RAISE EXCEPTION 'TEST FAILED: ajuste debajo de reserva: %',v; END IF;

  -- Una variante respeta reservas; salida ambigua por duplicados se rechaza.
  v:=public.admin_register_inventory_sale_secure('10000000-0000-4000-8000-000000000002',2,current_date,'Rojo','M','40000000-0000-4000-8000-000000000006');
  IF v->>'success'<>'false' OR v->>'code'<>'INSUFFICIENT_UNRESERVED_STOCK' THEN RAISE EXCEPTION 'TEST FAILED: venta excede variante reservada: %',v; END IF;
  v:=public.admin_register_inventory_sale_secure('10000000-0000-4000-8000-000000000002',1,current_date,'Rojo','M','40000000-0000-4000-8000-000000000007');
  IF v->>'success'<>'true' THEN RAISE EXCEPTION 'TEST FAILED: venta válida de variante: %',v; END IF;
  -- Replay idéntico de una salida con variante devuelve el mismo movimiento y no vuelve a descontar.
  v:=public.admin_adjust_inventory_movement_secure('10000000-0000-4000-8000-000000000002','salida',1,'Salida variante TEST','Azul','S','40000000-0000-4000-8000-000000000010');
  IF v->>'success'<>'true' THEN RAISE EXCEPTION 'TEST FAILED: salida de variante para replay: %',v; END IF;
  v2:=public.admin_adjust_inventory_movement_secure('10000000-0000-4000-8000-000000000002','salida',1,'Salida variante TEST','Azul','S','40000000-0000-4000-8000-000000000010');
  IF v2->>'success'<>'true' OR v2->>'idempotent_replay'<>'true'
     OR v2->>'movement_id'<>v->>'movement_id' OR v2->>'stock_after'<>v->>'stock_after' THEN
    RAISE EXCEPTION 'TEST FAILED: replay idéntico de variante debe reutilizar movimiento sin segunda salida: %',v2;
  END IF;
  v2:=public.admin_adjust_inventory_movement_secure('10000000-0000-4000-8000-000000000002','salida',2,'Salida variante TEST','Azul','S','40000000-0000-4000-8000-000000000010');
  IF v2->>'success'<>'false' OR v2->>'code'<>'INVENTORY_REQUEST_ID_REUSED' THEN
    RAISE EXCEPTION 'TEST FAILED: clave de movimiento variante reutilizada con cantidad distinta: %',v2;
  END IF;
  v:=public.admin_adjust_inventory_movement_secure('10000000-0000-4000-8000-000000000003','entrada',1,'Variante duplicada','Rojo','M','40000000-0000-4000-8000-000000000008');
  IF v->>'success'<>'false' OR v->>'code'<>'VARIANT_AMBIGUOUS' THEN RAISE EXCEPTION 'TEST FAILED: variante ambigua: %',v; END IF;

  -- No se borra un producto con reservas; uno sin reservas se puede borrar y mantiene snapshots.
  v:=public.admin_delete_product_secure('10000000-0000-4000-8000-000000000001');
  IF v->>'success'<>'false' OR v->>'code'<>'PRODUCT_HAS_RESERVATION_HISTORY' THEN RAISE EXCEPTION 'TEST FAILED: producto reservado: %',v; END IF;
  v:=public.admin_register_inventory_sale_secure('10000000-0000-4000-8000-000000000004',1,current_date,'','', '40000000-0000-4000-8000-000000000009');
  IF v->>'success'<>'true' THEN RAISE EXCEPTION 'TEST FAILED: venta para snapshot: %',v; END IF;
  v:=public.admin_delete_product_secure('10000000-0000-4000-8000-000000000004');
  IF v->>'success'<>'true' THEN RAISE EXCEPTION 'TEST FAILED: borrado seguro sin reservas: %',v; END IF;

  -- RLS de costos impide vincular, editar o borrar perfiles de productos de otro usuario.
  BEGIN
    INSERT INTO public.product_cost_profiles(user_id,product_id,variant_key,purchase_cost,import_cost,other_cost,effective_from)
    VALUES(auth.uid(),'10000000-0000-4000-8000-000000000013','unauthorized-insert',10,0,0,current_date);
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked:=true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'TEST FAILED: RLS aceptó INSERT de costo para producto ajeno'; END IF;
  UPDATE public.product_cost_profiles SET purchase_cost=999
   WHERE user_id=auth.uid() AND product_id='10000000-0000-4000-8000-000000000013' AND variant_key='';
  GET DIAGNOSTICS v_affected=ROW_COUNT;
  IF v_affected<>0 THEN RAISE EXCEPTION 'TEST FAILED: RLS permitió UPDATE de costo para producto ajeno'; END IF;
  DELETE FROM public.product_cost_profiles
   WHERE user_id=auth.uid() AND product_id='10000000-0000-4000-8000-000000000013' AND variant_key='';
  GET DIAGNOSTICS v_affected=ROW_COUNT;
  IF v_affected<>0 THEN RAISE EXCEPTION 'TEST FAILED: RLS permitió DELETE de costo para producto ajeno'; END IF;

  -- Costos/historial y archivado/restauración reversible de registros TEST.
  PERFORM public.admin_upsert_product_cost('10000000-0000-4000-8000-000000000001','',8000,500,250,current_date);
  SELECT count(*) INTO v_cost_count FROM public.product_cost_profiles WHERE product_id='10000000-0000-4000-8000-000000000001';
  IF v_cost_count<>1 OR (SELECT count(*) FROM public.product_cost_history WHERE product_id='10000000-0000-4000-8000-000000000001')<>1 THEN RAISE EXCEPTION 'TEST FAILED: perfil/historial de costo'; END IF;
  v:=public.admin_preview_history_archive('sales',current_date,current_date);
  IF v->>'success'<>'true' OR (v->>'affected_count')::integer<>3 THEN RAISE EXCEPTION 'TEST FAILED: preview de ventas: %',v; END IF;
  v:=public.admin_archive_sales(current_date,current_date,'ARCHIVAR VENTAS');
  IF v->>'success'<>'true' OR (v->>'archived_count')::integer<>3 THEN RAISE EXCEPTION 'TEST FAILED: archivo reversible de ventas: %',v; END IF;
  v:=public.admin_restore_latest_sales_archive();
  IF v->>'success'<>'true' OR (v->>'restored_count')::integer<>3 THEN RAISE EXCEPTION 'TEST FAILED: restauración de ventas: %',v; END IF;
  INSERT INTO public.suppliers(user_id,name,phone,contact,note)
    VALUES(auth.uid(),'Proveedor TEST','3000000000','','') RETURNING id INTO v_supplier;
  INSERT INTO public.expenses(user_id,concept,amount,expense_date,category,supplier_id)
    VALUES(auth.uid(),'Gasto TEST',12000,current_date,'TEST',v_supplier);
  v:=public.admin_archive_expenses(current_date,current_date,'ARCHIVAR GASTOS');
  IF v->>'success'<>'true' OR (v->>'archived_count')::integer<>1 THEN RAISE EXCEPTION 'TEST FAILED: archivo reversible de gastos: %',v; END IF;
  v:=public.admin_restore_latest_expenses_archive();
  IF v->>'success'<>'true' OR (v->>'restored_count')::integer<>1 THEN RAISE EXCEPTION 'TEST FAILED: restauración de gastos: %',v; END IF;

  -- Confirmación COD descuenta una vez solo el pedido destino y convierte su referencia.
  v:=public.admin_update_web_order_status_secure('30000000-0000-4000-8000-000000000001','confirmado');
  IF v->>'success'<>'true' OR v->>'inventory_state'<>'converted' THEN RAISE EXCEPTION 'TEST FAILED: confirmación COD: %',v; END IF;
  v2:=public.admin_update_web_order_status_secure('30000000-0000-4000-8000-000000000001','confirmado');
  IF v2->>'success'<>'true' OR v2->>'unchanged'<>'true' THEN RAISE EXCEPTION 'TEST FAILED: replay estado COD: %',v2; END IF;

  -- El rechazo libera solo la referencia del pedido y no cambia el stock ni otra reserva.
  v:=public.admin_update_web_order_status_secure('30000000-0000-4000-8000-000000000002','rechazado');
  IF v->>'success'<>'true' OR v->>'inventory_state'<>'released' THEN RAISE EXCEPTION 'TEST FAILED: rechazo COD: %',v; END IF;

  -- No se aprueban reservas vencidas ni discrepancias de ledger, ni se toca un pedido online.
  v:=public.admin_update_web_order_status_secure('30000000-0000-4000-8000-000000000004','confirmado');
  IF v->>'success'<>'false' OR v->>'code'<>'COD_RESERVATION_NOT_ACTIVE' THEN RAISE EXCEPTION 'TEST FAILED: confirmación con reserva vencida: %',v; END IF;
  v:=public.admin_update_web_order_status_secure('30000000-0000-4000-8000-000000000005','confirmado');
  IF v->>'success'<>'false' OR v->>'code'<>'COD_RESERVATION_LEDGER_MISSING' THEN RAISE EXCEPTION 'TEST FAILED: ledger de reserva convertida ausente: %',v; END IF;
  v:=public.admin_update_web_order_status_secure('30000000-0000-4000-8000-000000000007','confirmado');
  IF v->>'success'<>'true' OR v->>'inventory_state'<>'converted' THEN RAISE EXCEPTION 'TEST FAILED: conversión legacy PENDING: %',v; END IF;
  v:=public.admin_update_web_order_status_secure('30000000-0000-4000-8000-000000000008','confirmado');
  IF v->>'success'<>'false' OR v->>'code'<>'COD_RESERVATION_NOT_ACTIVE' THEN RAISE EXCEPTION 'TEST FAILED: WHATSAPP_RESERVED no debe finalizarse como COD: %',v; END IF;
  v:=public.admin_update_web_order_status_secure('30000000-0000-4000-8000-000000000006','confirmado');
  IF v->>'success'<>'false' OR v->>'code'<>'ORDER_METHOD_UNSUPPORTED' THEN RAISE EXCEPTION 'TEST FAILED: intento de cambiar pedido no COD: %',v; END IF;
  v:=public.admin_update_web_order_status_secure('30000000-0000-4000-8000-000000000001','rechazado');
  IF v->>'success'<>'false' OR v->>'code'<>'ORDER_INVENTORY_ALREADY_COMMITTED' THEN RAISE EXCEPTION 'TEST FAILED: rechazo de inventario ya convertido: %',v; END IF;
END;
$functional$;
COMMIT;

-- Validación de persistencia, sin ejecutar como authenticated.
DO $persisted$
DECLARE v_count integer;
BEGIN
  IF (SELECT quantity FROM public.products WHERE id='10000000-0000-4000-8000-000000000001')<>5 THEN RAISE EXCEPTION 'TEST FAILED: stock base final distinto de 5'; END IF;
  IF (SELECT quantity FROM public.products WHERE id='10000000-0000-4000-8000-000000000002')<>5 THEN RAISE EXCEPTION 'TEST FAILED: replay de salida con variante descontó más de una vez'; END IF;
  IF (SELECT variants->0->>'stock' FROM public.products WHERE id='10000000-0000-4000-8000-000000000002')<>'3'
     OR (SELECT variants->1->>'stock' FROM public.products WHERE id='10000000-0000-4000-8000-000000000002')<>'2' THEN RAISE EXCEPTION 'TEST FAILED: stock por variante incorrecto'; END IF;
  SELECT count(*) INTO v_count FROM public.inventory_movements WHERE operation_key='40000000-0000-4000-8000-000000000010';
  IF v_count<>1 OR (SELECT motive FROM public.inventory_movements WHERE operation_key='40000000-0000-4000-8000-000000000010')<>'Salida variante TEST — Variante: Azul / S' THEN
    RAISE EXCEPTION 'TEST FAILED: replay de variante no conservó un solo movimiento con motivo esperado';
  END IF;
  IF (SELECT quantity FROM public.products WHERE id='10000000-0000-4000-8000-000000000003')<>5 THEN RAISE EXCEPTION 'TEST FAILED: producto ambiguo modificado'; END IF;
  IF EXISTS(SELECT 1 FROM public.products WHERE id='10000000-0000-4000-8000-000000000004') THEN RAISE EXCEPTION 'TEST FAILED: borrado TEST no realizado'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.sales WHERE product_code='TEST-STOCK-DELETE' AND product_name='Producto TEST para borrado' AND product_id IS NULL) THEN RAISE EXCEPTION 'TEST FAILED: snapshot de venta no conservado tras borrado'; END IF;
  IF (SELECT quantity FROM public.products WHERE id='10000000-0000-4000-8000-000000000005')<>12 THEN RAISE EXCEPTION 'TEST FAILED: COD no descontó exactamente 3 unidades'; END IF;
  IF (SELECT status FROM public.inventory_reservations WHERE id='20000000-0000-4000-8000-000000000003')<>'CONVERTED' THEN RAISE EXCEPTION 'TEST FAILED: reserva COD no convertida'; END IF;
  IF (SELECT status FROM public.web_orders WHERE id='30000000-0000-4000-8000-000000000001')<>'confirmado'
     OR (SELECT inventory_state FROM public.web_orders WHERE id='30000000-0000-4000-8000-000000000001')<>'converted' THEN RAISE EXCEPTION 'TEST FAILED: pedido COD no persistió confirmado/converted'; END IF;
  SELECT count(*) INTO v_count FROM public.inventory_movements
   WHERE operation_key=public._sirevya_cod_inventory_operation_key('TEST-COD-CONVERT','20000000-0000-4000-8000-000000000003');
  IF v_count<>1 THEN RAISE EXCEPTION 'TEST FAILED: ledger COD duplicado o ausente (% movimientos)',v_count; END IF;
  IF (SELECT status FROM public.inventory_reservations WHERE id='20000000-0000-4000-8000-000000000004')<>'RELEASED'
     OR (SELECT status FROM public.inventory_reservations WHERE id='20000000-0000-4000-8000-000000000005')<>'active' THEN RAISE EXCEPTION 'TEST FAILED: rechazo modificó reservas ajenas o no liberó referencia exacta'; END IF;
  IF (SELECT quantity FROM public.products WHERE id='10000000-0000-4000-8000-000000000006')<>9
     OR EXISTS(SELECT 1 FROM public.inventory_movements WHERE motive LIKE '%TEST-COD-REJECT%') THEN RAISE EXCEPTION 'TEST FAILED: rechazo alteró stock o creó ledger'; END IF;
  IF (SELECT status FROM public.web_orders WHERE id='30000000-0000-4000-8000-000000000004')<>'pendiente'
     OR (SELECT quantity FROM public.products WHERE id='10000000-0000-4000-8000-000000000008')<>8 THEN RAISE EXCEPTION 'TEST FAILED: pedido vencido o stock modificado'; END IF;
  IF (SELECT status FROM public.web_orders WHERE id='30000000-0000-4000-8000-000000000005')<>'pendiente'
     OR (SELECT quantity FROM public.products WHERE id='10000000-0000-4000-8000-000000000009')<>6 THEN RAISE EXCEPTION 'TEST FAILED: discrepancia de ledger modificó pedido o stock'; END IF;
  IF (SELECT status FROM public.web_orders WHERE id='30000000-0000-4000-8000-000000000006')<>'pendiente'
     OR (SELECT quantity FROM public.products WHERE id='10000000-0000-4000-8000-000000000010')<>5 THEN RAISE EXCEPTION 'TEST FAILED: pedido Wompi o su stock se modificó'; END IF;
  IF (SELECT quantity FROM public.products WHERE id='10000000-0000-4000-8000-000000000011')<>5
     OR (SELECT status FROM public.inventory_reservations WHERE id='20000000-0000-4000-8000-000000000009')<>'CONVERTED'
     OR EXISTS(SELECT 1 FROM public.inventory_movements WHERE motive LIKE '%TEST-COD-LEGACY%') THEN RAISE EXCEPTION 'TEST FAILED: reserva legacy se descontó dos veces o no se convirtió'; END IF;
  IF (SELECT status FROM public.web_orders WHERE id='30000000-0000-4000-8000-000000000008')<>'pendiente'
     OR (SELECT status FROM public.inventory_reservations WHERE id='20000000-0000-4000-8000-000000000010')<>'WHATSAPP_RESERVED'
     OR (SELECT quantity FROM public.products WHERE id='10000000-0000-4000-8000-000000000012')<>7 THEN RAISE EXCEPTION 'TEST FAILED: estado/reserva WhatsApp se modificó'; END IF;
  IF (SELECT purchase_cost FROM public.product_cost_profiles WHERE product_id='10000000-0000-4000-8000-000000000013' AND variant_key='')<>123
     OR EXISTS(SELECT 1 FROM public.product_cost_profiles WHERE product_id='10000000-0000-4000-8000-000000000013' AND variant_key='unauthorized-insert') THEN
    RAISE EXCEPTION 'TEST FAILED: RLS modificó o creó perfil de costo para producto ajeno';
  END IF;
  IF EXISTS(SELECT 1 FROM public.products WHERE quantity<0)
     OR EXISTS(SELECT 1 FROM public.products p CROSS JOIN LATERAL jsonb_array_elements(p.variants) v WHERE coalesce((v->>'stock')::integer,0)<0) THEN
    RAISE EXCEPTION 'TEST FAILED: existe inventario negativo';
  END IF;
  IF (SELECT count(*) FROM public.sales WHERE archived_at IS NULL)<>3
     OR (SELECT count(*) FROM public.expenses WHERE archived_at IS NULL AND concept='Gasto TEST')<>1 THEN
    RAISE EXCEPTION 'TEST FAILED: el archivo/restauración reversible no preservó filas';
  END IF;
  RAISE NOTICE 'PASS: persistencia local scratch, idempotencia, stock, reservas, variantes, snapshots y COD aislado.';
END;
$persisted$;
