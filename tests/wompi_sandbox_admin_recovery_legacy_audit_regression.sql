-- Applied only to a disposable local PostgreSQL 17 database by the matching runner.
DO $regression$
DECLARE
  v_legacy public.storefront_wompi_recovery_audit%ROWTYPE;
BEGIN
  SELECT * INTO v_legacy
  FROM public.storefront_wompi_recovery_audit
  WHERE order_reference='SBX-'||repeat('F',32)
    AND action='EXPIRED_BEFORE_SUBMISSION';

  IF NOT FOUND
     OR v_legacy.attestation_source IS DISTINCT FROM 'HOSTED_CHECKOUT_EXPIRED_BEFORE_CARD_SUBMISSION'
     OR v_legacy.project_id IS NOT NULL
     OR v_legacy.environment IS NOT NULL
     OR v_legacy.verification_method IS NOT NULL
     OR v_legacy.attestation_type IS NOT NULL
     OR v_legacy.admin_result IS NOT NULL
     OR v_legacy.wompi_reference IS NOT NULL
     OR v_legacy.amount_in_cents IS NOT NULL
     OR v_legacy.currency IS NOT NULL
     OR v_legacy.confirm_exact_search IS NOT NULL
     OR v_legacy.confirm_no_transaction IS NOT NULL
     OR v_legacy.support_reference IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL: historical expiry audit was lost or mislabeled as a manual attestation: %',row_to_json(v_legacy);
  END IF;

  RAISE NOTICE 'PASS: legacy Sandbox expiry audit source and null administrator-attestation metadata were preserved.';
END
$regression$;
