BEGIN;

-- Fail closed unless the pre-existing return RPC is unmistakably the Sandbox implementation.
-- This marker check protects against accidentally running these local migrations on Production.
DO $sandbox_only$
DECLARE v_source text;
BEGIN
  SELECT p.prosrc INTO v_source
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='public' AND p.proname='read_storefront_wompi_return_state'
     AND p.pronargs=4
     AND p.proargtypes[0]='uuid'::regtype AND p.proargtypes[1]='text'::regtype
     AND p.proargtypes[2]='text'::regtype AND p.proargtypes[3]='text'::regtype
   LIMIT 1;
  IF v_source IS NULL
     OR position('SBX-[A-Z0-9]{32}' IN v_source)=0
     OR position($marker$environment<>'test'$marker$ IN v_source)=0
     OR position('EXPIRED_BEFORE_SUBMISSION' IN v_source)=0
     OR position($marker$environment<>'prod'$marker$ IN v_source)>0 THEN
    RAISE EXCEPTION 'Sandbox-only migration refused: existing return-state RPC does not carry the Sandbox test/SBX markers';
  END IF;
END;
$sandbox_only$;


-- Sandbox-only adaptation of PR #136; replaces the existing Sandbox return-state RPC in place.
-- Browser values are selectors only: the function revalidates the request,
-- phone hash, attempt, order, checkout lock, amount, currency and reservation.
-- It returns no customer PII and performs no writes or row locks.
CREATE OR REPLACE FUNCTION public.read_storefront_wompi_return_state(
  p_request_id uuid,
  p_reference text,
  p_attempt_reference text,
  p_customer_phone_hash text
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
DECLARE
  v_request public.storefront_wompi_checkout_requests%ROWTYPE;
  v_attempt public.storefront_wompi_payment_attempts%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_lock public.storefront_wompi_checkout_locks%ROWTYPE;
  v_match_count integer;
  v_reservation_count integer;
  v_active_status_count integer;
  v_active_count integer;
  v_converted_count integer;
  v_expired_status_count integer;
  v_past_expiry_count integer;
  v_bad_reservation_ttl_count integer;
  v_has_other_blocking_attempt boolean := false;
  v_reservation_started_at timestamptz;
  v_reservation_expires_at timestamptz;
  v_order_cart jsonb;
  v_reservation_cart jsonb;
  v_reservation_state text;
  v_terminal_at timestamptz;
  v_terminal_grace_until timestamptz;
  v_now timestamptz := now();
BEGIN
  IF p_request_id IS NULL
     OR coalesce(p_reference,'') !~ '^(SBX-[A-Z0-9]{32}|JMRES-[A-Z0-9-]{20,120})$'
     OR coalesce(p_attempt_reference,'') !~ '^SW-[A-F0-9]{32}$'
     OR coalesce(p_customer_phone_hash,'') !~ '^[0-9a-f]{64}$' THEN
    RETURN jsonb_build_object('success',false,'state','AMBIGUOUS','code','WOMPI_RETURN_STATE_INPUT_INVALID');
  END IF;

  -- Request ID, reference, attempt and verified customer phone must all point
  -- to the same persisted checkout. Return one generic error for mismatches.
  SELECT count(*)::integer INTO v_match_count
    FROM (SELECT 1 FROM public.storefront_wompi_checkout_requests r
      WHERE r.request_id=p_request_id AND r.reference=p_reference
        AND r.attempt_reference=p_attempt_reference
        AND r.customer_phone_hash=lower(p_customer_phone_hash)
      LIMIT 2) AS matches;
  IF v_match_count<>1 THEN
    RETURN jsonb_build_object('success',false,'state','AMBIGUOUS','code','WOMPI_RETURN_SESSION_UNVERIFIED');
  END IF;
  SELECT r.* INTO v_request FROM public.storefront_wompi_checkout_requests r
    WHERE r.request_id=p_request_id AND r.reference=p_reference
      AND r.attempt_reference=p_attempt_reference
      AND r.customer_phone_hash=lower(p_customer_phone_hash)
    LIMIT 1;
  IF v_request.state NOT IN ('published','terminal','manual_recovery_required','no_transaction_verified')
     OR v_request.snapshot_hash !~ '^[0-9a-f]{64}$'
     OR v_request.cart_hash !~ '^[0-9a-f]{64}$'
     OR v_request.customer_phone_hash !~ '^[0-9a-f]{64}$'
     OR v_request.amount_in_cents IS NULL OR v_request.amount_in_cents<=0
     OR v_request.expires_at IS NULL OR v_request.published_at IS NULL THEN
    RETURN jsonb_build_object('success',false,'state','AMBIGUOUS','code','WOMPI_RETURN_REQUEST_UNVERIFIED');
  END IF;

  SELECT count(*)::integer INTO v_match_count
    FROM (SELECT 1 FROM public.storefront_wompi_payment_attempts a
      WHERE a.attempt_reference=p_attempt_reference
        AND a.checkout_request_id=p_request_id AND a.order_reference=p_reference
        AND a.wompi_reference=p_attempt_reference AND a.is_legacy=false
      LIMIT 2) AS matches;
  IF v_match_count<>1 THEN
    RETURN jsonb_build_object('success',false,'state','AMBIGUOUS','code','WOMPI_RETURN_ATTEMPT_UNVERIFIED');
  END IF;
  SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
    WHERE a.attempt_reference=p_attempt_reference
      AND a.checkout_request_id=p_request_id AND a.order_reference=p_reference
      AND a.wompi_reference=p_attempt_reference AND a.is_legacy=false
    LIMIT 1;
  IF v_attempt.environment<>'test' OR v_attempt.currency<>'COP'
     OR v_attempt.amount_in_cents IS DISTINCT FROM v_request.amount_in_cents
     OR v_attempt.cart_hash IS DISTINCT FROM v_request.cart_hash
     OR v_attempt.customer_phone_hash IS DISTINCT FROM v_request.customer_phone_hash
     OR v_attempt.status NOT IN ('INITIATED','PENDING','APPROVED','DECLINED','ERROR','VOIDED','APPROVED_LATE','EXPIRED_BEFORE_SUBMISSION') THEN
    RETURN jsonb_build_object('success',false,'state','AMBIGUOUS','code','WOMPI_RETURN_ATTEMPT_UNVERIFIED');
  END IF;

  SELECT count(*)::integer INTO v_match_count
    FROM (SELECT 1 FROM public.orders o WHERE o.reference=p_reference LIMIT 2) AS matches;
  IF v_match_count<>1 THEN
    RETURN jsonb_build_object('success',false,'state','AMBIGUOUS','code','WOMPI_RETURN_ORDER_UNVERIFIED');
  END IF;
  SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=p_reference LIMIT 1;
  IF lower(coalesce(v_order.payment_method,''))<>'wompi'
     OR v_order.total IS NULL OR v_order.total<=0
     OR round(v_order.total::numeric*100)::bigint IS DISTINCT FROM v_request.amount_in_cents
     OR encode(extensions.digest(public._storefront_coupon_normalized_phone(v_order.phone),'sha256'),'hex')
          IS DISTINCT FROM v_request.customer_phone_hash THEN
    RETURN jsonb_build_object('success',false,'state','AMBIGUOUS','code','WOMPI_RETURN_ORDER_UNVERIFIED');
  END IF;
  IF jsonb_typeof(v_order.items) IS DISTINCT FROM 'array' THEN
    RETURN jsonb_build_object('success',false,'state','AMBIGUOUS','code','WOMPI_RETURN_ORDER_UNVERIFIED');
  END IF;
  IF jsonb_array_length(v_order.items)<1 OR jsonb_array_length(v_order.items)>50 THEN
    RETURN jsonb_build_object('success',false,'state','AMBIGUOUS','code','WOMPI_RETURN_ORDER_UNVERIFIED');
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(v_order.items) AS line(item)
    WHERE coalesce(line.item->>'id',line.item->>'product_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       OR coalesce(line.item->>'qty',line.item->>'quantity','') !~ '^[1-9][0-9]*$'
       OR length(coalesce(line.item->>'qty',line.item->>'quantity',''))>3
       OR length(coalesce(line.item->>'color',''))>100 OR length(coalesce(line.item->>'size',''))>100
  ) THEN
    RETURN jsonb_build_object('success',false,'state','AMBIGUOUS','code','WOMPI_RETURN_ORDER_UNVERIFIED');
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(v_order.items) AS line(item)
    WHERE coalesce(line.item->>'qty',line.item->>'quantity')::integer>100
  ) THEN
    RETURN jsonb_build_object('success',false,'state','AMBIGUOUS','code','WOMPI_RETURN_ORDER_UNVERIFIED');
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object('id',cart.id,'qty',cart.qty,'color',cart.color,'size',cart.size)
            ORDER BY cart.id,cart.color,cart.size),'[]'::jsonb)
    INTO v_order_cart
    FROM (
      SELECT lower(btrim(coalesce(line.item->>'id',line.item->>'product_id'))) AS id,
             sum(coalesce(line.item->>'qty',line.item->>'quantity')::bigint)::bigint AS qty,
             CASE WHEN lower(btrim(coalesce(line.item->>'color',''))) IN ('','sin color') THEN ''
                  ELSE lower(btrim(coalesce(line.item->>'color',''))) END AS color,
             CASE WHEN lower(btrim(coalesce(line.item->>'size',''))) IN ('','unica','única') THEN ''
                  ELSE lower(btrim(coalesce(line.item->>'size',''))) END AS size
        FROM jsonb_array_elements(v_order.items) AS line(item)
       GROUP BY lower(btrim(coalesce(line.item->>'id',line.item->>'product_id'))),
                CASE WHEN lower(btrim(coalesce(line.item->>'color',''))) IN ('','sin color') THEN ''
                     ELSE lower(btrim(coalesce(line.item->>'color',''))) END,
                CASE WHEN lower(btrim(coalesce(line.item->>'size',''))) IN ('','unica','única') THEN ''
                     ELSE lower(btrim(coalesce(line.item->>'size',''))) END
    ) AS cart;

  SELECT count(*)::integer INTO v_match_count
    FROM (SELECT 1 FROM public.storefront_wompi_checkout_locks l
      WHERE l.reference=p_reference LIMIT 2) AS matches;
  IF v_match_count<>1 THEN
    RETURN jsonb_build_object('success',false,'state','AMBIGUOUS','code','WOMPI_RETURN_LOCK_UNVERIFIED');
  END IF;
  SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l
    WHERE l.reference=p_reference LIMIT 1;
  IF v_lock.checkout_request_id IS DISTINCT FROM p_request_id
     OR v_lock.cart_hash IS DISTINCT FROM v_request.cart_hash
     OR v_lock.customer_phone_hash IS DISTINCT FROM v_request.customer_phone_hash
     OR v_lock.expires_at IS NULL
     OR v_lock.status NOT IN ('active','pending','terminal_grace','completed','expired','released') THEN
    RETURN jsonb_build_object('success',false,'state','AMBIGUOUS','code','WOMPI_RETURN_LOCK_UNVERIFIED');
  END IF;
  IF v_attempt.terminal_at IS NOT NULL AND v_lock.terminal_at IS NOT NULL THEN
    v_terminal_at:=greatest(v_attempt.terminal_at,v_lock.terminal_at);
    v_terminal_grace_until:=v_terminal_at+interval '15 minutes';
  END IF;

  -- The current attempt was issued while its reservation was still valid. This
  -- excludes older, already-expired reservation batches that share the order
  -- reference, while preserving the original start and expiry timestamps.
  SELECT count(*)::integer INTO v_reservation_count
    FROM (SELECT 1 FROM public.inventory_reservations ir
      WHERE ir.reference=p_reference AND ir.created_at<=v_attempt.created_at
        AND ir.expires_at>v_attempt.created_at
      LIMIT 101) AS rows_for_current_attempt;
  IF v_reservation_count<1 OR v_reservation_count>100 THEN
    RETURN jsonb_build_object('success',false,'state','AMBIGUOUS','code','WOMPI_RETURN_RESERVATION_UNVERIFIED');
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object('id',cart.id,'qty',cart.qty,'color',cart.color,'size',cart.size)
            ORDER BY cart.id,cart.color,cart.size),'[]'::jsonb)
    INTO v_reservation_cart
    FROM (
      SELECT lower(ir.product_id::text) AS id,
             sum(ir.quantity)::bigint AS qty,
             CASE WHEN lower(btrim(coalesce(ir.color,''))) IN ('','sin color') THEN ''
                  ELSE lower(btrim(coalesce(ir.color,''))) END AS color,
             CASE WHEN lower(btrim(coalesce(ir.size,''))) IN ('','unica','única') THEN ''
                  ELSE lower(btrim(coalesce(ir.size,''))) END AS size
        FROM public.inventory_reservations ir
       WHERE ir.reference=p_reference AND ir.created_at<=v_attempt.created_at
         AND ir.expires_at>v_attempt.created_at
       GROUP BY ir.product_id,
                CASE WHEN lower(btrim(coalesce(ir.color,''))) IN ('','sin color') THEN ''
                     ELSE lower(btrim(coalesce(ir.color,''))) END,
                CASE WHEN lower(btrim(coalesce(ir.size,''))) IN ('','unica','única') THEN ''
                     ELSE lower(btrim(coalesce(ir.size,''))) END
    ) AS cart;
  IF v_reservation_cart IS DISTINCT FROM v_order_cart THEN
    RETURN jsonb_build_object('success',false,'state','AMBIGUOUS','code','WOMPI_RETURN_RESERVATION_MISMATCH');
  END IF;

  SELECT count(*)::integer,
         count(*) FILTER (WHERE lower(coalesce(ir.status,'')) IN ('active','reserved','pending'))::integer,
         count(*) FILTER (WHERE lower(coalesce(ir.status,'')) IN ('active','reserved','pending') AND ir.expires_at>v_now)::integer,
         count(*) FILTER (WHERE upper(coalesce(ir.status,''))='CONVERTED')::integer,
         count(*) FILTER (WHERE upper(coalesce(ir.status,''))='EXPIRED')::integer,
         count(*) FILTER (WHERE ir.expires_at<=v_now)::integer,
         count(*) FILTER (WHERE ir.expires_at>ir.created_at+interval '10 minutes'+interval '1 second')::integer,
         min(ir.created_at),min(ir.expires_at)
    INTO v_match_count,v_active_status_count,v_active_count,v_converted_count,
         v_expired_status_count,v_past_expiry_count,v_bad_reservation_ttl_count,
         v_reservation_started_at,v_reservation_expires_at
    FROM public.inventory_reservations ir
   WHERE ir.reference=p_reference AND ir.created_at<=v_attempt.created_at
     AND ir.expires_at>v_attempt.created_at;
  IF v_match_count<>v_reservation_count OR v_reservation_expires_at IS NULL OR v_reservation_started_at IS NULL THEN
    RETURN jsonb_build_object('success',false,'state','AMBIGUOUS','code','WOMPI_RETURN_RESERVATION_UNVERIFIED');
  ELSIF v_bad_reservation_ttl_count>0 THEN
    RETURN jsonb_build_object('success',false,'state','AMBIGUOUS','code','WOMPI_RETURN_RESERVATION_TTL_UNVERIFIED');
  ELSIF v_active_count=v_match_count THEN
    v_reservation_state:='ACTIVE';
  ELSIF v_converted_count=v_match_count THEN
    v_reservation_state:='CONVERTED';
  ELSIF v_expired_status_count=v_match_count
     OR (v_active_status_count=v_match_count AND v_past_expiry_count=v_match_count) THEN
    v_reservation_state:='EXPIRED';
  ELSE
    v_reservation_state:='OTHER';
  END IF;

  -- Candidate retry requires a provider-verified terminal transaction (the
  -- Edge checks Wompi), agreement across order/attempt/lock, a still-live
  -- original request/lock/reservation, exact cart+phone ownership, no other
  -- active attempt or unresolved reconciliation. This never extends TTL.
  SELECT EXISTS (
    SELECT 1
      FROM public.storefront_wompi_payment_attempts other
      LEFT JOIN public.orders other_order ON other_order.reference=other.order_reference
      LEFT JOIN public.storefront_wompi_checkout_locks other_lock ON other_lock.reference=other.order_reference
     WHERE other.attempt_reference<>v_attempt.attempt_reference
       AND other.environment='test'
       AND (
         other.checkout_request_id=p_request_id
         OR other.order_reference=p_reference
         OR (other.cart_hash=v_attempt.cart_hash
             AND other.customer_phone_hash=v_attempt.customer_phone_hash)
       )
       AND (
         other.status IN ('INITIATED','PENDING','APPROVED','APPROVED_LATE')
         OR other.manual_disposition IS NOT NULL
         OR coalesce(other_order.wompi_reconciliation_required,false)
         OR coalesce(other_order.coupon_reconciliation_required,false)
         OR coalesce(other_lock.reconciliation_required,false)
       )
     LIMIT 1
  ) INTO v_has_other_blocking_attempt;

  RETURN jsonb_build_object(
    'success',true,
    'reference',v_request.reference,
    'checkoutRequestId',v_request.request_id,
    'attemptReference',v_attempt.attempt_reference,
    'terminalAt',v_terminal_at,
    'terminalGraceUntil',v_terminal_grace_until,
    'safeToRetry',(
      v_attempt.status IN ('DECLINED','ERROR','VOIDED')
      AND upper(coalesce(v_order.payment_status,''))=upper(v_attempt.status)
      AND v_attempt.transaction_id IS NOT NULL
      AND v_order.transaction_id IS NOT DISTINCT FROM v_attempt.transaction_id
      AND v_lock.transaction_id IS NOT DISTINCT FROM v_attempt.transaction_id
      AND v_attempt.manual_disposition IS NULL
      AND NOT coalesce(v_order.wompi_reconciliation_required,false)
      AND NOT coalesce(v_order.coupon_reconciliation_required,false)
      AND NOT coalesce(v_lock.reconciliation_required,false)
      AND NOT v_has_other_blocking_attempt
      AND v_terminal_grace_until IS NOT NULL
      AND v_terminal_grace_until<=v_now
      AND v_reservation_state='ACTIVE'
      AND v_reservation_expires_at>v_now
      AND v_request.expires_at>v_now
      AND v_lock.expires_at>v_now
      AND v_request.state IN ('published','terminal')
      AND v_lock.status IN ('active','terminal_grace')
    ),
    'safeToRenew',(
      v_attempt.status IN ('DECLINED','ERROR','VOIDED')
      AND upper(coalesce(v_order.payment_status,''))=upper(v_attempt.status)
      AND v_attempt.transaction_id IS NOT NULL
      AND v_order.transaction_id IS NOT DISTINCT FROM v_attempt.transaction_id
      AND v_lock.transaction_id IS NOT DISTINCT FROM v_attempt.transaction_id
      AND v_attempt.manual_disposition IS NULL
      AND NOT coalesce(v_order.wompi_reconciliation_required,false)
      AND NOT coalesce(v_order.coupon_reconciliation_required,false)
      AND NOT coalesce(v_lock.reconciliation_required,false)
      AND NOT v_has_other_blocking_attempt
      AND v_terminal_grace_until IS NOT NULL
      AND v_terminal_grace_until<=v_now
      AND v_reservation_state='EXPIRED'
      AND v_reservation_expires_at<=v_now
      AND v_request.expires_at<=v_now
      AND v_lock.expires_at<=v_now
      AND v_request.state IN ('published','terminal')
      AND v_lock.status IN ('terminal_grace','released','expired')
    ),
    'requestState',v_request.state,
    'requestExpiresAt',v_request.expires_at,
    'requestAmountInCents',v_request.amount_in_cents,
    'order',jsonb_build_object(
      'reference',v_order.reference,'total',v_order.total,'items',v_order_cart,
      'paymentStatus',upper(coalesce(v_order.payment_status,'')),
      'transactionId',v_order.transaction_id,
      'wompiReconciliationRequired',coalesce(v_order.wompi_reconciliation_required,false),
      'couponReconciliationRequired',coalesce(v_order.coupon_reconciliation_required,false)
    ),
    'attempt',jsonb_build_object(
      'attemptReference',v_attempt.attempt_reference,'orderReference',v_attempt.order_reference,
      'checkoutRequestId',v_attempt.checkout_request_id,'status',upper(v_attempt.status),
      'transactionId',v_attempt.transaction_id,'amountInCents',v_attempt.amount_in_cents,
      'currency',v_attempt.currency,'environment',v_attempt.environment,
      'manualDisposition',v_attempt.manual_disposition,'terminalAt',v_attempt.terminal_at,
      'manualVerifiedAt',v_attempt.manual_verified_at,'attemptNumber',v_attempt.attempt_number
    ),
    'lock',jsonb_build_object(
      'status',upper(v_lock.status),'expiresAt',v_lock.expires_at,
      'terminalAt',v_lock.terminal_at,
      'transactionId',v_lock.transaction_id,'reconciliationRequired',coalesce(v_lock.reconciliation_required,false)
    ),
    'reservation',jsonb_build_object(
      'state',v_reservation_state,'startedAt',v_reservation_started_at,
      'expiresAt',v_reservation_expires_at,'matchesOrder',true,'items',v_reservation_cart
    )
  );
END;
$function$;

-- Pin the SECURITY DEFINER execution role to the helper's verified owner.
ALTER FUNCTION public.read_storefront_wompi_return_state(uuid,text,text,text) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.read_storefront_wompi_return_state(uuid,text,text,text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.read_storefront_wompi_return_state(uuid,text,text,text)
  TO service_role;

COMMIT;
