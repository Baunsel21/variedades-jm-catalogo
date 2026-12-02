-- Sandbox-only: metadata for administrator attestations of a missing Wompi test transaction.
-- Apply only from supabase-sandbox/xfrxvpzmderenmudegqt/supabase (project_id is pinned there).
-- Replaces the existing verify_storefront_wompi_no_transaction RPC; it does not add a duplicate RPC.
BEGIN;

DO $preflight$
BEGIN
  IF to_regclass('public.storefront_wompi_recovery_audit') IS NULL
     OR to_regclass('public.storefront_wompi_payment_attempts') IS NULL
     OR to_regclass('public.storefront_wompi_checkout_locks') IS NULL
     OR to_regclass('public.storefront_wompi_webhook_inbox') IS NULL
     OR to_regclass('public.orders') IS NULL
     OR (to_regprocedure('public.verify_storefront_wompi_no_transaction(text,uuid,boolean)') IS NULL
       AND to_regprocedure('public.verify_storefront_wompi_no_transaction(text,text,uuid,boolean,boolean,text)') IS NULL) THEN
    RAISE EXCEPTION 'Sandbox-only migration refused: expected existing Wompi recovery objects are missing';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.storefront_wompi_recovery_audit
    WHERE attestation_source IS NOT NULL
      AND attestation_source NOT IN ('WOMPI_TEST_MERCHANT_DASHBOARD','HOSTED_CHECKOUT_EXPIRED_BEFORE_CARD_SUBMISSION')
  ) THEN
    RAISE EXCEPTION 'Sandbox-only migration refused: audit contains an unrecognized Sandbox attestation source';
  END IF;
END
$preflight$;

ALTER TABLE public.storefront_wompi_recovery_audit
  ADD COLUMN IF NOT EXISTS project_id text,
  ADD COLUMN IF NOT EXISTS environment text,
  ADD COLUMN IF NOT EXISTS wompi_reference text,
  ADD COLUMN IF NOT EXISTS amount_in_cents bigint,
  ADD COLUMN IF NOT EXISTS currency text,
  ADD COLUMN IF NOT EXISTS verification_method text,
  ADD COLUMN IF NOT EXISTS attestation_type text,
  ADD COLUMN IF NOT EXISTS admin_result text,
  ADD COLUMN IF NOT EXISTS confirm_exact_search boolean,
  ADD COLUMN IF NOT EXISTS confirm_no_transaction boolean,
  ADD COLUMN IF NOT EXISTS support_reference text;

-- Backfill only existing administrator attestations. Preserve automatic historical expiry events
-- without falsely labeling them as manual checks of Wompi's merchant dashboard.
UPDATE public.storefront_wompi_recovery_audit AS audit
SET project_id = 'xfrxvpzmderenmudegqt',
    environment = 'test',
    verification_method = 'WOMPI_TEST_MERCHANT_DASHBOARD',
    attestation_type = 'ADMIN_MANUAL_DASHBOARD_ATTESTATION',
    admin_result = CASE audit.action
      WHEN 'NO_TRANSACTION_VERIFIED' THEN 'ADMIN_CONFIRMED_NO_TRANSACTION'
      WHEN 'NO_ATTEMPT_ISSUED_VERIFIED' THEN 'ADMIN_CONFIRMED_NO_ATTEMPT'
    END
WHERE audit.attestation_source = 'WOMPI_TEST_MERCHANT_DASHBOARD'
  AND audit.action IN ('NO_TRANSACTION_VERIFIED','NO_ATTEMPT_ISSUED_VERIFIED')
  AND (audit.project_id IS NULL OR audit.environment IS NULL OR audit.verification_method IS NULL
    OR audit.attestation_type IS NULL OR audit.admin_result IS NULL);

UPDATE public.storefront_wompi_recovery_audit AS audit
SET wompi_reference = attempt.wompi_reference,
    amount_in_cents = attempt.amount_in_cents,
    currency = attempt.currency
