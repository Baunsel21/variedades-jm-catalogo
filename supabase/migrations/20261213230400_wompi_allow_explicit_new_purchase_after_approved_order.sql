do $$
declare
  v_def text;
  v_old text := $old$
  IF EXISTS (SELECT 1 FROM public.orders o
      JOIN public.storefront_wompi_checkout_locks l ON l.reference=o.reference
      WHERE lower(o.payment_method)='wompi'
        AND public._storefront_coupon_normalized_phone(o.phone)=v_phone
        AND l.customer_phone_hash=v_phone_hash AND l.cart_hash=lower(p_cart_hash)
        AND upper(coalesce(o.payment_status,''))='APPROVED') THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ALREADY_APPROVED');
  END IF;

$old$;
  v_new text := $new$
  -- An APPROVED same-cart purchase is confirmed/rejected in wompi-create-checkout
  -- before this service-role RPC. Keeping a duplicate guard here would reject a
  -- deliberate new purchase even after the customer explicitly confirmed it.

$new$;
begin
  v_def:=pg_get_functiondef('public.reserve_storefront_wompi_checkout_lock(text,text,text,integer)'::regprocedure);
  if position(v_old in v_def)=0 then
    raise exception 'WOMPI_APPROVED_RETRY_GUARD_ANCHOR_NOT_FOUND';
  end if;
  v_def:=replace(v_def,v_old,v_new);
  execute v_def;
end;
$$;
