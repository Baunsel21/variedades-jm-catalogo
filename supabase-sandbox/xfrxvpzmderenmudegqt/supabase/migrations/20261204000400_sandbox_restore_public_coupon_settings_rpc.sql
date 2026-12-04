DO $sandbox_preflight$
DECLARE
  v_store_settings oid := to_regclass('public.store_settings');
  v_id_type oid;
  v_id_attnum smallint;
BEGIN
  IF v_store_settings IS NULL THEN
    RAISE EXCEPTION 'Falta public.store_settings en Sandbox; migración cancelada.';
  END IF;

  SELECT a.atttypid, a.attnum
    INTO v_id_type, v_id_attnum
    FROM pg_attribute AS a
   WHERE a.attrelid=v_store_settings
     AND a.attname='id'
     AND a.attnum>0
     AND NOT a.attisdropped;
  IF NOT FOUND
     OR v_id_type NOT IN ('smallint'::regtype::oid,'integer'::regtype::oid,'bigint'::regtype::oid)
     OR NOT EXISTS (
       SELECT 1 FROM pg_attribute AS a
        WHERE a.attrelid=v_store_settings
          AND a.attname='id'
          AND a.attnum=v_id_attnum
          AND a.attnotnull
          AND NOT a.attisdropped
     ) THEN
    RAISE EXCEPTION 'public.store_settings.id debe ser smallint, integer o bigint NOT NULL; migración cancelada.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint AS c
     WHERE c.conrelid=v_store_settings
       AND c.contype IN ('p','u')
       AND c.conkey=ARRAY[v_id_attnum]::smallint[]
  ) THEN
    RAISE EXCEPTION 'public.store_settings.id debe ser PRIMARY KEY o UNIQUE de una sola columna; migración cancelada.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid=v_store_settings
       AND attname='storefront_coupons_enabled'
       AND atttypid='boolean'::regtype
       AND NOT attisdropped
  ) THEN
    RAISE EXCEPTION 'Falta public.store_settings.storefront_coupons_enabled boolean en Sandbox; migración cancelada.';
  END IF;
END
$sandbox_preflight$;

CREATE OR REPLACE FUNCTION public.get_public_storefront_coupon_settings()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
DECLARE
  v_enabled boolean;
BEGIN
  SELECT s.storefront_coupons_enabled INTO v_enabled
    FROM public.store_settings AS s
   WHERE s.id=1;
  IF NOT FOUND OR v_enabled IS NULL THEN
    RETURN jsonb_build_object('success',false,'code','COUPON_SETTINGS_UNAVAILABLE',
      'message','La configuración de cupones no está disponible.');
  END IF;
  RETURN jsonb_build_object('success',true,'coupons_enabled',v_enabled);
END;
$function$;

REVOKE ALL ON FUNCTION public.get_public_storefront_coupon_settings()
  FROM PUBLIC,service_role;
GRANT EXECUTE ON FUNCTION public.get_public_storefront_coupon_settings()
  TO anon,authenticated;