FROM public.storefront_wompi_payment_attempts AS attempt
WHERE audit.action = 'NO_TRANSACTION_VERIFIED'
  AND audit.attempt_reference = attempt.attempt_reference
  AND (audit.wompi_reference IS NULL OR audit.amount_in_cents IS NULL OR audit.currency IS NULL);

ALTER TABLE public.storefront_wompi_recovery_audit
  DROP CONSTRAINT IF EXISTS storefront_wompi_recovery_audit_attestation_source_check;
ALTER TABLE public.storefront_wompi_recovery_audit
  DROP CONSTRAINT IF EXISTS storefront_wompi_recovery_audit_project_id_check,
  DROP CONSTRAINT IF EXISTS storefront_wompi_recovery_audit_environment_check,
  DROP CONSTRAINT IF EXISTS storefront_wompi_recovery_audit_currency_check,
  DROP CONSTRAINT IF EXISTS storefront_wompi_recovery_audit_amount_check,
  DROP CONSTRAINT IF EXISTS storefront_wompi_recovery_audit_method_check,
  DROP CONSTRAINT IF EXISTS storefront_wompi_recovery_audit_type_check,
  DROP CONSTRAINT IF EXISTS storefront_wompi_recovery_audit_result_check,
  DROP CONSTRAINT IF EXISTS storefront_wompi_recovery_audit_wompi_reference_check,
  DROP CONSTRAINT IF EXISTS storefront_wompi_recovery_audit_confirmations_check,
  DROP CONSTRAINT IF EXISTS storefront_wompi_recovery_audit_support_reference_check;
