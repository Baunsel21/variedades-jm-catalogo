create or replace function public.list_pending_wompi_orders_for_phone(p_customer_phone text)
returns jsonb
language plpgsql
security definer
set search_path to 'pg_catalog', 'public', 'pg_temp'
as $function$
declare
  v_phone text := public._storefront_coupon_normalized_phone(p_customer_phone);
  v_orders jsonb;
begin
  if v_phone !~ '^[0-9]{10}$' then
    return jsonb_build_object('success', false, 'code', 'WOMPI_PHONE_INVALID');
  end if;

  -- This RPC is consumed by the webhook's "other pending checkout" guard.
  -- Returning APPROVED/DECLINED orders made a completed order look like an
  -- active competing checkout and incorrectly sent later approved payments
  -- to manual reconciliation.
  select coalesce(
    jsonb_agg(to_jsonb(q) order by q.created_at desc, q.reference),
    '[]'::jsonb
  )
  into v_orders
  from (
    select
      o.reference,
      o.created_at,
      o.total,
      o.subtotal,
      o.shipping,
      o.city,
      o.items,
      o.payment_status,
      o.transaction_id,
      o.coupon_id,
      o.coupon_code,
      o.coupon_discount_total,
      o.wompi_reconciliation_required,
      o.coupon_reconciliation_required
    from public.orders o
    where lower(o.payment_method) = 'wompi'
      and public._storefront_coupon_normalized_phone(o.phone) = v_phone
      and upper(coalesce(o.payment_status, '')) = 'PENDING'
    order by o.created_at desc, o.reference
    limit 1001
  ) q;

  if jsonb_array_length(v_orders) > 1000 then
    return jsonb_build_object('success', false, 'code', 'WOMPI_PENDING_LIMIT');
  end if;

  return jsonb_build_object('success', true, 'orders', v_orders);
end;
$function$;

revoke all on function public.list_pending_wompi_orders_for_phone(text) from public;
grant execute on function public.list_pending_wompi_orders_for_phone(text) to service_role;

