DO $assert_return_inbox$
DECLARE
  v_before jsonb;
  v_blocked jsonb;
  v_ignored jsonb;
  v_request_id uuid := '90000000-0000-4000-8000-000000000001';
  v_reference text := 'JMRES-SCRATCH-WOMPI-RETURN-001';
  v_attempt_reference text := 'SW-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
BEGIN
  v_before:=public.read_storefront_wompi_return_state(v_request_id,v_reference,v_attempt_reference,repeat('a',64));
  IF v_before->>'safeToResume' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'El fixture válido debe permitir reanudar antes de recibir un evento: %',v_before;
  END IF;

  INSERT INTO public.storefront_wompi_webhook_inbox(
    event_key,transaction_id,wompi_reference,attempt_reference,provider_status,
    amount_in_cents,currency,environment,event_timestamp,signature_checksum,processing_state
  ) VALUES (
    repeat('c',64),'TX-SCRATCH-WOMPI-001',v_attempt_reference,v_attempt_reference,'PENDING',
    200000,'COP','prod','2026-12-16T00:00:00Z',repeat('d',64),'captured'
  );

  v_blocked:=public.read_storefront_wompi_return_state(v_request_id,v_reference,v_attempt_reference,repeat('a',64));
  IF v_blocked->>'safeToResume' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'Un evento Wompi firmado pendiente debe bloquear replay: %',v_blocked;
  END IF;

  UPDATE public.storefront_wompi_webhook_inbox SET processing_state='ignored'
   WHERE event_key=repeat('c',64);
  v_ignored:=public.read_storefront_wompi_return_state(v_request_id,v_reference,v_attempt_reference,repeat('a',64));
  IF v_ignored->>'safeToResume' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'Un evento explícitamente ignorado no debe bloquear replay: %',v_ignored;
  END IF;

  IF public.read_storefront_wompi_return_state(v_request_id,v_reference,v_attempt_reference,repeat('e',64))->>'success' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'El guard debe conservar la autorización del hash telefónico.';
  END IF;
END;
$assert_return_inbox$;
