-- Sandbox-only Wompi recovery guard.
-- An expired merchant-side lease is not proof that Wompi did not receive a payment.
BEGIN;

DO $sandbox_only$
DECLARE
  v_source text;
BEGIN
  SELECT p.prosrc INTO v_source
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='public'
     AND p.proname='read_storefront_wompi_return_state_base'
     AND p.pronargs=4
     AND p.proargtypes[0]='uuid'::regtype
     AND p.proargtypes[1]='text'::regtype
     AND p.proargtypes[2]='text'::regtype
     AND p.proargtypes[3]='text'::regtype
   LIMIT 1;
  IF v_source IS NULL
     OR position('SBX-[A-Z0-9]{32}' IN v_source)=0
     OR position($marker$environment<>'test'$marker$ IN v_source)=0
     OR position($marker$environment<>'prod'$marker$ IN v_source)>0 THEN
    RAISE EXCEPTION 'Sandbox-only Wompi migration refused: Sandbox return-state markers are absent.';
  END IF;
END;
$sandbox_only$;

-- A published INITIATED attempt with no transaction ID has an unknown provider
-- outcome. Keep all evidence untouched and route it to explicit administration.
CREATE OR REPLACE FUNCTION public.renew_storefront_wompi_expired_session(
  p_request_id uuid,
  p_snapshot_hash text,
  p_cart_hash text,
  p_customer_phone_hash text,
  p_customer_name text,
  p_customer_phone text,
  p_city text,
  p_address text,
  p_neighborhood text,
  p_customer_email text,
  p_items jsonb,
  p_coupon_code text,
  p_expected_quote jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
DECLARE
  v_req public.storefront_wompi_checkout_requests%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_lock public.storefront_wompi_checkout_locks%ROWTYPE;
  v_attempt public.storefront_wompi_payment_attempts%ROWTYPE;
  v_retry_after timestamptz;
BEGIN
  IF p_request_id IS NULL OR coalesce(p_snapshot_hash,'') !~ '^[0-9a-f]{64}$'
     OR coalesce(p_cart_hash,'') !~ '^[0-9a-f]{64}$'
     OR coalesce(p_customer_phone_hash,'') !~ '^[0-9a-f]{64}$' THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_EXPIRED_SESSION_INPUT_INVALID');
  END IF;

  -- Match checkout request lock ordering so concurrent checkout/renewal calls
  -- serialize before inspecting or touching order, lock, and attempt evidence.
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-request:'||p_request_id::text));
  SELECT r.* INTO v_req
    FROM public.storefront_wompi_checkout_requests r
   WHERE r.request_id=p_request_id FOR UPDATE;
  IF NOT FOUND OR v_req.snapshot_hash<>p_snapshot_hash
     OR v_req.cart_hash<>lower(p_cart_hash)
     OR v_req.customer_phone_hash<>lower(p_customer_phone_hash) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_EXPIRED_SESSION_NOT_ELIGIBLE');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-reference:'||v_req.reference));
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-phone:'||v_req.customer_phone_hash));
  SELECT r.* INTO v_req
    FROM public.storefront_wompi_checkout_requests r
   WHERE r.request_id=p_request_id FOR UPDATE;
  IF v_req.state<>'published' OR v_req.expires_at IS NULL OR v_req.expires_at>now() THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_EXPIRED_SESSION_NOT_ELIGIBLE');
  END IF;

  SELECT o.* INTO v_order
    FROM public.orders o WHERE o.reference=v_req.reference FOR UPDATE;
  SELECT l.* INTO v_lock
    FROM public.storefront_wompi_checkout_locks l WHERE l.reference=v_req.reference FOR UPDATE;
  SELECT a.* INTO v_attempt
    FROM public.storefront_wompi_payment_attempts a
   WHERE a.order_reference=v_req.reference
   ORDER BY a.attempt_number DESC LIMIT 1 FOR UPDATE;

  IF NOT FOUND OR v_attempt.attempt_reference IS DISTINCT FROM v_req.attempt_reference
     OR v_attempt.checkout_request_id IS DISTINCT FROM p_request_id
     OR v_order.reference IS NULL OR lower(coalesce(v_order.payment_method,''))<>'wompi'
     OR v_lock.reference IS NULL OR v_lock.checkout_request_id IS DISTINCT FROM p_request_id
     OR v_attempt.environment<>'test' OR v_attempt.currency<>'COP'
     OR v_attempt.amount_in_cents<>round(v_order.total::numeric*100)::bigint
     OR v_attempt.cart_hash<>v_req.cart_hash
     OR v_attempt.customer_phone_hash<>v_req.customer_phone_hash THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ATTEMPT_AMBIGUOUS_MANUAL_RECOVERY',
      'state','AMBIGUOUS','administrative_verification_required',true,'provider_state_changed',false);
  END IF;

  IF v_attempt.status IN ('INITIATED','PENDING','APPROVED','APPROVED_LATE')
     OR v_attempt.status NOT IN ('DECLINED','ERROR','VOIDED')
     OR v_attempt.transaction_id IS NULL
     OR v_order.transaction_id IS DISTINCT FROM v_attempt.transaction_id
     OR v_lock.transaction_id IS DISTINCT FROM v_attempt.transaction_id
     OR upper(coalesce(v_order.payment_status,'')) IS DISTINCT FROM v_attempt.status
     OR coalesce(v_order.wompi_reconciliation_required,true)
     OR coalesce(v_order.coupon_reconciliation_required,true)
     OR coalesce(v_lock.reconciliation_required,true)
     OR v_attempt.manual_disposition IS NOT NULL
     OR v_attempt.verified_at IS NULL OR v_attempt.terminal_at IS NULL
     OR v_lock.terminal_at IS NULL
     OR v_lock.status NOT IN ('terminal_grace','released') THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ATTEMPT_AMBIGUOUS_MANUAL_RECOVERY',
      'state','AMBIGUOUS','administrative_verification_required',true,'provider_state_changed',false);
  END IF;

  v_retry_after:=greatest(v_attempt.terminal_at,v_lock.terminal_at)+interval '15 minutes';
  IF v_retry_after>now() THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_TERMINAL_GRACE',
      'retry_after',v_retry_after,'state','TERMINAL_VERIFIED','provider_state_changed',false);
  END IF;

  -- This RPC never opens another payment for a published attempt. Validated
  -- terminal history proceeds through prepare_storefront_wompi_retry_lock, which
  -- rechecks the order and reservation and enforces the 15-minute grace atomically.
  RETURN jsonb_build_object('success',false,'code','WOMPI_TERMINAL_RETRY_REQUIRED',
    'state','TERMINAL_VERIFIED','terminal_retry_required',true,'provider_state_changed',false);
