CREATE OR REPLACE FUNCTION public.resolve_storefront_wompi_expired_checkout(
  p_attempt_reference text,
  p_provider_status text,
  p_transaction_id text DEFAULT NULL,
  p_provider_checked_at timestamptz DEFAULT NULL,
  p_verification_source text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_attempt public.storefront_wompi_payment_attempts%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_lock public.storefront_wompi_checkout_locks%ROWTYPE;
  v_reservation_rows integer := 0;
  v_status text := upper(btrim(coalesce(p_provider_status, '')));
  v_tx text := nullif(btrim(coalesce(p_transaction_id, '')), '');
  v_source text := upper(btrim(coalesce(p_verification_source, '')));
  v_checked_at timestamptz := coalesce(p_provider_checked_at, now());
BEGIN
  IF coalesce(current_setting('request.jwt.claim.role', true), '') NOT IN ('', 'service_role') THEN
    RAISE EXCEPTION USING errcode='42501', message='SERVICE_ROLE_REQUIRED';
  END IF;
  IF coalesce(p_attempt_reference, '') !~ '^SW-[A-F0-9]{32}$'
     OR v_status NOT IN ('NO_TRANSACTION_VERIFIED','PENDING','DECLINED','VOIDED','ERROR','APPROVED')
     OR v_source NOT IN ('WOMPI_API','WOMPI_WEBHOOK','MANUAL_NO_TRANSACTION_AUDIT')
     OR v_checked_at > now() + interval '2 minutes' THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_EXPIRY_INPUT_INVALID');
  END IF;
  SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
   WHERE a.attempt_reference=p_attempt_reference FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'code','WOMPI_ATTEMPT_NOT_FOUND'); END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-reference:'||v_attempt.order_reference));
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-phone:'||v_attempt.customer_phone_hash));
  SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=v_attempt.order_reference FOR UPDATE;
  SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l WHERE l.reference=v_attempt.order_reference FOR UPDATE;
  IF NOT FOUND OR lower(coalesce(v_order.payment_method,''))<>'wompi'
     OR v_attempt.environment<>'test' OR v_attempt.currency<>'COP'
     OR v_attempt.amount_in_cents<>round(v_order.total::numeric*100)::bigint
     OR v_lock.reference IS NULL OR v_lock.customer_phone_hash<>v_attempt.customer_phone_hash THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_EXPIRY_IDENTITY_CONFLICT');
  END IF;
  IF v_lock.expires_at > now() THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_CHECKOUT_NOT_EXPIRED','expires_at',v_lock.expires_at);
  END IF;
  IF v_status='NO_TRANSACTION_VERIFIED' THEN
    IF v_tx IS NOT NULL OR v_source<>'MANUAL_NO_TRANSACTION_AUDIT'
       OR v_attempt.transaction_id IS NOT NULL
       OR v_attempt.manual_disposition<>'NO_TRANSACTION_VERIFIED'
       OR NOT EXISTS (SELECT 1 FROM public.storefront_wompi_recovery_audit ra
        WHERE ra.attempt_reference=v_attempt.attempt_reference
          AND ra.order_reference=v_attempt.order_reference
          AND ra.action='NO_TRANSACTION_VERIFIED') THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_NO_TRANSACTION_PROOF_REQUIRED');
    END IF;
    UPDATE public.inventory_reservations SET status='RELEASED'
     WHERE reference=v_attempt.order_reference AND lower(coalesce(status,''))='active';
    GET DIAGNOSTICS v_reservation_rows=ROW_COUNT;
    UPDATE public.storefront_wompi_checkout_locks
       SET status='released', expires_at=now(), checkout_claimed_at=NULL, updated_at=now()
     WHERE reference=v_attempt.order_reference AND transaction_id IS NULL
       AND reconciliation_required=false AND status IN ('active','expired','terminal_grace');
    RETURN jsonb_build_object('success',true,'idempotent',v_reservation_rows=0,
      'state','NO_TRANSACTION_VERIFIED','reservation_released',v_reservation_rows=1,
      'attempt_reference',v_attempt.attempt_reference,'order_reference',v_attempt.order_reference);
  END IF;
  IF v_status='PENDING' THEN
    RETURN jsonb_build_object('success',true,'idempotent',true,'state','PENDING',
      'reservation_released',false,'reason','PAYMENT_REMAINS_AMBIGUOUS');
  END IF;
  IF v_status IN ('DECLINED','VOIDED','ERROR') THEN
    IF v_tx IS NULL OR v_source NOT IN ('WOMPI_API','WOMPI_WEBHOOK') THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_TERMINAL_PROVIDER_PROOF_REQUIRED');
    END IF;
    IF v_attempt.transaction_id IS NOT NULL AND v_attempt.transaction_id<>v_tx THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_ATTEMPT_TRANSACTION_CONFLICT');
    END IF;
    IF v_attempt.status=v_status AND v_attempt.transaction_id=v_tx THEN
      RETURN jsonb_build_object('success',true,'idempotent',true,'state',v_status,'reservation_released',false);
    END IF;
    UPDATE public.storefront_wompi_payment_attempts
       SET status=v_status, transaction_id=v_tx, verified_at=v_checked_at,
           terminal_at=coalesce(terminal_at,now()), updated_at=now()
     WHERE attempt_reference=v_attempt.attempt_reference
       AND (transaction_id IS NULL OR transaction_id=v_tx)
       AND status IN ('INITIATED','PENDING','ERROR','DECLINED','VOIDED');
    UPDATE public.orders SET payment_status=v_status, transaction_id=v_tx, updated_at=now()
     WHERE reference=v_attempt.order_reference AND (transaction_id IS NULL OR transaction_id=v_tx)
       AND upper(payment_status) IN ('PENDING','ERROR','DECLINED','VOIDED');
    UPDATE public.storefront_wompi_checkout_locks
       SET status='terminal_grace', transaction_id=v_tx,
           terminal_at=coalesce(terminal_at,now()), expires_at=now()+interval '15 minutes', updated_at=now()
     WHERE reference=v_attempt.order_reference AND (transaction_id IS NULL OR transaction_id=v_tx)
       AND reconciliation_required=false;
    UPDATE public.inventory_reservations SET status='RELEASED'
     WHERE reference=v_attempt.order_reference AND lower(coalesce(status,''))='active';
    GET DIAGNOSTICS v_reservation_rows=ROW_COUNT;
    INSERT INTO public.storefront_wompi_manual_recovery_events(
      attempt_reference, order_reference, transaction_id, provider_status,
      amount_in_cents, currency, environment
    ) VALUES (v_attempt.attempt_reference, v_attempt.order_reference, v_tx, v_status,
      v_attempt.amount_in_cents, v_attempt.currency, v_attempt.environment)
    ON CONFLICT (attempt_reference,transaction_id) DO NOTHING;
    RETURN jsonb_build_object('success',true,'idempotent',false,'state',v_status,
      'reservation_released',v_reservation_rows=1,'attempt_reference',v_attempt.attempt_reference,
      'order_reference',v_attempt.order_reference,'transaction_id',v_tx);
  END IF;
  IF v_status='APPROVED' THEN
    IF v_tx IS NULL OR v_source NOT IN ('WOMPI_API','WOMPI_WEBHOOK') THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_APPROVAL_PROVIDER_PROOF_REQUIRED');
    END IF;
    IF v_attempt.transaction_id IS NOT NULL AND v_attempt.transaction_id<>v_tx THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_ATTEMPT_TRANSACTION_CONFLICT');
    END IF;
    UPDATE public.storefront_wompi_payment_attempts
       SET status='APPROVED_LATE', transaction_id=v_tx, verified_at=v_checked_at, updated_at=now()
     WHERE attempt_reference=v_attempt.attempt_reference
       AND (transaction_id IS NULL OR transaction_id=v_tx)
       AND status IN ('INITIATED','PENDING','ERROR','DECLINED','VOIDED','APPROVED_LATE');
    UPDATE public.orders SET transaction_id=v_tx, wompi_reconciliation_required=true, updated_at=now()
     WHERE reference=v_attempt.order_reference AND (transaction_id IS NULL OR transaction_id=v_tx);
    UPDATE public.storefront_wompi_checkout_locks
       SET transaction_id=v_tx, reconciliation_required=true, updated_at=now()
     WHERE reference=v_attempt.order_reference;
    INSERT INTO public.storefront_wompi_manual_recovery_events(
      attempt_reference, order_reference, transaction_id, provider_status,
      amount_in_cents, currency, environment
    ) VALUES (v_attempt.attempt_reference, v_attempt.order_reference, v_tx, 'APPROVED',
      v_attempt.amount_in_cents, v_attempt.currency, v_attempt.environment)
    ON CONFLICT (attempt_reference,transaction_id) DO NOTHING;
    RETURN jsonb_build_object('success',true,'state','APPROVED_LATE','late_approval',true,
      'reconciliation_required',true,'inventory_converted',false,'reservation_released',false,
      'transaction_id',v_tx);
  END IF;
  RETURN jsonb_build_object('success',false,'code','WOMPI_EXPIRY_STATE_UNHANDLED');
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.resolve_storefront_wompi_expired_checkout(text,text,text,timestamptz,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_storefront_wompi_expired_checkout(text,text,text,timestamptz,text) TO service_role;