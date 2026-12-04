\set ON_ERROR_STOP on

-- This test runs only in the second disposable database after the outbox
-- migration was installed while inventory_movements was absent.
CREATE TABLE public.inventory_movements (
  id uuid PRIMARY KEY,
  user_id uuid,
  product_id uuid,
  related_sale_id uuid,
  product_code text,
  product_name text,
  type text,
  quantity integer,
  stock_after integer,
  motive text,
  color text,
  size text,
  operation_key uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Apply twice to prove the attachment migration remains idempotent.
\ir ../supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261203223323_sandbox_telegram_inventory_movement_trigger.sql
\ir ../supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261203223323_sandbox_telegram_inventory_movement_trigger.sql

DO $assert_trigger$
DECLARE
  v_count integer;
BEGIN
  SELECT count(*) INTO v_count
    FROM pg_trigger
   WHERE tgrelid='public.inventory_movements'::regclass
     AND tgname='sirevya_telegram_inventory_movement_event'
     AND NOT tgisinternal
     AND tgenabled='O'
     AND tgfoid='public._capture_sirevya_telegram_inventory_movement()'::regprocedure;
  IF v_count<>1 THEN
    RAISE EXCEPTION 'TEST FAILED: se esperaba exactamente un trigger activo hacia el capturador; se encontró %',v_count;
  END IF;
END
$assert_trigger$;

-- Queue only; dispatcher_ready stays false and this scratch test has no worker
-- or scheduler. No Telegram HTTP request is made.
UPDATE public.sirevya_telegram_notification_settings
   SET enabled=true
 WHERE id=1;

INSERT INTO public.inventory_movements(
  id,user_id,product_id,related_sale_id,product_code,product_name,type,quantity,stock_after,motive,color,size,operation_key
) VALUES (
  'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  NULL,
  'TEST-MOVEMENT-1',
  'Synthetic inventory event',
  'salida',
  1,
  4,
  'DO_NOT_EXPORT private motive',
  'Azul',
  'S',
  'cccccccc-cccc-4ccc-8ccc-ccccccccccc1'
);

UPDATE public.inventory_movements
   SET motive='DO_NOT_EXPORT updated private motive'
 WHERE id='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1';

DO $assert_outbox$
DECLARE
  v_count integer;
  v_payload jsonb;
BEGIN
  SELECT count(*) INTO v_count
    FROM public.sirevya_telegram_outbox
   WHERE dedupe_key='inventory-movement:eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1'
     AND event_type='inventory.movement'
     AND source_table='inventory_movements'
     AND source_id='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1'
     AND status='pending'
     AND attempt_count=0;
  IF v_count<>1 THEN
    RAISE EXCEPTION 'TEST FAILED: el movimiento no produjo exactamente una notificación pendiente';
  END IF;

  SELECT payload INTO v_payload
    FROM public.sirevya_telegram_outbox
   WHERE dedupe_key='inventory-movement:eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1';
  IF v_payload IS DISTINCT FROM jsonb_build_object(
    'product_code','TEST-MOVEMENT-1',
    'product_name','Synthetic inventory event',
    'movement_type','salida',
    'quantity',1
  ) THEN
    RAISE EXCEPTION 'TEST FAILED: el payload de movimiento no conserva la lista mínima permitida: %',v_payload;
  END IF;
  IF (SELECT dispatcher_ready FROM public.sirevya_telegram_notification_settings WHERE id=1) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'TEST FAILED: la prueba habilitó dispatcher_ready';
  END IF;
END
$assert_outbox$;

SELECT 'telegram_inventory_movement_trigger_scratch_regression: PASS (one trigger, one safe outbox event, no dispatcher/network)' AS result;