END;
$function$;

ALTER FUNCTION public.renew_storefront_wompi_expired_session(
  uuid,text,text,text,text,text,text,text,text,text,jsonb,text,jsonb
) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.renew_storefront_wompi_expired_session(
  uuid,text,text,text,text,text,text,text,text,text,jsonb,text,jsonb
) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.renew_storefront_wompi_expired_session(
  uuid,text,text,text,text,text,text,text,text,text,jsonb,text,jsonb
) TO service_role;

-- Keep the existing reservation implementation as the internal operation, but
-- wrap it so stale leases are expired atomically under the same phone advisory
-- lock. Evidence columns are never cleared. An ambiguous order/attempt continues
-- to block only its matching phone+cart, even after the lease expires.
ALTER FUNCTION public.reserve_storefront_wompi_checkout_lock(text,text,text,integer)
  RENAME TO reserve_storefront_wompi_checkout_lock_pre_ambiguous_guard;
ALTER FUNCTION public.reserve_storefront_wompi_checkout_lock_pre_ambiguous_guard(text,text,text,integer)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.reserve_storefront_wompi_checkout_lock_pre_ambiguous_guard(text,text,text,integer)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.reserve_storefront_wompi_checkout_lock(
  p_reference text,
  p_customer_phone text,
  p_cart_hash text,
  p_minutes integer DEFAULT 10
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
DECLARE
  v_reference text:=btrim(coalesce(p_reference,''));
  v_phone text:=public._storefront_coupon_normalized_phone(p_customer_phone);
  v_phone_hash text;
  v_blocking_reference text;
  v_order_status text;
  v_attempt_status text;
  v_attempt_transaction_id text;
  v_request_state text;
BEGIN
  IF v_reference !~ '^[A-Za-z0-9_-]{1,120}$' OR v_phone !~ '^[0-9]{10}$'
     OR p_cart_hash IS NULL OR p_cart_hash !~ '^[0-9a-fA-F]{64}$'
     OR p_minutes IS NULL OR p_minutes NOT BETWEEN 1 AND 10 THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_LOCK_INPUT_INVALID');
  END IF;
  v_phone_hash:=encode(extensions.digest(v_phone,'sha256'),'hex');
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-phone:'||v_phone_hash));

  -- Lease expiry only changes the lock status. It does not release inventory,
  -- clear a provider transaction, clear reconciliation, or alter payment history.
  UPDATE public.storefront_wompi_checkout_locks l
     SET status='expired',updated_at=now()
   WHERE l.customer_phone_hash=v_phone_hash AND l.status='active'
     AND l.expires_at<=now();

  SELECT l.reference INTO v_blocking_reference
    FROM public.storefront_wompi_checkout_locks l
   WHERE l.customer_phone_hash=v_phone_hash AND l.cart_hash=lower(p_cart_hash)
     AND (l.reconciliation_required OR l.transaction_id IS NOT NULL)
   ORDER BY l.updated_at DESC,l.reference LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    IF EXISTS (SELECT 1 FROM public.storefront_wompi_checkout_locks l
        WHERE l.reference=v_blocking_reference AND l.reconciliation_required) THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_RECONCILIATION_REQUIRED',
        'existing_reference',v_blocking_reference);
    END IF;
    SELECT upper(coalesce(o.payment_status,'')) INTO v_order_status
      FROM public.orders o WHERE o.reference=v_blocking_reference LIMIT 1;
    RETURN jsonb_build_object('success',false,
      'code',CASE WHEN v_order_status='APPROVED' THEN 'WOMPI_ALREADY_APPROVED' ELSE 'WOMPI_TRANSACTION_PENDING' END,
      'existing_reference',v_blocking_reference);
  END IF;

  SELECT o.reference,upper(coalesce(o.payment_status,'')) INTO v_blocking_reference,v_order_status
    FROM public.orders o
    JOIN public.storefront_wompi_checkout_locks l ON l.reference=o.reference
   WHERE l.customer_phone_hash=v_phone_hash AND l.cart_hash=lower(p_cart_hash)
     AND lower(coalesce(o.payment_method,''))='wompi'
   ORDER BY o.created_at DESC,o.reference LIMIT 1 FOR UPDATE OF o,l;
  IF FOUND THEN
    IF coalesce((SELECT o.wompi_reconciliation_required OR o.coupon_reconciliation_required
                   FROM public.orders o WHERE o.reference=v_blocking_reference),false) THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_RECONCILIATION_REQUIRED',
        'existing_reference',v_blocking_reference);
    ELSIF v_order_status='APPROVED' THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_ALREADY_APPROVED',
        'existing_reference',v_blocking_reference);
    ELSIF v_order_status IN ('ERROR','DECLINED','VOIDED') THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_TERMINAL_RETRY_REQUIRED',
        'existing_reference',v_blocking_reference);
    END IF;
    RETURN jsonb_build_object('success',false,'code','WOMPI_ATTEMPT_UNVERIFIED',
      'existing_reference',v_blocking_reference);
  END IF;

  SELECT a.order_reference,a.status,a.transaction_id
    INTO v_blocking_reference,v_attempt_status,v_attempt_transaction_id
    FROM public.storefront_wompi_payment_attempts a
   WHERE a.customer_phone_hash=v_phone_hash AND a.cart_hash=lower(p_cart_hash)
   ORDER BY a.attempt_number DESC,a.created_at DESC LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    RETURN jsonb_build_object('success',false,
      'code',CASE
        WHEN v_attempt_status='APPROVED' THEN 'WOMPI_ALREADY_APPROVED'
        WHEN v_attempt_status='APPROVED_LATE' THEN 'WOMPI_RECONCILIATION_REQUIRED'
        WHEN v_attempt_status='PENDING' OR v_attempt_transaction_id IS NOT NULL THEN 'WOMPI_TRANSACTION_PENDING'
        WHEN v_attempt_status IN ('ERROR','DECLINED','VOIDED') THEN 'WOMPI_TERMINAL_RETRY_REQUIRED'
        ELSE 'WOMPI_ATTEMPT_UNVERIFIED'
      END,
      'existing_reference',v_blocking_reference,'administrative_verification_required',
      v_attempt_status NOT IN ('APPROVED','APPROVED_LATE','PENDING','ERROR','DECLINED','VOIDED'));
  END IF;

  -- A published/issued request without a corresponding attempt is inconsistent,
  -- not proof that the provider was never reached. Preserve that ambiguity too.
  SELECT r.reference,r.state INTO v_blocking_reference,v_request_state
    FROM public.storefront_wompi_checkout_requests r
   WHERE r.customer_phone_hash=v_phone_hash AND r.cart_hash=lower(p_cart_hash)
     AND r.state IN ('attempt_issued','published','terminal','manual_recovery_required','no_transaction_verified')
   ORDER BY r.updated_at DESC,r.request_id LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ATTEMPT_UNVERIFIED',
      'existing_reference',v_blocking_reference,'request_state',v_request_state,
      'administrative_verification_required',v_request_state IN ('attempt_issued','published','manual_recovery_required'));
  END IF;

  RETURN public.reserve_storefront_wompi_checkout_lock_pre_ambiguous_guard(
    p_reference,p_customer_phone,p_cart_hash,p_minutes
  );
END;
$function$;

ALTER FUNCTION public.reserve_storefront_wompi_checkout_lock(text,text,text,integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.reserve_storefront_wompi_checkout_lock(text,text,text,integer)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_storefront_wompi_checkout_lock(text,text,text,integer)
  TO service_role;

COMMIT;