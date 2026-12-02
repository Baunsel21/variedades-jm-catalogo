\set ON_ERROR_STOP on

DO $reservation_ttl_regression$
DECLARE
  v_admin uuid := '80000000-0000-4000-8000-000000000001';
  v_product uuid := '20000000-0000-4000-8000-000000000099';
  v_items jsonb;
  v_quote jsonb;
  v_result jsonb;
  v_ref text;
  v_phone text;
  v_phone_hash text;
  v_created timestamptz;
  v_exp timestamptz;
  v_old_exp timestamptz;
  v_request_id uuid := '98000000-0000-4000-8000-000000000001';
  v_snapshot_hash text := repeat('a',64);
  v_cart_hash text := repeat('b',64);
  v_count integer;
  v_live_count integer;
  v_valid_count integer;
BEGIN
  INSERT INTO auth.users(id) VALUES(v_admin) ON CONFLICT DO NOTHING;
  INSERT INTO public.store_settings(id,admin_user_id,storefront_coupons_enabled)
    VALUES(1,v_admin,false)
    ON CONFLICT(id) DO UPDATE SET admin_user_id=EXCLUDED.admin_user_id,storefront_coupons_enabled=false;
  INSERT INTO public.storefront_shipping_settings(id,national_shipping_cost)
    VALUES(1,0) ON CONFLICT(id) DO UPDATE SET national_shipping_cost=0;
  INSERT INTO public.products(id,user_id,code,name,quantity,sale_price)
    VALUES(v_product,v_admin,'SCRATCH-TTL-600','Synthetic Wompi TTL Product',50,10000)
    ON CONFLICT(id) DO UPDATE SET quantity=50,sale_price=10000;

  v_items:=jsonb_build_array(jsonb_build_object('id',v_product::text,'qty',1,'color','','size',''));
  v_phone:='0000000991';
  v_phone_hash:=encode(extensions.digest(public._storefront_coupon_normalized_phone(v_phone),'sha256'),'hex');
  v_quote:=public.get_storefront_cart_quote_with_coupon(v_items,'Cali','','scratch@example.invalid',v_phone);
  IF coalesce((v_quote->>'success')::boolean,false) IS DISTINCT FROM true
     OR coalesce((v_quote->>'total')::numeric,0)<=0 THEN
    RAISE EXCEPTION 'TTL test fixture produced an invalid quote: %',v_quote;
  END IF;

  -- Fresh reservation: the request, lock and every reservation row share the
  -- same returned expiration; the original interval is exactly 600 seconds.
  v_ref:='JMRES-SCRATCH-TTL-FRESH';
  INSERT INTO public.storefront_wompi_checkout_requests(
    request_id,reference,snapshot_hash,cart_hash,customer_phone_hash,state,expires_at
  ) VALUES(v_request_id,v_ref,v_snapshot_hash,v_cart_hash,v_phone_hash,'lock_active',now()+interval '10 minutes');
  INSERT INTO public.storefront_wompi_checkout_locks(
    reference,customer_phone_hash,cart_hash,status,expires_at,checkout_request_id
  ) VALUES(v_ref,v_phone_hash,v_cart_hash,'active',now()+interval '10 minutes',v_request_id);
  v_result:=public.advance_storefront_wompi_checkout_request(
    v_request_id,v_snapshot_hash,'prepare',
    jsonb_build_object('p_items',v_items,'p_city','Cali','p_coupon_code','',
      'p_customer_email','scratch@example.invalid','p_customer_phone',v_phone,
      'p_expected_quote',v_quote)
  );
  IF coalesce((v_result->>'success')::boolean,false) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Fresh 600-second reservation was not prepared: %',v_result;
  END IF;
  v_exp:=(v_result->>'expires_at')::timestamptz;
  SELECT count(*)::integer,min(r.created_at),min(r.expires_at),
         count(*) FILTER (WHERE r.expires_at=v_exp AND abs(extract(epoch FROM (r.expires_at-r.created_at))-600)<=1)::integer
    INTO v_count,v_created,v_old_exp,v_valid_count
    FROM public.inventory_reservations r
   WHERE r.reference=v_ref AND lower(r.status)='active' AND r.expires_at>now();
  IF v_count<>1 OR v_valid_count<>1 OR v_old_exp IS DISTINCT FROM v_exp THEN
    RAISE EXCEPTION 'Fresh reservation does not have one original 600-second row: count %, valid %, row expiry %, result %',v_count,v_valid_count,v_old_exp,v_result;
  END IF;
  IF (SELECT expires_at FROM public.storefront_wompi_checkout_requests WHERE request_id=v_request_id) IS DISTINCT FROM v_exp
     OR (SELECT expires_at FROM public.storefront_wompi_checkout_locks WHERE reference=v_ref) IS DISTINCT FROM v_exp THEN
    RAISE EXCEPTION 'Fresh reservation, request and lock expirations are not coherent.';
  END IF;

  -- Valid reuse: a reservation with only two minutes remaining retains its
  -- original expiration; the retry must not restart or duplicate the 600s TTL.
  v_ref:='JMRES-SCRATCH-TTL-REUSE';
  v_phone:='0000000992';
  v_phone_hash:=encode(extensions.digest(public._storefront_coupon_normalized_phone(v_phone),'sha256'),'hex');
  v_quote:=public.get_storefront_cart_quote_with_coupon(v_items,'Cali','','scratch@example.invalid',v_phone);
  v_created:=now()-interval '8 minutes';
  v_old_exp:=v_created+interval '10 minutes';
  INSERT INTO public.inventory_reservations(product_id,quantity,reference,status,created_at,expires_at,color,size)
  VALUES(v_product,1,v_ref,'active',v_created,v_old_exp,'','');
  v_result:=public.prepare_storefront_wompi_checkout(
    v_ref,v_items,'Cali','', 'scratch@example.invalid',v_phone,v_quote
  );
  IF coalesce((v_result->>'success')::boolean,false) IS DISTINCT FROM true
     OR (v_result->>'expires_at')::timestamptz IS DISTINCT FROM v_old_exp THEN
    RAISE EXCEPTION 'Valid reuse extended or rejected the original reservation: %',v_result;
  END IF;
  SELECT count(*)::integer INTO v_count FROM public.inventory_reservations WHERE reference=v_ref;
  IF v_count<>1 THEN RAISE EXCEPTION 'Valid reuse created duplicate reservation rows: %',v_count; END IF;

  -- Short original lifetime: reject the 143.123469-second row, but preserve its
  -- status and timestamps; do not extend, release, or insert a duplicate.
  v_ref:='JMRES-SCRATCH-TTL-SHORT';
  v_phone:='0000000993';
  v_phone_hash:=encode(extensions.digest(public._storefront_coupon_normalized_phone(v_phone),'sha256'),'hex');
  v_quote:=public.get_storefront_cart_quote_with_coupon(v_items,'Cali','','scratch@example.invalid',v_phone);
  v_created:=now();
  v_old_exp:=v_created+interval '143.123469 seconds';
  INSERT INTO public.inventory_reservations(product_id,quantity,reference,status,created_at,expires_at,color,size)
  VALUES(v_product,1,v_ref,'active',v_created,v_old_exp,'','');
  v_result:=public.prepare_storefront_wompi_checkout(
    v_ref,v_items,'Cali','', 'scratch@example.invalid',v_phone,v_quote
  );
  IF coalesce((v_result->>'success')::boolean,true)
     OR v_result->>'code'<>'WOMPI_INVENTORY_TTL_INVALID' THEN
    RAISE EXCEPTION 'Short original TTL was not rejected with the expected code: %',v_result;
  END IF;
  SELECT count(*)::integer,count(*) FILTER (WHERE status='active' AND expires_at=v_old_exp)::integer
    INTO v_count,v_valid_count FROM public.inventory_reservations WHERE reference=v_ref;
  IF v_count<>1 OR v_valid_count<>1 THEN
    RAISE EXCEPTION 'Rejected short-TTL reservation was released, renewed or duplicated: count %, preserved %, result %',v_count,v_valid_count,v_result;
  END IF;

  -- Expired reservation: it is not reused. Its row remains historical, and
  -- exactly one new live reservation is created with its own 600s lifetime.
  v_ref:='JMRES-SCRATCH-TTL-EXPIRED';
  v_phone:='0000000994';
  v_phone_hash:=encode(extensions.digest(public._storefront_coupon_normalized_phone(v_phone),'sha256'),'hex');
  v_quote:=public.get_storefront_cart_quote_with_coupon(v_items,'Cali','','scratch@example.invalid',v_phone);
  v_created:=now()-interval '12 minutes';
  v_old_exp:=v_created+interval '10 minutes';
  INSERT INTO public.inventory_reservations(product_id,quantity,reference,status,created_at,expires_at,color,size)
  VALUES(v_product,1,v_ref,'active',v_created,v_old_exp,'','');
  v_result:=public.prepare_storefront_wompi_checkout(
    v_ref,v_items,'Cali','', 'scratch@example.invalid',v_phone,v_quote
  );
  IF coalesce((v_result->>'success')::boolean,false) IS DISTINCT FROM true
     OR (v_result->>'expires_at')::timestamptz IS NOT DISTINCT FROM v_old_exp THEN
    RAISE EXCEPTION 'Expired reservation was reused instead of replaced: %',v_result;
  END IF;
  SELECT count(*)::integer,
         count(*) FILTER (WHERE expires_at>now())::integer,
         count(*) FILTER (WHERE expires_at>now() AND abs(extract(epoch FROM (expires_at-created_at))-600)<=1)::integer,
         max(expires_at) FILTER (WHERE expires_at<=now())
    INTO v_count,v_live_count,v_valid_count,v_old_exp
    FROM public.inventory_reservations WHERE reference=v_ref;
  IF v_count<>2 OR v_live_count<>1 OR v_valid_count<>1 OR v_old_exp IS DISTINCT FROM v_created+interval '10 minutes' THEN
    RAISE EXCEPTION 'Expired row or new live 600-second reservation is inconsistent: total %, live %, valid %, old expiry %',v_count,v_live_count,v_valid_count,v_old_exp;
  END IF;

  RAISE NOTICE 'PASS: fresh original 600s TTL; request/lock/reservation expiry coherence; valid reuse without reset or duplicate; 143.123469s rejection without release/renewal/duplicate; expired row not reused.';
END;
$reservation_ttl_regression$;
