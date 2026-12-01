-- Sandbox-only exceptional recovery for a Wompi payment that Wompi Sandbox verified
-- as APPROVED after the original 600 s inventory reservation had already expired.
--
-- * Not a generalisation of 20261117171300_wompi_one_time_approved_recovery.sql and
--   not used by the normal webhook. It is invoked only by the admin Edge Function
--   admin-wompi-exceptional-recovery-sandbox after it has read the transaction by ID
--   from https://sandbox.wompi.co/v1/transactions/{id} with WOMPI_PRIVATE_KEY_TEST.
-- * No hard-coded order, attempt or transaction identifiers.
-- * Every rejection is recorded in sandbox_wompi_exceptional_recovery_audit and leaves
--   orders, attempts, locks, reservations, products and ledger untouched.
-- * The reservation TTL (600 s) is not changed: the original reservation row is reused
--   and its original expires_at is restored after conversion.
BEGIN;

-- Fail closed unless the target is unmistakably the Sandbox schema: the Sandbox webhook
-- inbox only accepts environment='test' (Production does not carry this constraint).
DO $sandbox_only$
DECLARE v_def text;
BEGIN
  SELECT pg_catalog.pg_get_constraintdef(c.oid) INTO v_def
    FROM pg_catalog.pg_constraint c
    JOIN pg_catalog.pg_class r ON r.oid=c.conrelid
    JOIN pg_catalog.pg_namespace n ON n.oid=r.relnamespace
   WHERE n.nspname='public' AND r.relname='storefront_wompi_webhook_inbox'
     AND c.conname='storefront_wompi_webhook_inbox_environment_ck'
   LIMIT 1;
  IF v_def IS NULL
     OR position($m$'test'$m$ IN v_def)=0
     OR position($m$'prod'$m$ IN v_def)>0
     OR to_regprocedure('public.finalize_inventory_reservation(text)') IS NULL
     OR to_regclass('public.sirevya_wompi_inventory_reconciliation') IS NULL THEN
    RAISE EXCEPTION 'Sandbox-only migration refused: storefront_wompi_webhook_inbox is not restricted to the test environment';
  END IF;
END;
$sandbox_only$;

CREATE TABLE IF NOT EXISTS public.sandbox_wompi_exceptional_recovery_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  transaction_id text NOT NULL,
  order_reference text NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('RECOVERED','ALREADY_PROCESSED','REJECTED')),
  code text NOT NULL CHECK (code ~ '^SBX_EXC_[A-Z0-9_]{1,80}$'),
  admin_user_id uuid,
  provider_evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sandbox_wompi_exceptional_recovery_audit_tx_idx
  ON public.sandbox_wompi_exceptional_recovery_audit (transaction_id, created_at DESC);
ALTER TABLE public.sandbox_wompi_exceptional_recovery_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sandbox_wompi_exceptional_recovery_audit FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.sandbox_wompi_exceptional_recovery_audit TO service_role;

