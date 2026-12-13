do $$
declare
  v_def text;
  v_anchor text := '  SELECT a.order_reference INTO v_blocking_reference FROM public.storefront_wompi_payment_attempts a';
  v_guard text := $guard$
  IF EXISTS (
    SELECT 1 FROM public.storefront_wompi_payment_attempts a
     WHERE a.customer_phone_hash=v_phone_hash
       AND a.cart_hash=lower(p_cart_hash)
       AND a.status='APPROVED'
       AND a.transaction_id IS NOT NULL
       AND a.environment='prod' AND a.currency='COP'
       AND NOT EXISTS (
         SELECT 1 FROM public.orders o
          WHERE o.reference=a.order_reference
            AND lower(o.payment_method)='wompi'
            AND upper(coalesce(o.payment_status,''))='APPROVED'
            AND o.transaction_id=a.transaction_id
       )
  ) THEN
    SELECT a.order_reference INTO v_blocking_reference
      FROM public.storefront_wompi_payment_attempts a
     WHERE a.customer_phone_hash=v_phone_hash
       AND a.cart_hash=lower(p_cart_hash)
       AND a.status='APPROVED'
       AND a.transaction_id IS NOT NULL
       AND a.environment='prod' AND a.currency='COP'
       AND NOT EXISTS (
         SELECT 1 FROM public.orders o
          WHERE o.reference=a.order_reference
            AND lower(o.payment_method)='wompi'
            AND upper(coalesce(o.payment_status,''))='APPROVED'
            AND o.transaction_id=a.transaction_id
       )
     ORDER BY a.created_at DESC,a.order_reference LIMIT 1;
    RETURN jsonb_build_object('success',false,'code','WOMPI_ORPHAN_APPROVED_REQUIRES_RECOVERY',
      'existing_reference',v_blocking_reference,
      'message','Hay un pago aprobado que aún no está asociado a un pedido. No se abrirá otro cobro.');
  END IF;

$guard$;
begin
  v_def:=pg_get_functiondef('public.reserve_storefront_wompi_checkout_lock(text,text,text,integer)'::regprocedure);
  if position(v_anchor in v_def)=0 then
    raise exception 'WOMPI_RESERVE_APPROVED_ORPHAN_ANCHOR_NOT_FOUND';
  end if;
  if position('WOMPI_ORPHAN_APPROVED_REQUIRES_RECOVERY' in v_def)>0 then
    raise exception 'WOMPI_RESERVE_APPROVED_ORPHAN_GUARD_ALREADY_PRESENT';
  end if;
  v_def:=replace(v_def,v_anchor,v_guard||v_anchor);
  execute v_def;
end;
$$;
