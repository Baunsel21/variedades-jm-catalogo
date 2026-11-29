-- Esta prueba se ejecuta solo en la base PostgreSQL 17 temporal del runner scratch.
-- Todos los pedidos, referencias, transacciones e inventario son sintéticos.
\set ON_ERROR_STOP on

DO $terminal_retry$
DECLARE
  c record;
  v_fixture jsonb;
  v_result jsonb;
  v_repeat jsonb;
  v_request_id uuid;
  v_retry_request_id uuid;
  v_competing_request_id uuid;
  v_reference text;
  v_phone text;
  v_attempt_reference text;
  v_retry_attempt_reference text;
  v_transaction_id text;
  v_snapshot_hash text;
  v_cart_hash text;
  v_phone_hash text;
  v_quote jsonb;
  v_items jsonb;
  v_original_created_at timestamptz;
  v_original_expires_at timestamptz;
  v_retry_expires_at timestamptz;
  v_new_reservation_created_at timestamptz;
  v_new_reservation_expires_at timestamptz;
  v_terminal_at timestamptz;
  v_amount_in_cents bigint;
  v_stock_before integer;
  v_orders bigint;
  v_attempts bigint;
  v_reservations bigint;
  v_active_reservations bigint;
  v_case_number integer;
BEGIN
  -- El runner creó una base descartable con un único producto sintético; liberar
  -- solo sus holds previos evita interferencias con otras regresiones del mismo DB.
  UPDATE public.inventory_reservations
     SET status='RELEASED'
   WHERE product_id='11111111-1111-4111-8111-111111111111'
     AND lower(coalesce(status,''))='active';

  FOR c IN
    SELECT * FROM (VALUES
      (1, 'DECLINED'::text, false, false),
      (2, 'ERROR'::text, false, false),
      (3, 'VOIDED'::text, false, false),
      (4, 'DECLINED'::text, true, false),
      (5, 'ERROR'::text, false, true),
      (6, 'DECLINED'::text, true, false),
      (7, 'DECLINED'::text, true, false),
      (8, 'DECLINED'::text, true, false),
      (9, 'DECLINED'::text, true, false),
      (10, 'DECLINED'::text, true, false),
      (11, 'DECLINED'::text, true, false),
      (12, 'DECLINED'::text, true, false)
    ) AS cases(case_number, terminal_status, reservation_expired, reconciliation_block)
  LOOP
    v_case_number := c.case_number;
    v_reference := format('SCRATCH-TERMINAL-RETRY-%s', v_case_number);
    v_phone := lpad((3000000100 + v_case_number)::text, 10, '0');
    v_request_id := format('73000000-0000-4000-8000-%s', lpad(v_case_number::text, 12, '0'))::uuid;
    v_retry_request_id := format('74000000-0000-4000-8000-%s', lpad(v_case_number::text, 12, '0'))::uuid;
    v_competing_request_id := format('75000000-0000-4000-8000-%s', lpad(v_case_number::text, 12, '0'))::uuid;
    v_transaction_id := format('TX-SCRATCH-TERMINAL-%s', v_case_number);

    v_fixture := public.scratch_start_and_prepare(v_request_id, v_reference, v_phone, true);
    IF coalesce((v_fixture->>'success')::boolean, false) IS DISTINCT FROM true
       OR v_fixture->>'request_state' IS DISTINCT FROM 'attempt_issued' THEN
      RAISE EXCEPTION 'FAIL: could not create synthetic initial attempt for case %: %', v_case_number, v_fixture;
    END IF;

    v_attempt_reference := v_fixture->>'attempt_reference';
    v_snapshot_hash := v_fixture->>'snapshot_hash';
    v_cart_hash := v_fixture->>'cart_hash';
    v_phone_hash := v_fixture->>'phone_hash';
    v_quote := v_fixture->'quote';
    v_items := v_fixture->'items';
    v_amount_in_cents := round((v_quote->>'total')::numeric * 100)::bigint;
    v_stock_before := (SELECT quantity FROM public.products WHERE id='11111111-1111-4111-8111-111111111111');

    SELECT r.created_at, r.expires_at INTO v_original_created_at, v_original_expires_at
      FROM public.inventory_reservations r
     WHERE r.reference=v_reference AND lower(coalesce(r.status,''))='active' AND r.expires_at>now()
     ORDER BY r.created_at DESC LIMIT 1;
    IF v_original_expires_at IS NULL
       OR abs(extract(epoch FROM (v_original_expires_at-v_original_created_at))-600)>1 THEN
      RAISE EXCEPTION 'FAIL: initial hold is missing or is not the original 600-second reservation (%: % / %)',
        v_reference, v_original_created_at, v_original_expires_at;
    END IF;

    v_result := public.publish_storefront_wompi_checkout_request(
      v_request_id, v_snapshot_hash, v_attempt_reference, v_amount_in_cents,
      (SELECT r.expires_at FROM public.storefront_wompi_checkout_requests r WHERE r.request_id=v_request_id));
    IF coalesce((v_result->>'success')::boolean, false) IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'FAIL: could not publish synthetic initial request for case %: %', v_case_number, v_result;
    END IF;

    v_result := public.transition_storefront_wompi_payment_attempt(
      v_attempt_reference, v_transaction_id, c.terminal_status, v_amount_in_cents, 'COP', 'prod');
    IF coalesce((v_result->>'success')::boolean, false) IS DISTINCT FROM true
       OR v_result->>'status' IS DISTINCT FROM c.terminal_status THEN
      RAISE EXCEPTION 'FAIL: synthetic terminal transition failed for case %: %', v_case_number, v_result;
    END IF;

    SELECT a.terminal_at INTO v_terminal_at
      FROM public.storefront_wompi_payment_attempts a WHERE a.attempt_reference=v_attempt_reference;
    IF v_terminal_at IS NULL THEN
      RAISE EXCEPTION 'FAIL: terminal transition did not record terminal_at for case %', v_case_number;
    END IF;

    UPDATE public.orders
       SET payment_status=c.terminal_status, transaction_id=v_transaction_id, updated_at=now()
     WHERE reference=v_reference AND lower(coalesce(payment_method,''))='wompi';
    UPDATE public.storefront_wompi_checkout_locks
       SET status='terminal_grace', transaction_id=v_transaction_id, terminal_at=v_terminal_at,
           expires_at=v_original_expires_at, checkout_request_id=v_request_id,
           reconciliation_required=c.reconciliation_block, updated_at=now()
     WHERE reference=v_reference;
    UPDATE public.storefront_wompi_checkout_requests
       SET state='terminal', expires_at=v_original_expires_at, updated_at=now()
     WHERE request_id=v_request_id;

    v_result := public.start_storefront_wompi_checkout_request(
      v_retry_request_id, v_reference, v_snapshot_hash, v_cart_hash, v_phone_hash);
    IF coalesce((v_result->>'success')::boolean, false) IS DISTINCT FROM true
       OR v_result->>'request_state' IS DISTINCT FROM 'started' THEN
      RAISE EXCEPTION 'FAIL: new retry request did not start for case %: %', v_case_number, v_result;
    END IF;

    IF NOT c.reservation_expired AND NOT c.reconciliation_block THEN
      -- A still-live original hold does not authorize another charge during the
      -- 15-minute late-approval grace, even when the provider status is terminal.
      v_result := public.advance_storefront_wompi_checkout_request(
        v_retry_request_id, v_snapshot_hash, 'retry_lock',
        jsonb_build_object('p_customer_phone',v_phone,'p_cart_hash',v_cart_hash,'p_minutes',10));
      IF coalesce((v_result->>'success')::boolean, false)
           OR v_result->>'code' IS DISTINCT FROM 'WOMPI_TERMINAL_GRACE'
         OR coalesce((SELECT count(*) FROM public.orders o WHERE o.reference=v_reference),0)<>1
         OR coalesce((SELECT count(*) FROM public.storefront_wompi_payment_attempts a WHERE a.order_reference=v_reference),0)<>1
         OR coalesce((SELECT count(*) FROM public.inventory_reservations r WHERE r.reference=v_reference AND lower(r.status)='active' AND r.expires_at>now()),0)<>1
         OR (SELECT expires_at FROM public.inventory_reservations r WHERE r.reference=v_reference ORDER BY r.created_at DESC LIMIT 1) IS DISTINCT FROM v_original_expires_at
         OR (SELECT quantity FROM public.products WHERE id='11111111-1111-4111-8111-111111111111')<>v_stock_before THEN
        RAISE EXCEPTION 'FAIL: active original hold was retried during terminal grace or changed by the blocked call for case %: %', v_case_number, v_result;
      END IF;

      -- Defense in depth: even if an active lock is presented directly to the
      -- payment-attempt RPC, it must reject the same terminal attempt in grace.
      UPDATE public.storefront_wompi_checkout_locks
         SET status='active', transaction_id=NULL, checkout_claimed_at=now(),
             expires_at=v_original_expires_at, updated_at=now()
       WHERE reference=v_reference;
      v_result := public.advance_storefront_wompi_checkout_request(
        v_retry_request_id, v_snapshot_hash, 'mark_existing_order',
        jsonb_build_object('p_terminal_retry_verified',true));
      IF coalesce((v_result->>'success')::boolean, false)
           OR v_result->>'code' IS DISTINCT FROM 'WOMPI_ATTEMPT_HISTORY_REQUIRED'
         OR (SELECT state FROM public.storefront_wompi_checkout_requests WHERE request_id=v_retry_request_id) IS DISTINCT FROM 'started'
         OR coalesce((SELECT count(*) FROM public.storefront_wompi_payment_attempts a WHERE a.order_reference=v_reference),0)<>1
         OR (SELECT quantity FROM public.products WHERE id='11111111-1111-4111-8111-111111111111')<>v_stock_before THEN
        RAISE EXCEPTION 'FAIL: mark_existing_order bypassed terminal grace for case %: %', v_case_number, v_result;
      END IF;
      v_result := public.begin_storefront_wompi_payment_attempt(
        v_reference,'Synthetic Scratch Buyer',v_phone,'Cali','Scratch Address','Scratch',
        v_quote,v_cart_hash,false);
      IF coalesce((v_result->>'success')::boolean, false)
           OR v_result->>'code' IS DISTINCT FROM 'WOMPI_TERMINAL_GRACE'
         OR coalesce((SELECT count(*) FROM public.storefront_wompi_payment_attempts a WHERE a.order_reference=v_reference),0)<>1
         OR coalesce((SELECT count(*) FROM public.inventory_reservations r WHERE r.reference=v_reference AND lower(r.status)='active' AND r.expires_at>now()),0)<>1
         OR (SELECT quantity FROM public.products WHERE id='11111111-1111-4111-8111-111111111111')<>v_stock_before THEN
        RAISE EXCEPTION 'FAIL: direct begin_attempt bypassed terminal grace for case %: %', v_case_number, v_result;
      END IF;
      UPDATE public.storefront_wompi_checkout_locks
         SET status='terminal_grace', transaction_id=v_transaction_id, terminal_at=v_terminal_at,
             expires_at=v_original_expires_at, checkout_claimed_at=NULL, updated_at=now()
       WHERE reference=v_reference;

      -- Advance a synthetic clock only after verifying the live hold was blocked.
      -- The original reservation remains expired at its unchanged 600-second expiry.
      UPDATE public.inventory_reservations
         SET created_at=now()-interval '27 minutes', expires_at=now()-interval '17 minutes'
       WHERE reference=v_reference;
      UPDATE public.storefront_wompi_payment_attempts
         SET created_at=now()-interval '20 minutes', terminal_at=now()-interval '16 minutes',
             verified_at=now()-interval '16 minutes', updated_at=now()
       WHERE attempt_reference=v_attempt_reference;
      v_terminal_at:=now()-interval '16 minutes';
      UPDATE public.storefront_wompi_checkout_locks
         SET expires_at=now()-interval '17 minutes', terminal_at=v_terminal_at, updated_at=now()
       WHERE reference=v_reference;
      UPDATE public.storefront_wompi_checkout_requests
         SET expires_at=now()-interval '17 minutes', updated_at=now()
       WHERE request_id=v_request_id;
      SELECT r.expires_at INTO v_original_expires_at
        FROM public.inventory_reservations r WHERE r.reference=v_reference ORDER BY r.created_at LIMIT 1;
    ELSIF c.reservation_expired THEN
      -- A separate case begins with a valid original hold that expired 17 minutes
      -- ago, while its terminal provider state was verified 16 minutes ago.
      UPDATE public.inventory_reservations
         SET created_at=now()-interval '27 minutes', expires_at=now()-interval '17 minutes'
       WHERE reference=v_reference;
      UPDATE public.storefront_wompi_payment_attempts
         SET created_at=now()-interval '20 minutes', terminal_at=now()-interval '16 minutes',
             verified_at=now()-interval '16 minutes', updated_at=now()
       WHERE attempt_reference=v_attempt_reference;
      v_terminal_at:=now()-interval '16 minutes';
      UPDATE public.storefront_wompi_checkout_locks
         SET expires_at=now()-interval '17 minutes', terminal_at=v_terminal_at, updated_at=now()
       WHERE reference=v_reference;
      UPDATE public.storefront_wompi_checkout_requests
         SET expires_at=now()-interval '17 minutes', updated_at=now()
       WHERE request_id=v_request_id;
      SELECT r.expires_at INTO v_original_expires_at
        FROM public.inventory_reservations r WHERE r.reference=v_reference ORDER BY r.created_at LIMIT 1;
    END IF;

    IF c.case_number=6 THEN
      -- Missing original-reservation evidence is not equivalent to expiry.
      DELETE FROM public.inventory_reservations WHERE reference=v_reference;
      v_result := public.advance_storefront_wompi_checkout_request(
        v_retry_request_id, v_snapshot_hash, 'retry_lock',
        jsonb_build_object('p_customer_phone',v_phone,'p_cart_hash',v_cart_hash,'p_minutes',10));
      IF coalesce((v_result->>'success')::boolean, false)
           OR v_result->>'code' IS DISTINCT FROM 'WOMPI_ORIGINAL_RESERVATION_UNVERIFIED'
         OR coalesce((SELECT count(*) FROM public.orders o WHERE o.reference=v_reference),0)<>1
         OR coalesce((SELECT count(*) FROM public.storefront_wompi_payment_attempts a WHERE a.order_reference=v_reference),0)<>1
         OR coalesce((SELECT count(*) FROM public.inventory_reservations r WHERE r.reference=v_reference),0)<>0
         OR (SELECT status FROM public.storefront_wompi_checkout_locks WHERE reference=v_reference) IS DISTINCT FROM 'terminal_grace'
         OR (SELECT quantity FROM public.products WHERE id='11111111-1111-4111-8111-111111111111')<>v_stock_before THEN
        RAISE EXCEPTION 'FAIL: missing original reservation proof did not fail closed for case %: %', v_case_number, v_result;
      END IF;
      CONTINUE;
    END IF;

    IF c.case_number=7 THEN
      -- Expired reservation and elapsed grace are insufficient while the prior
      -- checkout lock itself remains live; do not create a second hold yet.
      UPDATE public.storefront_wompi_checkout_locks
         SET status='terminal_grace', expires_at=now()+interval '5 minutes', updated_at=now()
       WHERE reference=v_reference;
      v_result := public.advance_storefront_wompi_checkout_request(
        v_retry_request_id, v_snapshot_hash, 'retry_lock',
        jsonb_build_object('p_customer_phone',v_phone,'p_cart_hash',v_cart_hash,'p_minutes',10));
      IF coalesce((v_result->>'success')::boolean, false)
           OR v_result->>'code' IS DISTINCT FROM 'WOMPI_TERMINAL_LOCK_ACTIVE'
         OR coalesce((SELECT count(*) FROM public.orders o WHERE o.reference=v_reference),0)<>1
         OR coalesce((SELECT count(*) FROM public.storefront_wompi_payment_attempts a WHERE a.order_reference=v_reference),0)<>1
         OR coalesce((SELECT count(*) FROM public.inventory_reservations r WHERE r.reference=v_reference),0)<>1
         OR coalesce((SELECT count(*) FROM public.inventory_reservations r WHERE r.reference=v_reference AND lower(r.status)='active' AND r.expires_at>now()),0)<>0
         OR (SELECT status FROM public.storefront_wompi_checkout_locks WHERE reference=v_reference) IS DISTINCT FROM 'terminal_grace'
         OR (SELECT quantity FROM public.products WHERE id='11111111-1111-4111-8111-111111111111')<>v_stock_before THEN
        RAISE EXCEPTION 'FAIL: live terminal lock allowed a new reservation after expiry/grace for case %: %', v_case_number, v_result;
      END IF;
      CONTINUE;
    END IF;

    IF c.case_number NOT BETWEEN 8 AND 12 THEN
      v_result := public.advance_storefront_wompi_checkout_request(
        v_retry_request_id, v_snapshot_hash, 'retry_lock',
        jsonb_build_object('p_customer_phone',v_phone,'p_cart_hash',v_cart_hash,'p_minutes',10));
    END IF;

    IF c.reconciliation_block THEN
      IF coalesce((v_result->>'success')::boolean, false)
           OR v_result->>'code' IS DISTINCT FROM 'WOMPI_RECONCILIATION_REQUIRED'
         OR coalesce((SELECT count(*) FROM public.orders o WHERE o.reference=v_reference),0)<>1
         OR coalesce((SELECT count(*) FROM public.storefront_wompi_payment_attempts a WHERE a.order_reference=v_reference),0)<>1
         OR coalesce((SELECT count(*) FROM public.inventory_reservations r WHERE r.reference=v_reference AND lower(r.status)='active' AND r.expires_at>now()),0)<>1
         OR (SELECT quantity FROM public.products WHERE id='11111111-1111-4111-8111-111111111111')<>v_stock_before THEN
        RAISE EXCEPTION 'FAIL: reconciliation-pending case was not blocked without side effects: %', v_result;
      END IF;
      UPDATE public.inventory_reservations SET status='RELEASED' WHERE reference=v_reference;
      CONTINUE;
    END IF;

    IF c.case_number=8 THEN
      -- Reservation expiry alone cannot authorize renewal while its source request is still live.
      UPDATE public.storefront_wompi_checkout_requests
         SET expires_at=now()+interval '5 minutes', updated_at=now()
       WHERE request_id=v_request_id;
      v_result := public.advance_storefront_wompi_checkout_request(
        v_retry_request_id, v_snapshot_hash, 'retry_lock',
        jsonb_build_object('p_customer_phone',v_phone,'p_cart_hash',v_cart_hash,'p_minutes',10));
      IF coalesce((v_result->>'success')::boolean, false)
           OR v_result->>'code' IS DISTINCT FROM 'WOMPI_ORIGINAL_REQUEST_ACTIVE'
         OR coalesce((SELECT count(*) FROM public.orders o WHERE o.reference=v_reference),0)<>1
         OR coalesce((SELECT count(*) FROM public.storefront_wompi_payment_attempts a WHERE a.order_reference=v_reference),0)<>1
         OR coalesce((SELECT count(*) FROM public.inventory_reservations r WHERE r.reference=v_reference),0)<>1
         OR (SELECT status FROM public.storefront_wompi_checkout_locks WHERE reference=v_reference) IS DISTINCT FROM 'terminal_grace'
         OR (SELECT quantity FROM public.products WHERE id='11111111-1111-4111-8111-111111111111')<>v_stock_before THEN
        RAISE EXCEPTION 'FAIL: live original request allowed a new reservation after hold expiry for case %: %', v_case_number, v_result;
      END IF;
      CONTINUE;
    END IF;

    IF c.case_number BETWEEN 9 AND 12 THEN
      -- Each identity link is checked independently against the original request.
      CASE c.case_number
        WHEN 9 THEN UPDATE public.storefront_wompi_checkout_requests
                    SET reference='BROKEN-ORIGINAL-REFERENCE',updated_at=now() WHERE request_id=v_request_id;
        WHEN 10 THEN UPDATE public.storefront_wompi_checkout_requests
                     SET attempt_reference='BROKEN-ORIGINAL-ATTEMPT',updated_at=now() WHERE request_id=v_request_id;
        WHEN 11 THEN UPDATE public.storefront_wompi_checkout_requests
                     SET cart_hash=repeat('0',64),updated_at=now() WHERE request_id=v_request_id;
        WHEN 12 THEN UPDATE public.storefront_wompi_checkout_requests
                     SET customer_phone_hash=repeat('0',64),updated_at=now() WHERE request_id=v_request_id;
      END CASE;
      v_result := public.advance_storefront_wompi_checkout_request(
        v_retry_request_id, v_snapshot_hash, 'retry_lock',
        jsonb_build_object('p_customer_phone',v_phone,'p_cart_hash',v_cart_hash,'p_minutes',10));
      IF coalesce((v_result->>'success')::boolean, false)
           OR v_result->>'code' IS DISTINCT FROM 'WOMPI_ORIGINAL_REQUEST_UNVERIFIED'
         OR coalesce((SELECT count(*) FROM public.orders o WHERE o.reference=v_reference),0)<>1
         OR coalesce((SELECT count(*) FROM public.storefront_wompi_payment_attempts a WHERE a.order_reference=v_reference),0)<>1
         OR coalesce((SELECT count(*) FROM public.inventory_reservations r WHERE r.reference=v_reference),0)<>1
         OR (SELECT status FROM public.storefront_wompi_checkout_locks WHERE reference=v_reference) IS DISTINCT FROM 'terminal_grace'
         OR (SELECT quantity FROM public.products WHERE id='11111111-1111-4111-8111-111111111111')<>v_stock_before THEN
        RAISE EXCEPTION 'FAIL: mismatched original request identity link was accepted for case %: %', v_case_number, v_result;
      END IF;
      CONTINUE;
    END IF;

    IF coalesce((v_result->>'success')::boolean, false) IS DISTINCT FROM true
       OR v_result->>'request_state' IS DISTINCT FROM 'lock_active'
       OR v_result->>'expires_at' IS NULL
       OR (SELECT l.terminal_at FROM public.storefront_wompi_checkout_locks l
            WHERE l.reference=v_reference) IS DISTINCT FROM v_terminal_at
       OR (SELECT l.transaction_id FROM public.storefront_wompi_checkout_locks l
            WHERE l.reference=v_reference) IS NOT NULL THEN
      RAISE EXCEPTION 'FAIL: verified terminal retry lock failed for case %: %', v_case_number, v_result;
    END IF;
    v_retry_expires_at := (v_result->>'expires_at')::timestamptz;

    IF v_retry_expires_at<=now() OR v_retry_expires_at>now()+interval '10 minutes'
       OR v_retry_expires_at IS NOT DISTINCT FROM v_original_expires_at THEN
      RAISE EXCEPTION 'FAIL: retry lock did not create a fresh 600-second window after old expiry for case % (old %, new %)',
        v_case_number, v_original_expires_at, v_retry_expires_at;
    END IF;

    v_result := public.advance_storefront_wompi_checkout_request(
      v_retry_request_id, v_snapshot_hash, 'prepare',
      jsonb_build_object('p_items',v_items,'p_city','Cali','p_coupon_code','',
        'p_customer_email','scratch@example.test','p_customer_phone',v_phone,'p_expected_quote',v_quote));
    IF coalesce((v_result->>'success')::boolean, false) IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'FAIL: retry checkout prepare failed for case %: %', v_case_number, v_result;
    END IF;
    IF (v_result->>'expires_at')::timestamptz IS DISTINCT FROM v_retry_expires_at THEN
      RAISE EXCEPTION 'FAIL: prepare changed the request expiry for case %: %', v_case_number, v_result;
    END IF;

    SELECT r.created_at, r.expires_at INTO v_new_reservation_created_at, v_new_reservation_expires_at
      FROM public.inventory_reservations r
     WHERE r.reference=v_reference AND lower(coalesce(r.status,''))='active' AND r.expires_at>now()
     ORDER BY r.created_at DESC LIMIT 1;
    IF v_new_reservation_expires_at IS NULL
       OR v_new_reservation_expires_at IS DISTINCT FROM v_retry_expires_at
       OR coalesce((SELECT count(*) FROM public.inventory_reservations r
          WHERE r.reference=v_reference AND lower(coalesce(r.status,''))='active' AND r.expires_at>now()),0)<>1 THEN
      RAISE EXCEPTION 'FAIL: retry did not leave exactly one active reservation with the authorized expiry for case %', v_case_number;
    END IF;
    IF abs(extract(epoch FROM (v_new_reservation_expires_at-v_new_reservation_created_at))-600)>1
       OR v_new_reservation_created_at<v_original_expires_at
       OR (SELECT expires_at FROM public.inventory_reservations r
           WHERE r.reference=v_reference AND r.created_at<v_new_reservation_created_at
           ORDER BY r.created_at LIMIT 1) IS DISTINCT FROM v_original_expires_at THEN
      RAISE EXCEPTION 'FAIL: retry did not create an independent 600-second reservation after expiry while preserving the old expiry for case %', v_case_number;
    END IF;

    v_result := public.advance_storefront_wompi_checkout_request(
      v_retry_request_id, v_snapshot_hash, 'claim', '{}'::jsonb);
    IF coalesce((v_result->>'success')::boolean, false) IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'FAIL: retry claim failed for case %: %', v_case_number, v_result;
    END IF;

    v_result := public.advance_storefront_wompi_checkout_request(
      v_retry_request_id, v_snapshot_hash, 'mark_existing_order',
      jsonb_build_object('p_terminal_retry_verified',true));
    IF coalesce((v_result->>'success')::boolean, false) IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'FAIL: terminal order could not be reused for case %: %', v_case_number, v_result;
    END IF;

    v_result := public.advance_storefront_wompi_checkout_request(
      v_retry_request_id, v_snapshot_hash, 'begin_attempt',
      jsonb_build_object('p_customer_name','Synthetic Scratch Buyer','p_customer_phone',v_phone,'p_city','Cali',
        'p_address','Scratch Address','p_neighborhood','Scratch','p_expected_quote',v_quote,
        'p_cart_hash',v_cart_hash,'p_is_new_order',false));
    IF coalesce((v_result->>'success')::boolean, false) IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'FAIL: verified terminal retry did not issue its next attempt for case %: %', v_case_number, v_result;
    END IF;
    v_retry_attempt_reference := v_result->>'attempt_reference';

    -- Replaying begin_attempt on the same request must return the same attempt and never insert another.
    v_repeat := public.advance_storefront_wompi_checkout_request(
      v_retry_request_id, v_snapshot_hash, 'begin_attempt', '{}'::jsonb);
    IF coalesce((v_repeat->>'success')::boolean, false) IS DISTINCT FROM true
       OR v_repeat->>'attempt_reference' IS DISTINCT FROM v_retry_attempt_reference
       OR coalesce((SELECT count(*) FROM public.storefront_wompi_payment_attempts a WHERE a.order_reference=v_reference),0)<>2 THEN
      RAISE EXCEPTION 'FAIL: retry attempt replay created a duplicate for case %: %', v_case_number, v_repeat;
    END IF;

    SELECT count(*) INTO v_orders FROM public.orders o WHERE o.reference=v_reference;
    SELECT count(*) INTO v_attempts FROM public.storefront_wompi_payment_attempts a WHERE a.order_reference=v_reference;
    SELECT count(*) INTO v_reservations FROM public.inventory_reservations r WHERE r.reference=v_reference;
    SELECT count(*) INTO v_active_reservations FROM public.inventory_reservations r
     WHERE r.reference=v_reference AND lower(coalesce(r.status,''))='active' AND r.expires_at>now();
    IF coalesce(v_orders,0)<>1 OR coalesce(v_attempts,0)<>2 OR coalesce(v_active_reservations,0)<>1
       OR coalesce(v_reservations,0)<>2
       OR (SELECT quantity FROM public.products WHERE id='11111111-1111-4111-8111-111111111111')<>v_stock_before THEN
      RAISE EXCEPTION 'FAIL: retry duplicated order/attempt/reservation or changed stock for case % (orders %, attempts %, reservations %, active %, stock % -> %)',
        v_case_number, v_orders, v_attempts, v_reservations, v_active_reservations, v_stock_before,
        (SELECT quantity FROM public.products WHERE id='11111111-1111-4111-8111-111111111111');
    END IF;

    -- A third request while the newly issued attempt is INITIATED cannot acquire another retry lock.
    v_result := public.start_storefront_wompi_checkout_request(
      v_competing_request_id, v_reference, v_snapshot_hash, v_cart_hash, v_phone_hash);
    IF coalesce((v_result->>'success')::boolean, false) IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'FAIL: could not create synthetic competing request for case %: %', v_case_number, v_result;
    END IF;
    v_result := public.advance_storefront_wompi_checkout_request(
      v_competing_request_id, v_snapshot_hash, 'retry_lock',
      jsonb_build_object('p_customer_phone',v_phone,'p_cart_hash',v_cart_hash,'p_minutes',10));
    IF coalesce((v_result->>'success')::boolean, false)
         OR v_result->>'code' IS DISTINCT FROM 'WOMPI_NO_RETRYABLE_ORDER'
       OR coalesce((SELECT count(*) FROM public.storefront_wompi_payment_attempts a WHERE a.order_reference=v_reference),0)<>2
       OR coalesce((SELECT count(*) FROM public.inventory_reservations r WHERE r.reference=v_reference AND lower(r.status)='active' AND r.expires_at>now()),0)<>1
       OR coalesce((SELECT count(*) FROM public.orders o WHERE o.reference=v_reference),0)<>1 THEN
      RAISE EXCEPTION 'FAIL: active retry attempt was bypassed by a competing request for case %: %', v_case_number, v_result;
    END IF;

    UPDATE public.inventory_reservations SET status='RELEASED' WHERE reference=v_reference;
  END LOOP;
