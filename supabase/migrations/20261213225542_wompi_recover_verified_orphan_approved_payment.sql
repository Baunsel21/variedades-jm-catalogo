begin;

create table if not exists public.storefront_wompi_orphan_recovery_audit (
  transaction_id text primary key,
  order_reference text not null unique,
  attempt_reference text not null unique,
  checkout_request_id uuid not null unique,
  admin_user_id uuid not null,
  recovered_at timestamptz not null default now(),
  reservation_was_already_converted boolean not null default true
);

alter table public.storefront_wompi_orphan_recovery_audit enable row level security;
revoke all on table public.storefront_wompi_orphan_recovery_audit from public, anon, authenticated;
grant select, insert on table public.storefront_wompi_orphan_recovery_audit to service_role;

create or replace function public.recover_storefront_wompi_orphan_approved_payment_once(
  p_admin_user_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_attempt public.storefront_wompi_payment_attempts%rowtype;
  v_request public.storefront_wompi_checkout_requests%rowtype;
  v_lock public.storefront_wompi_checkout_locks%rowtype;
  v_product public.products%rowtype;
  v_order_id uuid;
  v_converted_count integer;
  v_matching_reservation_count integer;
  v_open_reservation_count integer;
  v_existing public.orders%rowtype;
  v_items jsonb;
begin
  if coalesce(auth.role(),'') <> 'service_role' then
    return jsonb_build_object('success',false,'code','WOMPI_RECOVERY_SERVICE_ROLE_REQUIRED');
  end if;
  if p_admin_user_id is null or not exists (
    select 1 from public.store_settings s where s.id=1 and s.admin_user_id=p_admin_user_id
  ) then
    return jsonb_build_object('success',false,'code','WOMPI_RECOVERY_ADMIN_REQUIRED');
  end if;

  perform pg_advisory_xact_lock(hashtext('storefront-wompi-reference:JMRES-78CB9C33-E537-4210-8902-BD9BC1F60101'));
  perform pg_advisory_xact_lock(hashtext('wompi-approved-orphan:1538717-1794786905-73213'));

  select * into v_attempt
    from public.storefront_wompi_payment_attempts
   where attempt_reference='SW-FA56EBB368A54F13943D7C23787C7833'
     and order_reference='JMRES-78CB9C33-E537-4210-8902-BD9BC1F60101'
     and checkout_request_id='65a43b4c-88fa-4f11-8d61-5f32a8ae8a3a'::uuid
     and transaction_id='1538717-1794786905-73213'
     and status='APPROVED' and environment='prod' and currency='COP'
     and amount_in_cents=200000
   for update;
  if not found or v_attempt.verified_at is null
     or v_attempt.cart_hash<>'00ff5f9d4ec5c6945b93a3d28de09b321b1a852e865a760c65ba602a6e17324a'
     or v_attempt.customer_phone_hash<>'c7a58fe2677cdcba3c253ddb3fb03da8b06b1fbf6d724fcb99c3eebb33fca8b4' then
    return jsonb_build_object('success',false,'code','WOMPI_RECOVERY_ATTEMPT_NOT_VERIFIED');
  end if;

  select * into v_request
    from public.storefront_wompi_checkout_requests
   where request_id='65a43b4c-88fa-4f11-8d61-5f32a8ae8a3a'::uuid
     and reference='JMRES-78CB9C33-E537-4210-8902-BD9BC1F60101'
     and state='published'
     and attempt_reference='SW-FA56EBB368A54F13943D7C23787C7833'
     and amount_in_cents=200000
     and order_created_by_request=false
     and cart_hash='00ff5f9d4ec5c6945b93a3d28de09b321b1a852e865a760c65ba602a6e17324a'
     and customer_phone_hash='c7a58fe2677cdcba3c253ddb3fb03da8b06b1fbf6d724fcb99c3eebb33fca8b4'
   for update;
  if not found then
    return jsonb_build_object('success',false,'code','WOMPI_RECOVERY_REQUEST_MISMATCH');
  end if;

  select * into v_lock
    from public.storefront_wompi_checkout_locks
   where reference='JMRES-78CB9C33-E537-4210-8902-BD9BC1F60101'
     and checkout_request_id='65a43b4c-88fa-4f11-8d61-5f32a8ae8a3a'::uuid
     and status='completed'
     and transaction_id='1538717-1794786905-73213'
     and reconciliation_required=false
     and customer_phone_hash='c7a58fe2677cdcba3c253ddb3fb03da8b06b1fbf6d724fcb99c3eebb33fca8b4'
     and cart_hash='00ff5f9d4ec5c6945b93a3d28de09b321b1a852e865a760c65ba602a6e17324a'
   for update;
  if not found then
    return jsonb_build_object('success',false,'code','WOMPI_RECOVERY_LOCK_MISMATCH');
  end if;

  select * into v_existing from public.orders
   where reference='JMRES-78CB9C33-E537-4210-8902-BD9BC1F60101'
      or transaction_id='1538717-1794786905-73213'
   for update;
  if found then
    if v_existing.reference='JMRES-78CB9C33-E537-4210-8902-BD9BC1F60101'
       and v_existing.transaction_id='1538717-1794786905-73213'
       and upper(v_existing.payment_status)='APPROVED'
       and lower(v_existing.payment_method)='wompi' then
      insert into public.storefront_wompi_orphan_recovery_audit(
        transaction_id,order_reference,attempt_reference,checkout_request_id,admin_user_id
      ) values (
        '1538717-1794786905-73213','JMRES-78CB9C33-E537-4210-8902-BD9BC1F60101',
        'SW-FA56EBB368A54F13943D7C23787C7833','65a43b4c-88fa-4f11-8d61-5f32a8ae8a3a'::uuid,p_admin_user_id
      ) on conflict (transaction_id) do nothing;
      return jsonb_build_object('success',true,'already_processed',true,'order_id',v_existing.id,
        'reference',v_existing.reference,'transaction_id',v_existing.transaction_id,
        'inventory_changed',false);
    end if;
    return jsonb_build_object('success',false,'code','WOMPI_RECOVERY_EXISTING_ORDER_CONFLICT');
  end if;

  if exists (select 1 from public.web_orders
      where client_reference='JMRES-78CB9C33-E537-4210-8902-BD9BC1F60101'
         or inventory_reference='JMRES-78CB9C33-E537-4210-8902-BD9BC1F60101') then
    return jsonb_build_object('success',false,'code','WOMPI_RECOVERY_WEB_ORDER_CONFLICT');
  end if;

  select count(*) into v_converted_count
    from public.inventory_reservations
   where reference='JMRES-78CB9C33-E537-4210-8902-BD9BC1F60101'
     and upper(status)='CONVERTED';
  select count(*) into v_matching_reservation_count
    from public.inventory_reservations
   where reference='JMRES-78CB9C33-E537-4210-8902-BD9BC1F60101'
     and product_id='a4ab0f59-493b-4937-a34d-9242fbc6f8c4'::uuid
     and quantity=1 and coalesce(color,'')='' and coalesce(size,'')=''
     and created_at<=v_attempt.created_at and expires_at>v_attempt.created_at
     and upper(status)='CONVERTED';
  select count(*) into v_open_reservation_count
    from public.inventory_reservations
   where reference='JMRES-78CB9C33-E537-4210-8902-BD9BC1F60101'
     and lower(coalesce(status,'')) in ('active','reserved','pending')
     and expires_at>now();
  if v_converted_count<>1 or v_matching_reservation_count<>1 or v_open_reservation_count<>0 then
    return jsonb_build_object('success',false,'code','WOMPI_RECOVERY_RESERVATION_MISMATCH');
  end if;

  select * into v_product from public.products
   where id='a4ab0f59-493b-4937-a34d-9242fbc6f8c4'::uuid and code='COR-038'
   for update;
  if not found then
    return jsonb_build_object('success',false,'code','WOMPI_RECOVERY_PRODUCT_MISMATCH');
  end if;

  v_items:=jsonb_build_array(jsonb_build_object(
    'id',v_product.id::text,'qty',1,'code','COR-038','name','Corset',
    'size','','color','','price',2000,'category','CORSET',
    'net_subtotal',2000,'discount_total',0,'original_subtotal',2000,'coupon_discount_total',0
  ));

  insert into public.orders(
    reference,customer_name,phone,city,address,neighborhood,items,
    subtotal,shipping,total,payment_method,payment_status,transaction_id,
    order_status,coupon_id,coupon_code,coupon_discount_total,
    wompi_reconciliation_required,coupon_reconciliation_required,
    created_at,updated_at
  ) values (
    'JMRES-78CB9C33-E537-4210-8902-BD9BC1F60101',
    'Jhoni Alexander Cardona Posada','3128561773','Cali',
    'Carrera 49#42-12','Mariano Ramos',v_items,
    2000,0,2000,'wompi','APPROVED','1538717-1794786905-73213',
    'NUEVO',null,null,0,false,false,v_attempt.created_at,now()
  ) returning id into v_order_id;

  insert into public.storefront_wompi_orphan_recovery_audit(
    transaction_id,order_reference,attempt_reference,checkout_request_id,admin_user_id
  ) values (
    '1538717-1794786905-73213','JMRES-78CB9C33-E537-4210-8902-BD9BC1F60101',
    'SW-FA56EBB368A54F13943D7C23787C7833','65a43b4c-88fa-4f11-8d61-5f32a8ae8a3a'::uuid,p_admin_user_id
  );

  return jsonb_build_object('success',true,'already_processed',false,'order_id',v_order_id,
    'reference','JMRES-78CB9C33-E537-4210-8902-BD9BC1F60101',
    'transaction_id','1538717-1794786905-73213','payment_status','APPROVED',
    'reservation_preserved',true,'inventory_changed',false,'telegram_order_event_triggered',true);
exception when others then
  return jsonb_build_object('success',false,'code','WOMPI_ORPHAN_RECOVERY_ROLLED_BACK',
    'message','La recuperación se revirtió sin modificar el pedido ni el inventario.');
end;
$$;

revoke all on function public.recover_storefront_wompi_orphan_approved_payment_once(uuid) from public,anon,authenticated;
grant execute on function public.recover_storefront_wompi_orphan_approved_payment_once(uuid) to service_role;

commit;
