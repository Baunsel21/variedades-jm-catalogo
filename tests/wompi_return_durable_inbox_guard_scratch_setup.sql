CREATE TABLE public.storefront_wompi_checkout_requests (
  request_id uuid PRIMARY KEY,
  reference text NOT NULL,
  attempt_reference text NOT NULL,
  customer_phone_hash text NOT NULL,
  cart_hash text NOT NULL,
  state text NOT NULL,
  amount_in_cents bigint NOT NULL
);
CREATE TABLE public.storefront_wompi_payment_attempts (
  attempt_reference text NOT NULL,
  environment text NOT NULL,
  checkout_request_id uuid,
  order_reference text,
  cart_hash text,
  customer_phone_hash text,
  status text NOT NULL,
  manual_disposition text
);
CREATE TABLE public.orders (
  reference text PRIMARY KEY,
  wompi_reconciliation_required boolean NOT NULL DEFAULT false,
  coupon_reconciliation_required boolean NOT NULL DEFAULT false
);
CREATE TABLE public.storefront_wompi_checkout_locks (
  reference text PRIMARY KEY,
  reconciliation_required boolean NOT NULL DEFAULT false
);

CREATE OR REPLACE FUNCTION public.read_storefront_wompi_return_state_base(
  p_request_id uuid,p_reference text,p_attempt_reference text,p_customer_phone_hash text
) RETURNS jsonb
LANGUAGE sql STABLE
AS $function$
  SELECT CASE WHEN p_customer_phone_hash=repeat('a',64) THEN
    jsonb_build_object(
      'success',true,
      'reference',p_reference,
      'checkoutRequestId',p_request_id::text,
      'attemptReference',p_attempt_reference,
      'requestState','published',
      'requestExpiresAt',(transaction_timestamp()+interval '5 minutes')::text,
      'attempt',jsonb_build_object('status','INITIATED','environment','prod','currency','COP','transactionId',NULL,'manualDisposition',NULL),
      'order',jsonb_build_object('paymentStatus','PENDING','transactionId',NULL,'wompiReconciliationRequired',false,'couponReconciliationRequired',false),
      'lock',jsonb_build_object('status','ACTIVE','expiresAt',(transaction_timestamp()+interval '5 minutes')::text,'transactionId',NULL,'reconciliationRequired',false),
      'reservation',jsonb_build_object('state','ACTIVE','startedAt',(transaction_timestamp()-interval '5 minutes')::text,'expiresAt',(transaction_timestamp()+interval '5 minutes')::text,'matchesOrder',true)
    )
  ELSE jsonb_build_object('success',false,'state','AMBIGUOUS') END;
$function$;

INSERT INTO public.storefront_wompi_checkout_requests(
  request_id,reference,attempt_reference,customer_phone_hash,cart_hash,state,amount_in_cents
) VALUES (
  '90000000-0000-4000-8000-000000000001',
  'JMRES-SCRATCH-WOMPI-RETURN-001',
  'SW-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  repeat('a',64),
  repeat('b',64),
  'published',
  200000
);
