DO $sandbox_preflight$
DECLARE
  v_store_settings oid := to_regclass('public.store_settings');
BEGIN
  IF v_store_settings IS NULL OR NOT EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid=v_store_settings
       AND attname='storefront_coupons_enabled'
       AND atttypid='boolean'::regtype
       AND NOT attisdropped
  ) THEN
    RAISE EXCEPTION 'Falta public.store_settings.storefront_coupons_enabled en Sandbox; migración cancelada.';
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
