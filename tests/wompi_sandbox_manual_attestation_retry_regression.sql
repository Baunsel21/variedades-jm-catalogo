\set ON_ERROR_STOP on

DO $manual_attestation_retry$
DECLARE
  v_request_id uuid := '78000000-0000-4000-8000-000000000001';
  v_reference text := 'JMRES-SCRATCH-MANUAL-ATTESTATION-0001';
  v_phone text := '3000000299';
  v_fixture jsonb;
  v_attempt_reference text;
  v_snapshot_hash text;
  v_cart_hash text;
  v_phone_hash text;
  v_quote jsonb;
  v_items jsonb;
  v_reservation_started_at timestamptz := now()-interval '46 minutes';
  v_reservation_expires_at timestamptz := now()-interval '36 minutes';
  v_attempt_created_at timestamptz := now()-interval '45 minutes';
  v_result jsonb;
  v_read jsonb;
  v_lock_expiry timestamptz;
  v_stock_before integer;
  v_stock_after integer;
  v_order_count integer;
  v_attempt_count integer;
  v_reservation_count integer;
  v_active_reservation_count integer;
  v_new_expiry timestamptz;
BEGIN
  -- Use only the existing synthetic PostgreSQL fixture. No Wompi call or live data.
  v_fixture:=public.scratch_start_and_prepare(v_request_id,v_reference,v_phone,true);
  IF coalesce((v_fixture->>'success')::boolean,false) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'FAIL: could not create synthetic manual-attestation fixture: %',v_fixture;
  END IF;
  v_attempt_reference:=v_fixture->>'attempt_reference';
  v_snapshot_hash:=v_fixture->>'snapshot_hash';
  v_cart_hash:=v_fixture->>'cart_hash';
  v_phone_hash:=v_fixture->>'phone_hash';
  v_quote:=v_fixture->'quote';
  v_items:=v_fixture->'items';

  IF v_attempt_reference !~ '^SW-[A-F0-9]{32}$'
     OR v_quote IS NULL OR jsonb_typeof(v_quote->'items') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'FAIL: synthetic request, attempt or quote is incomplete: %',v_fixture;
  END IF;

  v_stock_before:=(SELECT quantity FROM public.products WHERE id='11111111-1111-4111-8111-111111111111');

  -- Turn the synthetic checkout into an expired, published 600-second attempt.
  -- The attempt was issued while this exact reservation was live.
  UPDATE public.inventory_reservations
     SET status='EXPIRED',created_at=v_reservation_started_at,expires_at=v_reservation_expires_at
   WHERE reference=v_reference;
  IF NOT FOUND THEN RAISE EXCEPTION 'FAIL: original synthetic reservation row is missing'; END IF;

  UPDATE public.storefront_wompi_payment_attempts
     SET status='INITIATED',transaction_id=NULL,created_at=v_attempt_created_at,
         terminal_at=NULL,verified_at=NULL,manual_disposition=NULL,manual_verified_at=NULL,updated_at=now()
   WHERE attempt_reference=v_attempt_reference AND order_reference=v_reference;

  UPDATE public.orders
     SET payment_status='PENDING',transaction_id=NULL,
         wompi_reconciliation_required=false,coupon_reconciliation_required=false,updated_at=now()
   WHERE reference=v_reference;

  UPDATE public.storefront_wompi_checkout_requests
     SET state='published',expires_at=v_reservation_expires_at,published_at=v_attempt_created_at,
         manual_verified_at=NULL,order_created_by_request=true,updated_at=now()
   WHERE request_id=v_request_id AND reference=v_reference;

  UPDATE public.storefront_wompi_checkout_locks
     SET status='expired',expires_at=v_reservation_expires_at,terminal_at=NULL,transaction_id=NULL,
         reconciliation_required=false,checkout_request_id=v_request_id,updated_at=now()
   WHERE reference=v_reference;

  -- The administrative RPC records a human-confirmed Dashboard search. It must
  -- preserve the expired hold's original timestamp; it must not create a payment.
  v_result:=public.verify_storefront_wompi_no_transaction(
    v_reference,v_attempt_reference,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid,
    true,true,'SCRATCH-MANUAL-ATTESTATION-001'
  );
  IF coalesce((v_result->>'success')::boolean,false) IS DISTINCT FROM true
     OR v_result->>'state' IS DISTINCT FROM 'no_transaction_verified'
     OR v_result->>'idempotent' IS DISTINCT FROM 'false'
     OR v_result->>'project_id' IS DISTINCT FROM 'xfrxvpzmderenmudegqt'
     OR v_result->>'environment' IS DISTINCT FROM 'test'
     OR v_result->>'attestation_type' IS DISTINCT FROM 'ADMIN_MANUAL_DASHBOARD_ATTESTATION'
     OR v_result->>'admin_result' IS DISTINCT FROM 'ADMIN_CONFIRMED_NO_TRANSACTION'
     OR v_result->>'wompi_reference' IS DISTINCT FROM v_attempt_reference
     OR (v_result->>'amount_in_cents')::bigint IS DISTINCT FROM 200000
     OR v_result->>'currency' IS DISTINCT FROM 'COP'
     OR v_result->>'order_preserved' IS DISTINCT FROM 'true'
     OR v_result->>'reservation_released' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'FAIL: manual attestation did not return the expected Sandbox-only audit result: %',v_result;
  END IF;

  SELECT expires_at INTO v_lock_expiry
    FROM public.storefront_wompi_checkout_locks WHERE reference=v_reference;
  IF v_lock_expiry IS DISTINCT FROM v_reservation_expires_at THEN
    RAISE EXCEPTION 'FAIL: manual attestation changed the original checkout-lock expiry (% instead of %)',
      v_lock_expiry,v_reservation_expires_at;
  END IF;

  IF (SELECT payment_status FROM public.orders WHERE reference=v_reference) IS DISTINCT FROM 'PENDING'
     OR (SELECT transaction_id FROM public.orders WHERE reference=v_reference) IS NOT NULL
     OR (SELECT status FROM public.storefront_wompi_payment_attempts WHERE attempt_reference=v_attempt_reference) IS DISTINCT FROM 'INITIATED'
     OR (SELECT transaction_id FROM public.storefront_wompi_payment_attempts WHERE attempt_reference=v_attempt_reference) IS NOT NULL
     OR (SELECT status FROM public.storefront_wompi_checkout_locks WHERE reference=v_reference) IS DISTINCT FROM 'terminal_grace'
     OR (SELECT status FROM public.inventory_reservations WHERE reference=v_reference) IS DISTINCT FROM 'EXPIRED'
     OR (SELECT quantity FROM public.products WHERE id='11111111-1111-4111-8111-111111111111') IS DISTINCT FROM v_stock_before THEN
    RAISE EXCEPTION 'FAIL: attestation changed the order, payment attempt, inventory lease or stock';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.storefront_wompi_recovery_audit a
     WHERE a.request_id=v_request_id AND a.order_reference=v_reference
       AND a.attempt_reference=v_attempt_reference
       AND a.admin_user_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid
       AND a.action='NO_TRANSACTION_VERIFIED'
       AND a.attestation_source='WOMPI_TEST_MERCHANT_DASHBOARD'
       AND a.project_id='xfrxvpzmderenmudegqt' AND a.environment='test'
       AND a.wompi_reference=v_attempt_reference AND a.amount_in_cents=200000 AND a.currency='COP'
       AND a.verification_method='WOMPI_TEST_MERCHANT_DASHBOARD'
       AND a.attestation_type='ADMIN_MANUAL_DASHBOARD_ATTESTATION'
       AND a.admin_result='ADMIN_CONFIRMED_NO_TRANSACTION'
       AND a.confirm_exact_search IS TRUE AND a.confirm_no_transaction IS TRUE
       AND a.support_reference='SCRATCH-MANUAL-ATTESTATION-001'
  ) THEN
    RAISE EXCEPTION 'FAIL: the administrative audit evidence was not persisted completely';
  END IF;

  -- Repeated submission is idempotent; it cannot create another audit or mutate
  -- the request/order/reservation a second time.
  v_result:=public.verify_storefront_wompi_no_transaction(
    v_reference,v_attempt_reference,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid,
    true,true,'SCRATCH-MANUAL-ATTESTATION-001'
  );
  IF coalesce((v_result->>'success')::boolean,false) IS DISTINCT FROM true
     OR v_result->>'idempotent' IS DISTINCT FROM 'true'
     OR (SELECT count(*) FROM public.storefront_wompi_recovery_audit
          WHERE attempt_reference=v_attempt_reference AND action='NO_TRANSACTION_VERIFIED')<>1 THEN
    RAISE EXCEPTION 'FAIL: repeated manual attestation was not idempotent: %',v_result;
  END IF;

  v_read:=public.read_storefront_wompi_return_state(v_request_id,v_reference,v_attempt_reference,v_phone_hash);
  IF coalesce((v_read->>'success')::boolean,false) IS DISTINCT FROM true
     OR v_read->'reservation'->>'state' IS DISTINCT FROM 'EXPIRED'
     OR coalesce((v_read->>'safeToManualRetry')::boolean,false) IS DISTINCT FROM false
     OR (v_read->'reservation'->>'matchesOrder') IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'FAIL: manual retry should remain blocked during the 15-minute safety grace: %',v_read;
  END IF;

  -- Advance time only inside this disposable database to test the expiry gate.
  -- The original reservation expiry remains unchanged; only the attestation and
  -- lock terminal timestamps are aged to represent the completed 15-minute wait.
  UPDATE public.storefront_wompi_payment_attempts
     SET manual_verified_at=now()-interval '16 minutes',updated_at=now()
   WHERE attempt_reference=v_attempt_reference;
  UPDATE public.storefront_wompi_checkout_requests
     SET manual_verified_at=now()-interval '16 minutes',updated_at=now()
   WHERE request_id=v_request_id;
  UPDATE public.storefront_wompi_checkout_locks
     SET terminal_at=now()-interval '16 minutes',expires_at=v_reservation_expires_at,updated_at=now()
   WHERE reference=v_reference;
  UPDATE public.storefront_wompi_recovery_audit
     SET attested_at=now()-interval '16 minutes'
   WHERE attempt_reference=v_attempt_reference AND action='NO_TRANSACTION_VERIFIED';

  v_read:=public.read_storefront_wompi_return_state(v_request_id,v_reference,v_attempt_reference,v_phone_hash);
  IF coalesce((v_read->>'success')::boolean,false) IS DISTINCT FROM true
     OR coalesce((v_read->>'safeToManualRetry')::boolean,false) IS DISTINCT FROM true
     OR v_read->>'state' IS DISTINCT FROM 'MANUAL_RETRY_READY'
     OR (v_read->'reservation'->>'state') IS DISTINCT FROM 'EXPIRED'
     OR (v_read->'reservation'->>'expiresAt')::timestamptz IS DISTINCT FROM v_reservation_expires_at
     OR (v_read->'lock'->>'expiresAt')::timestamptz IS DISTINCT FROM v_reservation_expires_at THEN
    RAISE EXCEPTION 'FAIL: verified no-transaction attempt did not become MANUAL_RETRY_READY after grace: %',v_read;
  END IF;

  -- The same request/order is resumed. Preparation must independently re-check
  -- that every original reservation row belonged to the exact 600-second lease.
  v_result:=public.start_storefront_wompi_checkout_request(
    v_request_id,v_reference,v_snapshot_hash,v_cart_hash,v_phone_hash
  );
  IF coalesce((v_result->>'success')::boolean,false) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'FAIL: eligible manual retry request could not be restarted: %',v_result;
  END IF;

  v_result:=public.prepare_storefront_wompi_manual_retry_lock(
    v_request_id,v_snapshot_hash,'Synthetic Scratch Buyer',v_phone,'Cali',
    'Scratch Address','Scratch','scratch@example.test',v_items,'',v_quote,v_cart_hash
  );
  IF coalesce((v_result->>'success')::boolean,false) IS DISTINCT FROM true
     OR v_result->>'reference' IS DISTINCT FROM v_reference
     OR v_result->>'order_reused' IS DISTINCT FROM 'true'
     OR v_result->>'reservation_revalidated' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'FAIL: manual retry did not revalidate and reuse the original order: %',v_result;
  END IF;

  v_new_expiry:=(v_result->>'expires_at')::timestamptz;
  IF v_new_expiry IS NULL OR abs(extract(epoch FROM (v_new_expiry-now()))-600)>1 THEN
    RAISE EXCEPTION 'FAIL: revalidated retry hold is not exactly 600 seconds: %',v_result;
  END IF;

  SELECT count(*) INTO v_order_count FROM public.orders WHERE reference=v_reference;
  SELECT count(*) INTO v_attempt_count FROM public.storefront_wompi_payment_attempts WHERE order_reference=v_reference;
  SELECT count(*) INTO v_reservation_count FROM public.inventory_reservations WHERE reference=v_reference;
  SELECT count(*) INTO v_active_reservation_count
    FROM public.inventory_reservations
   WHERE reference=v_reference AND lower(status)='active' AND expires_at>now();

  IF v_order_count<>1 OR v_attempt_count<>1 OR v_reservation_count<>2 OR v_active_reservation_count<>1
     OR (SELECT expires_at FROM public.inventory_reservations WHERE reference=v_reference
          ORDER BY created_at LIMIT 1) IS DISTINCT FROM v_reservation_expires_at
     OR (SELECT expires_at FROM public.inventory_reservations WHERE reference=v_reference
          ORDER BY created_at DESC LIMIT 1) IS DISTINCT FROM v_new_expiry
     OR (SELECT reference FROM public.orders WHERE id=(SELECT id FROM public.orders WHERE reference=v_reference)) IS DISTINCT FROM v_reference
     OR (SELECT payment_status FROM public.orders WHERE reference=v_reference) IS DISTINCT FROM 'PENDING'
     OR (SELECT transaction_id FROM public.orders WHERE reference=v_reference) IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL: retry duplicated order/attempt/hold or changed the order: orders %, attempts %, reservations %, active %',
      v_order_count,v_attempt_count,v_reservation_count,v_active_reservation_count;
  END IF;

  v_stock_after:=(SELECT quantity FROM public.products WHERE id='11111111-1111-4111-8111-111111111111');
  IF v_stock_after IS DISTINCT FROM v_stock_before THEN
    RAISE EXCEPTION 'FAIL: manual retry changed stock before payment finalization (% -> %)',v_stock_before,v_stock_after;
  END IF;

  RAISE NOTICE 'PASS: manual Sandbox attestation is audited/idempotent; 15-minute grace enforced; original lock expiry remains aligned with the original 600-second reservation; manual retry reuses the same order/reference and creates only one new 600-second hold without stock changes.';
END
$manual_attestation_retry$;
