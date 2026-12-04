-- Sandbox-only reconciliation throttling; do not copy into the Production migration workdir.
ALTER TABLE public.storefront_wompi_payment_attempts
  ADD COLUMN IF NOT EXISTS last_reconciliation_check_at timestamptz;

CREATE INDEX IF NOT EXISTS storefront_wompi_attempts_reconciliation_due_test_idx
  ON public.storefront_wompi_payment_attempts
     (last_reconciliation_check_at ASC NULLS FIRST, created_at ASC, attempt_number ASC)
  WHERE status IN ('INITIATED','PENDING')
    AND transaction_id IS NOT NULL
    AND environment='test'
    AND currency='COP'
    AND is_legacy=false
    AND manual_disposition IS NULL;

CREATE OR REPLACE FUNCTION public.claim_storefront_wompi_reconciliation_poll(
  p_attempt_reference text,
  p_order_reference text,
  p_wompi_reference text,
  p_transaction_id text,
  p_amount_in_cents bigint,
  p_currency text,
  p_environment text
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
DECLARE
  v_attempt public.storefront_wompi_payment_attempts%ROWTYPE;
  v_now timestamptz;
  v_retry_after timestamptz;
BEGIN
  IF coalesce(current_setting('request.jwt.claim.role',true),'') NOT IN ('','service_role') THEN
    RAISE EXCEPTION USING errcode='42501', message='SERVICE_ROLE_REQUIRED';
  END IF;
  IF coalesce(p_attempt_reference,'') !~ '^SW-[A-F0-9]{32}$'
     OR coalesce(p_order_reference,'') !~ '^[A-Za-z0-9_-]{1,120}$'
     OR coalesce(p_wompi_reference,'') !~ '^[A-Za-z0-9_-]{1,120}$'
     OR nullif(btrim(coalesce(p_transaction_id,'')),'') IS NULL
     OR p_amount_in_cents IS NULL OR p_amount_in_cents<=0
     OR upper(btrim(coalesce(p_currency,'')))<>'COP'
     OR lower(btrim(coalesce(p_environment,'')))<>'test' THEN
    RETURN jsonb_build_object('success',false,'claimed',false,'code','WOMPI_RECONCILIATION_CLAIM_INPUT_INVALID');
  END IF;

  SELECT a.* INTO v_attempt
    FROM public.storefront_wompi_payment_attempts AS a
   WHERE a.attempt_reference=p_attempt_reference
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success',false,'claimed',false,'code','WOMPI_ATTEMPT_NOT_FOUND');
  END IF;
  IF v_attempt.order_reference IS DISTINCT FROM p_order_reference
     OR v_attempt.wompi_reference IS DISTINCT FROM p_wompi_reference
     OR v_attempt.transaction_id IS DISTINCT FROM btrim(p_transaction_id)
     OR v_attempt.amount_in_cents IS DISTINCT FROM p_amount_in_cents
     OR upper(btrim(coalesce(v_attempt.currency,'')))<>'COP'
     OR lower(btrim(coalesce(v_attempt.environment,'')))<>'test'
     OR v_attempt.status NOT IN ('INITIATED','PENDING')
     OR v_attempt.is_legacy IS DISTINCT FROM false
     OR v_attempt.manual_disposition IS NOT NULL THEN
    RETURN jsonb_build_object('success',false,'claimed',false,'code','WOMPI_RECONCILIATION_CLAIM_IDENTITY_CONFLICT');
  END IF;

  v_now:=clock_timestamp();
  IF v_attempt.last_reconciliation_check_at IS NOT NULL THEN
    v_retry_after:=v_attempt.last_reconciliation_check_at+interval '2 minutes';
    IF v_retry_after>v_now THEN
      RETURN jsonb_build_object('success',true,'claimed',false,
        'code','WOMPI_RECONCILIATION_INTERVAL_NOT_ELAPSED','retry_after',v_retry_after);
    END IF;
  END IF;

  UPDATE public.storefront_wompi_payment_attempts
     SET last_reconciliation_check_at=v_now
   WHERE attempt_reference=v_attempt.attempt_reference;
  RETURN jsonb_build_object('success',true,'claimed',true,'last_check_at',v_now,
    'retry_after',v_now+interval '2 minutes');
END;
$function$;

CREATE OR REPLACE FUNCTION public.record_storefront_wompi_pending_verification(
  p_attempt_reference text,
  p_order_reference text,
  p_transaction_id text,
  p_provider_reference text,
  p_amount_in_cents bigint,
  p_currency text,
  p_environment text,
  p_provider_status text,
  p_verification_source text
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
DECLARE
  v_attempt public.storefront_wompi_payment_attempts%ROWTYPE;
  v_now timestamptz;
  v_verified_at timestamptz;
BEGIN
  IF coalesce(current_setting('request.jwt.claim.role',true),'') NOT IN ('','service_role') THEN
    RAISE EXCEPTION USING errcode='42501', message='SERVICE_ROLE_REQUIRED';
  END IF;
  IF coalesce(p_attempt_reference,'') !~ '^SW-[A-F0-9]{32}$'
     OR coalesce(p_order_reference,'') !~ '^[A-Za-z0-9_-]{1,120}$'
     OR nullif(btrim(coalesce(p_transaction_id,'')),'') IS NULL
     OR coalesce(p_provider_reference,'') !~ '^[A-Za-z0-9_-]{1,120}$'
     OR p_amount_in_cents IS NULL OR p_amount_in_cents<=0
     OR upper(btrim(coalesce(p_currency,'')))<>'COP'
     OR lower(btrim(coalesce(p_environment,'')))<>'test'
     OR upper(btrim(coalesce(p_provider_status,'')))<>'PENDING'
     OR upper(btrim(coalesce(p_verification_source,'')))<>'WOMPI_API' THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_PENDING_VERIFICATION_INPUT_INVALID');
  END IF;

  SELECT a.* INTO v_attempt
    FROM public.storefront_wompi_payment_attempts AS a
   WHERE a.attempt_reference=p_attempt_reference
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ATTEMPT_NOT_FOUND');
  END IF;
  IF v_attempt.order_reference IS DISTINCT FROM p_order_reference
     OR v_attempt.wompi_reference IS DISTINCT FROM p_provider_reference
     OR v_attempt.transaction_id IS DISTINCT FROM btrim(p_transaction_id)
     OR v_attempt.amount_in_cents IS DISTINCT FROM p_amount_in_cents
     OR upper(btrim(coalesce(v_attempt.currency,'')))<>'COP'
     OR lower(btrim(coalesce(v_attempt.environment,'')))<>'test'
     OR v_attempt.status NOT IN ('INITIATED','PENDING')
     OR v_attempt.is_legacy IS DISTINCT FROM false
     OR v_attempt.manual_disposition IS NOT NULL THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_PENDING_VERIFICATION_IDENTITY_CONFLICT');
  END IF;

  v_now:=clock_timestamp();
  UPDATE public.storefront_wompi_payment_attempts
     SET verified_at=v_now,
         last_reconciliation_check_at=v_now,
         updated_at=v_now
   WHERE attempt_reference=v_attempt.attempt_reference
     AND transaction_id=btrim(p_transaction_id)
     AND status IN ('INITIATED','PENDING');
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_PENDING_VERIFICATION_IDENTITY_CONFLICT');
  END IF;
  SELECT a.verified_at INTO v_verified_at
    FROM public.storefront_wompi_payment_attempts AS a
   WHERE a.attempt_reference=v_attempt.attempt_reference;

  RETURN jsonb_build_object('success',true,'state','PENDING','verified_at',v_verified_at,
    'attempt_reference',v_attempt.attempt_reference,'order_reference',v_attempt.order_reference,
    'transaction_id',btrim(p_transaction_id),'reservation_released',false,
    'order_updated',false,'inventory_changed',false);
END;
$function$;

REVOKE ALL ON FUNCTION public.claim_storefront_wompi_reconciliation_poll(text,text,text,text,bigint,text,text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_storefront_wompi_reconciliation_poll(text,text,text,text,bigint,text,text)
  TO service_role;
REVOKE ALL ON FUNCTION public.record_storefront_wompi_pending_verification(text,text,text,text,bigint,text,text,text,text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_storefront_wompi_pending_verification(text,text,text,text,bigint,text,text,text,text)
  TO service_role;
