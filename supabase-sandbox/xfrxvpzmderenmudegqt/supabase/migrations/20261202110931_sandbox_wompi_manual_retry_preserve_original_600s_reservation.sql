-- Sandbox-only: keep the original expired 600-second lease evidence intact
-- when recording a manual no-transaction attestation, and refuse retry preparation
-- unless that exact original reservation is still verifiable for the same order.
BEGIN;

DO $manual_attestation_lock_fix$
DECLARE
  v_definition text;
  v_old text := $old$
  UPDATE public.storefront_wompi_checkout_locks
     SET status='terminal_grace',expires_at=now(),terminal_at=now(),checkout_claimed_at=NULL,updated_at=now()
   WHERE reference=p_order_reference AND transaction_id IS NULL AND reconciliation_required=false;
$old$;
  v_new text := $new$
  UPDATE public.storefront_wompi_checkout_locks
     SET status='terminal_grace',
         expires_at=coalesce(v_request.expires_at,v_lock.expires_at),
         terminal_at=now(),checkout_claimed_at=NULL,updated_at=now()
   WHERE reference=p_order_reference AND transaction_id IS NULL AND reconciliation_required=false;
$new$;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO v_definition
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='public'
     AND p.proname='verify_storefront_wompi_no_transaction'
     AND pg_get_function_identity_arguments(p.oid)=
       'p_order_reference text, p_attempt_reference text, p_admin_user_id uuid, p_confirm_exact_search boolean, p_confirm_no_transaction boolean, p_support_reference text'
   LIMIT 1;

  IF v_definition IS NULL
     OR position('WOMPI_TEST_MERCHANT_DASHBOARD' IN v_definition)=0
     OR position('xfrxvpzmderenmudegqt' IN v_definition)=0
     OR position(v_old IN v_definition)=0
     OR position(v_new IN v_definition)>0 THEN
    RAISE EXCEPTION 'Sandbox manual-attestation fix refused: expected reviewed six-argument Sandbox verifier body was not found';
  END IF;

  EXECUTE replace(v_definition,v_old,v_new);
END
$manual_attestation_lock_fix$;

-- Add a second database-side fence around the final manual-retry preparation.
-- The old order and published request must still point to every original
-- inventory row, and every such row must show the same 600-second lifetime
-- ending at the original request expiry. Only then may the existing RPC
-- revalidate stock/quote and create the next hold for that same order.
ALTER FUNCTION public.prepare_storefront_wompi_manual_retry_lock(
  uuid,text,text,text,text,text,text,text,jsonb,text,jsonb,text
) RENAME TO prepare_storefront_wompi_manual_retry_lock_pre_original_600s_guard;

ALTER FUNCTION public.prepare_storefront_wompi_manual_retry_lock_pre_original_600s_guard(
  uuid,text,text,text,text,text,text,text,jsonb,text,jsonb,text
) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.prepare_storefront_wompi_manual_retry_lock_pre_original_600s_guard(
  uuid,text,text,text,text,text,text,text,jsonb,text,jsonb,text
) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.prepare_storefront_wompi_manual_retry_lock(
  p_request_id uuid,
  p_snapshot_hash text,
  p_customer_name text,
  p_customer_phone text,
  p_city text,
  p_address text,
  p_neighborhood text,
  p_customer_email text,
  p_items jsonb,
  p_coupon_code text,
  p_expected_quote jsonb,
  p_cart_hash text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
DECLARE
  v_request public.storefront_wompi_checkout_requests%ROWTYPE;
  v_attempt public.storefront_wompi_payment_attempts%ROWTYPE;
  v_has_attempt boolean:=false;
  v_reservation_count integer:=0;
  v_valid_reservation_count integer:=0;
  v_reservation_expiry timestamptz;
BEGIN
  -- Match the underlying RPC's advisory-lock order before reading evidence.
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-request:'||p_request_id::text));
  SELECT r.* INTO v_request
    FROM public.storefront_wompi_checkout_requests r
   WHERE r.request_id=p_request_id;
  IF NOT FOUND THEN
    RETURN public.prepare_storefront_wompi_manual_retry_lock_pre_original_600s_guard(
      p_request_id,p_snapshot_hash,p_customer_name,p_customer_phone,p_city,p_address,
      p_neighborhood,p_customer_email,p_items,p_coupon_code,p_expected_quote,p_cart_hash
    );
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-reference:'||v_request.reference));
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-phone:'||v_request.customer_phone_hash));
  SELECT r.* INTO v_request
    FROM public.storefront_wompi_checkout_requests r
   WHERE r.request_id=p_request_id
   FOR UPDATE;

  SELECT a.* INTO v_attempt
    FROM public.storefront_wompi_payment_attempts a
   WHERE a.order_reference=v_request.reference
   ORDER BY a.attempt_number DESC
   LIMIT 1
   FOR UPDATE;
  v_has_attempt:=FOUND;

  IF v_has_attempt AND v_attempt.manual_disposition='NO_TRANSACTION_VERIFIED' THEN
    SELECT count(*)::integer,
           count(*) FILTER (
             WHERE ir.created_at IS NOT NULL
               AND ir.expires_at IS NOT NULL
               AND abs(extract(epoch FROM (ir.expires_at-ir.created_at))-600)<=1
               AND abs(extract(epoch FROM (ir.expires_at-v_request.expires_at)) )<=1
           )::integer,
           min(ir.expires_at)
      INTO v_reservation_count,v_valid_reservation_count,v_reservation_expiry
      FROM public.inventory_reservations ir
     WHERE ir.reference=v_request.reference
       AND ir.created_at<=v_attempt.created_at
       AND ir.expires_at>v_attempt.created_at;

    IF v_request.expires_at IS NULL
       OR v_reservation_count<1
       OR v_valid_reservation_count<>v_reservation_count
       OR v_reservation_expiry IS NULL
       OR abs(extract(epoch FROM (v_reservation_expiry-v_request.expires_at)))>1 THEN
      RETURN jsonb_build_object(
        'success',false,
        'code','WOMPI_MANUAL_RETRY_ORIGINAL_RESERVATION_UNVERIFIED',
        'order_preserved',true,
        'reservation_released',false,
        'payment_started',false
      );
    END IF;
  END IF;

  RETURN public.prepare_storefront_wompi_manual_retry_lock_pre_original_600s_guard(
    p_request_id,p_snapshot_hash,p_customer_name,p_customer_phone,p_city,p_address,
    p_neighborhood,p_customer_email,p_items,p_coupon_code,p_expected_quote,p_cart_hash
  );
END;
$function$;

ALTER FUNCTION public.prepare_storefront_wompi_manual_retry_lock(
  uuid,text,text,text,text,text,text,text,jsonb,text,jsonb,text
) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.prepare_storefront_wompi_manual_retry_lock(
  uuid,text,text,text,text,text,text,text,jsonb,text,jsonb,text
) FROM PUBLIC,anon,authenticated;

GRANT EXECUTE ON FUNCTION public.prepare_storefront_wompi_manual_retry_lock(
  uuid,text,text,text,text,text,text,text,jsonb,text,jsonb,text
) TO service_role;

COMMIT;
