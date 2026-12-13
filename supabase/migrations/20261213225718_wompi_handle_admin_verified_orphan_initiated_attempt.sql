begin;

create or replace function public.storefront_wompi_is_safe_no_transaction_verified(
  p_attempt_reference text
) returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select exists (
    select 1
      from public.storefront_wompi_payment_attempts a
      join public.storefront_wompi_checkout_requests r
        on r.request_id=a.checkout_request_id
       and r.reference=a.order_reference
      join public.storefront_wompi_checkout_locks l
        on l.reference=a.order_reference
     where a.attempt_reference=p_attempt_reference
       and a.status='INITIATED'
       and a.transaction_id is null
       and a.environment='prod'
       and a.currency='COP'
       and a.manual_disposition='NO_TRANSACTION_VERIFIED'
       and a.manual_verified_at is not null
       and a.terminal_at is not null
       and a.manual_verified_at >= a.created_at + interval '25 minutes'
       and a.manual_verified_at + interval '15 minutes' <= now()
       and r.state='no_transaction_verified'
       and r.attempt_reference=a.attempt_reference
       and r.manual_verified_at=a.manual_verified_at
       and r.expires_at is not null
       and a.manual_verified_at >= r.expires_at + interval '15 minutes'
       and l.status in ('expired','released')
       and l.transaction_id is null
       and l.reconciliation_required=false
       and l.customer_phone_hash=a.customer_phone_hash
       and l.cart_hash=a.cart_hash
       and exists (
         select 1 from public.storefront_wompi_recovery_audit x
          where x.request_id=a.checkout_request_id
            and x.order_reference=a.order_reference
            and x.attempt_reference=a.attempt_reference
            and x.admin_user_id is not null
            and x.action='NO_TRANSACTION_VERIFIED'
            and x.attestation_source='WOMPI_PRODUCTION_MERCHANT_DASHBOARD'
       )
       and not exists (
         select 1 from public.inventory_reservations ir
          where ir.reference=a.order_reference
            and lower(coalesce(ir.status,'')) in ('active','reserved','pending')
            and ir.expires_at>now()
       )
       and not exists (
         select 1 from public.orders o where o.reference=a.order_reference
       )
  );
$$;

revoke all on function public.storefront_wompi_is_safe_no_transaction_verified(text) from public,anon,authenticated;
grant execute on function public.storefront_wompi_is_safe_no_transaction_verified(text) to service_role;

