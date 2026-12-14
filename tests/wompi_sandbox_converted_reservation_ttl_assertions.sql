\set ON_ERROR_STOP on

-- Synthetic converted reservation: current expires_at may be moved after
-- conversion, but the original request must still prove the 600-second TTL.
UPDATE public.inventory_reservations
   SET expires_at=expires_at+interval '2 hours'
 WHERE reference='JMRES-SCRATCH-RETURN-STATE-0005'
   AND upper(status)='CONVERTED';

DO $converted_ttl$
DECLARE
  v_request_id uuid:='90000000-0000-4000-8000-000000000005';
  v_reference text:='JMRES-SCRATCH-RETURN-STATE-0005';
  v_attempt_reference text:='SW-90000000000040008000000000000005';
  v_phone_hash text:=encode(extensions.digest(public._storefront_coupon_normalized_phone('0000000005'),'sha256'),'hex');
  v_result jsonb;
  v_started timestamptz;
  v_original_expiry timestamptz;
BEGIN
  SELECT r.expires_at,ir.created_at
    INTO v_original_expiry,v_started
    FROM public.storefront_wompi_checkout_requests r
    JOIN public.inventory_reservations ir ON ir.reference=r.reference
   WHERE r.request_id=v_request_id AND ir.reference=v_reference
     AND upper(ir.status)='CONVERTED';
  IF v_original_expiry IS NULL OR v_started IS NULL
     OR abs(extract(epoch FROM (v_original_expiry-(v_started+interval '10 minutes'))))>1 THEN
    RAISE EXCEPTION 'Scratch fixture does not encode the original 600-second request window';
  END IF;

  v_result:=public.read_storefront_wompi_return_state(v_request_id,v_reference,v_attempt_reference,v_phone_hash);
  IF coalesce((v_result->>'success')::boolean,false) IS DISTINCT FROM true
     OR v_result->'reservation'->>'state' IS DISTINCT FROM 'CONVERTED'
     OR abs(extract(epoch FROM ((v_result->'reservation'->>'expiresAt')::timestamptz-v_started))-600)>1 THEN
    RAISE EXCEPTION 'Converted reservation should be accepted using its original request TTL: %',v_result;
  END IF;

  -- A bad original request expiry must still fail closed for converted rows.
  UPDATE public.storefront_wompi_checkout_requests
     SET expires_at=v_started+interval '11 minutes'
   WHERE request_id=v_request_id;
  v_result:=public.read_storefront_wompi_return_state(v_request_id,v_reference,v_attempt_reference,v_phone_hash);
  IF coalesce((v_result->>'success')::boolean,false) IS DISTINCT FROM false
     OR v_result->>'code' IS DISTINCT FROM 'WOMPI_RETURN_RESERVATION_TTL_UNVERIFIED' THEN
    RAISE EXCEPTION 'Converted reservation must fail closed when original request TTL is invalid: %',v_result;
  END IF;

  UPDATE public.storefront_wompi_checkout_requests
     SET expires_at=v_original_expiry
   WHERE request_id=v_request_id;
END;
$converted_ttl$;
