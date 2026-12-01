\set ON_ERROR_STOP on
BEGIN TRANSACTION ISOLATION LEVEL READ COMMITTED READ ONLY;
SET LOCAL ROLE service_role;
DO $sandbox_pr136_extra$
DECLARE v jsonb; v_phone_hash text;
BEGIN
  IF current_user IS DISTINCT FROM 'service_role' OR current_setting('transaction_read_only') IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'Sandbox assertions must execute read-only as service_role';
  END IF;

  v_phone_hash:=encode(extensions.digest(regexp_replace('0000009027','[^0-9]','','g'),'sha256'),'hex');
  v:=public.read_storefront_wompi_return_state(
    '92000000-0000-4000-8000-000000000027','SBX-00000000000000000000000000000027',
    'SW-92000000000040008000000000000027',v_phone_hash);
  IF v->>'success' IS DISTINCT FROM 'true'
     OR v->'attempt'->>'status' IS DISTINCT FROM 'EXPIRED_BEFORE_SUBMISSION'
     OR v->'attempt'->>'transactionId' IS NOT NULL
     OR v->>'safeToRetry' IS DISTINCT FROM 'false'
     OR v->>'safeToRenew' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'EXPIRED_BEFORE_SUBMISSION must remain a no-transaction, non-retryable Sandbox state: %',v;
  END IF;

  v:=public.list_wompi_checkout_guard_orders_for_phone('0000000005');
  IF v->>'success' IS DISTINCT FROM 'true' OR jsonb_array_length(v->'orders')<>1
     OR v->'orders'->0->>'payment_status' IS DISTINCT FROM 'APPROVED' THEN
    RAISE EXCEPTION 'APPROVED order not surfaced by Sandbox guard: %',v;
  END IF;

  v:=public.list_wompi_checkout_guard_orders_for_phone('0000000006');
  IF v->>'success' IS DISTINCT FROM 'true' OR jsonb_array_length(v->'orders')<>1
     OR v->'orders'->0->>'payment_status' IS DISTINCT FROM 'PENDING'
     OR v->'orders'->0->>'wompi_reconciliation_required' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'APPROVED_LATE attempt on locally pending order not guarded for reconciliation: %',v;
  END IF;

  v:=public.list_wompi_checkout_guard_orders_for_phone('0000000028');
  IF v->>'success' IS DISTINCT FROM 'true' OR jsonb_array_length(v->'orders')<>1
     OR v->'orders'->0->>'payment_status' IS DISTINCT FROM 'PENDING'
     OR v->'orders'->0->>'wompi_reconciliation_required' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'provider APPROVED with local PENDING mismatch was not guarded: %',v;
  END IF;

  v:=public.list_wompi_checkout_guard_orders_for_phone('0000000029');
  IF v->>'success' IS DISTINCT FROM 'true' OR jsonb_array_length(v->'orders')<>1
     OR v->'orders'->0->>'payment_status' IS DISTINCT FROM 'APPROVED_LATE'
     OR v->'orders'->0->>'wompi_reconciliation_required' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'APPROVED_LATE order not surfaced as reconciliation-required: %',v;
  END IF;

  v:=public.list_wompi_checkout_guard_orders_for_phone('0000000004');
  IF v->>'success' IS DISTINCT FROM 'true' OR jsonb_array_length(v->'orders')<>0 THEN
    RAISE EXCEPTION 'approved guard must not change the separate pending-orders contract: %',v;
  END IF;
  v:=public.list_wompi_checkout_guard_orders_for_phone('invalid');
  IF v->>'success' IS DISTINCT FROM 'false' OR v->>'code' IS DISTINCT FROM 'WOMPI_PHONE_INVALID' THEN
    RAISE EXCEPTION 'invalid phone was not rejected by the approved guard: %',v;
  END IF;
END;
$sandbox_pr136_extra$;
COMMIT;
SELECT 'PASS: Sandbox APPROVED/APPROVED_LATE/reconciliation guard and EXPIRED_BEFORE_SUBMISSION behavior; read-only as service_role.' AS result;
