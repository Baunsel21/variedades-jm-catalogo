CREATE OR REPLACE FUNCTION public.admin_list_storefront_coupons()
RETURNS TABLE(
  id uuid, code text, discount_type text, discount_value bigint,
  minimum_subtotal bigint, global_limit integer, per_customer_limit integer,
  starts_at timestamptz, end_at timestamptz, enabled boolean,
  redeemed_count bigint, active_reservations_count bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
BEGIN
  IF auth.uid() IS NULL
     OR auth.uid() IS DISTINCT FROM (SELECT s.admin_user_id FROM public.store_settings AS s WHERE s.id=1) THEN
    RAISE EXCEPTION 'Este usuario no está autorizado para consultar los cupones.' USING ERRCODE='42501';
  END IF;
  RETURN QUERY
  SELECT c.id,c.code,c.discount_type,c.discount_value,c.minimum_subtotal,
         c.global_limit,c.per_customer_limit,c.starts_at,c.end_at,c.enabled,
         (SELECT count(*) FROM public.storefront_coupon_redemptions AS r
           WHERE r.coupon_id=c.id AND r.status='redeemed'),
         (SELECT count(*) FROM public.storefront_coupon_redemptions AS r
           WHERE r.coupon_id=c.id AND r.status='reserved' AND r.expires_at>now())
    FROM public.storefront_coupons AS c
   ORDER BY c.created_at DESC,c.id;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_list_storefront_coupons() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_list_storefront_coupons() TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_save_storefront_coupon(
  p_coupon_id uuid, p_code text, p_discount_type text, p_discount_value bigint,
  p_minimum_subtotal bigint, p_global_limit integer, p_per_customer_limit integer,
  p_start_at timestamptz, p_end_at timestamptz, p_enabled boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_code text:=upper(btrim(coalesce(p_code,'')));
  v_type text:=lower(btrim(coalesce(p_discount_type,'')));
  v_id uuid;
BEGIN
  IF auth.uid() IS NULL
     OR auth.uid() IS DISTINCT FROM (SELECT s.admin_user_id FROM public.store_settings AS s WHERE s.id=1) THEN
    RAISE EXCEPTION 'Este usuario no está autorizado para modificar los cupones.' USING ERRCODE='42501';
  END IF;
  IF v_code !~ '^[A-Z0-9][A-Z0-9_-]{0,63}$' THEN
    RETURN jsonb_build_object('success',false,'code','COUPON_CODE_INVALID','message','El código solo puede contener letras, números, guion y guion bajo.');
  END IF;
  IF v_type NOT IN ('percent','fixed_amount') THEN
    RETURN jsonb_build_object('success',false,'code','COUPON_TYPE_INVALID','message','El tipo de descuento no es válido.');
  END IF;
  IF (v_type='percent' AND (p_discount_value IS NULL OR p_discount_value NOT BETWEEN 1 AND 100))
     OR (v_type='fixed_amount' AND (p_discount_value IS NULL OR p_discount_value<=0)) THEN
    RETURN jsonb_build_object('success',false,'code','COUPON_VALUE_INVALID','message','El valor del descuento no es válido.');
  END IF;
  IF p_minimum_subtotal IS NULL OR p_minimum_subtotal NOT BETWEEN 0 AND 500000000 THEN
    RETURN jsonb_build_object('success',false,'code','COUPON_MINIMUM_INVALID','message','El mínimo de compra no es válido.');
  END IF;
  IF p_global_limit IS NOT NULL AND p_global_limit<=0 THEN
    RETURN jsonb_build_object('success',false,'code','COUPON_LIMIT_INVALID','message','El límite global debe ser positivo o quedar vacío.');
  END IF;
  IF p_per_customer_limit IS NOT NULL AND p_per_customer_limit<=0 THEN
    RETURN jsonb_build_object('success',false,'code','COUPON_LIMIT_INVALID','message','El límite por cliente debe ser positivo o quedar vacío.');
  END IF;
  IF p_end_at IS NOT NULL AND p_start_at IS NOT NULL AND p_end_at<=p_start_at THEN
    RETURN jsonb_build_object('success',false,'code','COUPON_WINDOW_INVALID','message','La fecha final debe ser posterior a la fecha inicial.');
  END IF;
  IF EXISTS (SELECT 1 FROM public.storefront_coupons AS c WHERE lower(c.code)=lower(v_code) AND c.id IS DISTINCT FROM p_coupon_id) THEN
    RETURN jsonb_build_object('success',false,'code','COUPON_CODE_EXISTS','message','Ya existe un cupón con ese código.');
  END IF;
  IF p_coupon_id IS NULL THEN
    INSERT INTO public.storefront_coupons(
      code,discount_type,discount_value,minimum_subtotal,global_limit,per_customer_limit,
      starts_at,end_at,enabled,created_at,updated_at,updated_by
    ) VALUES (
      v_code,v_type,p_discount_value,p_minimum_subtotal,p_global_limit,p_per_customer_limit,
      p_start_at,p_end_at,coalesce(p_enabled,false),now(),now(),auth.uid()
    ) RETURNING id INTO v_id;
  ELSE
    UPDATE public.storefront_coupons AS c
       SET code=v_code,discount_type=v_type,discount_value=p_discount_value,
           minimum_subtotal=p_minimum_subtotal,global_limit=p_global_limit,
           per_customer_limit=p_per_customer_limit,starts_at=p_start_at,end_at=p_end_at,
           enabled=coalesce(p_enabled,false),updated_at=now(),updated_by=auth.uid()
     WHERE c.id=p_coupon_id
     RETURNING c.id INTO v_id;
    IF v_id IS NULL THEN
      RETURN jsonb_build_object('success',false,'code','COUPON_NOT_FOUND','message','El cupón que intentas editar ya no existe.');
    END IF;
  END IF;
  RETURN jsonb_build_object(
    'success',true,'id',v_id,'code',v_code,'discount_type',v_type,
    'discount_value',p_discount_value,'minimum_subtotal',p_minimum_subtotal,
    'global_limit',p_global_limit,'per_customer_limit',p_per_customer_limit,
    'starts_at',p_start_at,'end_at',p_end_at,'enabled',coalesce(p_enabled,false)
  );
EXCEPTION
  WHEN unique_violation THEN
    RETURN jsonb_build_object('success',false,'code','COUPON_CODE_EXISTS','message','Ya existe un cupón con ese código.');
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_save_storefront_coupon(uuid,text,text,bigint,bigint,integer,integer,timestamptz,timestamptz,boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_save_storefront_coupon(uuid,text,text,bigint,bigint,integer,integer,timestamptz,timestamptz,boolean) TO authenticated;