BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
DO $scratch_pos_6arg$
DECLARE
  v_product uuid := '11111111-1111-4111-8111-111111111111';
  v_request uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  v_first jsonb;
  v_replay jsonb;
  v_reused jsonb;
  v_failed jsonb;
  v_after_stock jsonb;
  v_count integer;
  v_ledger integer;
  v_quantity integer;
BEGIN
  IF current_setting('server_version') !~ '^17\.' THEN
    RAISE EXCEPTION 'TEST FAILED: el scratch requiere PostgreSQL 17 nativo; server_version=%', current_setting('server_version');
  END IF;

  -- 1. Delegación a la firma de 6 argumentos con p_request_id.
  v_first := public.admin_register_inventory_sale_idempotent(v_request, v_product, 1, current_date, '', '');
  IF v_first->>'success' IS DISTINCT FROM 'true' OR v_first->>'idempotent_replay' IS NOT DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'TEST FAILED: la primera venta debía registrarse con la RPC de 6 argumentos: %', v_first;
  END IF;
  SELECT count(*) INTO v_count FROM public.sales WHERE operation_key = v_request AND user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED: la RPC canónica no recibió el request_id del cliente (ventas=% )', v_count;
  END IF;

  -- 2. Reintento idéntico: mismo resultado guardado y sin doble descuento.
  v_replay := public.admin_register_inventory_sale_idempotent(v_request, v_product, 1, current_date, '', '');
  IF v_replay IS DISTINCT FROM v_first THEN
    RAISE EXCEPTION 'TEST FAILED: el reintento no devolvió el resultado original: % / %', v_first, v_replay;
  END IF;

  -- 3. Misma clave con otro payload: se bloquea con el código que espera admin.html.
  v_reused := public.admin_register_inventory_sale_idempotent(v_request, v_product, 2, current_date, '', '');
  IF v_reused->>'code' IS DISTINCT FROM 'IDEMPOTENCY_KEY_REUSED' THEN
    RAISE EXCEPTION 'TEST FAILED: se esperaba IDEMPOTENCY_KEY_REUSED; recibido %', v_reused;
  END IF;

  -- 4. Un fallo de stock libera la clave: no queda resultado en el libro.
  v_failed := public.admin_register_inventory_sale_idempotent('cccccccc-cccc-4ccc-8ccc-cccccccccccc', v_product, 50, current_date, '', '');
  IF v_failed->>'success' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'TEST FAILED: la venta sin stock debía fallar: %', v_failed;
  END IF;
  -- El libro sirevya_private no es legible por authenticated; el runner comprueba
  -- con el propietario que el fallo no dejó la clave bloqueada.

  -- 5. El mismo request_id se reevalúa tras el fallo (no repite un error cacheado):
  --    con stock disponible vuelve a llegar a la RPC canónica y registra la venta.
  v_after_stock := public.admin_register_inventory_sale_idempotent('cccccccc-cccc-4ccc-8ccc-cccccccccccc', v_product, 1, current_date, '', '');
  IF v_after_stock->>'success' IS DISTINCT FROM 'true' OR v_after_stock->>'idempotent_replay' IS NOT DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'TEST FAILED: tras el fallo, el mismo request_id debía reevaluarse y registrarse: %', v_after_stock;
  END IF;

  SELECT count(*) INTO v_count FROM public.sales WHERE operation_key = v_request;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED: la clave original quedó duplicada (ventas=% )', v_count;
  END IF;
  RAISE NOTICE 'CHECK ok: 6-arg dispatch, replay idéntico, reuse bloqueado, fallos liberan la clave';
END
$scratch_pos_6arg$;
COMMIT;

-- Usuario no administrador: ninguna ruta llega a la RPC canónica.
BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
DO $scratch_pos_6arg_forbidden$
DECLARE
  v_result jsonb;
  v_quantity integer;
BEGIN
  SELECT quantity INTO v_quantity FROM public.products WHERE id = '11111111-1111-4111-8111-111111111111';
  v_result := public.admin_register_inventory_sale_idempotent('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', '11111111-1111-4111-8111-111111111111', 1, current_date, '', '');
  IF v_result->>'code' IS DISTINCT FROM 'FORBIDDEN' THEN
    RAISE EXCEPTION 'TEST FAILED: un usuario no autorizado alcanzó la venta: %', v_result;
  END IF;
  IF (SELECT quantity FROM public.products WHERE id = '11111111-1111-4111-8111-111111111111') IS DISTINCT FROM v_quantity THEN
    RAISE EXCEPTION 'TEST FAILED: la operación no autorizada cambió el stock';
  END IF;
END
$scratch_pos_6arg_forbidden$;
COMMIT;

SELECT 'PASS admin_pos_sale_secure_request_id_scratch_regression' AS result;
