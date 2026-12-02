-- Disposable scratch-only fixture: reproduce the legacy Sandbox expiry event that
-- must not be rewritten as an administrator's Wompi dashboard attestation.
INSERT INTO public.storefront_wompi_recovery_audit(
  order_reference,admin_user_id,action,attestation_source,attested_at
) VALUES (
  'SBX-'||repeat('F',32),
  '0b0a0c0d-0000-4000-8000-000000000001',
  'EXPIRED_BEFORE_SUBMISSION',
  'HOSTED_CHECKOUT_EXPIRED_BEFORE_CARD_SUBMISSION',
  now()-interval '7 days'
);
