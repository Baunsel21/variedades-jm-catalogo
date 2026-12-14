select set_config('request.jwt.claim.role','service_role',false);

do $$
declare
  v_ref text;
  v_result jsonb;
  v_references text[] := array[
    'SW-2814CA5CEB514C24A2183669A515BC69',
    'SW-0960DB1AA8E248C69CA3679143862038',
    'SW-135C8EE785944B7DA5EC5F0B09957F0B',
    'SW-043E6288A49F411BAC088155FFF47A7D'
  ];
  v_remaining integer;
  v_audit integer;
  v_reservations integer;
  v_orders integer;
begin
  foreach v_ref in array v_references loop
    v_result := public.attest_storefront_wompi_orphan_no_transaction_once_v2(
      v_ref,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true
    );
    if coalesce((v_result->>'success')::boolean,false) is distinct from true
       or coalesce((v_result->>'idempotent')::boolean,true) is distinct from false
       or coalesce((v_result->>'payment_started')::boolean,true) is distinct from false
       or coalesce((v_result->>'reservation_released')::boolean,true) is distinct from false then
      raise exception 'Expected one-time no-transaction attestation for %, got %',v_ref,v_result;
    end if;

    v_result := public.attest_storefront_wompi_orphan_no_transaction_once_v2(
      v_ref,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true
    );
    if coalesce((v_result->>'success')::boolean,false) is distinct from true
       or coalesce((v_result->>'idempotent')::boolean,false) is distinct from true then
      raise exception 'Expected idempotent replay for %, got %',v_ref,v_result;
    end if;
  end loop;

  select count(*) into v_remaining
    from public.storefront_wompi_payment_attempts
   where attempt_reference=any(v_references)
     and status='INITIATED'
     and transaction_id is null
     and manual_disposition='NO_TRANSACTION_VERIFIED';
  select count(*) into v_audit
    from public.storefront_wompi_recovery_audit
   where attempt_reference=any(v_references)
     and action='NO_TRANSACTION_VERIFIED';
  select count(*) into v_reservations
    from public.inventory_reservations
   where reference in (
     'JMRES-070CD4EF-E92E-4816-BF31-A24D9B57AF70',
     'JMRES-5EADC2C4-9BF3-402C-B164-C9AA80157FB3',
     'JMRES-9C8C1648-A2EA-427E-977A-32295075A461',
     'JMRES-57393B08-02A2-4A88-AC5D-167B958B5EAE'
   ) and upper(status)='EXPIRED';
  select count(*) into v_orders
    from public.orders
   where reference in (
     'JMRES-070CD4EF-E92E-4816-BF31-A24D9B57AF70',
     'JMRES-5EADC2C4-9BF3-402C-B164-C9AA80157FB3',
     'JMRES-9C8C1648-A2EA-427E-977A-32295075A461',
     'JMRES-57393B08-02A2-4A88-AC5D-167B958B5EAE'
   );
  if v_remaining<>4 or v_audit<>4 or v_reservations<>4 or v_orders<>0 then
    raise exception 'Unexpected orphan attestation state: attempts %, audits %, reservations %, orders %',
      v_remaining,v_audit,v_reservations,v_orders;
  end if;

  if (select quantity from public.products where code='COR-038')<>2
     or (select quantity from public.products where code='OTR-063')<>2
     or (select quantity from public.products where code='OTR-067')<>5
     or (select quantity from public.products where code='COR-029')<>1 then
    raise exception 'Manual attestation changed product stock.';
  end if;

  perform set_config('request.jwt.claim.role','anon',false);
  v_result := public.attest_storefront_wompi_orphan_no_transaction_once_v2(
    v_references[1],'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true
  );
  if v_result->>'code'<>'WOMPI_RECOVERY_SERVICE_ROLE_REQUIRED' then
    raise exception 'Anonymous role was not rejected: %',v_result;
  end if;
end;
$$;
