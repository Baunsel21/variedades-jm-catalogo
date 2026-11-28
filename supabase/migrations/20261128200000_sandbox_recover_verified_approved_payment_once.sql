create or replace function public.recover_storefront_wompi_approved_payment_once_sandbox()
returns jsonb
language plpgsql
security definer
set search_path to 'pg_catalog', 'public', 'pg_temp'
as $function$
declare
  v_reference constant text := 'JMRES-F89A15AC-8C3C-44F7-9080-A875C84952F6';
  v_attempt_reference constant text := 'SW-4DDD783EE00E4FD788D321AA585D9B6A';
  v_transaction_id constant text := '12193743-1795890219-71165';
  v_request_id constant uuid := '21e79be5-d9b5-4b39-b5b0-a9a4c5f32422';
  v_amount constant bigint := 200000;
  v_order public.orders%rowtype;
  v_attempt public.storefront_wompi_payment_attempts%rowtype;
  v_lock public.storefront_wompi_checkout_locks%rowtype;
  v_reservation public.inventory_reservations%rowtype;
  v_inbox public.storefront_wompi_webhook_inbox%rowtype;
  v_ledger public.sirevya_wompi_inventory_reconciliation%rowtype;
  v_product public.products%rowtype;
  v_finalized jsonb;
  v_count integer := 0;
  v_other_pending integer := 0;
  v_new_expiry timestamptz := now() + interval '10 minutes';