create or replace function public.attest_storefront_wompi_orphan_no_transaction_once(
  p_attempt_reference text,
  p_admin_user_id uuid,
  p_confirmed boolean
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_attempt public.storefront_wompi_payment_attempts%rowtype;
  v_request public.storefront_wompi_checkout_requests%rowtype;
  v_lock public.storefront_wompi_checkout_locks%rowtype;
  v_reservation_count integer;
  v_matching_reservation_count integer;
begin
  if coalesce(auth.role(),'')<>'service_role' then
    return jsonb_build_object('success',false,'code','WOMPI_RECOVERY_SERVICE_ROLE_REQUIRED');
  end if;
  if p_attempt_reference is distinct from 'SW-2814CA5CEB514C24A2183669A515BC69'
     or p_admin_user_id is null or p_confirmed is distinct from true
     or not exists(select 1 from public.store_settings s where s.id=1 and s.admin_user_id=p_admin_user_id) then
    return jsonb_build_object('success',false,'code','WOMPI_MANUAL_ATTESTATION_REQUIRED');
  end if;

  perform pg_advisory_xact_lock(hashtext('storefront-wompi-reference:JMRES-070CD4EF-E92E-4816-BF31-A24D9B57AF70'));
  perform pg_advisory_xact_lock(hashtext('storefront-wompi-phone:c7a58fe2677cdcba3c253ddb3fb03da8b06b1fbf6d724fcb99c3eebb33fca8b4'));

  select * into v_attempt
    from public.storefront_wompi_payment_attempts
   where attempt_reference='SW-2814CA5CEB514C24A2183669A515BC69'
     and order_reference='JMRES-070CD4EF-E92E-4816-BF31-A24D9B57AF70'
     and checkout_request_id='8ec54c73-5568-4f35-9e2b-4bc0c041974d'::uuid
     and attempt_number=1
     and status='INITIATED'
     and transaction_id is null
     and manual_disposition is null
     and environment='prod' and currency='COP' and amount_in_cents=200000
     and customer_phone_hash='c7a58fe2677cdcba3c253ddb3fb03da8b06b1fbf6d724fcb99c3eebb33fca8b4'
     and cart_hash='00ff5f9d4ec5c6945b93a3d28de09b321b1a852e865a760c65ba602a6e17324a'
   for update;
  if not found then
    return jsonb_build_object('success',false,'code','WOMPI_ORPHAN_ATTEMPT_STATE_CONFLICT');
  end if;

  select * into v_request
    from public.storefront_wompi_checkout_requests
   where request_id='8ec54c73-5568-4f35-9e2b-4bc0c041974d'::uuid
     and reference='JMRES-070CD4EF-E92E-4816-BF31-A24D9B57AF70'
     and state='published'
     and attempt_reference='SW-2814CA5CEB514C24A2183669A515BC69'
     and order_created_by_request=true
     and amount_in_cents=200000
     and cart_hash='00ff5f9d4ec5c6945b93a3d28de09b321b1a852e865a760c65ba602a6e17324a'
     and customer_phone_hash='c7a58fe2677cdcba3c253ddb3fb03da8b06b1fbf6d724fcb99c3eebb33fca8b4'
   for update;
  if not found or v_request.expires_at is null
     or v_request.expires_at + interval '15 minutes' > now() then
    return jsonb_build_object('success',false,'code','WOMPI_ORPHAN_REQUEST_NOT_EXPIRED');
  end if;

  select * into v_lock
    from public.storefront_wompi_checkout_locks
   where reference='JMRES-070CD4EF-E92E-4816-BF31-A24D9B57AF70'
     and checkout_request_id='8ec54c73-5568-4f35-9e2b-4bc0c041974d'::uuid
     and status='expired' and transaction_id is null
     and reconciliation_required=false
     and customer_phone_hash='c7a58fe2677cdcba3c253ddb3fb03da8b06b1fbf6d724fcb99c3eebb33fca8b4'
     and cart_hash='00ff5f9d4ec5c6945b93a3d28de09b321b1a852e865a760c65ba602a6e17324a'
   for update;
  if not found then
    return jsonb_build_object('success',false,'code','WOMPI_ORPHAN_LOCK_NOT_EXPIRED');
  end if;

  select count(*) into v_reservation_count
    from public.inventory_reservations
   where reference='JMRES-070CD4EF-E92E-4816-BF31-A24D9B57AF70';
  select count(*) into v_matching_reservation_count
    from public.inventory_reservations
   where reference='JMRES-070CD4EF-E92E-4816-BF31-A24D9B57AF70'
     and product_id='a4ab0f59-493b-4937-a34d-9242fbc6f8c4'::uuid
     and quantity=1 and upper(status)='EXPIRED'
     and created_at<=v_attempt.created_at and expires_at>v_attempt.created_at;
  if v_reservation_count<>1 or v_matching_reservation_count<>1
     or exists(select 1 from public.inventory_reservations ir
       where ir.reference='JMRES-070CD4EF-E92E-4816-BF31-A24D9B57AF70'
         and lower(coalesce(ir.status,'')) in ('active','reserved','pending')
         and ir.expires_at>now()) then
    return jsonb_build_object('success',false,'code','WOMPI_ORPHAN_RESERVATION_CONFLICT');
  end if;

  if exists(select 1 from public.orders o
      where o.reference='JMRES-070CD4EF-E92E-4816-BF31-A24D9B57AF70'
         or o.transaction_id is not null and o.transaction_id=v_attempt.transaction_id)
     or exists(select 1 from public.web_orders w
      where w.client_reference='JMRES-070CD4EF-E92E-4816-BF31-A24D9B57AF70'
         or w.inventory_reference='JMRES-070CD4EF-E92B-4816-BF31-A24D9B57AF70') then
    return jsonb_build_object('success',false,'code','WOMPI_ORPHAN_ORDER_ALREADY_EXISTS');
  end if;

  update public.storefront_wompi_payment_attempts
     set manual_disposition='NO_TRANSACTION_VERIFIED',
         manual_verified_at=now(),terminal_at=now(),updated_at=now()
   where attempt_reference='SW-2814CA5CEB514C24A2183669A515BC69'
     and status='INITIATED' and transaction_id is null and manual_disposition is null;
  if not found then
    return jsonb_build_object('success',false,'code','WOMPI_ORPHAN_ATTEMPT_UPDATE_CONFLICT');
  end if;

  update public.storefront_wompi_checkout_requests
     set state='no_transaction_verified',manual_verified_at=now(),updated_at=now()
   where request_id='8ec54c73-5568-4f35-9e2b-4bc0c041974d'::uuid
     and state='published' and attempt_reference='SW-2814CA5CEB514C24A2183669A515BC69';
  if not found then
    raise exception 'WOMPI_ORPHAN_REQUEST_UPDATE_FAILED';
  end if;

  insert into public.storefront_wompi_recovery_audit(
    request_id,order_reference,attempt_reference,admin_user_id,action,attestation_source
  ) values (
    '8ec54c73-5568-4f35-9e2b-4bc0c041974d'::uuid,
    'JMRES-070CD4EF-E92E-4816-BF31-A24D9B57AF70',
    'SW-2814CA5CEB514C24A2183669A515BC69',
    p_admin_user_id,'NO_TRANSACTION_VERIFIED','WOMPI_PRODUCTION_MERCHANT_DASHBOARD'
  ) on conflict (attempt_reference,action) where attempt_reference is not null do nothing;

  return jsonb_build_object('success',true,'state','no_transaction_verified',
    'retry_after',now()+interval '15 minutes','order_preserved',true,
    'reservation_released',false,'payment_started',false,'idempotent',false);
exception when others then
  return jsonb_build_object('success',false,'code','WOMPI_ORPHAN_ATTESTATION_ROLLED_BACK',
    'message','No se cambió el intento porque la atestación no pudo completarse.');
end;
$$;

revoke all on function public.attest_storefront_wompi_orphan_no_transaction_once(text,uuid,boolean) from public,anon,authenticated;
grant execute on function public.attest_storefront_wompi_orphan_no_transaction_once(text,uuid,boolean) to service_role;

do $$
declare
  v_def text;
  v_old text := 'AND a.status IN (''INITIATED'',''PENDING'',''APPROVED_LATE'')';
  v_new text := 'AND a.status IN (''INITIATED'',''PENDING'',''APPROVED_LATE'') AND NOT public.storefront_wompi_is_safe_no_transaction_verified(a.attempt_reference)';
begin
  v_def:=pg_get_functiondef('public.reserve_storefront_wompi_checkout_lock(text,text,text,integer)'::regprocedure);
  if position(v_old in v_def)=0 then
    raise exception 'WOMPI_RESERVE_FUNCTION_SOURCE_NOT_AS_EXPECTED';
  end if;
  v_def:=replace(v_def,v_old,v_new);
  if position(v_new in v_def)=0 then
    raise exception 'WOMPI_RESERVE_FUNCTION_PATCH_FAILED';
  end if;
  execute v_def;
end;
$$;

commit;