ALTER TABLE public.storefront_wompi_recovery_audit
  ADD CONSTRAINT storefront_wompi_recovery_audit_attestation_source_check
    CHECK (attestation_source IN ('WOMPI_TEST_MERCHANT_DASHBOARD','HOSTED_CHECKOUT_EXPIRED_BEFORE_CARD_SUBMISSION')),
  ADD CONSTRAINT storefront_wompi_recovery_audit_project_id_check
    CHECK (project_id IS NULL OR project_id = 'xfrxvpzmderenmudegqt'),
  ADD CONSTRAINT storefront_wompi_recovery_audit_environment_check
    CHECK (environment IS NULL OR environment = 'test'),
  ADD CONSTRAINT storefront_wompi_recovery_audit_currency_check
    CHECK (currency IS NULL OR currency = 'COP'),
  ADD CONSTRAINT storefront_wompi_recovery_audit_amount_check
    CHECK (amount_in_cents IS NULL OR amount_in_cents > 0),
  ADD CONSTRAINT storefront_wompi_recovery_audit_method_check
    CHECK (verification_method IS NULL OR verification_method = 'WOMPI_TEST_MERCHANT_DASHBOARD'),
  ADD CONSTRAINT storefront_wompi_recovery_audit_type_check
    CHECK (attestation_type IS NULL OR attestation_type = 'ADMIN_MANUAL_DASHBOARD_ATTESTATION'),
  ADD CONSTRAINT storefront_wompi_recovery_audit_result_check
    CHECK (admin_result IS NULL OR admin_result IN ('ADMIN_CONFIRMED_NO_TRANSACTION','ADMIN_CONFIRMED_NO_ATTEMPT')),
  ADD CONSTRAINT storefront_wompi_recovery_audit_wompi_reference_check
    CHECK (wompi_reference IS NULL OR wompi_reference ~ '^[A-Za-z0-9_-]{1,120}$'),
  ADD CONSTRAINT storefront_wompi_recovery_audit_confirmations_check
    CHECK ((confirm_exact_search IS NULL OR confirm_exact_search IS TRUE)
       AND (confirm_no_transaction IS NULL OR confirm_no_transaction IS TRUE)),
  ADD CONSTRAINT storefront_wompi_recovery_audit_support_reference_check
    CHECK (support_reference IS NULL OR support_reference ~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$');

COMMENT ON TABLE public.storefront_wompi_recovery_audit IS
  'Sandbox Wompi recovery audit, including historical checkout-expiry events. Manual administrator attestations are not provider API responses.';
COMMENT ON COLUMN public.storefront_wompi_recovery_audit.admin_result IS
  'Administrator attestation, not a response from the Wompi API.';
COMMENT ON COLUMN public.storefront_wompi_recovery_audit.verification_method IS
  'Fixed Sandbox merchant-dashboard method; does not represent provider API evidence.';

REVOKE ALL ON TABLE public.storefront_wompi_recovery_audit FROM PUBLIC, anon, authenticated, service_role;
ALTER TABLE public.storefront_wompi_recovery_audit ENABLE ROW LEVEL SECURITY;

-- Replace the existing RPC signature, not add a parallel/overloaded verification function.
DROP FUNCTION IF EXISTS public.verify_storefront_wompi_no_transaction(text,uuid,boolean);
CREATE OR REPLACE FUNCTION public.verify_storefront_wompi_no_transaction(
  p_order_reference text,
  p_attempt_reference text,
  p_admin_user_id uuid,
  p_confirm_exact_search boolean,
  p_confirm_no_transaction boolean,
  p_support_reference text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
DECLARE
  v_attempt public.storefront_wompi_payment_attempts%ROWTYPE;
  v_lock public.storefront_wompi_checkout_locks%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_request public.storefront_wompi_checkout_requests%ROWTYPE;
  v_latest integer;
  v_safe_after timestamptz;
  v_order_count integer;
  v_has_order boolean := false;
  v_has_lock boolean := false;
  v_has_attempt boolean := false;
  v_audit public.storefront_wompi_recovery_audit%ROWTYPE;
BEGIN
  IF coalesce(p_order_reference,'') !~ '^(SBX-[A-Z0-9]{32}|JMRES-[A-Z0-9-]{20,120})$'
     OR coalesce(p_attempt_reference,'') !~ '^SW-[A-F0-9]{32}$'
     OR p_admin_user_id IS NULL
     OR p_confirm_exact_search IS DISTINCT FROM true
     OR p_confirm_no_transaction IS DISTINCT FROM true
     OR (p_support_reference IS NOT NULL AND p_support_reference !~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$') THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_ATTESTATION_REQUIRED');
  END IF;

  -- Serialize against checkout and webhook transitions for this existing order.
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-reference:'||p_order_reference));
  SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts AS a
   WHERE a.attempt_reference=p_attempt_reference AND a.order_reference=p_order_reference;
  v_has_attempt := FOUND;
  IF NOT v_has_attempt THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ATTEMPT_ORDER_MISMATCH');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-phone:'||v_attempt.customer_phone_hash));
  SELECT count(*) INTO v_order_count FROM public.orders AS o WHERE o.reference=p_order_reference;
  IF v_order_count IS DISTINCT FROM 1 THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ORDER_NOT_UNIQUE');
  END IF;
  SELECT o.* INTO v_order FROM public.orders AS o WHERE o.reference=p_order_reference FOR UPDATE;
  v_has_order := FOUND;
  SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks AS l WHERE l.reference=p_order_reference FOR UPDATE;
  v_has_lock := FOUND;
  SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts AS a
   WHERE a.attempt_reference=p_attempt_reference AND a.order_reference=p_order_reference FOR UPDATE;
  v_has_attempt := FOUND;

  IF NOT v_has_order OR NOT v_has_lock OR NOT v_has_attempt
     OR v_attempt.environment IS DISTINCT FROM 'test'
     OR v_attempt.currency IS DISTINCT FROM 'COP'
     OR v_attempt.status IS DISTINCT FROM 'INITIATED'
     OR v_attempt.transaction_id IS NOT NULL
     OR coalesce(v_attempt.wompi_reference,'') !~ '^[A-Za-z0-9_-]{1,120}$'
     OR v_attempt.amount_in_cents IS DISTINCT FROM round(v_order.total::numeric*100)::bigint
     OR lower(coalesce(v_order.payment_method,'')) <> 'wompi'
     OR upper(coalesce(v_order.payment_status,'')) <> 'PENDING'
     OR v_order.transaction_id IS NOT NULL
     OR coalesce(v_order.wompi_reconciliation_required,false)
     OR coalesce(v_order.coupon_reconciliation_required,false)
     OR v_lock.customer_phone_hash IS DISTINCT FROM v_attempt.customer_phone_hash
     OR v_lock.transaction_id IS NOT NULL
     OR coalesce(v_lock.reconciliation_required,true)
     OR v_lock.status NOT IN ('active','expired','terminal_grace','released') THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RECOVERY_STATE_CONFLICT');
  END IF;

  SELECT max(a.attempt_number) INTO v_latest
    FROM public.storefront_wompi_payment_attempts AS a WHERE a.order_reference=p_order_reference;
  IF v_latest IS DISTINCT FROM v_attempt.attempt_number THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ATTEMPT_NOT_CURRENT');
  END IF;

  IF v_attempt.checkout_request_id IS NOT NULL THEN
    SELECT r.* INTO v_request FROM public.storefront_wompi_checkout_requests AS r
     WHERE r.request_id=v_attempt.checkout_request_id FOR UPDATE;
    IF NOT FOUND OR v_request.reference IS DISTINCT FROM p_order_reference
       OR v_request.attempt_reference IS DISTINCT FROM p_attempt_reference
       OR v_request.state NOT IN ('attempt_issued','published','manual_recovery_required','no_transaction_verified') THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_STATE_CONFLICT');
    END IF;
  END IF;

  -- Any inbox event linked by internal attempt, provider reference, order or request blocks
  -- a claim that the operation is missing, irrespective of its environment or processing state.
  IF EXISTS (
    SELECT 1 FROM public.storefront_wompi_webhook_inbox AS webhook
    WHERE webhook.attempt_reference=p_attempt_reference
        OR webhook.wompi_reference=v_attempt.wompi_reference
        OR webhook.order_reference=p_order_reference
        OR (v_attempt.checkout_request_id IS NOT NULL AND webhook.checkout_request_id=v_attempt.checkout_request_id)
  ) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_WEBHOOK_ALREADY_LINKED');
  END IF;

  SELECT audit.* INTO v_audit FROM public.storefront_wompi_recovery_audit AS audit
   WHERE audit.attempt_reference=p_attempt_reference AND audit.action='NO_TRANSACTION_VERIFIED';
  IF FOUND AND v_attempt.manual_disposition='NO_TRANSACTION_VERIFIED'
     AND v_attempt.manual_verified_at IS NOT NULL THEN
    RETURN jsonb_build_object('success',true,'idempotent',true,'state','no_transaction_verified',
      'project_id',coalesce(v_audit.project_id,'xfrxvpzmderenmudegqt'),'environment',coalesce(v_audit.environment,'test'),
      'verification_method',coalesce(v_audit.verification_method,'WOMPI_TEST_MERCHANT_DASHBOARD'),
      'attestation_type',coalesce(v_audit.attestation_type,'ADMIN_MANUAL_DASHBOARD_ATTESTATION'),
      'admin_result',coalesce(v_audit.admin_result,'ADMIN_CONFIRMED_NO_TRANSACTION'),
      'wompi_reference',coalesce(v_audit.wompi_reference,v_attempt.wompi_reference),
      'amount_in_cents',v_attempt.amount_in_cents,'currency',v_attempt.currency,
      'attested_at',v_audit.attested_at,'retry_after',v_attempt.manual_verified_at+interval '15 minutes',
      'order_preserved',true,'reservation_released',false);
  END IF;
  IF FOUND OR v_attempt.manual_disposition IS NOT NULL THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RECOVERY_STATE_CONFLICT');
  END IF;

  IF v_attempt.created_at+interval '25 minutes'>now() THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RECOVERY_WAIT',
      'retry_after',v_attempt.created_at+interval '25 minutes');
  END IF;
  IF v_attempt.checkout_request_id IS NOT NULL THEN
    v_safe_after:=greatest(v_attempt.created_at+interval '25 minutes',
      coalesce(v_request.expires_at+interval '15 minutes',v_attempt.created_at+interval '25 minutes'));
    IF v_safe_after>now() THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RECOVERY_WAIT','retry_after',v_safe_after);
    END IF;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.storefront_wompi_checkout_locks AS other_lock
    WHERE other_lock.customer_phone_hash=v_attempt.customer_phone_hash
      AND other_lock.reference<>p_order_reference
      AND (other_lock.status='pending' OR
        (other_lock.status IN ('active','terminal_grace') AND other_lock.expires_at>now()))
  ) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ACTIVE_OTHER_CART');
  END IF;

  UPDATE public.storefront_wompi_payment_attempts
     SET manual_disposition='NO_TRANSACTION_VERIFIED',manual_verified_at=now(),updated_at=now()
   WHERE attempt_reference=p_attempt_reference AND order_reference=p_order_reference
     AND status='INITIATED' AND environment='test' AND transaction_id IS NULL AND manual_disposition IS NULL;
  IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'code','WOMPI_MANUAL_RECOVERY_STATE_CONFLICT'); END IF;
  UPDATE public.storefront_wompi_checkout_locks
     SET status='terminal_grace',expires_at=now(),terminal_at=now(),checkout_claimed_at=NULL,updated_at=now()
   WHERE reference=p_order_reference AND transaction_id IS NULL AND reconciliation_required=false;
  IF NOT FOUND THEN RAISE EXCEPTION 'WOMPI_LOCK_NOT_ACTIVE'; END IF;
  IF v_attempt.checkout_request_id IS NOT NULL THEN
    UPDATE public.storefront_wompi_checkout_requests
     SET state='no_transaction_verified',manual_verified_at=now(),updated_at=now()
     WHERE request_id=v_attempt.checkout_request_id AND reference=p_order_reference;
    IF NOT FOUND THEN RAISE EXCEPTION 'WOMPI_REQUEST_STATE_CONFLICT'; END IF;
  END IF;

  INSERT INTO public.storefront_wompi_recovery_audit(
    request_id,order_reference,attempt_reference,admin_user_id,action,attestation_source,
    project_id,environment,wompi_reference,amount_in_cents,currency,verification_method,attestation_type,admin_result,
    confirm_exact_search,confirm_no_transaction,support_reference
  ) VALUES (
    v_attempt.checkout_request_id,p_order_reference,p_attempt_reference,p_admin_user_id,
    'NO_TRANSACTION_VERIFIED','WOMPI_TEST_MERCHANT_DASHBOARD',
    'xfrxvpzmderenmudegqt','test',v_attempt.wompi_reference,v_attempt.amount_in_cents,v_attempt.currency,
    'WOMPI_TEST_MERCHANT_DASHBOARD','ADMIN_MANUAL_DASHBOARD_ATTESTATION','ADMIN_CONFIRMED_NO_TRANSACTION',true,true,p_support_reference
  ) ON CONFLICT (attempt_reference,action) WHERE attempt_reference IS NOT NULL DO NOTHING
  RETURNING * INTO v_audit;
  IF NOT FOUND THEN
    SELECT audit.* INTO v_audit FROM public.storefront_wompi_recovery_audit AS audit
     WHERE audit.attempt_reference=p_attempt_reference AND audit.action='NO_TRANSACTION_VERIFIED';
  END IF;

  RETURN jsonb_build_object('success',true,'idempotent',false,'state','no_transaction_verified',
    'project_id','xfrxvpzmderenmudegqt','environment','test',
    'verification_method','WOMPI_TEST_MERCHANT_DASHBOARD','attestation_type','ADMIN_MANUAL_DASHBOARD_ATTESTATION',
    'admin_result','ADMIN_CONFIRMED_NO_TRANSACTION',
    'wompi_reference',v_attempt.wompi_reference,'amount_in_cents',v_attempt.amount_in_cents,
    'currency',v_attempt.currency,'attested_at',v_audit.attested_at,
    'retry_after',now()+interval '15 minutes','order_preserved',true,'reservation_released',false);
END;
$function$;
REVOKE ALL ON FUNCTION public.verify_storefront_wompi_no_transaction(text,text,uuid,boolean,boolean,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.verify_storefront_wompi_no_transaction(text,text,uuid,boolean,boolean,text) TO service_role;

COMMIT;
