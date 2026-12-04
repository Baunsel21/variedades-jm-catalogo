-- Sandbox-only follow-up: the shared outbox migration may run before the
-- optional inventory_movements table exists. Attach its already-defined,
-- privacy-limited capture function once the Sandbox table is present.
DO $attach_inventory_movement_event$
BEGIN
  IF to_regclass('public.inventory_movements') IS NULL
     OR to_regclass('public.sirevya_telegram_outbox') IS NULL
     OR to_regprocedure('public._capture_sirevya_telegram_inventory_movement()') IS NULL
     OR to_regprocedure('public._enqueue_sirevya_telegram_notification(text,text,text,text,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'SANDBOX_TELEGRAM_INVENTORY_MOVEMENT_PREFLIGHT_REQUIRED_OBJECT_MISSING';
  END IF;

  EXECUTE 'DROP TRIGGER IF EXISTS sirevya_telegram_inventory_movement_event ON public.inventory_movements';
  EXECUTE 'CREATE TRIGGER sirevya_telegram_inventory_movement_event
    AFTER INSERT ON public.inventory_movements
    FOR EACH ROW EXECUTE FUNCTION public._capture_sirevya_telegram_inventory_movement()';
END
$attach_inventory_movement_event$;
