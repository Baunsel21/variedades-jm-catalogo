-- Disposable local PostgreSQL regression only.
DO $assert_optional_inventory_movements$
BEGIN
  IF to_regclass('public.inventory_movements') IS NOT NULL THEN
    RAISE EXCEPTION 'fixture must omit inventory_movements for this regression';
  END IF;
  IF EXISTS (
    SELECT 1
      FROM pg_trigger
     WHERE tgrelid = to_regclass('public.inventory_movements')
       AND tgname = 'sirevya_telegram_inventory_movement_event'
       AND NOT tgisinternal
  ) THEN
    RAISE EXCEPTION 'Telegram inventory movement trigger must not exist without its source table';
  END IF;
END
$assert_optional_inventory_movements$;

SELECT 'telegram_optional_inventory_movements_regression: PASS' AS result;
