-- Regresión local: las filas históricas sin un intento emitido son evidencia del ledger,
-- no un pago pendiente ni una autorización para crear otro checkout. Ejecutar solo en scratch.
DO $$
DECLARE
  v_started_id uuid:='17900000-0000-4000-8000-000000000001';
  v_started_ref text:='SCRATCH-ISSUE179-HISTORICAL-STARTED';
  v_manual_id uuid:='17900000-0000-4000-8000-000000000002';
  v_manual_ref text:='SCRATCH-ISSUE179-MANUAL-NO-ATTEMPT';
  v_snapshot text:=repeat('1',64);
  v_cart text:=repeat('2',64);
  v_phone_hash text:=repeat('3',64);
  v_result jsonb;
BEGIN
  INSERT INTO public.storefront_wompi_checkout_requests(
    request_id,reference,snapshot_hash,cart_hash,customer_phone_hash,state,
    attempt_reference,published_at,created_at,updated_at
  ) VALUES (
    v_started_id,v_started_ref,v_snapshot,v_cart,v_phone_hash,'started',
    NULL,NULL,now()-interval '45 days',now()-interval '45 days'
  );

  v_result:=public.start_storefront_wompi_checkout_request(
    v_started_id,v_started_ref,v_snapshot,v_cart,v_phone_hash
  );
  IF coalesce((v_result->>'success')::boolean,false)
     OR v_result->>'code' IS DISTINCT FROM 'WOMPI_REQUEST_NOT_REPLAYABLE' THEN
    RAISE EXCEPTION 'FAIL: historical started request was replayed instead of being kept read-only: %',v_result;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.storefront_wompi_checkout_requests r
     WHERE r.request_id=v_started_id AND r.reference=v_started_ref AND r.state='started'
       AND r.attempt_reference IS NULL AND r.published_at IS NULL
       AND r.created_at<now()-interval '44 days'
  ) THEN
    RAISE EXCEPTION 'FAIL: historical started ledger row was changed or deleted';
  END IF;
  IF EXISTS (SELECT 1 FROM public.storefront_wompi_payment_attempts a WHERE a.checkout_request_id=v_started_id)
     OR EXISTS (SELECT 1 FROM public.orders o WHERE o.reference=v_started_ref)
     OR EXISTS (SELECT 1 FROM public.storefront_wompi_checkout_locks l WHERE l.reference=v_started_ref)
     OR EXISTS (SELECT 1 FROM public.inventory_reservations ir WHERE ir.reference=v_started_ref) THEN
    RAISE EXCEPTION 'FAIL: historical started replay created a second attempt, order, lock, or reservation';
  END IF;

  INSERT INTO public.storefront_wompi_checkout_requests(
    request_id,reference,snapshot_hash,cart_hash,customer_phone_hash,state,
    attempt_reference,published_at,created_at,updated_at
  ) VALUES (
    v_manual_id,v_manual_ref,repeat('4',64),repeat('5',64),repeat('6',64),'manual_recovery_required',
    NULL,NULL,now()-interval '45 days',now()-interval '45 days'
  );

  v_result:=public.start_storefront_wompi_checkout_request(
    v_manual_id,v_manual_ref,repeat('4',64),repeat('5',64),repeat('6',64)
  );
  IF coalesce((v_result->>'success')::boolean,false)
     OR v_result->>'code' IS DISTINCT FROM 'WOMPI_MANUAL_RECOVERY_REQUIRED' THEN
    RAISE EXCEPTION 'FAIL: manual_recovery_required request without an attempt was replayed: %',v_result;
  END IF;
  v_result:=public.advance_storefront_wompi_checkout_request(
    v_manual_id,repeat('4',64),'begin_attempt','{}'::jsonb
  );
  IF coalesce((v_result->>'success')::boolean,false)
     OR v_result->>'code' IS DISTINCT FROM 'WOMPI_MANUAL_RECOVERY_REQUIRED' THEN
    RAISE EXCEPTION 'FAIL: manual recovery request without an attempt advanced into checkout: %',v_result;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.storefront_wompi_checkout_requests r
     WHERE r.request_id=v_manual_id AND r.reference=v_manual_ref
       AND r.state='manual_recovery_required'
       AND r.attempt_reference IS NULL AND r.published_at IS NULL
  ) THEN
    RAISE EXCEPTION 'FAIL: manual recovery ledger row was changed or deleted';
  END IF;
  IF EXISTS (SELECT 1 FROM public.storefront_wompi_payment_attempts a WHERE a.checkout_request_id=v_manual_id)
     OR EXISTS (SELECT 1 FROM public.orders o WHERE o.reference=v_manual_ref)
     OR EXISTS (SELECT 1 FROM public.storefront_wompi_checkout_locks l WHERE l.reference=v_manual_ref)
     OR EXISTS (SELECT 1 FROM public.inventory_reservations ir WHERE ir.reference=v_manual_ref) THEN
    RAISE EXCEPTION 'FAIL: manual recovery replay created an attempt, order, lock, or reservation';
  END IF;

  RAISE NOTICE 'PASS: historical started/manual recovery rows remain in the Wompi ledger without checkout side effects';
END;
$$;
