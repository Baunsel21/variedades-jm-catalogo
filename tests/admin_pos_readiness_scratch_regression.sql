-- Regresión POS contra la migración 20261227010100 en PostgreSQL 17 aislado.
-- Se ejecuta con psql -v mode=5arg (firma canónica de 5 argumentos, como Production)
-- o -v mode=6arg (firma con p_request_id, como Sandbox). Datos sintéticos.
\set ON_ERROR_STOP on

-- Producto sintético propio del escenario de fallo de la RPC canónica.
INSERT INTO public.products(id,user_id,code,name,category,quantity,cost_price,sale_price)
VALUES ('33333333-3333-4333-8333-333333333333','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','TEST-FAIL','Producto sintético fallo RPC','Pruebas',1,1000,2000) ON CONFLICT (id) DO NOTHING;

-- Trigger sintético: falla la venta del producto TEST-FAIL solo cuando la sesión
-- activa app.scratch_fail_sale='on' (simula un fallo inesperado de la RPC).
CREATE OR REPLACE FUNCTION public._scratch_fail_sale() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF current_setting('app.scratch_fail_sale', true) = 'on' THEN
    RAISE EXCEPTION 'fallo sintético de la RPC canónica';
  END IF;
  RETURN NEW;
END
$fn$;
CREATE OR REPLACE TRIGGER _scratch_fail_sale BEFORE INSERT ON public.sales
  FOR EACH ROW WHEN (NEW.product_id = '33333333-3333-4333-8333-333333333333')
  EXECUTE FUNCTION public._scratch_fail_sale();

BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
SET LOCAL app.scratch_pos_mode = :'mode';
DO $pos_readiness$
DECLARE
  v_mode text := current_setting('app.scratch_pos_mode');
  v_product uuid := '11111111-1111-4111-8111-111111111111';
  v_product_trigger uuid := '33333333-3333-4333-8333-333333333333';
  v_request uuid := 'd1d1d1d1-d1d1-41d1-81d1-d1d1d1d1d1d1';
  v_request_empty uuid := 'd2d2d2d2-d2d2-42d2-82d2-d2d2d2d2d2d2';
  v_request_crash uuid := 'd3d3d3d3-d3d3-43d3-83d3-d3d3d3d3d3d3';
  v_first jsonb;
  v_replay jsonb;
  v_reused jsonb;
  v_fresh_no_stock jsonb;
  v_crash jsonb := NULL;
  v_recovered jsonb;
  v_sales integer;
  v_quantity integer;
  v_crash_error text;
  v_expected integer;
