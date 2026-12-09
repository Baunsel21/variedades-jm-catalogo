-- Preserve orphaned Sandbox started requests as ledger evidence; they are not active payments
-- and must not be replayed into a new checkout. No historical row is deleted or reconciled.
BEGIN;

CREATE OR REPLACE FUNCTION public.start_storefront_wompi_checkout_request(
  p_request_id uuid,p_reference text,p_snapshot_hash text,p_cart_hash text,p_customer_phone_hash text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
DECLARE
  v_request public.storefront_wompi_checkout_requests%ROWTYPE;
BEGIN
  IF p_request_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-request:'||p_request_id::text));
  END IF;

  SELECT r.* INTO v_request FROM public.storefront_wompi_checkout_requests r
   WHERE r.request_id=p_request_id FOR UPDATE;

  IF FOUND
     AND v_request.reference IS NOT DISTINCT FROM p_reference
     AND v_request.snapshot_hash IS NOT DISTINCT FROM p_snapshot_hash
     AND v_request.cart_hash IS NOT DISTINCT FROM p_cart_hash
     AND v_request.customer_phone_hash IS NOT DISTINCT FROM p_customer_phone_hash
     AND v_request.state='started'
     AND v_request.published_at IS NULL
     AND v_request.attempt_reference IS NULL
     AND v_request.manual_verified_at IS NULL THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_REPLAYABLE',
      'request_state','started','reason','unattempted_request_preserved');
  END IF;

  IF FOUND AND v_request.state='published' THEN
    IF v_request.reference IS DISTINCT FROM p_reference
       OR v_request.snapshot_hash IS DISTINCT FROM p_snapshot_hash
       OR v_request.cart_hash IS DISTINCT FROM p_cart_hash
       OR v_request.customer_phone_hash IS DISTINCT FROM p_customer_phone_hash THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_SNAPSHOT_MISMATCH');
    END IF;
    IF v_request.expires_at>now()
       AND coalesce((public.read_storefront_wompi_return_state(
         p_request_id,v_request.reference,v_request.attempt_reference,v_request.customer_phone_hash
       )->>'safeToResume')::boolean,false) THEN
      RETURN jsonb_build_object('success',true,'request_state','published','replay_ready',true,
        'reference',v_request.reference,'attempt_reference',v_request.attempt_reference,
        'amount_in_cents',v_request.amount_in_cents,'expires_at',v_request.expires_at,
        'order_created_by_request',v_request.order_created_by_request);
    END IF;
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_REPLAYABLE');
  END IF;

  RETURN public.start_storefront_wompi_checkout_request_base(
    p_request_id,p_reference,p_snapshot_hash,p_cart_hash,p_customer_phone_hash
  );
END;
$function$;

ALTER FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.start_storefront_wompi_checkout_request(uuid,text,text,text,text)
  TO service_role;

COMMIT;
