\set ON_ERROR_STOP on
CREATE TABLE public.storefront_wompi_payment_attempts(
  attempt_reference text PRIMARY KEY,
  environment text NOT NULL DEFAULT 'prod'::text
);
INSERT INTO public.storefront_wompi_payment_attempts(attempt_reference)
VALUES ('existing-attempt');
\ir ../supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261209033000_sandbox_wompi_test_environment_default_20261209.sql
\ir ../supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261209033000_sandbox_wompi_test_environment_default_20261209.sql

DO $verify_default$
BEGIN
  IF (SELECT environment FROM public.storefront_wompi_payment_attempts WHERE attempt_reference='existing-attempt')<>'prod' THEN
    RAISE EXCEPTION 'TEST FAILED: migration changed an existing payment-attempt row';
  END IF;
  INSERT INTO public.storefront_wompi_payment_attempts(attempt_reference) VALUES ('new-default-attempt');
  IF (SELECT environment FROM public.storefront_wompi_payment_attempts WHERE attempt_reference='new-default-attempt')<>'test' THEN
    RAISE EXCEPTION 'TEST FAILED: new Wompi attempt did not default to test';
  END IF;
  INSERT INTO public.storefront_wompi_payment_attempts(attempt_reference,environment) VALUES ('explicit-test-attempt','test');
  IF (SELECT environment FROM public.storefront_wompi_payment_attempts WHERE attempt_reference='explicit-test-attempt')<>'test' THEN
    RAISE EXCEPTION 'TEST FAILED: explicit Sandbox environment was changed';
  END IF;
END
$verify_default$;

SELECT 'PASS wompi_test_environment_default_scratch_regression' AS result;