BEGIN
  IF current_setting('server_version') !~ '^17\.' THEN
    RAISE EXCEPTION 'TEST FAILED: el scratch requiere PostgreSQL 17 nativo; server_version=%', current_setting('server_version');
  END IF;
  IF v_mode NOT IN ('5arg', '6arg') THEN
    RAISE EXCEPTION 'TEST FAILED: -v mode debe ser 5arg o 6arg';
  END IF;

  -- 1. Venta nueva con stock: descuenta exactamente una vez.
  SELECT quantity INTO v_expected FROM public.products WHERE id = v_product;
  v_first := public.admin_register_inventory_sale_idempotent(v_request, v_product, 1, current_date, '', '');
  IF v_first->>'success' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'TEST FAILED [%]: la venta con stock debía confirmarse: %', v_mode, v_first;
  END IF;
  SELECT quantity INTO v_quantity FROM public.products WHERE id = v_product;
  IF v_quantity <> v_expected - 1 THEN
    RAISE EXCEPTION 'TEST FAILED [%]: la venta debía dejar % unidades; observado %', v_mode, v_expected - 1, v_quantity;
  END IF;

  -- 2. "Respuesta perdida" después de confirmar: el cliente reintenta la misma
  --    solicitud y recibe exactamente el resultado original, sin nuevo descuento.
  v_replay := public.admin_register_inventory_sale_idempotent(v_request, v_product, 1, current_date, '', '');
  IF v_replay IS DISTINCT FROM v_first THEN
    RAISE EXCEPTION 'TEST FAILED [%]: el reintento no devolvió el resultado original: % / %', v_mode, v_first, v_replay;
  END IF;
  SELECT quantity INTO v_quantity FROM public.products WHERE id = v_product;
  IF v_quantity <> v_expected - 1 THEN
    RAISE EXCEPTION 'TEST FAILED [%]: el reintento descontó inventario otra vez (stock=% )', v_mode, v_quantity;
  END IF;

  -- 3. Reintento idéntico con el producto ya agotado (stock 0): sigue siendo replay.
  --    (el producto de este escenario parte con 2 unidades; se venden las restantes)
  IF public.admin_register_inventory_sale_idempotent(v_request, v_product, 2, current_date, '', '')->>'code'
       IS DISTINCT FROM 'IDEMPOTENCY_KEY_REUSED' THEN
    RAISE EXCEPTION 'TEST FAILED [%]: cantidad distinta con la misma clave debía bloquearse', v_mode;
  END IF;
  IF public.admin_register_inventory_sale_idempotent(v_request, v_product, 1, current_date, 'Rojo', '')->>'code'
       IS DISTINCT FROM 'IDEMPOTENCY_KEY_REUSED' THEN
    RAISE EXCEPTION 'TEST FAILED [%]: variante distinta con la misma clave debía bloquearse', v_mode;
  END IF;
  IF public.admin_register_inventory_sale_idempotent(v_request, v_product, 1, current_date - 1, '', '')->>'code'
       IS DISTINCT FROM 'IDEMPOTENCY_KEY_REUSED' THEN
    RAISE EXCEPTION 'TEST FAILED [%]: fecha distinta con la misma clave debía bloquearse', v_mode;
  END IF;
  SELECT quantity INTO v_quantity FROM public.products WHERE id = v_product;
  IF v_quantity <> v_expected - 1 THEN
    RAISE EXCEPTION 'TEST FAILED [%]: un payload distinto modificó el inventario (stock=% )', v_mode, v_quantity;
  END IF;

  -- 4. Venta nueva (otra clave) sin existencias: falla sin tocar inventario y
  --    libera su clave (el runner verifica el libro con el propietario).
  v_fresh_no_stock := public.admin_register_inventory_sale_idempotent(v_request_empty, v_product, 100, current_date, '', '');
  IF v_fresh_no_stock->>'success' IS DISTINCT FROM 'false' OR coalesce(v_fresh_no_stock->>'code', '') IN ('IDEMPOTENCY_KEY_REUSED', '') THEN
    RAISE EXCEPTION 'TEST FAILED [%]: la venta sin existencias debía fallar con un código de stock: %', v_mode, v_fresh_no_stock;
  END IF;
  SELECT quantity INTO v_quantity FROM public.products WHERE id = v_product;
  IF v_quantity <> v_expected - 1 THEN
    RAISE EXCEPTION 'TEST FAILED [%]: la venta rechazada modificó el inventario (stock=% )', v_mode, v_quantity;
  END IF;

  -- 4b. Venta nueva que agota el producto, seguida del reintento idéntico de la
  --     clave original con stock 0: se recupera el resultado original sin descontar.
  IF v_expected - 1 > 0 THEN
    IF public.admin_register_inventory_sale_idempotent('d4d4d4d4-d4d4-44d4-84d4-d4d4d4d4d4d4', v_product, v_expected - 1, current_date, '', '')->>'success'
         IS DISTINCT FROM 'true' THEN
      RAISE EXCEPTION 'TEST FAILED [%]: la venta que agota el producto debía confirmarse', v_mode;
    END IF;
    SELECT quantity INTO v_quantity FROM public.products WHERE id = v_product;
    IF v_quantity <> 0 THEN
      RAISE EXCEPTION 'TEST FAILED [%]: el producto debía quedar agotado (% )', v_mode, v_quantity;
    END IF;
    v_replay := public.admin_register_inventory_sale_idempotent(v_request, v_product, 1, current_date, '', '');
    IF v_replay IS DISTINCT FROM v_first THEN
      RAISE EXCEPTION 'TEST FAILED [%]: el reintento idéntico con stock 0 no recuperó el resultado original: %', v_mode, v_replay;
    END IF;
    IF (SELECT quantity FROM public.products WHERE id = v_product) <> 0 THEN
      RAISE EXCEPTION 'TEST FAILED [%]: el reintento con stock 0 descontó inventario', v_mode;
    END IF;
  END IF;

  -- 5. Fallo inesperado de la RPC canónica (excepción): no queda venta, el
  --    inventario no cambia y la clave se libera para poder reintentar.
  SET LOCAL app.scratch_fail_sale = 'on';
  BEGIN
    v_crash := public.admin_register_inventory_sale_idempotent(v_request_crash, v_product_trigger, 1, current_date, '', '');
  EXCEPTION WHEN OTHERS THEN
    v_crash_error := SQLSTATE;
  END;
  IF v_crash IS NOT NULL AND v_crash->>'success' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'TEST FAILED [%]: el fallo de la RPC canónica no puede confirmar la venta: %', v_mode, v_crash;
  END IF;
  SELECT count(*) INTO v_sales FROM public.sales WHERE product_id = v_product_trigger;
  IF v_sales <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED [%]: el fallo dejó % venta(s) parcial(es)', v_mode, v_sales;
  END IF;
  SELECT quantity INTO v_quantity FROM public.products WHERE id = v_product_trigger;
  IF v_quantity <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED [%]: el fallo dejó el stock alterado (% )', v_mode, v_quantity;
  END IF;
  SET LOCAL app.scratch_fail_sale = 'off';

  v_recovered := public.admin_register_inventory_sale_idempotent(v_request_crash, v_product_trigger, 1, current_date, '', '');
  IF v_recovered->>'success' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'TEST FAILED [%]: la clave del fallo debía liberarse y reevaluarse: % (error=% )', v_mode, v_recovered, v_crash_error;
  END IF;
  SELECT quantity INTO v_quantity FROM public.products WHERE id = v_product_trigger;
  IF v_quantity <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED [%]: la recuperación debía descontar una unidad; stock=%', v_mode, v_quantity;
  END IF;
  v_replay := public.admin_register_inventory_sale_idempotent(v_request_crash, v_product_trigger, 1, current_date, '', '');
  IF v_replay IS DISTINCT FROM v_recovered THEN
    RAISE EXCEPTION 'TEST FAILED [%]: la venta recuperada no es idempotente: % / %', v_mode, v_recovered, v_replay;
  END IF;

  -- 6. Datos inválidos no crean clave.
  IF public.admin_register_inventory_sale_idempotent(NULL, v_product, 1, current_date, '', '')->>'code' IS DISTINCT FROM 'INVALID_REQUEST'
     OR public.admin_register_inventory_sale_idempotent('e0e0e0e0-e0e0-40e0-80e0-e0e0e0e0e0e0', v_product, 0, current_date, '', '')->>'code' IS DISTINCT FROM 'INVALID_REQUEST' THEN
    RAISE EXCEPTION 'TEST FAILED [%]: datos inválidos debían rechazarse', v_mode;
  END IF;

  -- 7. Permisos: solo authenticated puede ejecutar los RPC nuevos.
  IF NOT has_function_privilege('authenticated', 'public.admin_register_inventory_sale_idempotent(uuid,uuid,integer,date,text,text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.admin_register_inventory_sale_idempotent(uuid,uuid,integer,date,text,text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.admin_update_product_if_unchanged_secure(uuid,jsonb,jsonb)', 'EXECUTE') IS NOT TRUE
     OR has_function_privilege('anon', 'public.admin_update_product_if_unchanged_secure(uuid,jsonb,jsonb)', 'EXECUTE')
     OR has_schema_privilege('authenticated', 'sirevya_private', 'USAGE') THEN
    RAISE EXCEPTION 'TEST FAILED [%]: permisos del wrapper idempotente no son authenticated-only', v_mode;
  END IF;
  RAISE NOTICE 'CHECK ok [%]: venta nueva, replay idéntico, payload distinto bloqueado, sin stock falla, fallo RPC libera la clave', v_mode;