END;
$terminal_retry$;

DO $manual_retry$
DECLARE
  v_fixture jsonb;
  v_result jsonb;
  v_request_id uuid;
  v_retry_request_id uuid;
  v_reference text;
  v_attempt_reference text;
  v_phone text;
  v_phone_hash text;
  v_snapshot_hash text;
  v_cart_hash text;
  v_quote jsonb;
  v_items jsonb;
  v_original_expiry timestamptz;
  v_retry_expiry timestamptz;
  v_stock_before integer;
  v_orders bigint;
  v_attempts bigint;
  v_reservations bigint;
BEGIN
  v_stock_before:=(SELECT quantity FROM public.products WHERE id='11111111-1111-4111-8111-111111111111');
  v_request_id:='76000000-0000-4000-8000-000000000001';
  v_retry_request_id:='77000000-0000-4000-8000-000000000001';
  v_reference:='SCRATCH-MANUAL-ACCEPT-001';
  v_phone:='3000000201';
  v_fixture:=public.scratch_start_and_prepare(v_request_id,v_reference,v_phone,true);
  IF coalesce((v_fixture->>'success')::boolean,false) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'FAIL: unable to prepare accepted manual recovery fixture: %',v_fixture;
  END IF;
  v_attempt_reference:=v_fixture->>'attempt_reference';
  v_snapshot_hash:=v_fixture->>'snapshot_hash';
  v_cart_hash:=v_fixture->>'cart_hash';
  v_phone_hash:=v_fixture->>'phone_hash';
  v_quote:=v_fixture->'quote';
  v_items:=v_fixture->'items';
  UPDATE public.inventory_reservations SET status='EXPIRED',created_at=now()-interval '61 minutes',
    expires_at=now()-interval '51 minutes' WHERE reference=v_reference;
  SELECT expires_at INTO v_original_expiry FROM public.inventory_reservations WHERE reference=v_reference LIMIT 1;
  UPDATE public.storefront_wompi_payment_attempts SET status='INITIATED',transaction_id=NULL,
    created_at=now()-interval '60 minutes',terminal_at=now()-interval '16 minutes',verified_at=now()-interval '16 minutes',
    manual_disposition='NO_TRANSACTION_VERIFIED',manual_verified_at=now()-interval '16 minutes',updated_at=now()
   WHERE attempt_reference=v_attempt_reference;
  UPDATE public.orders SET payment_status='PENDING',transaction_id=NULL,updated_at=now() WHERE reference=v_reference;
  UPDATE public.storefront_wompi_checkout_locks SET status='terminal_grace',transaction_id=NULL,
    expires_at=now()-interval '51 minutes',terminal_at=now()-interval '16 minutes',checkout_claimed_at=NULL,
    checkout_request_id=v_request_id,updated_at=now() WHERE reference=v_reference;
  UPDATE public.storefront_wompi_checkout_requests SET state='no_transaction_verified',
    expires_at=now()-interval '51 minutes',manual_verified_at=now()-interval '16 minutes',updated_at=now()
   WHERE request_id=v_request_id;
  INSERT INTO public.storefront_wompi_recovery_audit(
    request_id,order_reference,attempt_reference,admin_user_id,action,attestation_source,attested_at
  ) VALUES (v_request_id,v_reference,v_attempt_reference,'88000000-0000-4000-8000-000000000001',
    'NO_TRANSACTION_VERIFIED','WOMPI_PRODUCTION_MERCHANT_DASHBOARD',now()-interval '16 minutes');

  v_result:=public.start_storefront_wompi_checkout_request(v_retry_request_id,v_reference,v_snapshot_hash,v_cart_hash,v_phone_hash);
  IF coalesce((v_result->>'success')::boolean,false) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'FAIL: unable to start retry request for accepted manual recovery: %',v_result;
  END IF;
  v_result:=public.advance_storefront_wompi_checkout_request(v_retry_request_id,v_snapshot_hash,'retry_lock',
    jsonb_build_object('p_customer_phone',v_phone,'p_cart_hash',v_cart_hash,'p_minutes',10));
  IF coalesce((v_result->>'success')::boolean,false) IS DISTINCT FROM true
     OR v_result->>'request_state' IS DISTINCT FROM 'lock_active' THEN
    RAISE EXCEPTION 'FAIL: audited NO_TRANSACTION_VERIFIED path was rejected: %',v_result;
  END IF;
  v_retry_expiry:=(v_result->>'expires_at')::timestamptz;
  IF abs(extract(epoch FROM (v_retry_expiry-now()))-600)>1
     OR (SELECT expires_at FROM public.inventory_reservations WHERE reference=v_reference LIMIT 1) IS DISTINCT FROM v_original_expiry
     OR (SELECT count(*) FROM public.orders WHERE reference=v_reference)<>1
     OR (SELECT count(*) FROM public.storefront_wompi_payment_attempts WHERE order_reference=v_reference)<>1
     OR (SELECT count(*) FROM public.inventory_reservations WHERE reference=v_reference)<>1
     OR (SELECT quantity FROM public.products WHERE id='11111111-1111-4111-8111-111111111111')<>v_stock_before THEN
    RAISE EXCEPTION 'FAIL: accepted manual retry changed old expiry, order, attempt, reservation or inventory before prepare: %',v_result;
  END IF;
  v_result:=public.advance_storefront_wompi_checkout_request(v_retry_request_id,v_snapshot_hash,'prepare',
    jsonb_build_object('p_items',v_items,'p_city','Cali','p_coupon_code','',
      'p_customer_email','scratch@example.test','p_customer_phone',v_phone,'p_expected_quote',v_quote));
  IF coalesce((v_result->>'success')::boolean,false) IS DISTINCT FROM true
     OR (v_result->>'expires_at')::timestamptz IS DISTINCT FROM v_retry_expiry THEN
    RAISE EXCEPTION 'FAIL: audited manual retry prepare failed or changed the 600-second expiry: %',v_result;
  END IF;
  v_result:=public.advance_storefront_wompi_checkout_request(v_retry_request_id,v_snapshot_hash,'claim','{}'::jsonb);
  IF coalesce((v_result->>'success')::boolean,false) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'FAIL: audited manual retry claim failed: %',v_result;
  END IF;
  v_result:=public.advance_storefront_wompi_checkout_request(v_retry_request_id,v_snapshot_hash,'mark_existing_order',
    jsonb_build_object('p_terminal_retry_verified',true));
  IF coalesce((v_result->>'success')::boolean,false) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'FAIL: manual retry did not preserve/reuse its pending order: %',v_result;
  END IF;
  v_result:=public.advance_storefront_wompi_checkout_request(v_retry_request_id,v_snapshot_hash,'begin_attempt',
    jsonb_build_object('p_customer_name','Synthetic Scratch Buyer','p_customer_phone',v_phone,'p_city','Cali',
      'p_address','Scratch Address','p_neighborhood','Scratch','p_expected_quote',v_quote,
      'p_cart_hash',v_cart_hash,'p_is_new_order',false));
  IF coalesce((v_result->>'success')::boolean,false) IS DISTINCT FROM true
     OR (SELECT payment_status FROM public.orders WHERE reference=v_reference) IS DISTINCT FROM 'PENDING'
     OR (SELECT transaction_id FROM public.orders WHERE reference=v_reference) IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL: audited manual retry did not issue a new attempt while preserving the pending order: %',v_result;
  END IF;
  SELECT count(*) INTO v_orders FROM public.orders WHERE reference=v_reference;
  SELECT count(*) INTO v_attempts FROM public.storefront_wompi_payment_attempts WHERE order_reference=v_reference;
  SELECT count(*) INTO v_reservations FROM public.inventory_reservations WHERE reference=v_reference;
  IF v_orders<>1 OR v_attempts<>2 OR v_reservations<>2
     OR (SELECT count(*) FROM public.inventory_reservations WHERE reference=v_reference
          AND lower(status)='active' AND expires_at>now())<>1
     OR NOT EXISTS (SELECT 1 FROM public.storefront_wompi_payment_attempts a
          WHERE a.order_reference=v_reference AND a.attempt_number=2
            AND a.checkout_request_id=v_retry_request_id AND a.status='INITIATED'
            AND a.transaction_id IS NULL)
     OR (SELECT expires_at FROM public.inventory_reservations WHERE reference=v_reference
          ORDER BY created_at LIMIT 1) IS DISTINCT FROM v_original_expiry
     OR (SELECT expires_at FROM public.inventory_reservations WHERE reference=v_reference
          ORDER BY created_at DESC LIMIT 1) IS DISTINCT FROM v_retry_expiry
     OR (SELECT quantity FROM public.products WHERE id='11111111-1111-4111-8111-111111111111')<>v_stock_before THEN
    RAISE EXCEPTION 'FAIL: accepted manual retry duplicated order/attempt/reservation or altered inventory; orders %, attempts %, reservations %',
      v_orders,v_attempts,v_reservations;
  END IF;

  v_request_id:='76000000-0000-4000-8000-000000000002';
  v_retry_request_id:='77000000-0000-4000-8000-000000000002';
  v_reference:='SCRATCH-MANUAL-REJECT-001';
  v_phone:='3000000202';
  v_fixture:=public.scratch_start_and_prepare(v_request_id,v_reference,v_phone,true);
  IF coalesce((v_fixture->>'success')::boolean,false) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'FAIL: unable to prepare rejected manual recovery fixture: %',v_fixture;
  END IF;
  v_attempt_reference:=v_fixture->>'attempt_reference';
  v_snapshot_hash:=v_fixture->>'snapshot_hash';
  v_cart_hash:=v_fixture->>'cart_hash';
  v_phone_hash:=v_fixture->>'phone_hash';
  UPDATE public.inventory_reservations SET status='EXPIRED',created_at=now()-interval '61 minutes',
    expires_at=now()-interval '51 minutes' WHERE reference=v_reference;
  UPDATE public.storefront_wompi_payment_attempts SET status='INITIATED',transaction_id=NULL,
    created_at=now()-interval '60 minutes',terminal_at=now()-interval '16 minutes',verified_at=now()-interval '16 minutes',
    manual_disposition='NO_TRANSACTION_VERIFIED',manual_verified_at=now()-interval '16 minutes',updated_at=now()
   WHERE attempt_reference=v_attempt_reference;
  UPDATE public.orders SET payment_status='PENDING',transaction_id=NULL,updated_at=now() WHERE reference=v_reference;
  UPDATE public.storefront_wompi_checkout_locks SET status='terminal_grace',transaction_id=NULL,
    expires_at=now()-interval '51 minutes',terminal_at=now()-interval '16 minutes',checkout_claimed_at=NULL,
    checkout_request_id=v_request_id,updated_at=now() WHERE reference=v_reference;
  UPDATE public.storefront_wompi_checkout_requests SET state='no_transaction_verified',
    expires_at=now()-interval '51 minutes',manual_verified_at=now()-interval '16 minutes',updated_at=now()
   WHERE request_id=v_request_id;
  v_result:=public.start_storefront_wompi_checkout_request(v_retry_request_id,v_reference,v_snapshot_hash,v_cart_hash,v_phone_hash);
  IF coalesce((v_result->>'success')::boolean,false) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'FAIL: unable to start retry request for rejected manual recovery: %',v_result;
  END IF;
  v_result:=public.advance_storefront_wompi_checkout_request(v_retry_request_id,v_snapshot_hash,'retry_lock',
    jsonb_build_object('p_customer_phone',v_phone,'p_cart_hash',v_cart_hash,'p_minutes',10));
  IF coalesce((v_result->>'success')::boolean,false)
       OR v_result->>'code' IS DISTINCT FROM 'WOMPI_MANUAL_RECOVERY_AUDIT_REQUIRED'
     OR (SELECT count(*) FROM public.orders WHERE reference=v_reference)<>1
     OR (SELECT count(*) FROM public.storefront_wompi_payment_attempts WHERE order_reference=v_reference)<>1
     OR (SELECT count(*) FROM public.inventory_reservations WHERE reference=v_reference)<>1
     OR (SELECT status FROM public.storefront_wompi_checkout_locks WHERE reference=v_reference) IS DISTINCT FROM 'terminal_grace'
     OR (SELECT quantity FROM public.products WHERE id='11111111-1111-4111-8111-111111111111')<>v_stock_before THEN
    RAISE EXCEPTION 'FAIL: manual recovery without an admin audit was not rejected without side effects: %',v_result;
  END IF;
END;
$manual_retry$;

SELECT 'PASS: terminal_grace blocks both retry-lock and direct begin_attempt while the original 600-second hold is active; after verified terminal grace and full expiry, exactly one independent 600-second hold is created without changing the old expiry; request replay, active-attempt and reconciliation fences preserve one order, one active hold and unchanged inventory.' AS result;
