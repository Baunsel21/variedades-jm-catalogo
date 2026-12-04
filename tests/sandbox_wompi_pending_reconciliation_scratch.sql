DO $regression$
DECLARE
  v_live_attempt constant text:='SW-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
  v_live_order constant text:='SBX-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
  v_live_tx constant text:='tx-live-001';
  v_expired_attempt constant text:='SW-BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB';
  v_expired_order constant text:='SBX-BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB';
  v_expired_tx constant text:='tx-expired-001';
  v_result jsonb;
  v_verified_at timestamptz;
  v_order_before jsonb;
  v_lock_before jsonb;
  v_reservation_before jsonb;
  v_product_before jsonb;
  v_claimed integer;
  v_due_count integer;
  v_candidate record;
  i integer;
  v_hex text;
  v_attempt text;
  v_order text;
BEGIN
  PERFORM set_config('request.jwt.claim.role','service_role',true);

  INSERT INTO public.products(id,quantity) VALUES ('sandbox-test-stock',17);
  INSERT INTO public.orders(reference,payment_method,payment_status,total,transaction_id)
  VALUES (v_live_order,'wompi','PENDING',6000.00,v_live_tx);
  INSERT INTO public.storefront_wompi_checkout_locks(reference,status,expires_at,transaction_id,customer_phone_hash)
  VALUES (v_live_order,'active',clock_timestamp()+interval '10 minutes',v_live_tx,'phone-hash-live');
  INSERT INTO public.inventory_reservations(reference,status,expires_at,quantity)
  VALUES (v_live_order,'ACTIVE',clock_timestamp()+interval '10 minutes',1);
  INSERT INTO public.storefront_wompi_payment_attempts(
    attempt_reference,wompi_reference,order_reference,attempt_number,environment,amount_in_cents,
    currency,customer_phone_hash,status,transaction_id,created_at
  ) VALUES (
    v_live_attempt,v_live_attempt,v_live_order,1,'test',600000,'COP','phone-hash-live','PENDING',v_live_tx,clock_timestamp()-interval '3 minutes'
  );

  SELECT to_jsonb(o) INTO v_order_before FROM public.orders AS o WHERE o.reference=v_live_order;
  SELECT to_jsonb(l) INTO v_lock_before FROM public.storefront_wompi_checkout_locks AS l WHERE l.reference=v_live_order;
  SELECT to_jsonb(r) INTO v_reservation_before FROM public.inventory_reservations AS r WHERE r.reference=v_live_order;
  SELECT to_jsonb(p) INTO v_product_before FROM public.products AS p WHERE p.id='sandbox-test-stock';

  v_result:=public.claim_storefront_wompi_reconciliation_poll(
    v_live_attempt,v_live_order,v_live_attempt,v_live_tx,600000,'COP','test'
  );
  IF (v_result->>'success')::boolean IS DISTINCT FROM true
     OR (v_result->>'claimed')::boolean IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'PENDING con transacción y reserva vigente no pudo reclamar un sondeo: %',v_result;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.storefront_wompi_payment_attempts
     WHERE attempt_reference=v_live_attempt AND last_reconciliation_check_at IS NOT NULL AND verified_at IS NULL
  ) THEN
    RAISE EXCEPTION 'El reclamo inicial debe registrar el sondeo, no una verificación no realizada.';
  END IF;

  v_result:=public.record_storefront_wompi_pending_verification(
    v_live_attempt,v_live_order,v_live_tx,v_live_attempt,600000,'COP','test','PENDING','WOMPI_API'
  );
  IF (v_result->>'success')::boolean IS DISTINCT FROM true
     OR v_result->>'state' IS DISTINCT FROM 'PENDING'
     OR (v_result->>'reservation_released')::boolean IS DISTINCT FROM false
     OR (v_result->>'order_updated')::boolean IS DISTINCT FROM false
     OR (v_result->>'inventory_changed')::boolean IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'La verificación PENDING válida no devolvió el resultado seguro: %',v_result;
  END IF;
  SELECT verified_at INTO v_verified_at FROM public.storefront_wompi_payment_attempts WHERE attempt_reference=v_live_attempt;
  IF v_verified_at IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.storefront_wompi_payment_attempts
     WHERE attempt_reference=v_live_attempt AND status='PENDING' AND terminal_at IS NULL
  ) THEN
    RAISE EXCEPTION 'La transacción PENDING debe registrar verified_at sin convertirse en terminal.';
  END IF;
  IF (SELECT to_jsonb(o) FROM public.orders AS o WHERE o.reference=v_live_order) IS DISTINCT FROM v_order_before
     OR (SELECT to_jsonb(l) FROM public.storefront_wompi_checkout_locks AS l WHERE l.reference=v_live_order) IS DISTINCT FROM v_lock_before
     OR (SELECT to_jsonb(r) FROM public.inventory_reservations AS r WHERE r.reference=v_live_order) IS DISTINCT FROM v_reservation_before
     OR (SELECT to_jsonb(p) FROM public.products AS p WHERE p.id='sandbox-test-stock') IS DISTINCT FROM v_product_before THEN
    RAISE EXCEPTION 'Confirmar PENDING alteró pedido, lock, reserva o inventario.';
  END IF;

  v_result:=public.claim_storefront_wompi_reconciliation_poll(
    v_live_attempt,v_live_order,v_live_attempt,v_live_tx,600000,'COP','test'
  );
  IF (v_result->>'success')::boolean IS DISTINCT FROM true
     OR (v_result->>'claimed')::boolean IS DISTINCT FROM false
     OR v_result->>'code' IS DISTINCT FROM 'WOMPI_RECONCILIATION_INTERVAL_NOT_ELAPSED' THEN
    RAISE EXCEPTION 'El sondeo repetido inmediato no fue aplazado: %',v_result;
  END IF;

  v_result:=public.record_storefront_wompi_pending_verification(
    v_live_attempt,v_live_order,'tx-mismatch',v_live_attempt,600000,'COP','test','PENDING','WOMPI_API'
  );
  IF (v_result->>'success')::boolean IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'La verificación aceptó un transaction_id distinto.';
  END IF;
  v_result:=public.record_storefront_wompi_pending_verification(
    v_live_attempt,v_live_order,v_live_tx,'SW-CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC',600000,'COP','test','PENDING','WOMPI_API'
  );
  IF (v_result->>'success')::boolean IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'La verificación aceptó una referencia Wompi distinta.';
  END IF;
  v_result:=public.record_storefront_wompi_pending_verification(
    v_live_attempt,v_live_order,v_live_tx,v_live_attempt,600000,'COP','test','PENDING','MANUAL'
  );
  IF (v_result->>'success')::boolean IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'La verificación aceptó un origen distinto de WOMPI_API.';
  END IF;
  IF (SELECT verified_at FROM public.storefront_wompi_payment_attempts WHERE attempt_reference=v_live_attempt) IS DISTINCT FROM v_verified_at THEN
    RAISE EXCEPTION 'Una verificación de identidad rechazada alteró verified_at.';
  END IF;

  UPDATE public.storefront_wompi_payment_attempts
     SET last_reconciliation_check_at=clock_timestamp()-interval '2 minutes'-interval '1 second'
   WHERE attempt_reference=v_live_attempt;
  v_result:=public.claim_storefront_wompi_reconciliation_poll(
    v_live_attempt,v_live_order,v_live_attempt,v_live_tx,600000,'COP','test'
  );
  IF (v_result->>'claimed')::boolean IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'No se permitió un nuevo sondeo al vencer el intervalo: %',v_result;
  END IF;
  v_result:=public.claim_storefront_wompi_reconciliation_poll(
    v_live_attempt,v_live_order,v_live_attempt,'tx-mismatch',600000,'COP','test'
  );
  IF (v_result->>'claimed')::boolean IS DISTINCT FROM false
     OR v_result->>'code' IS DISTINCT FROM 'WOMPI_RECONCILIATION_CLAIM_IDENTITY_CONFLICT' THEN
    RAISE EXCEPTION 'El reclamo aceptó un transaction_id que no coincide.';
  END IF;

  INSERT INTO public.orders(reference,payment_method,payment_status,total,transaction_id)
  VALUES (v_expired_order,'wompi','PENDING',2000.00,v_expired_tx);
  INSERT INTO public.storefront_wompi_checkout_locks(reference,status,expires_at,transaction_id,customer_phone_hash)
  VALUES (v_expired_order,'expired',clock_timestamp()-interval '1 minute',v_expired_tx,'phone-hash-expired');
  INSERT INTO public.inventory_reservations(reference,status,expires_at,quantity)
  VALUES (v_expired_order,'ACTIVE',clock_timestamp()-interval '1 minute',1);
  INSERT INTO public.storefront_wompi_payment_attempts(
    attempt_reference,wompi_reference,order_reference,attempt_number,environment,amount_in_cents,
    currency,customer_phone_hash,status,transaction_id,created_at
  ) VALUES (
    v_expired_attempt,v_expired_attempt,v_expired_order,1,'test',200000,'COP','phone-hash-expired','PENDING',v_expired_tx,clock_timestamp()-interval '5 minutes'
  );
  SELECT to_jsonb(o) INTO v_order_before FROM public.orders AS o WHERE o.reference=v_expired_order;
  SELECT to_jsonb(l) INTO v_lock_before FROM public.storefront_wompi_checkout_locks AS l WHERE l.reference=v_expired_order;
  SELECT to_jsonb(r) INTO v_reservation_before FROM public.inventory_reservations AS r WHERE r.reference=v_expired_order;
  SELECT to_jsonb(p) INTO v_product_before FROM public.products AS p WHERE p.id='sandbox-test-stock';
  v_result:=public.claim_storefront_wompi_reconciliation_poll(
    v_expired_attempt,v_expired_order,v_expired_attempt,v_expired_tx,200000,'COP','test'
  );
  IF (v_result->>'claimed')::boolean IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'PENDING con reserva vencida no pudo reclamar un sondeo: %',v_result;
  END IF;
  v_result:=public.record_storefront_wompi_pending_verification(
    v_expired_attempt,v_expired_order,v_expired_tx,v_expired_attempt,200000,'COP','test','PENDING','WOMPI_API'
  );
  IF (v_result->>'success')::boolean IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'La verificación de PENDING con lock vencido falló: %',v_result;
  END IF;
  IF (SELECT to_jsonb(o) FROM public.orders AS o WHERE o.reference=v_expired_order) IS DISTINCT FROM v_order_before
     OR (SELECT to_jsonb(l) FROM public.storefront_wompi_checkout_locks AS l WHERE l.reference=v_expired_order) IS DISTINCT FROM v_lock_before
     OR (SELECT to_jsonb(r) FROM public.inventory_reservations AS r WHERE r.reference=v_expired_order) IS DISTINCT FROM v_reservation_before
     OR (SELECT to_jsonb(p) FROM public.products AS p WHERE p.id='sandbox-test-stock') IS DISTINCT FROM v_product_before THEN
    RAISE EXCEPTION 'Confirmar PENDING con lock vencido liberó o alteró reserva/inventario/pedido.';
  END IF;

  FOR i IN 1..30 LOOP
    v_hex:=upper(lpad(to_hex(i),32,'0'));
    v_attempt:='SW-'||v_hex;
    v_order:='SBX-'||v_hex;
    INSERT INTO public.storefront_wompi_payment_attempts(
      attempt_reference,wompi_reference,order_reference,attempt_number,environment,amount_in_cents,
      currency,customer_phone_hash,status,transaction_id,created_at
    ) VALUES (
      v_attempt,v_attempt,v_order,i,'test',10000,'COP','fairness-'||i,'PENDING','tx-fair-'||i,
      clock_timestamp()-(i||' seconds')::interval
    );
  END LOOP;

  v_claimed:=0;
  FOR v_candidate IN
    SELECT a.attempt_reference,a.order_reference,a.wompi_reference,a.transaction_id,a.amount_in_cents,a.currency,a.environment
      FROM public.storefront_wompi_payment_attempts AS a
     WHERE a.status IN ('INITIATED','PENDING') AND a.transaction_id IS NOT NULL
       AND a.environment='test' AND a.currency='COP' AND a.is_legacy=false AND a.manual_disposition IS NULL
       AND (a.last_reconciliation_check_at IS NULL OR a.last_reconciliation_check_at<=clock_timestamp()-interval '2 minutes')
     ORDER BY a.last_reconciliation_check_at ASC NULLS FIRST,a.created_at ASC,a.attempt_number ASC
     LIMIT 25
  LOOP
    v_result:=public.claim_storefront_wompi_reconciliation_poll(
      v_candidate.attempt_reference,v_candidate.order_reference,v_candidate.wompi_reference,
      v_candidate.transaction_id,v_candidate.amount_in_cents,v_candidate.currency,v_candidate.environment
    );
    IF (v_result->>'claimed')::boolean IS TRUE THEN v_claimed:=v_claimed+1; END IF;
  END LOOP;
  IF v_claimed<>25 THEN RAISE EXCEPTION 'El primer lote de 25 no avanzó completo: %',v_claimed; END IF;

  SELECT count(*) INTO v_due_count FROM (
    SELECT a.attempt_reference
      FROM public.storefront_wompi_payment_attempts AS a
     WHERE a.status IN ('INITIATED','PENDING') AND a.transaction_id IS NOT NULL
       AND a.environment='test' AND a.currency='COP' AND a.is_legacy=false AND a.manual_disposition IS NULL
       AND (a.last_reconciliation_check_at IS NULL OR a.last_reconciliation_check_at<=clock_timestamp()-interval '2 minutes')
     ORDER BY a.last_reconciliation_check_at ASC NULLS FIRST,a.created_at ASC,a.attempt_number ASC
     LIMIT 25
  ) AS due;
  IF v_due_count<>5 THEN RAISE EXCEPTION 'Los candidatos restantes quedaron postergados tras el primer lote: %',v_due_count; END IF;

  v_claimed:=0;
  FOR v_candidate IN
    SELECT a.attempt_reference,a.order_reference,a.wompi_reference,a.transaction_id,a.amount_in_cents,a.currency,a.environment
      FROM public.storefront_wompi_payment_attempts AS a
     WHERE a.status IN ('INITIATED','PENDING') AND a.transaction_id IS NOT NULL
       AND a.environment='test' AND a.currency='COP' AND a.is_legacy=false AND a.manual_disposition IS NULL
       AND (a.last_reconciliation_check_at IS NULL OR a.last_reconciliation_check_at<=clock_timestamp()-interval '2 minutes')
     ORDER BY a.last_reconciliation_check_at ASC NULLS FIRST,a.created_at ASC,a.attempt_number ASC
     LIMIT 25
  LOOP
    v_result:=public.claim_storefront_wompi_reconciliation_poll(
      v_candidate.attempt_reference,v_candidate.order_reference,v_candidate.wompi_reference,
      v_candidate.transaction_id,v_candidate.amount_in_cents,v_candidate.currency,v_candidate.environment
    );
    IF (v_result->>'claimed')::boolean IS TRUE THEN v_claimed:=v_claimed+1; END IF;
  END LOOP;
  IF v_claimed<>5 THEN RAISE EXCEPTION 'El segundo lote no avanzó los 5 candidatos restantes: %',v_claimed; END IF;

  SELECT count(*) INTO v_due_count FROM public.storefront_wompi_payment_attempts AS a
   WHERE a.attempt_reference LIKE 'SW-000000000000000000000000000000%'
     AND a.status='PENDING' AND a.transaction_id IS NOT NULL
     AND (a.last_reconciliation_check_at IS NULL OR a.last_reconciliation_check_at<=clock_timestamp()-interval '2 minutes');
  IF v_due_count<>0 THEN RAISE EXCEPTION 'Quedaron candidatos del lote de equidad sin avanzar: %',v_due_count; END IF;

  IF has_function_privilege('anon','public.claim_storefront_wompi_reconciliation_poll(text,text,text,text,bigint,text,text)','EXECUTE')
     OR has_function_privilege('authenticated','public.claim_storefront_wompi_reconciliation_poll(text,text,text,text,bigint,text,text)','EXECUTE')
     OR NOT has_function_privilege('service_role','public.claim_storefront_wompi_reconciliation_poll(text,text,text,text,bigint,text,text)','EXECUTE')
     OR has_function_privilege('anon','public.record_storefront_wompi_pending_verification(text,text,text,text,bigint,text,text,text,text)','EXECUTE')
     OR has_function_privilege('authenticated','public.record_storefront_wompi_pending_verification(text,text,text,text,bigint,text,text,text,text)','EXECUTE')
     OR NOT has_function_privilege('service_role','public.record_storefront_wompi_pending_verification(text,text,text,text,bigint,text,text,text,text)','EXECUTE') THEN
    RAISE EXCEPTION 'Los RPC de reconciliación deben estar restringidos a service_role.';
  END IF;
  IF (SELECT count(*) FROM pg_proc AS p
       JOIN pg_namespace AS n ON n.oid=p.pronamespace
       CROSS JOIN LATERAL pg_options_to_table(p.proconfig) AS config
      WHERE n.nspname='public'
        AND p.proname IN ('claim_storefront_wompi_reconciliation_poll','record_storefront_wompi_pending_verification')
        AND p.prosecdef
        AND config.option_name='search_path'
        AND replace(config.option_value,' ','')='pg_catalog,public,pg_temp')<>2 THEN
    RAISE EXCEPTION 'Los RPC deben ser SECURITY DEFINER con search_path fijo.';
  END IF;
END;
$regression$;