END;
$pos_readiness$;
COMMIT;

-- 8. Usuario sin rol administrador: ninguna ruta toca inventario.
BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
DO $pos_readiness_forbidden$
DECLARE
  v_before integer;
  v_result jsonb;
BEGIN
  SELECT quantity INTO v_before FROM public.products WHERE id = '11111111-1111-4111-8111-111111111111';
  v_result := public.admin_register_inventory_sale_idempotent('f0f0f0f0-f0f0-40f0-80f0-f0f0f0f0f0f0', '11111111-1111-4111-8111-111111111111', 1, current_date, '', '');
  IF v_result->>'code' IS DISTINCT FROM 'FORBIDDEN' THEN
    RAISE EXCEPTION 'TEST FAILED: un usuario no autorizado alcanzó la venta: %', v_result;
  END IF;
  IF (SELECT quantity FROM public.products WHERE id = '11111111-1111-4111-8111-111111111111') IS DISTINCT FROM v_before THEN
    RAISE EXCEPTION 'TEST FAILED: la operación no autorizada cambió el stock';
  END IF;
END;
$pos_readiness_forbidden$;
COMMIT;

-- 9. is_store_admin() devolviendo NULL (p. ej. store_settings sin admin_user_id):
--    ambas RPC administrativas deben fallar cerradas (FORBIDDEN), nunca omitir la guarda.
BEGIN;
CREATE OR REPLACE FUNCTION public.is_store_admin()
RETURNS boolean
LANGUAGE sql
STABLE
AS $$ SELECT NULL::boolean $$;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
DO $pos_readiness_null_admin$
DECLARE
  v_snapshot jsonb;
  v_cas jsonb;
  v_pos jsonb;
BEGIN
  SELECT to_jsonb(p) INTO v_snapshot FROM public.products AS p WHERE p.id = '11111111-1111-4111-8111-111111111111';
  v_cas := public.admin_update_product_if_unchanged_secure(
    '11111111-1111-4111-8111-111111111111',
    v_snapshot,
    '{"name":"Bypass NULL"}'::jsonb
  );
  IF v_cas->>'code' IS DISTINCT FROM 'FORBIDDEN' THEN
    RAISE EXCEPTION 'TEST FAILED: CAS no falló cerrado cuando is_store_admin() devolvió NULL: %', v_cas;
  END IF;
  v_pos := public.admin_register_inventory_sale_idempotent(
    'f1f1f1f1-f1f1-41f1-81f1-f1f1f1f1f1f1',
    '11111111-1111-4111-8111-111111111111',
    1,
    current_date,
    '',
    ''
  );
  IF v_pos->>'code' IS DISTINCT FROM 'FORBIDDEN' THEN
    RAISE EXCEPTION 'TEST FAILED: POS no falló cerrado cuando is_store_admin() devolvió NULL: %', v_pos;
  END IF;
END;
$pos_readiness_null_admin$;
ROLLBACK;

SELECT 'PASS admin_pos_readiness_scratch_regression mode=' || :'mode' AS result;