CREATE OR REPLACE FUNCTION public.recover_storefront_wompi_exceptional_approved_sandbox(
  p_transaction_id text,
  p_order_reference text,
  p_provider jsonb,
  p_admin_user_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
DECLARE
  v_tx text := btrim(coalesce(p_transaction_id,''));
  v_ref text := btrim(coalesce(p_order_reference,''));
  v_evidence jsonb;
  v_provider_created timestamptz;
  v_checked_at timestamptz;
  v_amount bigint;
  v_order public.orders%ROWTYPE;
  v_attempt public.storefront_wompi_payment_attempts%ROWTYPE;
  v_request public.storefront_wompi_checkout_requests%ROWTYPE;
  v_lock public.storefront_wompi_checkout_locks%ROWTYPE;
  v_ledger public.sirevya_wompi_inventory_reconciliation%ROWTYPE;
  v_res record;
  v_prod record;
  v_n integer;
  v_m integer;
  v_originals jsonb := '[]'::jsonb;
  v_before jsonb;
  v_after jsonb;
  v_final jsonb;
  v_code text;
  v_state text;
  v_details jsonb := '{}'::jsonb;
  v_result jsonb;
BEGIN
  -- 1. Input shape (no DB reads yet).
  IF v_tx !~ '^[A-Za-z0-9_-]{1,120}$'
     OR v_ref !~ '^(SBX-[A-Z0-9]{32}|JMRES-[A-Z0-9-]{20,120})$'
     OR p_admin_user_id IS NULL
     OR p_provider IS NULL OR jsonb_typeof(p_provider)<>'object' THEN
    RETURN jsonb_build_object('success',false,'code','SBX_EXC_INVALID_INPUT');
  END IF;

  -- Only whitelisted, non-personal provider fields are ever stored.
  v_evidence := jsonb_build_object(
    'id',p_provider->>'id','reference',p_provider->>'reference',
    'amount_in_cents',p_provider->'amount_in_cents','currency',p_provider->>'currency',
    'status',p_provider->>'status','environment',p_provider->>'environment',
    'source',p_provider->>'source','created_at',p_provider->>'created_at',
    'finalized_at',p_provider->>'finalized_at','checked_at',p_provider->>'checked_at');

  -- 2. Use the exact reference lock held by finalize_inventory_reservation(text).
  -- The common lock serializes the temporary reservation reactivation with a
  -- normal webhook/finalize call. All recovery paths acquire reference first,
  -- then transaction; finalize acquires only this reference lock.
  PERFORM pg_advisory_xact_lock(hashtext('sirevya-ref:' || v_ref));
  PERFORM pg_advisory_xact_lock(hashtext('wompi-approved-recovery:'||v_tx));

  BEGIN
    -- 3. Provider evidence (read by the Edge Function from Wompi Sandbox by transaction ID).
    IF coalesce(p_provider->>'id','')<>v_tx THEN RAISE EXCEPTION 'SBX_EXC_PROVIDER_TRANSACTION_MISMATCH'; END IF;
    IF coalesce(p_provider->>'source','')<>'WOMPI_SANDBOX_API'
       OR coalesce(p_provider->>'environment','')<>'test' THEN RAISE EXCEPTION 'SBX_EXC_PROVIDER_ENVIRONMENT_MISMATCH'; END IF;
    IF upper(coalesce(p_provider->>'status',''))<>'APPROVED' THEN RAISE EXCEPTION 'SBX_EXC_PROVIDER_NOT_APPROVED'; END IF;
    IF upper(coalesce(p_provider->>'currency',''))<>'COP' THEN RAISE EXCEPTION 'SBX_EXC_PROVIDER_CURRENCY_MISMATCH'; END IF;
    IF coalesce(jsonb_typeof(p_provider->'amount_in_cents'),'')<>'number'
       OR coalesce(p_provider->>'amount_in_cents','') !~ '^[1-9][0-9]{0,15}$' THEN RAISE EXCEPTION 'SBX_EXC_PROVIDER_AMOUNT_MISMATCH'; END IF;
    v_amount := (p_provider->>'amount_in_cents')::bigint;
    BEGIN
      v_provider_created := (p_provider->>'created_at')::timestamptz;
      v_checked_at := (p_provider->>'checked_at')::timestamptz;
    EXCEPTION WHEN others THEN v_provider_created := NULL; v_checked_at := NULL;
    END;
    IF v_provider_created IS NULL OR v_checked_at IS NULL
       OR v_checked_at > now()+interval '5 minutes' OR v_checked_at < now()-interval '15 minutes' THEN
      RAISE EXCEPTION 'SBX_EXC_PROVIDER_EVIDENCE_INCOMPLETE';
    END IF;

    -- 4. Lock the order and its attempt/request/lock rows (fixed order: order, attempt, request, lock).
    SELECT * INTO v_order FROM public.orders WHERE reference=v_ref FOR UPDATE;
    IF NOT FOUND OR lower(coalesce(v_order.payment_method,''))<>'wompi' THEN RAISE EXCEPTION 'SBX_EXC_ORDER_NOT_FOUND'; END IF;

    SELECT * INTO v_attempt FROM public.storefront_wompi_payment_attempts
     WHERE order_reference=v_ref AND transaction_id=v_tx FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'SBX_EXC_ATTEMPT_NOT_FOUND'; END IF;

    -- Idempotent replay: already approved with this transaction and fully converted.
    IF upper(coalesce(v_order.payment_status,''))='APPROVED' AND v_order.transaction_id=v_tx THEN
      SELECT count(*), count(*) FILTER (WHERE status='CONVERTED') INTO v_n, v_m
        FROM public.inventory_reservations WHERE reference=v_ref;
      IF v_n>0 AND v_n=v_m THEN
        v_code := 'SBX_EXC_ALREADY_PROCESSED';
        v_state := 'ALREADY_PROCESSED';
        v_result := jsonb_build_object('success',true,'already_processed',true,'code',v_code,
          'reference',v_ref,'transaction_id',v_tx,'inventory_processed',false);
        RAISE EXCEPTION 'SBX_EXC_ALREADY_PROCESSED';
      END IF;
      RAISE EXCEPTION 'SBX_EXC_ORDER_STATE_CONFLICT';
    END IF;

    -- 5. Order <-> attempt <-> provider identity.
    IF upper(coalesce(v_order.payment_status,''))<>'PENDING'
       OR upper(coalesce(v_order.order_status,''))<>'NUEVO'
       OR v_order.wompi_reconciliation_required IS DISTINCT FROM true
       OR (v_order.transaction_id IS NOT NULL AND v_order.transaction_id<>v_tx) THEN
      RAISE EXCEPTION 'SBX_EXC_ORDER_STATE_CONFLICT';
    END IF;
    IF coalesce(v_order.coupon_reconciliation_required,false)
       OR v_order.coupon_id IS NOT NULL
       OR nullif(btrim(coalesce(v_order.coupon_code,'')),'') IS NOT NULL
       OR coalesce(v_order.coupon_discount_total,0)<>0 THEN
      RAISE EXCEPTION 'SBX_EXC_COUPON_RECONCILIATION_PENDING';
    END IF;
    IF v_attempt.environment<>'test' THEN RAISE EXCEPTION 'SBX_EXC_ATTEMPT_ENVIRONMENT_MISMATCH'; END IF;
    IF v_attempt.status NOT IN ('APPROVED','APPROVED_LATE') OR v_attempt.manual_disposition IS NOT NULL
       OR v_attempt.is_legacy THEN
      RAISE EXCEPTION 'SBX_EXC_ATTEMPT_STATE_CONFLICT';
    END IF;
    IF v_attempt.wompi_reference<>coalesce(p_provider->>'reference','') THEN RAISE EXCEPTION 'SBX_EXC_PROVIDER_REFERENCE_MISMATCH'; END IF;
    IF v_attempt.currency<>'COP' OR v_attempt.amount_in_cents<>v_amount
       OR round(v_order.total::numeric*100)::bigint<>v_amount THEN
      RAISE EXCEPTION 'SBX_EXC_AMOUNT_MISMATCH';
    END IF;
    IF EXISTS (SELECT 1 FROM public.storefront_wompi_payment_attempts a
                WHERE a.order_reference=v_ref AND a.attempt_reference<>v_attempt.attempt_reference
                  AND (a.attempt_number>v_attempt.attempt_number
                       OR a.status IN ('INITIATED','PENDING','APPROVED','APPROVED_LATE'))) THEN
      RAISE EXCEPTION 'SBX_EXC_ATTEMPT_NOT_CURRENT';
    END IF;
    IF EXISTS (SELECT 1 FROM public.orders o WHERE o.transaction_id=v_tx AND o.reference<>v_ref)
       OR EXISTS (SELECT 1 FROM public.storefront_wompi_payment_attempts a
                   WHERE a.transaction_id=v_tx AND a.order_reference<>v_ref)
       OR EXISTS (SELECT 1 FROM public.sirevya_wompi_inventory_reconciliation l
                   WHERE l.transaction_id=v_tx AND l.reference<>v_ref) THEN
      RAISE EXCEPTION 'SBX_EXC_TRANSACTION_REUSED';
    END IF;

    SELECT * INTO v_request FROM public.storefront_wompi_checkout_requests
     WHERE request_id=v_attempt.checkout_request_id FOR UPDATE;
    IF NOT FOUND OR v_request.reference<>v_ref
       OR v_request.attempt_reference IS DISTINCT FROM v_attempt.attempt_reference
       OR v_request.cart_hash<>v_attempt.cart_hash
       OR v_request.customer_phone_hash<>v_attempt.customer_phone_hash
       OR (v_request.amount_in_cents IS NOT NULL AND v_request.amount_in_cents<>v_amount)
       OR v_request.state IN ('cancelled','no_transaction_verified') THEN
      RAISE EXCEPTION 'SBX_EXC_REQUEST_MISMATCH';
    END IF;
    SELECT * INTO v_lock FROM public.storefront_wompi_checkout_locks WHERE reference=v_ref FOR UPDATE;
    IF NOT FOUND OR v_lock.status NOT IN ('active','pending','terminal_grace','expired')
       OR (v_lock.transaction_id IS NOT NULL AND v_lock.transaction_id<>v_tx)
       OR (v_lock.checkout_request_id IS NOT NULL AND v_lock.checkout_request_id<>v_request.request_id)
       OR v_lock.cart_hash<>v_attempt.cart_hash
       OR v_lock.customer_phone_hash<>v_attempt.customer_phone_hash THEN
      RAISE EXCEPTION 'SBX_EXC_LOCK_CONFLICT';
    END IF;

    -- 6. No pending reconciliation for another transaction of this order; inbox not contradictory.
    IF EXISTS (SELECT 1 FROM public.sirevya_wompi_inventory_reconciliation l
                WHERE l.reference=v_ref AND l.transaction_id<>v_tx AND l.reconciliation_status='NEEDS_REVIEW') THEN
      RAISE EXCEPTION 'SBX_EXC_OTHER_RECONCILIATION_PENDING';
    END IF;
    SELECT * INTO v_ledger FROM public.sirevya_wompi_inventory_reconciliation WHERE transaction_id=v_tx FOR UPDATE;
    IF FOUND AND (v_ledger.amount_in_cents<>v_amount OR v_ledger.reconciliation_status<>'NEEDS_REVIEW') THEN
      RAISE EXCEPTION 'SBX_EXC_LEDGER_CONFLICT';
    END IF;
    IF EXISTS (SELECT 1 FROM public.storefront_wompi_webhook_inbox i
                WHERE i.transaction_id=v_tx
                  AND (i.wompi_reference<>v_attempt.wompi_reference
                       OR i.amount_in_cents<>v_amount
                       OR (i.order_reference IS NOT NULL AND i.order_reference<>v_ref)
                       OR (i.attempt_reference IS NOT NULL AND i.attempt_reference<>v_attempt.attempt_reference)
                       OR upper(i.provider_status) IN ('DECLINED','VOIDED','ERROR'))) THEN
      RAISE EXCEPTION 'SBX_EXC_INBOX_CONFLICT';
    END IF;

    -- 7. Original reservation rows, locked in deterministic order.
    SELECT count(*) INTO v_n FROM (
      SELECT 1 FROM public.inventory_reservations WHERE reference=v_ref ORDER BY id FOR UPDATE) s;
    IF v_n=0 THEN RAISE EXCEPTION 'SBX_EXC_RESERVATION_NOT_FOUND'; END IF;
    -- Expired means status EXPIRED, or an 'active' hold whose 600 s TTL already elapsed
    -- (cleanup only runs in maintenance mode). A live hold belongs to the normal flow.
    IF EXISTS (SELECT 1 FROM public.inventory_reservations WHERE reference=v_ref AND status='active' AND expires_at>now()) THEN
      RAISE EXCEPTION 'SBX_EXC_RESERVATION_NOT_EXPIRED';
    END IF;
    IF EXISTS (SELECT 1 FROM public.inventory_reservations WHERE reference=v_ref
                AND NOT (status='EXPIRED' OR (status='active' AND expires_at<=now()))) THEN
      RAISE EXCEPTION 'SBX_EXC_RESERVATION_STATE_CONFLICT';
    END IF;
    IF EXISTS (SELECT 1 FROM public.inventory_reservations WHERE reference=v_ref
                GROUP BY product_id, lower(btrim(color)), lower(btrim(size)) HAVING count(*)>1) THEN
      RAISE EXCEPTION 'SBX_EXC_MULTIPLE_RESERVATIONS';
    END IF;
    -- Valid when the attempt and the provider transaction were created: the reservation
    -- predates the attempt and had not expired when the attempt or the payment was created.
    IF EXISTS (SELECT 1 FROM public.inventory_reservations WHERE reference=v_ref
                AND (created_at>v_attempt.created_at OR expires_at<=v_attempt.created_at)) THEN
      RAISE EXCEPTION 'SBX_EXC_RESERVATION_NOT_VALID_AT_ATTEMPT';
    END IF;
    IF EXISTS (SELECT 1 FROM public.inventory_reservations WHERE reference=v_ref
                AND expires_at<=v_provider_created) THEN
      RAISE EXCEPTION 'SBX_EXC_RESERVATION_NOT_VALID_AT_PAYMENT';
    END IF;

    -- 8. Cart lines vs reservation lines (product, quantity, colour, size, variant).
    IF jsonb_typeof(v_order.items) IS DISTINCT FROM 'array' OR jsonb_array_length(v_order.items)=0
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_order.items) x(v)
                   WHERE jsonb_typeof(x.v)<>'object'
                      OR coalesce(x.v->>'id','') !~ '^[0-9a-fA-F-]{36}$'
                      OR coalesce(x.v->>'qty',x.v->>'quantity','') !~ '^[1-9][0-9]{0,5}$') THEN
      RAISE EXCEPTION 'SBX_EXC_ORDER_ITEMS_INVALID';
    END IF;
    CREATE TEMP TABLE IF NOT EXISTS _sbx_exc_items (product_id uuid, color text, size text, qty integer, code text) ON COMMIT DROP;
    TRUNCATE pg_temp._sbx_exc_items;
    INSERT INTO pg_temp._sbx_exc_items
      SELECT (x.v->>'id')::uuid, lower(btrim(coalesce(x.v->>'color',''))), lower(btrim(coalesce(x.v->>'size',''))),
             sum(coalesce(x.v->>'qty',x.v->>'quantity')::integer), min(coalesce(x.v->>'code',''))
        FROM jsonb_array_elements(v_order.items) x(v)
       GROUP BY 1,2,3;
    -- product set
    IF EXISTS (SELECT 1 FROM
                 (SELECT DISTINCT product_id FROM pg_temp._sbx_exc_items) a
                 FULL JOIN (SELECT DISTINCT product_id FROM public.inventory_reservations WHERE reference=v_ref) b
                 USING (product_id)
                WHERE a.product_id IS NULL OR b.product_id IS NULL)
       OR EXISTS (SELECT 1 FROM pg_temp._sbx_exc_items i JOIN public.products p ON p.id=i.product_id
                   WHERE i.code<>'' AND i.code<>p.code) THEN
      RAISE EXCEPTION 'SBX_EXC_PRODUCT_MISMATCH';
    END IF;
    -- quantity per product
    IF EXISTS (SELECT 1 FROM
                 (SELECT product_id, sum(qty) q FROM pg_temp._sbx_exc_items GROUP BY 1) a
                 JOIN (SELECT product_id, sum(quantity) q FROM public.inventory_reservations WHERE reference=v_ref GROUP BY 1) b
                 USING (product_id) WHERE a.q<>b.q) THEN
      RAISE EXCEPTION 'SBX_EXC_QUANTITY_MISMATCH';
    END IF;
    -- colour/size per line
    IF EXISTS (SELECT 1 FROM pg_temp._sbx_exc_items a
                 FULL JOIN (SELECT product_id, lower(btrim(color)) color, lower(btrim(size)) size, quantity
                              FROM public.inventory_reservations WHERE reference=v_ref) b
                 ON a.product_id=b.product_id AND a.color=b.color AND a.size=b.size
                WHERE a.product_id IS NULL OR b.product_id IS NULL OR a.qty<>b.quantity) THEN
      RAISE EXCEPTION 'SBX_EXC_VARIANT_MISMATCH';
    END IF;

    -- 9. Current inventory under row locks (products ordered by id), net of other live holds.
    v_before := '{}'::jsonb;
    FOR v_prod IN SELECT p.id, p.quantity, coalesce(p.variants,'[]'::jsonb) variants
                    FROM public.products p WHERE p.id IN (SELECT product_id FROM pg_temp._sbx_exc_items)
                   ORDER BY p.id FOR UPDATE LOOP
      v_before := v_before || jsonb_build_object(v_prod.id::text, v_prod.quantity);
    END LOOP;
    IF EXISTS (
      SELECT 1 FROM pg_temp._sbx_exc_items i JOIN public.products p ON p.id=i.product_id
       WHERE CASE
         WHEN jsonb_typeof(coalesce(p.variants,'[]'::jsonb))='array' AND jsonb_array_length(coalesce(p.variants,'[]'::jsonb))>0
           THEN NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p.variants) x(v)
                             WHERE lower(btrim(coalesce(x.v->>'color','')))=i.color
                               AND lower(btrim(coalesce(x.v->>'size','')))=i.size)
         ELSE i.color<>'' OR i.size<>'' END) THEN
      RAISE EXCEPTION 'SBX_EXC_VARIANT_MISMATCH';
    END IF;
    IF EXISTS (
      SELECT 1 FROM pg_temp._sbx_exc_items i JOIN public.products p ON p.id=i.product_id
       WHERE (CASE
         WHEN jsonb_array_length(coalesce(p.variants,'[]'::jsonb))>0
           THEN (SELECT greatest(0,coalesce((x.v->>'stock')::integer,0)) FROM jsonb_array_elements(p.variants) x(v)
                  WHERE lower(btrim(coalesce(x.v->>'color','')))=i.color AND lower(btrim(coalesce(x.v->>'size','')))=i.size LIMIT 1)
              - coalesce((SELECT sum(r.quantity) FROM public.inventory_reservations r
                           WHERE r.product_id=i.product_id AND r.reference<>v_ref AND r.status='active' AND r.expires_at>now()
                             AND lower(btrim(r.color))=i.color AND lower(btrim(r.size))=i.size),0)
         ELSE coalesce(p.quantity,0)
              - coalesce((SELECT sum(r.quantity) FROM public.inventory_reservations r
                           WHERE r.product_id=i.product_id AND r.reference<>v_ref AND r.status='active' AND r.expires_at>now()),0)
       END) < (SELECT sum(i2.qty) FROM pg_temp._sbx_exc_items i2 WHERE i2.product_id=i.product_id
                 AND (jsonb_array_length(coalesce(p.variants,'[]'::jsonb))=0 OR (i2.color=i.color AND i2.size=i.size)))) THEN
      RAISE EXCEPTION 'SBX_EXC_INSUFFICIENT_STOCK';
    END IF;

    -- 10. Convert exactly the original reservation through the existing finalizer.
    SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'expires_at',expires_at) ORDER BY id),'[]'::jsonb)
      INTO v_originals FROM public.inventory_reservations WHERE reference=v_ref;
    UPDATE public.inventory_reservations SET status='active', expires_at=now()+interval '1 second'
     WHERE reference=v_ref AND (status='EXPIRED' OR (status='active' AND expires_at<=now()));
    GET DIAGNOSTICS v_m = ROW_COUNT;
    IF v_m<>v_n THEN RAISE EXCEPTION 'SBX_EXC_RESERVATION_RACE'; END IF;
    v_final := public.finalize_inventory_reservation(v_ref);
    IF coalesce((v_final->>'success')::boolean,false) IS DISTINCT FROM true
       OR coalesce((v_final->>'already_finalized')::boolean,false)
       OR coalesce((v_final->>'items_finalized')::integer,-1)<>v_n THEN
      RAISE EXCEPTION 'SBX_EXC_INVENTORY_FINALIZE_FAILED';
    END IF;
    UPDATE public.inventory_reservations r SET expires_at=(o->>'expires_at')::timestamptz
      FROM jsonb_array_elements(v_originals) o
     WHERE r.id=(o->>'id')::uuid AND r.status='CONVERTED';
    GET DIAGNOSTICS v_m = ROW_COUNT;
    IF v_m<>v_n THEN RAISE EXCEPTION 'SBX_EXC_INVENTORY_FINALIZE_FAILED'; END IF;
    -- No double discount: each product decreased exactly by its reserved quantity.
    SELECT jsonb_object_agg(p.id::text, p.quantity) INTO v_after
      FROM public.products p WHERE p.id IN (SELECT product_id FROM pg_temp._sbx_exc_items);
    IF EXISTS (SELECT 1 FROM (SELECT product_id, sum(qty) q FROM pg_temp._sbx_exc_items GROUP BY 1) i
                WHERE (v_before->>i.product_id::text)::integer-(v_after->>i.product_id::text)::integer<>i.q) THEN
      RAISE EXCEPTION 'SBX_EXC_INVENTORY_DELTA_MISMATCH';
    END IF;

    -- 11. Order, attempt, request, lock, ledger and inbox in the same transaction.
    UPDATE public.orders SET payment_status='APPROVED', transaction_id=v_tx,
           wompi_reconciliation_required=false, updated_at=now()
     WHERE id=v_order.id AND upper(payment_status)='PENDING';
    IF NOT FOUND THEN RAISE EXCEPTION 'SBX_EXC_ORDER_UPDATE_RACE'; END IF;
    UPDATE public.storefront_wompi_payment_attempts
       SET verified_at=coalesce(verified_at,v_checked_at), terminal_at=coalesce(terminal_at,now()), updated_at=now()
     WHERE attempt_reference=v_attempt.attempt_reference AND transaction_id=v_tx;
    UPDATE public.storefront_wompi_checkout_requests SET state='terminal', updated_at=now()
     WHERE request_id=v_request.request_id;
    UPDATE public.storefront_wompi_checkout_locks
       SET status='completed', transaction_id=v_tx, reconciliation_required=false,
           checkout_claimed_at=NULL, terminal_at=coalesce(terminal_at,now()), updated_at=now()
     WHERE reference=v_ref;
    v_details := jsonb_build_object('attempt_reference',v_attempt.attempt_reference,
      'checkout_request_id',v_request.request_id,'reservations_converted',v_n,
      'original_reservations',v_originals,'stock_before',v_before,'stock_after',v_after,
      'admin_user_id',p_admin_user_id);
    INSERT INTO public.sirevya_wompi_inventory_reconciliation AS l
      (transaction_id, reference, amount_in_cents, currency, verified_wompi_status,
       reconciliation_status, reason, details, resolved_at, last_seen_at)
    VALUES (v_tx, v_ref, v_amount, 'COP', 'APPROVED', 'RESOLVED',
            'SANDBOX_EXCEPTIONAL_APPROVED_RECOVERY', jsonb_build_object('sandbox_exceptional_recovery',v_details), now(), now())
    ON CONFLICT (transaction_id) DO UPDATE
       SET reconciliation_status='RESOLVED', resolved_at=now(), last_seen_at=now(),
           details=l.details || jsonb_build_object('sandbox_exceptional_recovery',v_details)
     WHERE l.reconciliation_status='NEEDS_REVIEW' AND l.reference=EXCLUDED.reference;
    IF NOT FOUND THEN RAISE EXCEPTION 'SBX_EXC_LEDGER_CONFLICT'; END IF;
    UPDATE public.storefront_wompi_webhook_inbox
       SET processing_state='processed', processed_at=now(), last_error_code=NULL, updated_at=now()
     WHERE transaction_id=v_tx AND upper(provider_status)='APPROVED' AND processing_state<>'processed';

    v_code := 'SBX_EXC_RECOVERED';
    v_state := 'RECOVERED';
    v_result := jsonb_build_object('success',true,'already_processed',false,'code',v_code,
      'reference',v_ref,'transaction_id',v_tx,'inventory_processed',true,
      'reservations_converted',v_n,'reconciliation_resolved',true);
  EXCEPTION WHEN others THEN
    -- Everything inside the block (reactivation, finalizer, updates) is rolled back here.
    IF v_state IS DISTINCT FROM 'ALREADY_PROCESSED' THEN
      v_code := CASE WHEN SQLERRM ~ '^SBX_EXC_[A-Z0-9_]{1,80}$' THEN SQLERRM ELSE 'SBX_EXC_ROLLED_BACK' END;
      v_state := 'REJECTED';
      v_details := jsonb_build_object('sqlstate',SQLSTATE);
      v_result := jsonb_build_object('success',false,'code',v_code,'reference',v_ref,'transaction_id',v_tx,
        'inventory_processed',false,'message','La recuperación se rechazó; no se modificó inventario ni pedido.');
    END IF;
  END;

  INSERT INTO public.sandbox_wompi_exceptional_recovery_audit
    (transaction_id, order_reference, outcome, code, admin_user_id, provider_evidence, details)
  VALUES (v_tx, v_ref, v_state, v_code, p_admin_user_id, v_evidence,
          CASE WHEN v_state='RECOVERED' THEN v_details ELSE coalesce(v_details,'{}'::jsonb) END);
  RETURN v_result;
END;
$function$;

ALTER FUNCTION public.recover_storefront_wompi_exceptional_approved_sandbox(text,text,jsonb,uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.recover_storefront_wompi_exceptional_approved_sandbox(text,text,jsonb,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.recover_storefront_wompi_exceptional_approved_sandbox(text,text,jsonb,uuid) TO service_role;

COMMIT;
