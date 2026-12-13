select set_config('request.jwt.claim.role','service_role',false);

do $$
declare
  v_result jsonb;
  v_order_count integer;
  v_audit_count integer;
  v_stock integer;
  v_reservation_status text;
  v_details jsonb;
begin
  v_result := public.recover_storefront_wompi_orphan_approved_payment_once_v2(
    'JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9',
    'SW-A5AE9363E6F14D4E946F1C4ED0F5A9EA',
    '1538717-1794948766-44060',
    '15f439d0-a737-4b0d-97db-43c3e20538c1',
    200000,
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'Cliente de prueba',
    '+573001234567',
    'Cali',
    'Calle 1 # 2-3',
    'Centro'
  );
  if coalesce((v_result->>'success')::boolean,false) is distinct from true
     or coalesce((v_result->>'inventory_processed')::boolean,true) is distinct from false
     or coalesce((v_result->>'reservation_converted')::boolean,false) is distinct from true then
    raise exception 'Unexpected first recovery result: %', v_result;
  end if;

  select count(*) into v_order_count from public.orders
   where reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9'
     and payment_status='APPROVED'
     and transaction_id='1538717-1794948766-44060';
  select count(*) into v_audit_count from public.storefront_wompi_orphan_recovery_audit
   where transaction_id='1538717-1794948766-44060';
  select quantity into v_stock from public.products where code='COR-038';
  select status into v_reservation_status from public.inventory_reservations
   where reference='JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9';
  select details into v_details from public.sirevya_wompi_inventory_reconciliation
   where transaction_id='1538717-1794948766-44060';

  if v_order_count<>1 or v_audit_count<>1 or v_stock<>2 or v_reservation_status<>'CONVERTED'
     or coalesce((v_details->>'transaction_linked')::boolean,false) is distinct from true then
    raise exception 'Recovery mutated protected inventory or failed to create exactly one order/audit.';
  end if;

  -- Repeating the exact operation must be idempotent and must not create another order.
  v_result := public.recover_storefront_wompi_orphan_approved_payment_once_v2(
    'JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9',
    'SW-A5AE9363E6F14D4E946F1C4ED0F5A9EA',
    '1538717-1794948766-44060',
    '15f439d0-a737-4b0d-97db-43c3e20538c1',
    200000,
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'Cliente de prueba',
    '+573001234567',
    'Cali',
    'Calle 1 # 2-3',
    'Centro'
  );
  if coalesce((v_result->>'success')::boolean,false) is distinct from true
     or coalesce((v_result->>'already_processed')::boolean,false) is distinct from true then
    raise exception 'Repeated recovery was not idempotent: %', v_result;
  end if;

  -- Wrong customer phone must fail closed even if all transaction identifiers match.
  v_result := public.recover_storefront_wompi_orphan_approved_payment_once_v2(
    'JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9',
    'SW-A5AE9363E6F14D4E946F1C4ED0F5A9EA',
    '1538717-1794948766-44060',
    '15f439d0-a737-4b0d-97db-43c3e20538c1',
    200000,
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'Cliente de prueba',
    '+573000000000',
    'Cali',
    'Calle 1 # 2-3',
    'Centro'
  );
  if coalesce((v_result->>'success')::boolean,true) is distinct from false
     or v_result->>'code' <> 'WOMPI_RECOVERY_CUSTOMER_DATA_MISMATCH' then
    raise exception 'Wrong customer phone did not fail closed: %', v_result;
  end if;

  perform set_config('request.jwt.claim.role','anon',false);
  v_result := public.recover_storefront_wompi_orphan_approved_payment_once_v2(
    'JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9',
    'SW-A5AE9363E6F14D4E946F1C4ED0F5A9EA',
    '1538717-1794948766-44060',
    '15f439d0-a737-4b0d-97db-43c3e20538c1',
    200000,
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'Cliente de prueba',
    '+573001234567',
    'Cali',
    'Calle 1 # 2-3',
    'Centro'
  );
  if v_result->>'code' <> 'WOMPI_RECOVERY_SERVICE_ROLE_REQUIRED' then
    raise exception 'Non-service role was not rejected: %', v_result;
  end if;
end;
$$;
