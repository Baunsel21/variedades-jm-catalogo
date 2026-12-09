BEGIN;

DO $preflight$
BEGIN
  IF to_regclass('public.storefront_wompi_payment_attempts') IS NULL THEN
    RAISE EXCEPTION 'Sandbox Wompi payment-attempt table is missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute
     WHERE attrelid='public.storefront_wompi_payment_attempts'::regclass
       AND attname='environment' AND atttypid='text'::regtype
       AND attnum>0 AND NOT attisdropped
  ) THEN
    RAISE EXCEPTION 'Sandbox Wompi payment-attempt environment column is missing or has an unexpected type';
  END IF;
END
$preflight$;

ALTER TABLE public.storefront_wompi_payment_attempts
  ALTER COLUMN environment SET DEFAULT 'test'::text;

COMMIT;
