BEGIN;

CREATE TABLE public.storefront_wompi_webhook_inbox (
  event_key text PRIMARY KEY,
  transaction_id text NOT NULL,
  wompi_reference text NOT NULL,
  attempt_reference text,
  order_reference text,
  checkout_request_id uuid,
  provider_status text NOT NULL,
  amount_in_cents bigint NOT NULL,
  currency text NOT NULL,
  environment text NOT NULL,
  event_timestamp text NOT NULL,
  signature_checksum text NOT NULL,
  processing_state text NOT NULL DEFAULT 'captured',
  last_error_code text,
  received_at timestamptz NOT NULL DEFAULT now(),
  provider_verified_at timestamptz,
  processed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT storefront_wompi_webhook_inbox_key_ck CHECK (event_key ~ '^[0-9a-f]{64}$'),
  CONSTRAINT storefront_wompi_webhook_inbox_tx_ck CHECK (transaction_id ~ '^[A-Za-z0-9_-]{1,120}$'),
  CONSTRAINT storefront_wompi_webhook_inbox_ref_ck CHECK (wompi_reference ~ '^[A-Za-z0-9_-]{1,120}$'),
  CONSTRAINT storefront_wompi_webhook_inbox_attempt_ck CHECK (attempt_reference IS NULL OR attempt_reference ~ '^SW-[A-F0-9]{32}$'),
  CONSTRAINT storefront_wompi_webhook_inbox_order_ck CHECK (order_reference IS NULL OR order_reference ~ '^JMRES-[A-Z0-9-]{20,120}$'),
  CONSTRAINT storefront_wompi_webhook_inbox_status_ck CHECK (length(provider_status) BETWEEN 1 AND 40),
  CONSTRAINT storefront_wompi_webhook_inbox_amount_ck CHECK (amount_in_cents > 0),
  CONSTRAINT storefront_wompi_webhook_inbox_currency_ck CHECK (currency = 'COP'),
  CONSTRAINT storefront_wompi_webhook_inbox_environment_ck CHECK (environment IN ('prod','test')),
  CONSTRAINT storefront_wompi_webhook_inbox_timestamp_ck CHECK (length(event_timestamp) BETWEEN 1 AND 64),
  CONSTRAINT storefront_wompi_webhook_inbox_checksum_ck CHECK (signature_checksum ~ '^[0-9a-f]{64}$'),
  CONSTRAINT storefront_wompi_webhook_inbox_processing_ck CHECK (processing_state IN ('captured','bound','provider_verified','retryable','review','ignored','processed')),
  CONSTRAINT storefront_wompi_webhook_inbox_error_ck CHECK (last_error_code IS NULL OR length(last_error_code) BETWEEN 1 AND 100)
);

CREATE INDEX storefront_wompi_webhook_inbox_lookup_idx
  ON public.storefront_wompi_webhook_inbox(wompi_reference, environment, amount_in_cents, currency, transaction_id);
CREATE INDEX storefront_wompi_webhook_inbox_attempt_idx
  ON public.storefront_wompi_webhook_inbox(attempt_reference, received_at DESC)
  WHERE attempt_reference IS NOT NULL;

ALTER TABLE public.storefront_wompi_webhook_inbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.storefront_wompi_webhook_inbox FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.storefront_wompi_webhook_inbox TO service_role;

COMMENT ON TABLE public.storefront_wompi_webhook_inbox IS
  'Environment-isolated durable inbox for checksum-verified Wompi transaction.updated events (prod in Production, test in Sandbox). Contains no card or customer PII; candidate transaction IDs remain untrusted until confirmed against the authenticated Wompi API.';
COMMENT ON COLUMN public.storefront_wompi_webhook_inbox.event_key IS
  'SHA-256 idempotency key derived from the signed provider event identity and checksum.';
COMMENT ON COLUMN public.storefront_wompi_webhook_inbox.transaction_id IS
  'Candidate transaction ID captured only after checksum verification. It is not a payment decision until Wompi authenticated API verification succeeds.';