begin
  if coalesce(current_setting('request.jwt.claim.role', true), '') not in ('', 'service_role') then
    raise exception using errcode='42501', message='SERVICE_ROLE_REQUIRED';
  end if;

  perform pg_advisory_xact_lock(hashtext('storefront-wompi-reference:' || v_reference));
  perform pg_advisory_xact_lock(hashtext('wompi-approved-recovery:' || v_transaction_id));

  select * into v_order
  from public.orders
  where reference=v_reference and lower(payment_method)='wompi'
  for update;
  if not found then
    return jsonb_build_object('success',false,'code','SANDBOX_RECOVERY_ORDER_NOT_FOUND');
  end if;

  if upper(coalesce(v_order.payment_status,''))='APPROVED'
     and v_order.transaction_id=v_transaction_id
     and exists(select 1 from public.inventory_reservations where reference=v_reference and upper(status)='CONVERTED') then
    return jsonb_build_object('success',true,'already_processed',true,'reference',v_reference,
      'transaction_id',v_transaction_id,'inventory_processed',false);
  end if;

  if upper(coalesce(v_order.payment_status,''))<>'PENDING'
     or v_order.transaction_id is distinct from v_transaction_id
     or round(v_order.total::numeric*100)::bigint<>v_amount
     or v_order.wompi_reconciliation_required is distinct from true
     or coalesce(v_order.coupon_reconciliation_required,false)
     or v_order.coupon_id is not null
     or nullif(btrim(coalesce(v_order.coupon_code,'')),'') is not null
     or coalesce(v_order.coupon_discount_total,0)<>0 then
    return jsonb_build_object('success',false,'code','SANDBOX_RECOVERY_ORDER_STATE_CONFLICT');
  end if;

  select * into v_attempt
  from public.storefront_wompi_payment_attempts
  where attempt_reference=v_attempt_reference
    and order_reference=v_reference
    and checkout_request_id=v_request_id
    and transaction_id=v_transaction_id
    and status='APPROVED'
    and environment='test'
    and currency='COP'
    and amount_in_cents=v_amount
  for update;
  if not found then
    return jsonb_build_object('success',false,'code','SANDBOX_RECOVERY_ATTEMPT_MISMATCH');
  end if;

  select count(*) into v_count
  from public.storefront_wompi_payment_attempts
  where transaction_id=v_transaction_id and attempt_reference<>v_attempt_reference;
  if v_count>0 then
    return jsonb_build_object('success',false,'code','SANDBOX_RECOVERY_TRANSACTION_REUSED');
  end if;

  select * into v_inbox
  from public.storefront_wompi_webhook_inbox
  where transaction_id=v_transaction_id
    and order_reference=v_reference
    and attempt_reference=v_attempt_reference
    and checkout_request_id=v_request_id
    and provider_status='APPROVED'
    and processing_state='provider_verified'
    and environment='test'
    and currency='COP'
    and amount_in_cents=v_amount
    and provider_verified_at is not null
  order by received_at desc
  limit 1
  for update;
  if not found then
    return jsonb_build_object('success',false,'code','SANDBOX_RECOVERY_PROVIDER_PROOF_MISSING');
  end if;

  select * into v_ledger
  from public.sirevya_wompi_inventory_reconciliation
  where transaction_id=v_transaction_id
    and reference=v_reference
    and amount_in_cents=v_amount
    and verified_wompi_status='APPROVED'
    and reconciliation_status='NEEDS_REVIEW'
  for update;
  if not found then
    return jsonb_build_object('success',false,'code','SANDBOX_RECOVERY_RECONCILIATION_ROW_MISSING');
  end if;

  select * into v_lock
  from public.storefront_wompi_checkout_locks
  where reference=v_reference
  for update;
  if not found or v_lock.transaction_id is distinct from v_transaction_id
     or v_lock.reconciliation_required is distinct from true then
    return jsonb_build_object('success',false,'code','SANDBOX_RECOVERY_LOCK_CONFLICT');
  end if;

  select count(*) into v_count
  from public.inventory_reservations
  where reference=v_reference;
  if v_count<>1 then
    return jsonb_build_object('success',false,'code','SANDBOX_RECOVERY_RESERVATION_COUNT_INVALID');
  end if;

  select * into v_reservation
  from public.inventory_reservations
  where reference=v_reference
  for update;
  if upper(coalesce(v_reservation.status,''))<>'EXPIRED'
     or v_reservation.quantity<>1
     or v_reservation.product_id<>'6bd4bdc0-3b5b-4d3a-99b0-9d4392b226c1'::uuid
     or v_reservation.created_at>v_attempt.created_at
     or v_reservation.expires_at<=v_inbox.provider_verified_at then
    return jsonb_build_object('success',false,'code','SANDBOX_RECOVERY_RESERVATION_PROOF_INVALID');
  end if;

  select * into v_product
  from public.products
  where id=v_reservation.product_id
  for update;
  if not found or v_product.code<>'SBX-WOMPI-001'
     or coalesce(v_product.quantity,0)<v_reservation.quantity
     or jsonb_typeof(coalesce(v_product.variants,'[]'::jsonb))<>'array'
     or jsonb_array_length(coalesce(v_product.variants,'[]'::jsonb))<>0 then
    return jsonb_build_object('success',false,'code','SANDBOX_RECOVERY_STOCK_UNAVAILABLE');
  end if;

  if jsonb_typeof(v_order.items) is distinct from 'array'
     or jsonb_array_length(v_order.items)<>1
     or v_order.items->0->>'id'<>v_product.id::text
     or v_order.items->0->>'code'<>'SBX-WOMPI-001'
     or coalesce(v_order.items->0->>'qty',v_order.items->0->>'quantity')<>'1' then
    return jsonb_build_object('success',false,'code','SANDBOX_RECOVERY_ORDER_ITEMS_MISMATCH');
  end if;

  select count(*) into v_other_pending
  from public.orders o
  where lower(o.payment_method)='wompi'
    and public._storefront_coupon_normalized_phone(o.phone)=public._storefront_coupon_normalized_phone(v_order.phone)
    and o.reference<>v_reference
    and upper(coalesce(o.payment_status,''))='PENDING';
  if v_other_pending>0 then
    return jsonb_build_object('success',false,'code','SANDBOX_RECOVERY_OTHER_PENDING_ORDER');
  end if;

  update public.inventory_reservations
  set status='active',expires_at=v_new_expiry
  where id=v_reservation.id and upper(status)='EXPIRED';
  if not found then
    return jsonb_build_object('success',false,'code','SANDBOX_RECOVERY_RESERVATION_RENEWAL_RACE');
  end if;

  v_finalized:=public.finalize_inventory_reservation(v_reference);
  if coalesce((v_finalized->>'success')::boolean,false) is distinct from true then
    raise exception using errcode='P0001',message='SANDBOX_RECOVERY_INVENTORY_FINALIZE_FAILED';
  end if;

  update public.orders
  set payment_status='APPROVED',
      transaction_id=v_transaction_id,
      wompi_reconciliation_required=false,
      updated_at=now()
  where reference=v_reference
    and upper(payment_status)='PENDING'
    and transaction_id=v_transaction_id;
  if not found then
    raise exception using errcode='P0001',message='SANDBOX_RECOVERY_ORDER_UPDATE_RACE';
  end if;

  update public.storefront_wompi_checkout_locks
  set status='completed',
      transaction_id=v_transaction_id,
      reconciliation_required=false,
      checkout_claimed_at=null,
      updated_at=now()
  where reference=v_reference;

  update public.sirevya_wompi_inventory_reconciliation
  set reconciliation_status='RESOLVED',resolved_at=now(),last_seen_at=now()
  where transaction_id=v_transaction_id and reference=v_reference
    and reconciliation_status='NEEDS_REVIEW';
  if not found then
    raise exception using errcode='P0001',message='SANDBOX_RECOVERY_LEDGER_UPDATE_FAILED';
  end if;

  update public.storefront_wompi_webhook_inbox
  set processing_state='processed',processed_at=now(),last_error_code=null,updated_at=now()
  where event_key=v_inbox.event_key and processing_state='provider_verified';
  if not found then
    raise exception using errcode='P0001',message='SANDBOX_RECOVERY_INBOX_UPDATE_FAILED';
  end if;

  return jsonb_build_object('success',true,'already_processed',false,'reference',v_reference,
    'transaction_id',v_transaction_id,'inventory_processed',true,'reservation_converted',true,
    'reconciliation_resolved',true,'stock_remaining',v_product.quantity-v_reservation.quantity);
exception when others then
  return jsonb_build_object('success',false,'code','SANDBOX_RECOVERY_ROLLED_BACK',
    'message','La recuperación no se completó; los cambios se revirtieron.');
end;
$function$;

revoke all on function public.recover_storefront_wompi_approved_payment_once_sandbox() from public;
grant execute on function public.recover_storefront_wompi_approved_payment_once_sandbox() to service_role;

