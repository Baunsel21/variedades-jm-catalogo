BEGIN;

-- Production-only durable inbox for checksum-verified Wompi transaction.updated events.
-- No card data, customer PII or full webhook payload is stored here.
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
  CONSTRAINT storefront_wompi_webhook_inbox_order_ck CHECK (order_reference IS NULL OR length(order_reference) BETWEEN 1 AND 120),
  CONSTRAINT storefront_wompi_webhook_inbox_status_ck CHECK (length(provider_status) BETWEEN 1 AND 40),
  CONSTRAINT storefront_wompi_webhook_inbox_amount_ck CHECK (amount_in_cents > 0),
  CONSTRAINT storefront_wompi_webhook_inbox_currency_ck CHECK (currency = 'COP'),
  CONSTRAINT storefront_wompi_webhook_inbox_environment_ck CHECK (environment = 'prod'),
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
  'Production-only durable inbox for checksum-verified Wompi transaction.updated events. Contains no card or customer PII; each transaction is provider-verified before order or inventory mutation.';
COMMENT ON COLUMN public.storefront_wompi_webhook_inbox.event_key IS
  'SHA-256 idempotency key derived from the signed provider event identity; repeated deliveries resolve to the same row.';
COMMENT ON COLUMN public.storefront_wompi_webhook_inbox.transaction_id IS
  'Candidate transaction identifier captured only after checksum verification. It remains untrusted until authenticated GET /v1/transactions/{id} confirms the binding.';

COMMIT;