CREATE OR REPLACE FUNCTION public.read_storefront_wompi_return_state(
  p_request_id uuid,p_reference text,p_attempt_reference text,p_customer_phone_hash text
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
DECLARE
  v_result jsonb;
  v_request public.storefront_wompi_checkout_requests%ROWTYPE;
  v_safe boolean:=false;
  v_req_exp timestamptz;
  v_lock_exp timestamptz;
  v_res_exp timestamptz;
  v_res_start timestamptz;
  v_now timestamptz:=now();
BEGIN
  v_result:=public.read_storefront_wompi_return_state_base(
    p_request_id,p_reference,p_attempt_reference,p_customer_phone_hash
  );
  SELECT r.* INTO v_request
    FROM public.storefront_wompi_checkout_requests r
   WHERE r.request_id=p_request_id
     AND r.reference=p_reference
     AND r.attempt_reference=p_attempt_reference
     AND r.customer_phone_hash=lower(p_customer_phone_hash);

  IF FOUND AND coalesce((v_result->>'success')::boolean,false)
     AND v_result->>'reference'=p_reference
     AND v_result->>'checkoutRequestId'=p_request_id::text
     AND v_result->>'attemptReference'=p_attempt_reference THEN
    v_req_exp:=nullif(v_result->>'requestExpiresAt','')::timestamptz;
    v_lock_exp:=nullif(v_result->'lock'->>'expiresAt','')::timestamptz;
    v_res_exp:=nullif(v_result->'reservation'->>'expiresAt','')::timestamptz;
    v_res_start:=nullif(v_result->'reservation'->>'startedAt','')::timestamptz;

    v_safe:=v_request.state='published'
      AND v_request.cart_hash ~ '^[0-9a-f]{64}$'
      AND v_request.customer_phone_hash=lower(p_customer_phone_hash)
      AND v_result->>'requestState'='published'
      AND v_result->'attempt'->>'status'='INITIATED'
      AND v_result->'attempt'->>'environment'='prod'
      AND v_result->'attempt'->>'currency'='COP'
      AND nullif(v_result->'attempt'->>'transactionId','') IS NULL
      AND v_result->'order'->>'paymentStatus'='PENDING'
      AND nullif(v_result->'order'->>'transactionId','') IS NULL
      AND nullif(v_result->'lock'->>'transactionId','') IS NULL
      AND v_result->'lock'->>'status'='ACTIVE'
      AND coalesce((v_result->'lock'->>'reconciliationRequired')::boolean,true)=false
      AND coalesce((v_result->'order'->>'wompiReconciliationRequired')::boolean,true)=false
      AND coalesce((v_result->'order'->>'couponReconciliationRequired')::boolean,true)=false
      AND nullif(v_result->'attempt'->>'manualDisposition','') IS NULL
      AND v_result->'reservation'->>'state'='ACTIVE'
      AND coalesce((v_result->'reservation'->>'matchesOrder')::boolean,false)=true
      AND v_req_exp>v_now AND v_lock_exp>v_now AND v_res_exp>v_now
      AND v_res_start IS NOT NULL AND v_res_exp IS NOT NULL
      AND abs(extract(epoch FROM (v_res_exp-v_res_start))-600)<=1
      AND abs(extract(epoch FROM (v_req_exp-v_res_exp)))<=1
      AND abs(extract(epoch FROM (v_lock_exp-v_res_exp)))<=1
      AND NOT EXISTS (
        SELECT 1
          FROM public.storefront_wompi_payment_attempts other
          LEFT JOIN public.orders other_order ON other_order.reference=other.order_reference
          LEFT JOIN public.storefront_wompi_checkout_locks other_lock ON other_lock.reference=other.order_reference
         WHERE other.attempt_reference<>p_attempt_reference
           AND other.environment='prod'
           AND (
             other.checkout_request_id=p_request_id
             OR other.order_reference=p_reference
             OR (other.cart_hash=v_request.cart_hash
                 AND other.customer_phone_hash=v_request.customer_phone_hash)
           )
           AND (
             other.status IN ('INITIATED','PENDING','APPROVED','APPROVED_LATE')
             OR other.manual_disposition IS NOT NULL
             OR coalesce(other_order.wompi_reconciliation_required,false)
             OR coalesce(other_order.coupon_reconciliation_required,false)
             OR coalesce(other_lock.reconciliation_required,false)
           )
      )
      AND NOT EXISTS (
        SELECT 1
          FROM public.storefront_wompi_webhook_inbox AS inbox
         WHERE inbox.environment = 'prod'
           AND inbox.attempt_reference = p_attempt_reference
           AND inbox.amount_in_cents = v_request.amount_in_cents
           AND inbox.currency = 'COP'
           AND inbox.processing_state <> 'ignored'
      );
  END IF;

  RETURN coalesce(v_result,'{}'::jsonb)||jsonb_build_object('safeToResume',v_safe);
END;
$function$;

ALTER FUNCTION public.read_storefront_wompi_return_state(uuid,text,text,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.read_storefront_wompi_return_state(uuid,text,text,text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.read_storefront_wompi_return_state(uuid,text,text,text)
  TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
