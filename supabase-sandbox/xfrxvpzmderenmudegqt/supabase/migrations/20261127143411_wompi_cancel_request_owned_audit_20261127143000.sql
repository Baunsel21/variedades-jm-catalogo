-- Sandbox/local candidate only. Adds owner-bound, reasoned and auditable
-- cancellation without changing the existing state/lock/payment guards.
BEGIN;

CREATE TABLE IF NOT EXISTS public.storefront_wompi_request_cancel_audit (
  audit_event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL,
  reference text NOT NULL CHECK (reference ~ '^[A-Za-z0-9_-]{1,120}$'),
  customer_phone_hash text NOT NULL CHECK (customer_phone_hash ~ '^[0-9a-f]{64}$'),
  reason text NOT NULL CHECK (reason IN ('form_changed','checkout_response_error','redirect_failed','page_unload')),
  result_state text NOT NULL CHECK (result_state IN ('cancelled','terminal','published','manual_recovery_required','not_found','unknown')),
  result_code text NOT NULL CHECK (result_code ~ '^[A-Z0-9_]{1,80}$'),
  released boolean NOT NULL DEFAULT false,
  observed_request_state text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS storefront_wompi_cancel_audit_request_idx
  ON public.storefront_wompi_request_cancel_audit(request_id, created_at DESC);
ALTER TABLE public.storefront_wompi_request_cancel_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.storefront_wompi_request_cancel_audit FROM PUBLIC, anon, authenticated, service_role;
COMMENT ON TABLE public.storefront_wompi_request_cancel_audit IS
  'Append-only audit of owner-bound storefront Wompi cancellation decisions; stores only opaque reference, phone hash, reason and outcome, never phone PII.';

CREATE OR REPLACE FUNCTION public.cancel_storefront_wompi_checkout_request_owned(
  p_request_id uuid,
  p_reference text,
  p_customer_phone_hash text,
  p_reason text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
DECLARE
  v_req public.storefront_wompi_checkout_requests%ROWTYPE;
  v_result jsonb;
  v_audit_event_id uuid;
  v_result_state text;
  v_result_code text;
  v_released boolean := false;
BEGIN
  IF p_request_id IS NULL
     OR coalesce(p_reference,'') !~ '^[A-Za-z0-9_-]{1,120}$'
     OR coalesce(p_customer_phone_hash,'') !~ '^[0-9a-f]{64}$'
     OR coalesce(p_reason,'') NOT IN ('form_changed','checkout_response_error','redirect_failed','page_unload') THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_CANCEL_INPUT_INVALID');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-request:'||p_request_id::text));
  SELECT r.* INTO v_req FROM public.storefront_wompi_checkout_requests r
    WHERE r.request_id=p_request_id;
  IF NOT FOUND THEN
    INSERT INTO public.storefront_wompi_checkout_cancel_tombstones(request_id)
      VALUES (p_request_id) ON CONFLICT (request_id) DO NOTHING;
    INSERT INTO public.storefront_wompi_request_cancel_audit(
      request_id,reference,customer_phone_hash,reason,result_state,result_code,released,observed_request_state
    ) VALUES (p_request_id,p_reference,p_customer_phone_hash,p_reason,'not_found','WOMPI_REQUEST_NOT_FOUND_FENCED',false,NULL)
    RETURNING audit_event_id INTO v_audit_event_id;
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_FOUND','tombstoned',true,'audit_event_id',v_audit_event_id);
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-reference:'||v_req.reference));
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-phone:'||v_req.customer_phone_hash));
  SELECT r.* INTO v_req FROM public.storefront_wompi_checkout_requests r
    WHERE r.request_id=p_request_id FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO public.storefront_wompi_checkout_cancel_tombstones(request_id)
      VALUES (p_request_id) ON CONFLICT (request_id) DO NOTHING;
    INSERT INTO public.storefront_wompi_request_cancel_audit(
      request_id,reference,customer_phone_hash,reason,result_state,result_code,released,observed_request_state
    ) VALUES (p_request_id,p_reference,p_customer_phone_hash,p_reason,'not_found','WOMPI_REQUEST_NOT_FOUND_FENCED',false,NULL)
    RETURNING audit_event_id INTO v_audit_event_id;
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_FOUND','tombstoned',true,'audit_event_id',v_audit_event_id);
  END IF;

  IF v_req.reference IS DISTINCT FROM p_reference
     OR v_req.customer_phone_hash IS DISTINCT FROM p_customer_phone_hash THEN
    INSERT INTO public.storefront_wompi_request_cancel_audit(
      request_id,reference,customer_phone_hash,reason,result_state,result_code,released,observed_request_state
    ) VALUES (p_request_id,p_reference,p_customer_phone_hash,p_reason,'not_found',
      'WOMPI_REQUEST_OWNER_MISMATCH',false,v_req.state)
    RETURNING audit_event_id INTO v_audit_event_id;
    -- Avoid disclosing whether an unrelated request_id exists.
    RETURN jsonb_build_object('success',false,'code','WOMPI_REQUEST_NOT_FOUND','audit_event_id',v_audit_event_id);
  END IF;

  -- Reuse the existing transactional guards. It only releases the matching
  -- request's active/expired reservation and lock when no order, attempt,
  -- transaction, publication, or foreign lock makes cancellation ambiguous.
  v_result := public.cancel_storefront_wompi_checkout_request(p_request_id);
  v_result_state := coalesce(nullif(v_result->>'state',''),'unknown');
  v_result_code := coalesce(nullif(v_result->>'code',''),CASE v_result_state
    WHEN 'cancelled' THEN 'WOMPI_REQUEST_CANCELLED'
    WHEN 'terminal' THEN 'WOMPI_REQUEST_TERMINAL_PRESERVED'
    WHEN 'published' THEN 'WOMPI_REQUEST_PUBLISHED_PROTECTED'
    WHEN 'manual_recovery_required' THEN 'WOMPI_REQUEST_MANUAL_RECOVERY_REQUIRED'
    ELSE 'WOMPI_REQUEST_CANCEL_UNCONFIRMED'
  END);
  v_released := coalesce((v_result->>'released')::boolean,false);

  INSERT INTO public.storefront_wompi_request_cancel_audit(
    request_id,reference,customer_phone_hash,reason,result_state,result_code,released,observed_request_state
  ) VALUES (
    p_request_id,v_req.reference,v_req.customer_phone_hash,p_reason,
    CASE WHEN v_result_state IN ('cancelled','terminal','published','manual_recovery_required','not_found')
      THEN v_result_state ELSE 'unknown' END,
    v_result_code,v_released,v_req.state
  ) RETURNING audit_event_id INTO v_audit_event_id;

  RETURN coalesce(v_result,'{}'::jsonb)||jsonb_build_object(
    'audit_event_id',v_audit_event_id,'code',v_result_code
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.cancel_storefront_wompi_checkout_request_owned(uuid,text,text,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_storefront_wompi_checkout_request_owned(uuid,text,text,text)
  TO service_role;
COMMENT ON FUNCTION public.cancel_storefront_wompi_checkout_request_owned(uuid,text,text,text) IS
  'Validates request ownership and exact cancellation reason, calls the existing guarded cancellation routine, and writes an audit event atomically.';

COMMIT;