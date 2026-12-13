begin;

create or replace function public.recover_storefront_wompi_orphan_approved_payment_once_v2(
  p_order_reference text,
  p_wompi_reference text,
  p_transaction_id text,
  p_checkout_request_id uuid,
  p_amount_in_cents bigint,
  p_admin_user_id uuid,
  p_customer_name text,
  p_customer_phone text,
  p_customer_city text,
  p_customer_address text,
  p_customer_neighborhood text
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_attempt public.storefront_wompi_payment_attempts%rowtype;
  v_request public.storefront_wompi_checkout_requests%rowtype;
  v_lock public.storefront_wompi_checkout_locks%rowtype;
  v_reservation public.inventory_reservations%rowtype;
  v_product public.products%rowtype;
  v_existing public.orders%rowtype;
  v_items jsonb;
  v_order_id uuid;
  v_reservation_count integer;
  v_ledger_count integer;
  v_phone text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    return jsonb_build_object('success', false, 'code', 'WOMPI_RECOVERY_SERVICE_ROLE_REQUIRED');
  end if;

  -- This one-time path is permanently bound to the independently verified
  -- Production transaction. It cannot be used for arbitrary orders/payments.
  if p_order_reference is distinct from 'JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
     or p_wompi_reference is distinct from 'SW-A5AE9363E6F14D4E946F1C4ED0F5A9EA'
     or p_transaction_id is distinct from '1538717-1794948766-44060'
     or p_checkout_request_id is distinct from '15f439d0-a737-4b0d-97db-43c3e20538c1'::uuid
     or p_amount_in_cents is distinct from 200000
     or p_admin_user_id is null
     or not exists (select 1 from public.store_settings s where s.id=1 and s.admin_user_id=p_admin_user_id) then
    return jsonb_build_object('success', false, 'code', 'WOMPI_RECOVERY_TARGET_MISMATCH');
  end if;

  v_phone := public._storefront_coupon_normalized_phone(p_customer_phone);
  if coalesce(p_customer_name, '') !~ '[^[:space:]]'
     or length(btrim(p_customer_name)) > 180
     or coalesce(v_phone, '') !~ '^[0-9]{10}$'
     or coalesce(p_customer_city, '') !~ '[^[:space:]]'
     or length(btrim(p_customer_city)) > 100
     or coalesce(p_customer_address, '') !~ '[^[:space:]]'
     or length(btrim(p_customer_address)) > 240
     or length(coalesce(p_customer_neighborhood, '')) > 160 then
    return jsonb_build_object('success', false, 'code', 'WOMPI_RECOVERY_CUSTOMER_DATA_MISMATCH');
  end if;

  select count(*) into v_ledger_count
    from public.storefront_wompi_payment_attempts
   where attempt_reference='SW-A5AE9363E6F14D4E946F1C4ED0F5A9EA'
     and transaction_id='1538717-1794948766-44060'
     and status='APPROVED'
     and verified_at is not null
     and customer_phone_hash=encode(extensions.digest(v_phone, 'sha256'), 'hex');
  if v_ledger_count <> 1 then
    return jsonb_build_object('success', false, 'code', 'WOMPI_RECOVERY_CUSTOMER_DATA_MISMATCH');
  end if;

  perform pg_advisory_xact_lock(hashtext('storefront-wompi-reference:JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'));
  perform pg_advisory_xact_lock(hashtext('wompi-approved-orphan:1538717-1794948766-44060'));

  select * into v_attempt
    from public.storefront_wompi_payment_attempts
   where attempt_reference='SW-A5AE9363E6F14D4E946F1C4ED0F5A9EA'
     and wompi_reference='SW-A5AE9363E6F14D4E946F1C4ED0F5A9EA'
     and order_reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
     and checkout_request_id='15f439d0-a737-4b0d-97db-43c3e20538c1'::uuid
     and transaction_id='1538717-1794948766-44060'
     and status='APPROVED' and environment='prod' and currency='COP'
     and amount_in_cents=200000
     and verified_at is not null
     and manual_disposition is null
     and cart_hash='00ff5f9d4ec5c6945b93a3d28de09b321b1a852e865a760c65ba602a6e17324a'
   for update;
  if not found then
    return jsonb_build_object('success', false, 'code', 'WOMPI_RECOVERY_ATTEMPT_MISMATCH');
  end if;
  if v_attempt.customer_phone_hash <> encode(extensions.digest(v_phone, 'sha256'), 'hex') then
    return jsonb_build_object('success', false, 'code', 'WOMPI_RECOVERY_CUSTOMER_DATA_MISMATCH');
  end if;

  select * into v_request
    from public.storefront_wompi_checkout_requests
   where request_id='15f439d0-a737-4b0d-97db-43c3e20538c1'::uuid
     and reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
     and state='published'
     and attempt_reference='SW-A5AE9363E6F14D4E946F1C4ED0F5A9EA'
     and order_created_by_request is true
     and amount_in_cents=200000
     and cart_hash=v_attempt.cart_hash
     and customer_phone_hash=v_attempt.customer_phone_hash
   for update;
  if not found then
    return jsonb_build_object('success', false, 'code', 'WOMPI_RECOVERY_REQUEST_MISMATCH');
  end if;

  select * into v_lock
    from public.storefront_wompi_checkout_locks
   where reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
     and checkout_request_id='15f439d0-a737-4b0d-97db-43c3e20538c1'::uuid
     and status='completed'
     and transaction_id='1538717-1794948766-44060'
     and reconciliation_required is false
     and customer_phone_hash=v_attempt.customer_phone_hash
     and cart_hash=v_attempt.cart_hash
   for update;
  if not found then
    return jsonb_build_object('success', false, 'code', 'WOMPI_RECOVERY_LOCK_MISMATCH');
  end if;

  select count(*) into v_reservation_count
    from public.inventory_reservations
   where reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9';
  if v_reservation_count <> 1 then
    return jsonb_build_object('success', false, 'code', 'WOMPI_RECOVERY_RESERVATION_COUNT_INVALID');
  end if;
  select * into v_reservation
    from public.inventory_reservations
   where reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
   for update;
  if v_reservation.product_id <> 'a4ab0f59-493b-4937-a34d-9242fbc6f8c4'::uuid
     or v_reservation.quantity <> 1
     or coalesce(v_reservation.color, '') <> ''
     or coalesce(v_reservation.size, '') <> ''
     or upper(coalesce(v_reservation.status, '')) <> 'CONVERTED'
     or v_reservation.created_at < v_request.created_at
     or v_reservation.created_at > v_attempt.created_at then
    return jsonb_build_object('success', false, 'code', 'WOMPI_RECOVERY_RESERVATION_MISMATCH');
  end if;

  select * into v_product
    from public.products
   where id='a4ab0f59-493b-4937-a34d-9242fbc6f8c4'::uuid
     and code='COR-038'
     and sale_price=2000
   for update;
  if not found then
    return jsonb_build_object('success', false, 'code', 'WOMPI_RECOVERY_PRODUCT_MISMATCH');
  end if;

  -- A pre-existing row is accepted only if it is already the same approved order.
  select * into v_existing from public.orders
   where reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
      or transaction_id='1538717-1794948766-44060'
   for update;
  if found then
    if v_existing.reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
       and v_existing.transaction_id='1538717-1794948766-44060'
       and upper(v_existing.payment_status)='APPROVED'
       and lower(v_existing.payment_method)='wompi' then
      insert into public.storefront_wompi_orphan_recovery_audit(
        transaction_id,order_reference,attempt_reference,checkout_request_id,admin_user_id,reservation_was_already_converted,recovered_at
      ) values (
        '1538717-1794948766-44060','JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9',
        'SW-A5AE9363E6F14D4E946F1C4ED0F5A9EA','15f439d0-a737-4b0d-97db-43c3e20538c1'::uuid,
        p_admin_user_id,true,now()
      ) on conflict (transaction_id) do nothing;
      return jsonb_build_object('success',true,'already_processed',true,'order_id',v_existing.id,
        'reference',v_existing.reference,'transaction_id',v_existing.transaction_id,
        'inventory_processed',false,'reservation_converted',true);
    end if;
    return jsonb_build_object('success',false,'code','WOMPI_RECOVERY_EXISTING_ORDER_CONFLICT');
  end if;

  if exists (
    select 1 from public.web_orders
     where client_reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
        or inventory_reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
  ) then
    return jsonb_build_object('success',false,'code','WOMPI_RECOVERY_WEB_ORDER_CONFLICT');
  end if;

  if exists (
    select 1 from public.storefront_wompi_orphan_recovery_audit
     where transaction_id='1538717-1794948766-44060'
        or order_reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
        or attempt_reference='SW-A5AE9363E6F14D4E946F1C4ED0F5A9EA'
  ) then
    return jsonb_build_object('success',false,'code','WOMPI_RECOVERY_AUDIT_CONFLICT');
  end if;

  select count(*) into v_ledger_count
    from public.sirevya_wompi_inventory_reconciliation
   where transaction_id='1538717-1794948766-44060'
     and reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
     and amount_in_cents=200000
     and currency='COP'
     and verified_wompi_status='APPROVED'
     and reconciliation_status='RESOLVED';
  if v_ledger_count <> 1 then
    return jsonb_build_object('success',false,'code','WOMPI_RECOVERY_RECONCILIATION_LEDGER_MISMATCH');
  end if;

  if exists (
    select 1 from public.storefront_coupon_redemptions
     where reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
  ) then
    return jsonb_build_object('success',false,'code','WOMPI_RECOVERY_COUPON_CONFLICT');
  end if;

  v_items := jsonb_build_array(jsonb_build_object(
    'id',v_product.id::text,'qty',1,'code',v_product.code,'name',v_product.name,
    'size','','color','','price',v_product.sale_price::numeric,
    'category',v_product.category,'net_subtotal',v_product.sale_price::numeric,
    'discount_total',0,'original_subtotal',v_product.sale_price::numeric,'coupon_discount_total',0
  ));

  if round(v_product.sale_price::numeric*100)::bigint <> p_amount_in_cents then
    return jsonb_build_object('success',false,'code','WOMPI_RECOVERY_TOTAL_MISMATCH');
  end if;

  insert into public.orders(
    reference,customer_name,phone,city,address,neighborhood,items,
    subtotal,shipping,total,payment_method,payment_status,transaction_id,
    order_status,coupon_id,coupon_code,coupon_discount_total,
    wompi_reconciliation_required,coupon_reconciliation_required,
    created_at,updated_at
  ) values (
    'JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9',
    btrim(p_customer_name),v_phone,btrim(p_customer_city),btrim(p_customer_address),
    btrim(coalesce(p_customer_neighborhood,'')),v_items,
    2000,0,2000,'wompi','APPROVED','1538717-1794948766-44060',
    'NUEVO',null,null,0,false,false,v_attempt.created_at,now()
  ) returning id into v_order_id;

  insert into public.storefront_wompi_orphan_recovery_audit(
    transaction_id,order_reference,attempt_reference,checkout_request_id,admin_user_id,reservation_was_already_converted,recovered_at
  ) values (
    '1538717-1794948766-44060','JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9',
    'SW-A5AE9363E6F14D4E946F1C4ED0F5A9EA','15f439d0-a737-4b0d-97db-43c3e20538c1'::uuid,
    p_admin_user_id,true,now()
  );

  update public.sirevya_wompi_inventory_reconciliation
     set details=coalesce(details,'{}'::jsonb)||jsonb_build_object(
       'order_recovered',true,'transaction_linked',true,'reservation_was_already_converted',true
     ),
     last_seen_at=now(),resolved_at=coalesce(resolved_at,now())
   where transaction_id='1538717-1794948766-44060'
     and reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
     and reconciliation_status='RESOLVED'
     and verified_wompi_status='APPROVED';
  get diagnostics v_ledger_count = row_count;
  if v_ledger_count <> 1 then
    raise exception using errcode='P0001',message='WOMPI_RECOVERY_RECONCILIATION_UPDATE_FAILED';
  end if;

  return jsonb_build_object(
    'success',true,'already_processed',false,'order_id',v_order_id,
    'reference','JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9',
    'transaction_id','1538717-1794948766-44060','payment_status','APPROVED',
    'inventory_processed',false,'reservation_converted',true,
    'reconciliation_resolved',true,'telegram_order_event_triggered',true
  );
exception when others then
  return jsonb_build_object('success',false,'code','WOMPI_RECOVERY_ROLLED_BACK',
    'message','La recuperación se revirtió sin modificar el inventario ni la reserva.');
end;
$$;

revoke all on function public.recover_storefront_wompi_orphan_approved_payment_once_v2(text,text,text,uuid,bigint,uuid,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.recover_storefront_wompi_orphan_approved_payment_once_v2(text,text,text,uuid,bigint,uuid,text,text,text,text,text) to service_role;

commit;

     or coalesce(p_customer_city, '') !~ '[^[:space:]]'
     or length(btrim(p_customer_city)) > 100
     or coalesce(p_customer_address, '') !~ '[^[:space:]]'
     or length(btrim(p_customer_address)) > 240
     or length(coalesce(p_customer_neighborhood, '')) > 160
     or encode(extensions.digest(v_phone, 'sha256'), 'hex') <> 'edcde510c20a7b500e65d160682edb789f50559fadc589dbabebcb9b814d36e3' then
    return jsonb_build_object('success', false, 'code', 'WOMPI_RECOVERY_CUSTOMER_DATA_MISMATCH');
  end if;

  perform pg_advisory_xact_lock(hashtext('storefront-wompi-reference:JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'));
  perform pg_advisory_xact_lock(hashtext('wompi-approved-orphan:1538717-1794948766-44060'));

  select * into v_attempt
    from public.storefront_wompi_payment_attempts
   where attempt_reference='SW-A5AE9363E6F14D4E946F1C4ED0F5A9EA'
     and wompi_reference='SW-A5AE9363E6F14D4E946F1C4ED0F5A9EA'
     and order_reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
     and checkout_request_id='15f439d0-a737-4b0d-97db-43c3e20538c1'::uuid
     and transaction_id='1538717-1794948766-44060'
     and status='APPROVED' and environment='prod' and currency='COP'
     and amount_in_cents=200000
     and verified_at is not null
     and manual_disposition is null
     and cart_hash='00ff5f9d4ec5c6945b93a3d28de09b321b1a852e865a760c65ba602a6e17324a'
     and customer_phone_hash='edcde510c20a7b500e65d160682edb789f50559fadc589dbabebcb9b814d36e3'
   for update;
  if not found then
    return jsonb_build_object('success', false, 'code', 'WOMPI_RECOVERY_ATTEMPT_MISMATCH');
  end if;

  select * into v_request
    from public.storefront_wompi_checkout_requests
   where request_id='15f439d0-a737-4b0d-97db-43c3e20538c1'::uuid
     and reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
     and state='published'
     and attempt_reference='SW-A5AE9363E6F14D4E946F1C4ED0F5A9EA'
     and order_created_by_request is true
     and amount_in_cents=200000
     and cart_hash='00ff5f9d4ec5c6945b93a3d28de09b321b1a852e865a760c65ba602a6e17324a'
     and customer_phone_hash='edcde510c20a7b500e65d160682edb789f50559fadc589dbabebcb9b814d36e3'
   for update;
  if not found then
    return jsonb_build_object('success', false, 'code', 'WOMPI_RECOVERY_REQUEST_MISMATCH');
  end if;

  select * into v_lock
    from public.storefront_wompi_checkout_locks
   where reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
     and checkout_request_id='15f439d0-a737-4b0d-97db-43c3e20538c1'::uuid
     and status='completed'
     and transaction_id='1538717-1794948766-44060'
     and reconciliation_required is false
     and customer_phone_hash='edcde510c20a7b500e65d160682edb789f50559fadc589dbabebcb9b814d36e3'
     and cart_hash='00ff5f9d4ec5c6945b93a3d28de09b321b1a852e865a760c65ba602a6e17324a'
   for update;
  if not found then
    return jsonb_build_object('success', false, 'code', 'WOMPI_RECOVERY_LOCK_MISMATCH');
  end if;

  select count(*) into v_reservation_count
    from public.inventory_reservations
   where reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9';
  if v_reservation_count <> 1 then
    return jsonb_build_object('success', false, 'code', 'WOMPI_RECOVERY_RESERVATION_COUNT_INVALID');
  end if;
  select * into v_reservation
    from public.inventory_reservations
   where reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
   for update;
  if v_reservation.product_id <> 'a4ab0f59-493b-4937-a34d-9242fbc6f8c4'::uuid
     or v_reservation.quantity <> 1
     or coalesce(v_reservation.color, '') <> ''
     or coalesce(v_reservation.size, '') <> ''
     or upper(coalesce(v_reservation.status, '')) <> 'CONVERTED'
     or v_reservation.created_at < v_request.created_at
     or v_reservation.created_at > v_attempt.created_at then
    return jsonb_build_object('success', false, 'code', 'WOMPI_RECOVERY_RESERVATION_MISMATCH');
  end if;

  select * into v_product
    from public.products
   where id='a4ab0f59-493b-4937-a34d-9242fbc6f8c4'::uuid
     and code='COR-038'
     and sale_price=2000
   for update;
  if not found then
    return jsonb_build_object('success', false, 'code', 'WOMPI_RECOVERY_PRODUCT_MISMATCH');
  end if;

  -- A pre-existing row is accepted only if it is already the same approved order.
  select * into v_existing from public.orders
   where reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
      or transaction_id='1538717-1794948766-44060'
   for update;
  if found then
    if v_existing.reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
       and v_existing.transaction_id='1538717-1794948766-44060'
       and upper(v_existing.payment_status)='APPROVED'
       and lower(v_existing.payment_method)='wompi' then
      insert into public.storefront_wompi_orphan_recovery_audit(
        transaction_id,order_reference,attempt_reference,checkout_request_id,admin_user_id,reservation_was_already_converted,recovered_at
      ) values (
        '1538717-1794948766-44060','JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9',
        'SW-A5AE9363E6F14D4E946F1C4ED0F5A9EA','15f439d0-a737-4b0d-97db-43c3e20538c1'::uuid,
        p_admin_user_id,true,now()
      ) on conflict (transaction_id) do nothing;
      return jsonb_build_object('success',true,'already_processed',true,'order_id',v_existing.id,
        'reference',v_existing.reference,'transaction_id',v_existing.transaction_id,
        'inventory_processed',false,'reservation_converted',true);
    end if;
    return jsonb_build_object('success',false,'code','WOMPI_RECOVERY_EXISTING_ORDER_CONFLICT');
  end if;

  if exists (
    select 1 from public.web_orders
     where client_reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
        or inventory_reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
  ) then
    return jsonb_build_object('success',false,'code','WOMPI_RECOVERY_WEB_ORDER_CONFLICT');
  end if;

  if exists (
    select 1 from public.storefront_wompi_orphan_recovery_audit
     where transaction_id='1538717-1794948766-44060'
        or order_reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
        or attempt_reference='SW-A5AE9363E6F14D4E946F1C4ED0F5A9EA'
  ) then
    return jsonb_build_object('success',false,'code','WOMPI_RECOVERY_AUDIT_CONFLICT');
  end if;

  select count(*) into v_ledger_count
    from public.sirevya_wompi_inventory_reconciliation
   where transaction_id='1538717-1794948766-44060'
     and reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
     and amount_in_cents=200000
     and currency='COP'
     and verified_wompi_status='APPROVED'
     and reconciliation_status='RESOLVED';
  if v_ledger_count <> 1 then
    return jsonb_build_object('success',false,'code','WOMPI_RECOVERY_RECONCILIATION_LEDGER_MISMATCH');
  end if;

  if exists (
    select 1 from public.storefront_coupon_redemptions
     where reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
  ) then
    return jsonb_build_object('success',false,'code','WOMPI_RECOVERY_COUPON_CONFLICT');
  end if;

  v_items := jsonb_build_array(jsonb_build_object(
    'id',v_product.id::text,'qty',1,'code',v_product.code,'name',v_product.name,
    'size','','color','','price',v_product.sale_price::numeric,
    'category',v_product.category,'net_subtotal',v_product.sale_price::numeric,
    'discount_total',0,'original_subtotal',v_product.sale_price::numeric,'coupon_discount_total',0
  ));

  if round(v_product.sale_price::numeric*100)::bigint <> p_amount_in_cents then
    return jsonb_build_object('success',false,'code','WOMPI_RECOVERY_TOTAL_MISMATCH');
  end if;

  insert into public.orders(
    reference,customer_name,phone,city,address,neighborhood,items,
    subtotal,shipping,total,payment_method,payment_status,transaction_id,
    order_status,coupon_id,coupon_code,coupon_discount_total,
    wompi_reconciliation_required,coupon_reconciliation_required,
    created_at,updated_at
  ) values (
    'JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9',
    btrim(p_customer_name),v_phone,btrim(p_customer_city),btrim(p_customer_address),
    btrim(coalesce(p_customer_neighborhood,'')),v_items,
    2000,0,2000,'wompi','APPROVED','1538717-1794948766-44060',
    'NUEVO',null,null,0,false,false,v_attempt.created_at,now()
  ) returning id into v_order_id;

  insert into public.storefront_wompi_orphan_recovery_audit(
    transaction_id,order_reference,attempt_reference,checkout_request_id,admin_user_id,reservation_was_already_converted,recovered_at
  ) values (
    '1538717-1794948766-44060','JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9',
    'SW-A5AE9363E6F14D4E946F1C4ED0F5A9EA','15f439d0-a737-4b0d-97db-43c3e20538c1'::uuid,
    p_admin_user_id,true,now()
  );

  update public.sirevya_wompi_inventory_reconciliation
     set details=coalesce(details,'{}'::jsonb)||jsonb_build_object(
       'order_recovered',true,'transaction_linked',true,'reservation_was_already_converted',true
     ),
     last_seen_at=now(),resolved_at=coalesce(resolved_at,now())
   where transaction_id='1538717-1794948766-44060'
     and reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
     and reconciliation_status='RESOLVED'
     and verified_wompi_status='APPROVED';
  get diagnostics v_ledger_count = row_count;
  if v_ledger_count <> 1 then
    raise exception using errcode='P0001',message='WOMPI_RECOVERY_RECONCILIATION_UPDATE_FAILED';
  end if;

  return jsonb_build_object(
    'success',true,'already_processed',false,'order_id',v_order_id,
    'reference','JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9',
    'transaction_id','1538717-1794948766-44060','payment_status','APPROVED',
    'inventory_processed',false,'reservation_converted',true,
    'reconciliation_resolved',true,'telegram_order_event_triggered',true
  );
exception when others then
  return jsonb_build_object('success',false,'code','WOMPI_RECOVERY_ROLLED_BACK',
    'message','La recuperación se revirtió sin modificar el inventario ni la reserva.');
end;
$$;

revoke all on function public.recover_storefront_wompi_orphan_approved_payment_once_v2(text,text,text,uuid,bigint,uuid,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.recover_storefront_wompi_orphan_approved_payment_once_v2(text,text,text,uuid,bigint,uuid,text,text,text,text,text) to service_role;

commit;

     or coalesce(p_customer_city, '') !~ '[^[:space:]]'
     or length(btrim(p_customer_city)) > 100
     or coalesce(p_customer_address, '') !~ '[^[:space:]]'
     or length(btrim(p_customer_address)) > 240
     or length(coalesce(p_customer_neighborhood, '')) > 160
     then
    return jsonb_build_object('success', false, 'code', 'WOMPI_RECOVERY_CUSTOMER_DATA_MISMATCH');
  end if;

  perform pg_advisory_xact_lock(hashtext('storefront-wompi-reference:JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'));
  perform pg_advisory_xact_lock(hashtext('wompi-approved-orphan:1538717-1794948766-44060'));

  select * into v_attempt
    from public.storefront_wompi_payment_attempts
   where attempt_reference='SW-A5AE9363E6F14D4E946F1C4ED0F5A9EA'
     and wompi_reference='SW-A5AE9363E6F14D4E946F1C4ED0F5A9EA'
     and order_reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
     and checkout_request_id='15f439d0-a737-4b0d-97db-43c3e20538c1'::uuid
     and transaction_id='1538717-1794948766-44060'
     and status='APPROVED' and environment='prod' and currency='COP'
     and amount_in_cents=200000
     and verified_at is not null
     and manual_disposition is null
     and cart_hash='00ff5f9d4ec5c6945b93a3d28de09b321b1a852e865a760c65ba602a6e17324a'
   for update;
  if not found then
    return jsonb_build_object('success', false, 'code', 'WOMPI_RECOVERY_ATTEMPT_MISMATCH');
  end if;
  if v_attempt.customer_phone_hash <> encode(extensions.digest(v_phone, 'sha256'), 'hex') then
    return jsonb_build_object('success', false, 'code', 'WOMPI_RECOVERY_CUSTOMER_DATA_MISMATCH');
  end if;

  select * into v_request
    from public.storefront_wompi_checkout_requests
   where request_id='15f439d0-a737-4b0d-97db-43c3e20538c1'::uuid
     and reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
     and state='published'
     and attempt_reference='SW-A5AE9363E6F14D4E946F1C4ED0F5A9EA'
     and order_created_by_request is true
     and amount_in_cents=200000
     and cart_hash=v_attempt.cart_hash
     and customer_phone_hash=v_attempt.customer_phone_hash
   for update;
  if not found then
    return jsonb_build_object('success', false, 'code', 'WOMPI_RECOVERY_REQUEST_MISMATCH');
  end if;

  select * into v_lock
    from public.storefront_wompi_checkout_locks
   where reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
     and checkout_request_id='15f439d0-a737-4b0d-97db-43c3e20538c1'::uuid
     and status='completed'
     and transaction_id='1538717-1794948766-44060'
     and reconciliation_required is false
     and customer_phone_hash=v_attempt.customer_phone_hash
     and cart_hash=v_attempt.cart_hash
   for update;
  if not found then
    return jsonb_build_object('success', false, 'code', 'WOMPI_RECOVERY_LOCK_MISMATCH');
  end if;

  select count(*) into v_reservation_count
    from public.inventory_reservations
   where reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9';
  if v_reservation_count <> 1 then
    return jsonb_build_object('success', false, 'code', 'WOMPI_RECOVERY_RESERVATION_COUNT_INVALID');
  end if;
  select * into v_reservation
    from public.inventory_reservations
   where reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
   for update;
  if v_reservation.product_id <> 'a4ab0f59-493b-4937-a34d-9242fbc6f8c4'::uuid
     or v_reservation.quantity <> 1
     or coalesce(v_reservation.color, '') <> ''
     or coalesce(v_reservation.size, '') <> ''
     or upper(coalesce(v_reservation.status, '')) <> 'CONVERTED'
     or v_reservation.created_at < v_request.created_at
     or v_reservation.created_at > v_attempt.created_at then
    return jsonb_build_object('success', false, 'code', 'WOMPI_RECOVERY_RESERVATION_MISMATCH');
  end if;

  select * into v_product
    from public.products
   where id='a4ab0f59-493b-4937-a34d-9242fbc6f8c4'::uuid
     and code='COR-038'
     and sale_price=2000
   for update;
  if not found then
    return jsonb_build_object('success', false, 'code', 'WOMPI_RECOVERY_PRODUCT_MISMATCH');
  end if;

  -- A pre-existing row is accepted only if it is already the same approved order.
  select * into v_existing from public.orders
   where reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
      or transaction_id='1538717-1794948766-44060'
   for update;
  if found then
    if v_existing.reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
       and v_existing.transaction_id='1538717-1794948766-44060'
       and upper(v_existing.payment_status)='APPROVED'
       and lower(v_existing.payment_method)='wompi' then
      insert into public.storefront_wompi_orphan_recovery_audit(
        transaction_id,order_reference,attempt_reference,checkout_request_id,admin_user_id,reservation_was_already_converted,recovered_at
      ) values (
        '1538717-1794948766-44060','JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9',
        'SW-A5AE9363E6F14D4E946F1C4ED0F5A9EA','15f439d0-a737-4b0d-97db-43c3e20538c1'::uuid,
        p_admin_user_id,true,now()
      ) on conflict (transaction_id) do nothing;
      return jsonb_build_object('success',true,'already_processed',true,'order_id',v_existing.id,
        'reference',v_existing.reference,'transaction_id',v_existing.transaction_id,
        'inventory_processed',false,'reservation_converted',true);
    end if;
    return jsonb_build_object('success',false,'code','WOMPI_RECOVERY_EXISTING_ORDER_CONFLICT');
  end if;

  if exists (
    select 1 from public.web_orders
     where client_reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
        or inventory_reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
  ) then
    return jsonb_build_object('success',false,'code','WOMPI_RECOVERY_WEB_ORDER_CONFLICT');
  end if;

  if exists (
    select 1 from public.storefront_wompi_orphan_recovery_audit
     where transaction_id='1538717-1794948766-44060'
        or order_reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
        or attempt_reference='SW-A5AE9363E6F14D4E946F1C4ED0F5A9EA'
  ) then
    return jsonb_build_object('success',false,'code','WOMPI_RECOVERY_AUDIT_CONFLICT');
  end if;

  select count(*) into v_ledger_count
    from public.sirevya_wompi_inventory_reconciliation
   where transaction_id='1538717-1794948766-44060'
     and reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
     and amount_in_cents=200000
     and currency='COP'
     and verified_wompi_status='APPROVED'
     and reconciliation_status='RESOLVED';
  if v_ledger_count <> 1 then
    return jsonb_build_object('success',false,'code','WOMPI_RECOVERY_RECONCILIATION_LEDGER_MISMATCH');
  end if;

  if exists (
    select 1 from public.storefront_coupon_redemptions
     where reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
  ) then
    return jsonb_build_object('success',false,'code','WOMPI_RECOVERY_COUPON_CONFLICT');
  end if;

  v_items := jsonb_build_array(jsonb_build_object(
    'id',v_product.id::text,'qty',1,'code',v_product.code,'name',v_product.name,
    'size','','color','','price',v_product.sale_price::numeric,
    'category',v_product.category,'net_subtotal',v_product.sale_price::numeric,
    'discount_total',0,'original_subtotal',v_product.sale_price::numeric,'coupon_discount_total',0
  ));

  if round(v_product.sale_price::numeric*100)::bigint <> p_amount_in_cents then
    return jsonb_build_object('success',false,'code','WOMPI_RECOVERY_TOTAL_MISMATCH');
  end if;

  insert into public.orders(
    reference,customer_name,phone,city,address,neighborhood,items,
    subtotal,shipping,total,payment_method,payment_status,transaction_id,
    order_status,coupon_id,coupon_code,coupon_discount_total,
    wompi_reconciliation_required,coupon_reconciliation_required,
    created_at,updated_at
  ) values (
    'JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9',
    btrim(p_customer_name),v_phone,btrim(p_customer_city),btrim(p_customer_address),
    btrim(coalesce(p_customer_neighborhood,'')),v_items,
    2000,0,2000,'wompi','APPROVED','1538717-1794948766-44060',
    'NUEVO',null,null,0,false,false,v_attempt.created_at,now()
  ) returning id into v_order_id;

  insert into public.storefront_wompi_orphan_recovery_audit(
    transaction_id,order_reference,attempt_reference,checkout_request_id,admin_user_id,reservation_was_already_converted,recovered_at
  ) values (
    '1538717-1794948766-44060','JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9',
    'SW-A5AE9363E6F14D4E946F1C4ED0F5A9EA','15f439d0-a737-4b0d-97db-43c3e20538c1'::uuid,
    p_admin_user_id,true,now()
  );

  update public.sirevya_wompi_inventory_reconciliation
     set details=coalesce(details,'{}'::jsonb)||jsonb_build_object(
       'order_recovered',true,'transaction_linked',true,'reservation_was_already_converted',true
     ),
     last_seen_at=now(),resolved_at=coalesce(resolved_at,now())
   where transaction_id='1538717-1794948766-44060'
     and reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
     and reconciliation_status='RESOLVED'
     and verified_wompi_status='APPROVED';
  get diagnostics v_ledger_count = row_count;
  if v_ledger_count <> 1 then
    raise exception using errcode='P0001',message='WOMPI_RECOVERY_RECONCILIATION_UPDATE_FAILED';
  end if;

  return jsonb_build_object(
    'success',true,'already_processed',false,'order_id',v_order_id,
    'reference','JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9',
    'transaction_id','1538717-1794948766-44060','payment_status','APPROVED',
    'inventory_processed',false,'reservation_converted',true,
    'reconciliation_resolved',true,'telegram_order_event_triggered',true
  );
exception when others then
  return jsonb_build_object('success',false,'code','WOMPI_RECOVERY_ROLLED_BACK',
    'message','La recuperación se revirtió sin modificar el inventario ni la reserva.');
end;
$$;

revoke all on function public.recover_storefront_wompi_orphan_approved_payment_once_v2(text,text,text,uuid,bigint,uuid,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.recover_storefront_wompi_orphan_approved_payment_once_v2(text,text,text,uuid,bigint,uuid,text,text,text,text,text) to service_role;

commit;

     or coalesce(p_customer_city, '') !~ '[^[:space:]]'
     or length(btrim(p_customer_city)) > 100
     or coalesce(p_customer_address, '') !~ '[^[:space:]]'
     or length(btrim(p_customer_address)) > 240
     or length(coalesce(p_customer_neighborhood, '')) > 160
     or encode(extensions.digest(v_phone, 'sha256'), 'hex') <> 'edcde510c20a7b500e65d160682edb789f50559fadc589dbabebcb9b814d36e3' then
    return jsonb_build_object('success', false, 'code', 'WOMPI_RECOVERY_CUSTOMER_DATA_MISMATCH');
  end if;

  perform pg_advisory_xact_lock(hashtext('storefront-wompi-reference:JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'));
  perform pg_advisory_xact_lock(hashtext('wompi-approved-orphan:1538717-1794948766-44060'));

  select * into v_attempt
    from public.storefront_wompi_payment_attempts
   where attempt_reference='SW-A5AE9363E6F14D4E946F1C4ED0F5A9EA'
     and wompi_reference='SW-A5AE9363E6F14D4E946F1C4ED0F5A9EA'
     and order_reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
     and checkout_request_id='15f439d0-a737-4b0d-97db-43c3e20538c1'::uuid
     and transaction_id='1538717-1794948766-44060'
     and status='APPROVED' and environment='prod' and currency='COP'
     and amount_in_cents=200000
     and verified_at is not null
     and manual_disposition is null
     and cart_hash='00ff5f9d4ec5c6945b93a3d28de09b321b1a852e865a760c65ba602a6e17324a'
     and customer_phone_hash='edcde510c20a7b500e65d160682edb789f50559fadc589dbabebcb9b814d36e3'
   for update;
  if not found then
    return jsonb_build_object('success', false, 'code', 'WOMPI_RECOVERY_ATTEMPT_MISMATCH');
  end if;

  select * into v_request
    from public.storefront_wompi_checkout_requests
   where request_id='15f439d0-a737-4b0d-97db-43c3e20538c1'::uuid
     and reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
     and state='published'
     and attempt_reference='SW-A5AE9363E6F14D4E946F1C4ED0F5A9EA'
     and order_created_by_request is true
     and amount_in_cents=200000
     and cart_hash='00ff5f9d4ec5c6945b93a3d28de09b321b1a852e865a760c65ba602a6e17324a'
     and customer_phone_hash='edcde510c20a7b500e65d160682edb789f50559fadc589dbabebcb9b814d36e3'
   for update;
  if not found then
    return jsonb_build_object('success', false, 'code', 'WOMPI_RECOVERY_REQUEST_MISMATCH');
  end if;

  select * into v_lock
    from public.storefront_wompi_checkout_locks
   where reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
     and checkout_request_id='15f439d0-a737-4b0d-97db-43c3e20538c1'::uuid
     and status='completed'
     and transaction_id='1538717-1794948766-44060'
     and reconciliation_required is false
     and customer_phone_hash='edcde510c20a7b500e65d160682edb789f50559fadc589dbabebcb9b814d36e3'
     and cart_hash='00ff5f9d4ec5c6945b93a3d28de09b321b1a852e865a760c65ba602a6e17324a'
   for update;
  if not found then
    return jsonb_build_object('success', false, 'code', 'WOMPI_RECOVERY_LOCK_MISMATCH');
  end if;

  select count(*) into v_reservation_count
    from public.inventory_reservations
   where reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9';
  if v_reservation_count <> 1 then
    return jsonb_build_object('success', false, 'code', 'WOMPI_RECOVERY_RESERVATION_COUNT_INVALID');
  end if;
  select * into v_reservation
    from public.inventory_reservations
   where reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
   for update;
  if v_reservation.product_id <> 'a4ab0f59-493b-4937-a34d-9242fbc6f8c4'::uuid
     or v_reservation.quantity <> 1
     or coalesce(v_reservation.color, '') <> ''
     or coalesce(v_reservation.size, '') <> ''
     or upper(coalesce(v_reservation.status, '')) <> 'CONVERTED'
     or v_reservation.created_at < v_request.created_at
     or v_reservation.created_at > v_attempt.created_at then
    return jsonb_build_object('success', false, 'code', 'WOMPI_RECOVERY_RESERVATION_MISMATCH');
  end if;

  select * into v_product
    from public.products
   where id='a4ab0f59-493b-4937-a34d-9242fbc6f8c4'::uuid
     and code='COR-038'
     and sale_price=2000
   for update;
  if not found then
    return jsonb_build_object('success', false, 'code', 'WOMPI_RECOVERY_PRODUCT_MISMATCH');
  end if;

  -- A pre-existing row is accepted only if it is already the same approved order.
  select * into v_existing from public.orders
   where reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
      or transaction_id='1538717-1794948766-44060'
   for update;
  if found then
    if v_existing.reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
       and v_existing.transaction_id='1538717-1794948766-44060'
       and upper(v_existing.payment_status)='APPROVED'
       and lower(v_existing.payment_method)='wompi' then
      insert into public.storefront_wompi_orphan_recovery_audit(
        transaction_id,order_reference,attempt_reference,checkout_request_id,admin_user_id,reservation_was_already_converted,recovered_at
      ) values (
        '1538717-1794948766-44060','JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9',
        'SW-A5AE9363E6F14D4E946F1C4ED0F5A9EA','15f439d0-a737-4b0d-97db-43c3e20538c1'::uuid,
        p_admin_user_id,true,now()
      ) on conflict (transaction_id) do nothing;
      return jsonb_build_object('success',true,'already_processed',true,'order_id',v_existing.id,
        'reference',v_existing.reference,'transaction_id',v_existing.transaction_id,
        'inventory_processed',false,'reservation_converted',true);
    end if;
    return jsonb_build_object('success',false,'code','WOMPI_RECOVERY_EXISTING_ORDER_CONFLICT');
  end if;

  if exists (
    select 1 from public.web_orders
     where client_reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
        or inventory_reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
  ) then
    return jsonb_build_object('success',false,'code','WOMPI_RECOVERY_WEB_ORDER_CONFLICT');
  end if;

  if exists (
    select 1 from public.storefront_wompi_orphan_recovery_audit
     where transaction_id='1538717-1794948766-44060'
        or order_reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
        or attempt_reference='SW-A5AE9363E6F14D4E946F1C4ED0F5A9EA'
  ) then
    return jsonb_build_object('success',false,'code','WOMPI_RECOVERY_AUDIT_CONFLICT');
  end if;

  select count(*) into v_ledger_count
    from public.sirevya_wompi_inventory_reconciliation
   where transaction_id='1538717-1794948766-44060'
     and reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
     and amount_in_cents=200000
     and currency='COP'
     and verified_wompi_status='APPROVED'
     and reconciliation_status='RESOLVED';
  if v_ledger_count <> 1 then
    return jsonb_build_object('success',false,'code','WOMPI_RECOVERY_RECONCILIATION_LEDGER_MISMATCH');
  end if;

  if exists (
    select 1 from public.storefront_coupon_redemptions
     where reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
  ) then
    return jsonb_build_object('success',false,'code','WOMPI_RECOVERY_COUPON_CONFLICT');
  end if;

  v_items := jsonb_build_array(jsonb_build_object(
    'id',v_product.id::text,'qty',1,'code',v_product.code,'name',v_product.name,
    'size','','color','','price',v_product.sale_price::numeric,
    'category',v_product.category,'net_subtotal',v_product.sale_price::numeric,
    'discount_total',0,'original_subtotal',v_product.sale_price::numeric,'coupon_discount_total',0
  ));

  if round(v_product.sale_price::numeric*100)::bigint <> p_amount_in_cents then
    return jsonb_build_object('success',false,'code','WOMPI_RECOVERY_TOTAL_MISMATCH');
  end if;

  insert into public.orders(
    reference,customer_name,phone,city,address,neighborhood,items,
    subtotal,shipping,total,payment_method,payment_status,transaction_id,
    order_status,coupon_id,coupon_code,coupon_discount_total,
    wompi_reconciliation_required,coupon_reconciliation_required,
    created_at,updated_at
  ) values (
    'JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9',
    btrim(p_customer_name),v_phone,btrim(p_customer_city),btrim(p_customer_address),
    btrim(coalesce(p_customer_neighborhood,'')),v_items,
    2000,0,2000,'wompi','APPROVED','1538717-1794948766-44060',
    'NUEVO',null,null,0,false,false,v_attempt.created_at,now()
  ) returning id into v_order_id;

  insert into public.storefront_wompi_orphan_recovery_audit(
    transaction_id,order_reference,attempt_reference,checkout_request_id,admin_user_id,reservation_was_already_converted,recovered_at
  ) values (
    '1538717-1794948766-44060','JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9',
    'SW-A5AE9363E6F14D4E946F1C4ED0F5A9EA','15f439d0-a737-4b0d-97db-43c3e20538c1'::uuid,
    p_admin_user_id,true,now()
  );

  update public.sirevya_wompi_inventory_reconciliation
     set details=coalesce(details,'{}'::jsonb)||jsonb_build_object(
       'order_recovered',true,'transaction_linked',true,'reservation_was_already_converted',true
     ),
     last_seen_at=now(),resolved_at=coalesce(resolved_at,now())
   where transaction_id='1538717-1794948766-44060'
     and reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
     and reconciliation_status='RESOLVED'
     and verified_wompi_status='APPROVED';
  get diagnostics v_ledger_count = row_count;
  if v_ledger_count <> 1 then
    raise exception using errcode='P0001',message='WOMPI_RECOVERY_RECONCILIATION_UPDATE_FAILED';
  end if;

  return jsonb_build_object(
    'success',true,'already_processed',false,'order_id',v_order_id,
    'reference','JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9',
    'transaction_id','1538717-1794948766-44060','payment_status','APPROVED',
    'inventory_processed',false,'reservation_converted',true,
    'reconciliation_resolved',true,'telegram_order_event_triggered',true
  );
exception when others then
  return jsonb_build_object('success',false,'code','WOMPI_RECOVERY_ROLLED_BACK',
    'message','La recuperación se revirtió sin modificar el inventario ni la reserva.');
end;
$$;

revoke all on function public.recover_storefront_wompi_orphan_approved_payment_once_v2(text,text,text,uuid,bigint,uuid,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.recover_storefront_wompi_orphan_approved_payment_once_v2(text,text,text,uuid,bigint,uuid,text,text,text,text,text) to service_role;

commit;
