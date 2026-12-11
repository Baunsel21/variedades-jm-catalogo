\set ON_ERROR_STOP on

DO $catalog_contract$
DECLARE
  v_oid oid;
  v_owner text;
  v_security_definer boolean;
  v_volatile "char";
  v_config text[];
  v_acl aclitem[];
BEGIN
  SELECT p.oid,pg_catalog.pg_get_userbyid(p.proowner),p.prosecdef,p.provolatile,p.proconfig,p.proacl
    INTO v_oid,v_owner,v_security_definer,v_volatile,v_config,v_acl
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='public'
     AND p.proname='read_storefront_wompi_return_state'
     AND p.pronargs=4
     AND p.proargtypes[0]='uuid'::regtype
     AND p.proargtypes[1]='text'::regtype
     AND p.proargtypes[2]='text'::regtype
     AND p.proargtypes[3]='text'::regtype;
  IF v_oid IS NULL THEN RAISE EXCEPTION 'RPC candidata no creada'; END IF;
  IF v_owner IS DISTINCT FROM 'postgres' THEN RAISE EXCEPTION 'owner incorrecto: %',v_owner; END IF;
  IF v_security_definer IS DISTINCT FROM true THEN RAISE EXCEPTION 'RPC no es SECURITY DEFINER'; END IF;
  IF v_volatile IS DISTINCT FROM 's' THEN RAISE EXCEPTION 'RPC no es STABLE/read-only'; END IF;
  IF NOT ('search_path=pg_catalog, public, pg_temp'=ANY(coalesce(v_config,ARRAY[]::text[]))) THEN
    RAISE EXCEPTION 'search_path inseguro/inesperado: %',v_config;
  END IF;
  IF NOT pg_catalog.has_function_privilege('service_role',v_oid,'EXECUTE') THEN
    RAISE EXCEPTION 'service_role no tiene EXECUTE en RPC';
  END IF;
  IF pg_catalog.has_function_privilege('anon',v_oid,'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated',v_oid,'EXECUTE') THEN
    RAISE EXCEPTION 'RPC concede EXECUTE fuera de service_role';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.aclexplode(v_acl) AS grant_entry
     WHERE grant_entry.privilege_type='EXECUTE'
       AND grant_entry.grantee NOT IN (
         (SELECT oid FROM pg_catalog.pg_roles WHERE rolname='postgres'),
         (SELECT oid FROM pg_catalog.pg_roles WHERE rolname='service_role')
       )
  ) THEN
    RAISE EXCEPTION 'ACL de la RPC contiene otro destinatario EXECUTE: %',v_acl;
  END IF;
  IF NOT pg_catalog.has_function_privilege('postgres','public._storefront_coupon_normalized_phone(text)','EXECUTE') THEN
    RAISE EXCEPTION 'postgres no puede ejecutar helper de teléfono';
  END IF;
  IF pg_catalog.has_function_privilege('service_role','public._storefront_coupon_normalized_phone(text)','EXECUTE') THEN
    RAISE EXCEPTION 'service_role tiene permiso directo inesperado sobre helper';
  END IF;
END;
$catalog_contract$;

DO $approved_guard_catalog$
DECLARE
  v_oid oid;
  v_owner text;
  v_security_definer boolean;
  v_volatile "char";
  v_config text[];
  v_acl aclitem[];
BEGIN
  SELECT p.oid,pg_catalog.pg_get_userbyid(p.proowner),p.prosecdef,p.provolatile,p.proconfig,p.proacl
    INTO v_oid,v_owner,v_security_definer,v_volatile,v_config,v_acl
    FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='public' AND p.proname='list_wompi_checkout_guard_orders_for_phone' AND p.pronargs=1;
  IF v_oid IS NULL OR v_owner IS DISTINCT FROM 'postgres' OR v_security_definer IS DISTINCT FROM true
     OR v_volatile IS DISTINCT FROM 's'
     OR NOT ('search_path=pg_catalog, public, pg_temp'=ANY(coalesce(v_config,ARRAY[]::text[]))) THEN
    RAISE EXCEPTION 'guard APPROVED owner/SECURITY DEFINER/STABLE/search_path incorrect: %, %, %, %',v_owner,v_security_definer,v_volatile,v_config;
  END IF;
  IF NOT pg_catalog.has_function_privilege('service_role',v_oid,'EXECUTE')
     OR pg_catalog.has_function_privilege('anon',v_oid,'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated',v_oid,'EXECUTE') THEN
    RAISE EXCEPTION 'guard APPROVED no está limitado a service_role';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.aclexplode(v_acl) AS grant_entry
     WHERE grant_entry.privilege_type='EXECUTE'
       AND grant_entry.grantee NOT IN (
         (SELECT oid FROM pg_catalog.pg_roles WHERE rolname='postgres'),
         (SELECT oid FROM pg_catalog.pg_roles WHERE rolname='service_role')
       )
  ) THEN RAISE EXCEPTION 'guard APPROVED ACL contiene otro destinatario EXECUTE: %',v_acl; END IF;
END;
$approved_guard_catalog$;

CREATE TEMP TABLE _wompi_state_before ON COMMIT PRESERVE ROWS AS
SELECT jsonb_build_object(
  'orders',(SELECT coalesce(jsonb_agg(to_jsonb(o) ORDER BY o.reference),'[]'::jsonb) FROM public.orders o),
  'products',(SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY p.id),'[]'::jsonb) FROM public.products p),
  'inventory_reservations',(SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.id),'[]'::jsonb) FROM public.inventory_reservations r),
  'requests',(SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.request_id),'[]'::jsonb) FROM public.storefront_wompi_checkout_requests q),
  'attempts',(SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.attempt_reference),'[]'::jsonb) FROM public.storefront_wompi_payment_attempts a),
  'locks',(SELECT coalesce(jsonb_agg(to_jsonb(l) ORDER BY l.reference),'[]'::jsonb) FROM public.storefront_wompi_checkout_locks l),
  'coupons',(SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.id),'[]'::jsonb) FROM public.storefront_coupons c),
  'coupon_redemptions',(SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.id),'[]'::jsonb) FROM public.storefront_coupon_redemptions c)
) AS snapshot;

BEGIN TRANSACTION ISOLATION LEVEL READ COMMITTED READ ONLY;
SET LOCAL ROLE service_role;
DO $rpc_behavior$
DECLARE
  c record;
  v_result jsonb;
  v_request_id uuid;
  v_reference text;
  v_attempt_reference text;
  v_phone_hash text;
  v_guard jsonb;
BEGIN
  IF current_user IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'RPC test must execute as service_role, actual=%',current_user;
  END IF;
  IF current_setting('transaction_read_only') IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'RPC test transaction is not READ ONLY';
  END IF;

  v_guard:=public.list_wompi_checkout_guard_orders_for_phone('0000000005');
  IF v_guard->>'success' IS DISTINCT FROM 'true'
     OR jsonb_array_length(v_guard->'orders')<>1
     OR v_guard->'orders'->0->>'payment_status' IS DISTINCT FROM 'APPROVED' THEN
    RAISE EXCEPTION 'guard no recuperó la única orden APPROVED del teléfono sintético: %',v_guard;
  END IF;
  v_guard:=public.list_wompi_checkout_guard_orders_for_phone('not-a-phone');
  IF v_guard->>'success' IS DISTINCT FROM 'false' OR v_guard->>'code' IS DISTINCT FROM 'WOMPI_PHONE_INVALID' THEN
    RAISE EXCEPTION 'guard no rechazó teléfono inválido: %',v_guard;
  END IF;

  -- Terminal status plus a live original reservation is not enough: the full
  -- terminal grace must elapse before another payment attempt can be authorized.
  FOR c IN
    SELECT * FROM (VALUES
      (1,'DECLINED',false,false,'ACTIVE'),
      (2,'ERROR',false,false,'ACTIVE'),
      (3,'VOIDED',false,false,'ACTIVE'),
      (4,'PENDING',false,false,'ACTIVE'),
      (5,'APPROVED',false,false,'CONVERTED'),
      (6,'APPROVED_LATE',false,false,'ACTIVE'),
      (16,'INITIATED',false,false,'ACTIVE'),
      (20,'DECLINED',false,true,'EXPIRED'),
      (21,'DECLINED',false,false,'EXPIRED'),
      (22,'DECLINED',false,false,'EXPIRED'),
      (23,'DECLINED',false,false,'EXPIRED'),
      (24,'DECLINED',false,false,'EXPIRED'),
      (25,'DECLINED',false,false,'EXPIRED'),
      (26,'DECLINED',false,true,'EXPIRED')
    ) AS expected(n,status,safe_to_retry,safe_to_renew,reservation_state)
  LOOP
    v_request_id := format('90000000-0000-4000-8000-%s',lpad(c.n::text,12,'0'))::uuid;
    v_reference := CASE WHEN c.n=1 THEN 'SBX-00000000000000000000000000000001'
      ELSE format('JMRES-SCRATCH-RETURN-STATE-%s',lpad(c.n::text,4,'0')) END;
    v_attempt_reference := 'SW-'||upper(replace(v_request_id::text,'-',''));
    v_phone_hash := CASE c.n
      WHEN 1 THEN 'd073dd6208f76179423b603e44fd2f5e5cd82b8507dac3ba2ceb2b3de3300cff'
      WHEN 2 THEN 'd6259ed3f72a8f9ce7b1fc9bdbf3af20c04321f06d5f58616f09fd445282c3f0'
      WHEN 3 THEN 'cd77dbd1dd926d790794f8f0d99bcebef132bdd2ed42d2ee67ccc2cf9d961252'
      WHEN 4 THEN '0566bdf3211c82c54d3c01bcb83d7419ac6bb6d9b1c485e7c291dcfe0332130c'
      WHEN 5 THEN 'de9e160d30f3bec851391df3a64b9a0235c3009bceaaf9378c490a7d2e3e1024'
      WHEN 6 THEN '82c8bf8373b02994e08562aa83a8063eab7adc28c296a80cd72f751a1eebf65c'
      WHEN 16 THEN '6f8c325d7553bb3aa63cdffeca6797b4f60c74a8b797dae2ee0c18c397c46196'
      ELSE encode(extensions.digest(lpad(c.n::text,10,'0'),'sha256'),'hex')
    END;
    v_result := public.read_storefront_wompi_return_state(
      v_request_id,v_reference,v_attempt_reference,v_phone_hash
    );
    IF v_result->>'success' IS DISTINCT FROM 'true'
       OR v_result->'attempt'->>'status' IS DISTINCT FROM c.status
       OR v_result->'reservation'->>'state' IS DISTINCT FROM c.reservation_state
       OR v_result->>'safeToRetry' IS DISTINCT FROM c.safe_to_retry::text
       OR v_result->>'safeToRenew' IS DISTINCT FROM c.safe_to_renew::text THEN
      RAISE EXCEPTION 'Matriz de estado falló (n=%, esperado=%, retry=%, renew=%): %',
        c.n,c.status,c.safe_to_retry,c.safe_to_renew,v_result;
    END IF;
    IF v_result->>'reference' IS DISTINCT FROM v_reference
       OR v_result->>'checkoutRequestId' IS DISTINCT FROM v_request_id::text
       OR v_result->>'attemptReference' IS DISTINCT FROM v_attempt_reference THEN
      RAISE EXCEPTION 'RPC devolvió vínculos inconsistentes (n=%): %',c.n,v_result;
    END IF;
    IF c.n=6 AND (
      v_result->'order'->>'paymentStatus' IS DISTINCT FROM 'PENDING'
      OR v_result->'order'->>'wompiReconciliationRequired' IS DISTINCT FROM 'true'
      OR v_result->'lock'->>'reconciliationRequired' IS DISTINCT FROM 'true'
    ) THEN
      RAISE EXCEPTION 'APPROVED_LATE no permanece bloqueado para conciliación: %',v_result;
    END IF;
    IF c.n=1 AND (
      (v_result->'reservation'->>'expiresAt')::timestamptz-
        (v_result->'reservation'->>'startedAt')::timestamptz <> interval '10 minutes'
    ) THEN
      RAISE EXCEPTION 'La reserva original no conserva TTL/start/end de 600 segundos: %',v_result->'reservation';
    END IF;
    IF c.n=20 AND (
      (v_result->'reservation'->>'expiresAt')::timestamptz-
        (v_result->'reservation'->>'startedAt')::timestamptz <> interval '10 minutes'
      OR (v_result->>'requestExpiresAt')::timestamptz>now()
      OR (v_result->'lock'->>'expiresAt')::timestamptz>now()
      OR (v_result->'attempt'->>'terminalAt')::timestamptz+interval '15 minutes'>now()
      OR (v_result->'lock'->>'terminalAt')::timestamptz+interval '15 minutes'>now()
      OR v_result->>'safeToRenew' IS DISTINCT FROM 'true'
    ) THEN RAISE EXCEPTION 'safeToRenew no esperó expiración+gracia o alteró el TTL original: %',v_result; END IF;
    IF c.n IN (1,2,3) AND (
      v_result->'reservation'->>'state' IS DISTINCT FROM 'ACTIVE'
      OR (v_result->'attempt'->>'terminalAt')::timestamptz+interval '15 minutes'<=now()
      OR (v_result->'lock'->>'terminalAt')::timestamptz+interval '15 minutes'<=now()
      OR v_result->>'safeToRetry' IS DISTINCT FROM 'false'
    ) THEN RAISE EXCEPTION 'reserva vigente dentro de terminal_grace permitió un reintento: %',v_result; END IF;
    IF c.n=21 AND (
      v_result->'reservation'->>'state' IS DISTINCT FROM 'EXPIRED'
      OR (v_result->'attempt'->>'terminalAt')::timestamptz+interval '15 minutes'<=now()
      OR v_result->>'safeToRenew' IS DISTINCT FROM 'false'
    ) THEN RAISE EXCEPTION 'reserva vencida antes del fin de terminal_grace permitió renovación: %',v_result; END IF;
    IF c.n=24 AND (
      v_result->'reservation'->>'state' IS DISTINCT FROM 'EXPIRED'
      OR (v_result->'attempt'->>'terminalAt')::timestamptz+interval '15 minutes'>now()
      OR (v_result->'lock'->>'expiresAt')::timestamptz<=now()
      OR v_result->>'safeToRenew' IS DISTINCT FROM 'false'
    ) THEN RAISE EXCEPTION 'lock anterior vigente permitió renovar aunque la reserva y la gracia vencieron: %',v_result; END IF;
    IF c.n IN (25,26) AND (
      (v_result->>'terminalAt')::timestamptz IS DISTINCT FROM greatest(
        (v_result->'attempt'->>'terminalAt')::timestamptz,
        (v_result->'lock'->>'terminalAt')::timestamptz)
      OR (v_result->>'terminalGraceUntil')::timestamptz IS DISTINCT FROM
        greatest((v_result->'attempt'->>'terminalAt')::timestamptz,
          (v_result->'lock'->>'terminalAt')::timestamptz)+interval '15 minutes'
    ) THEN RAISE EXCEPTION 'RPC no expuso max(attempt.terminal_at,lock.terminal_at)+15m para el caso %: %',c.n,v_result; END IF;
    IF c.n=25 AND (v_result->>'safeToRenew' IS DISTINCT FROM 'false'
       OR (v_result->>'terminalGraceUntil')::timestamptz<=now()) THEN
      RAISE EXCEPTION 'timestamp terminal del lock más reciente no bloqueó la renovación por 15 minutos: %',v_result;
    END IF;
    IF c.n=26 AND (v_result->>'safeToRenew' IS DISTINCT FROM 'true'
       OR (v_result->>'terminalGraceUntil')::timestamptz>now()) THEN
      RAISE EXCEPTION 'gracia canónica vencida no habilitó solo una reserva nueva: %',v_result;
    END IF;
  END LOOP;

  -- Malformed selectors are rejected before lookup.
  v_result := public.read_storefront_wompi_return_state(
    NULL,'SBX-00000000000000000000000000000001','SW-90000000000040008000000000000001',
    'd073dd6208f76179423b603e44fd2f5e5cd82b8507dac3ba2ceb2b3de3300cff'
  );
  IF v_result->>'code' IS DISTINCT FROM 'WOMPI_RETURN_STATE_INPUT_INVALID' THEN
    RAISE EXCEPTION 'request_id nulo no rechazado: %',v_result;
  END IF;
  v_result := public.read_storefront_wompi_return_state(
    '90000000-0000-4000-8000-000000000001','invalid reference',
    'SW-90000000000040008000000000000001',
    'd073dd6208f76179423b603e44fd2f5e5cd82b8507dac3ba2ceb2b3de3300cff'
  );
  IF v_result->>'code' IS DISTINCT FROM 'WOMPI_RETURN_STATE_INPUT_INVALID' THEN
    RAISE EXCEPTION 'reference con formato inválido no rechazada: %',v_result;
  END IF;
  v_result := public.read_storefront_wompi_return_state(
    '90000000-0000-4000-8000-000000000001','SBX-00000000000000000000000000000001',
    'SW-NOT-A-VALID-ATTEMPT-REFERENCE','d073dd6208f76179423b603e44fd2f5e5cd82b8507dac3ba2ceb2b3de3300cff'
  );
  IF v_result->>'code' IS DISTINCT FROM 'WOMPI_RETURN_STATE_INPUT_INVALID' THEN
    RAISE EXCEPTION 'attempt_reference con formato inválido no rechazada: %',v_result;
  END IF;

  -- Well-formed but mismatched reference, attempt, and phone hash are generic
  -- session-unverified responses and never expose another session's details.
  v_result := public.read_storefront_wompi_return_state(
    '90000000-0000-4000-8000-000000000001','JMRES-SCRATCH-RETURN-STATE-9999',
    'SW-90000000000040008000000000000001',
    'd073dd6208f76179423b603e44fd2f5e5cd82b8507dac3ba2ceb2b3de3300cff'
  );
  IF v_result->>'code' IS DISTINCT FROM 'WOMPI_RETURN_SESSION_UNVERIFIED' THEN
    RAISE EXCEPTION 'reference discordante no quedó sin verificar: %',v_result;
  END IF;
  v_result := public.read_storefront_wompi_return_state(
    '90000000-0000-4000-8000-000000000001','SBX-00000000000000000000000000000001',
    'SW-90000000000040008000000000000002',
    'd073dd6208f76179423b603e44fd2f5e5cd82b8507dac3ba2ceb2b3de3300cff'
  );
  IF v_result->>'code' IS DISTINCT FROM 'WOMPI_RETURN_SESSION_UNVERIFIED' THEN
    RAISE EXCEPTION 'attempt discordante no quedó sin verificar: %',v_result;
  END IF;
  v_result := public.read_storefront_wompi_return_state(
    '90000000-0000-4000-8000-000000000001','SBX-00000000000000000000000000000001',
    'SW-90000000000040008000000000000001',
    'd6259ed3f72a8f9ce7b1fc9bdbf3af20c04321f06d5f58616f09fd445282c3f0'
  );
  IF v_result->>'code' IS DISTINCT FROM 'WOMPI_RETURN_SESSION_UNVERIFIED' THEN
    RAISE EXCEPTION 'hash de teléfono incorrecto no quedó sin verificar: %',v_result;
  END IF;

  v_result := public.read_storefront_wompi_return_state(
    '90000000-0000-4000-8000-000000000008','JMRES-SCRATCH-RETURN-STATE-0008',
    'SW-90000000000040008000000000000008',
    'cf17fbd5f0d7dcdeb8ebfb4fa913b0bc7cb518c97213e3f6be39994f711ac6d2'
  );
  IF v_result->>'code' IS DISTINCT FROM 'WOMPI_RETURN_ORDER_UNVERIFIED' THEN
    RAISE EXCEPTION 'pedido discordante no fue rechazado: %',v_result;
  END IF;
  v_result := public.read_storefront_wompi_return_state(
    '90000000-0000-4000-8000-000000000009','JMRES-SCRATCH-RETURN-STATE-0009',
    'SW-90000000000040008000000000000009',
    '6e407e0e2f82994cfb808ef7c13a58adc00cc6c323837bd0ec9ed379eeba0df5'
  );
  IF v_result->>'code' IS DISTINCT FROM 'WOMPI_RETURN_RESERVATION_MISMATCH' THEN
    RAISE EXCEPTION 'reserva discordante no fue rechazada: %',v_result;
  END IF;

  -- Original reservation expiry is read, not treated as a terminal provider
  -- result; it is returned as EXPIRED and cannot make retry safe.
  v_result := public.read_storefront_wompi_return_state(
    '90000000-0000-4000-8000-000000000007','JMRES-SCRATCH-RETURN-STATE-0007',
    'SW-90000000000040008000000000000007',
    '65dce15efcc4d6723545fe14052bf6803141c0237d5b576732bc35b23ea435a5'
  );
  IF v_result->>'success' IS DISTINCT FROM 'true'
     OR v_result->'reservation'->>'state' IS DISTINCT FROM 'EXPIRED'
     OR v_result->>'safeToRetry' IS DISTINCT FROM 'false'
     OR (v_result->>'requestExpiresAt')::timestamptz<=now()
     OR (v_result->'lock'->>'expiresAt')::timestamptz<=now() THEN
    RAISE EXCEPTION 'reserva vencida no bloqueó retry por sí sola o quedó mal representada: %',v_result;
  END IF;

  v_result := public.read_storefront_wompi_return_state(
    '90000000-0000-4000-8000-000000000018','JMRES-SCRATCH-RETURN-STATE-0018',
    'SW-90000000000040008000000000000018',
    '5083c40379b41da277e81589f825fe2f31122b550ce7bc1a56d5c7c85f58733c'
  );
  IF v_result->>'success' IS DISTINCT FROM 'true'
     OR v_result->'reservation'->>'state' IS DISTINCT FROM 'ACTIVE'
     OR v_result->>'safeToRetry' IS DISTINCT FROM 'false'
     OR (v_result->>'requestExpiresAt')::timestamptz>now()
     OR (v_result->'lock'->>'expiresAt')::timestamptz<=now() THEN
    RAISE EXCEPTION 'request vencido no bloqueó retry de manera aislada: %',v_result;
  END IF;

  v_result := public.read_storefront_wompi_return_state(
    '90000000-0000-4000-8000-000000000019','JMRES-SCRATCH-RETURN-STATE-0019',
    'SW-90000000000040008000000000000019',
    'a76ddd7286bbfd7c009998adbe10eb297a8e638f23f9fab9efca74c88582b8e1'
  );
  IF v_result->>'success' IS DISTINCT FROM 'true'
     OR v_result->'reservation'->>'state' IS DISTINCT FROM 'ACTIVE'
     OR v_result->>'safeToRetry' IS DISTINCT FROM 'false'
     OR (v_result->>'requestExpiresAt')::timestamptz<=now()
     OR (v_result->'lock'->>'expiresAt')::timestamptz>now() THEN
    RAISE EXCEPTION 'lock vencido no bloqueó retry de manera aislada: %',v_result;
  END IF;

  -- A second pending attempt for the same request/reference blocks the otherwise
  -- eligible DECLINED attempt.
  v_result := public.read_storefront_wompi_return_state(
    '90000000-0000-4000-8000-000000000010','JMRES-SCRATCH-RETURN-STATE-0010',
    'SW-90000000000040008000000000000010',
    'ad2b4e3269b2a6651f1235ba771acb8d21a622eee631206581e4566b65888253'
  );
  IF v_result->>'success' IS DISTINCT FROM 'true' OR v_result->>'safeToRetry' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'segundo intento activo no bloqueó retry: %',v_result;
  END IF;

  -- Current-order reconciliation flags, current lock reconciliation,
  -- other-order reconciliation, other-lock reconciliation, and manual
  -- disposition each independently veto retry.
  FOR c IN SELECT * FROM (VALUES
    (11,'72f72c55afc58b177ca101b98c16b1dfa2b90f16c5619bfaa34cae0c90960fd3'),
    (12,'8ac4f9a7dc186b511cfb234d9bc12760db031af06811aa9206b435582e3ee489'),
    (13,'9aad21f8f8592aa9d9af5e506009d398b6f4729436329f7102a344876b7e9037'),
    (14,'0d3deb1b26515c0b5c53c837c2b9777041e8bbfa5deb7d1dbe9cce1b0fb0ceae'),
    (15,'f7e2dd1882cb4e27982b26096de5018371645d3ec3cb3ad6fb4648e3daaa6537'),
    (17,'b59769cb9052f6a39b8fea36e8dc68007a4c73283a1bf5e5846be63769f66fa5')
  ) AS vetoes(n,phone_hash)
  LOOP
    v_request_id := format('90000000-0000-4000-8000-%s',lpad(c.n::text,12,'0'))::uuid;
    v_reference := format('JMRES-SCRATCH-RETURN-STATE-%s',lpad(c.n::text,4,'0'));
    v_attempt_reference := 'SW-'||upper(replace(v_request_id::text,'-',''));
    v_result := public.read_storefront_wompi_return_state(
      v_request_id,v_reference,v_attempt_reference,c.phone_hash
    );
    IF v_result->>'success' IS DISTINCT FROM 'true' OR v_result->>'safeToRetry' IS DISTINCT FROM 'false' THEN
      RAISE EXCEPTION 'barrera de conciliación/manual no bloqueó retry (n=%): %',c.n,v_result;
    END IF;
  END LOOP;

  -- Resume a published Sandbox request only when its first attempt never became
  -- a transaction and its original, synchronized reservation is still active.
  v_result := public.read_storefront_wompi_return_state(
    '90000000-0000-4000-8000-000000000027','JMRES-SCRATCH-RETURN-STATE-0027',
    'SW-90000000000040008000000000000027',
    encode(extensions.digest('0000000027','sha256'),'hex')
  );
  IF v_result->>'success' IS DISTINCT FROM 'true'
     OR v_result->>'safeToResume' IS DISTINCT FROM 'true'
     OR v_result->'attempt'->>'status' IS DISTINCT FROM 'INITIATED'
     OR v_result->'attempt'->>'transactionId' IS NOT NULL
     OR v_result->'order'->>'paymentStatus' IS DISTINCT FROM 'PENDING'
     OR v_result->'order'->>'transactionId' IS NOT NULL
     OR v_result->'lock'->>'transactionId' IS NOT NULL
     OR v_result->'reservation'->>'state' IS DISTINCT FROM 'ACTIVE'
     OR (v_result->'reservation'->>'expiresAt')::timestamptz-
        (v_result->'reservation'->>'startedAt')::timestamptz <> interval '10 minutes'
     OR (v_result->>'requestExpiresAt')::timestamptz IS DISTINCT FROM
        (v_result->'reservation'->>'expiresAt')::timestamptz
     OR (v_result->'lock'->>'expiresAt')::timestamptz IS DISTINCT FROM
        (v_result->'reservation'->>'expiresAt')::timestamptz THEN
    RAISE EXCEPTION 'Sandbox no pudo reanudar el mismo hold de 600 segundos: %',v_result;
  END IF;
END;
$rpc_behavior$;
COMMIT;

DO $resume_published_request$
DECLARE
  v_request public.storefront_wompi_checkout_requests%ROWTYPE;
  v_result jsonb;
  v_cycle integer;
BEGIN
  SELECT * INTO v_request FROM public.storefront_wompi_checkout_requests
   WHERE request_id='90000000-0000-4000-8000-000000000027';

  -- Simulate three consecutive browser returns before Wompi creates a transaction.
  -- Every replay must reuse the original order reference, request, attempt and
  -- exact reservation expiry; it must never create a second attempt or renew TTL.
  FOR v_cycle IN 1..3 LOOP
    v_result:=public.publish_storefront_wompi_checkout_request(
      v_request.request_id,v_request.snapshot_hash,v_request.attempt_reference,
      v_request.amount_in_cents,v_request.expires_at
    );
    IF v_result->>'success' IS DISTINCT FROM 'true'
       OR v_result->>'idempotent' IS DISTINCT FROM 'true'
       OR v_result->>'reference' IS DISTINCT FROM v_request.reference
       OR v_result->>'attempt_reference' IS DISTINCT FROM v_request.attempt_reference
       OR (v_result->>'expires_at')::timestamptz IS DISTINCT FROM v_request.expires_at THEN
      RAISE EXCEPTION 'Sandbox replay % no republicó idempotentemente la misma solicitud: %',v_cycle,v_result;
    END IF;

    v_result:=public.start_storefront_wompi_checkout_request(
      v_request.request_id,v_request.reference,v_request.snapshot_hash,
      v_request.cart_hash,v_request.customer_phone_hash
    );
    IF v_result->>'success' IS DISTINCT FROM 'true'
       OR v_result->>'replay_ready' IS DISTINCT FROM 'true'
       OR v_result->>'request_state' IS DISTINCT FROM 'published'
       OR v_result->>'reference' IS DISTINCT FROM v_request.reference
       OR v_result->>'attempt_reference' IS DISTINCT FROM v_request.attempt_reference
       OR (v_result->>'expires_at')::timestamptz IS DISTINCT FROM v_request.expires_at THEN
      RAISE EXCEPTION 'Sandbox replay % no devolvió el mismo checkout/reserva: %',v_cycle,v_result;
    END IF;
  END LOOP;

  -- An already-recorded provider transaction in the webhook inbox vetoes resume,
  -- even if the payment-attempt and order rows have not been synchronized yet.
  INSERT INTO public.storefront_wompi_webhook_inbox(
    event_key,transaction_id,wompi_reference,attempt_reference,order_reference,
    checkout_request_id,provider_status,amount_in_cents,currency,environment,
    event_timestamp,signature_checksum,processing_state
  ) VALUES (
    'WOMPI-SCRATCH-RESUME-TX-27','TX-SCRATCH-RESUME-27',
    v_request.attempt_reference,v_request.attempt_reference,v_request.reference,
    v_request.request_id,'PENDING',v_request.amount_in_cents,'COP','test',
    to_char(now(),'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),repeat('a',64),'received'
  );

  v_result:=public.read_storefront_wompi_return_state(
    v_request.request_id,v_request.reference,v_request.attempt_reference,v_request.customer_phone_hash
  );
  IF v_result->>'safeToResume' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'Webhook inbox con transaction_id no bloqueó safeToResume: %',v_result;
  END IF;
  v_result:=public.start_storefront_wompi_checkout_request(
    v_request.request_id,v_request.reference,v_request.snapshot_hash,
    v_request.cart_hash,v_request.customer_phone_hash
  );
  IF v_result->>'success' IS DISTINCT FROM 'false'
     OR v_result->>'code' IS DISTINCT FROM 'WOMPI_REQUEST_NOT_REPLAYABLE' THEN
    RAISE EXCEPTION 'Sandbox permitió replay pese a webhook inbox con transaction_id: %',v_result;
  END IF;

  SELECT * INTO v_request FROM public.storefront_wompi_checkout_requests
   WHERE request_id='90000000-0000-4000-8000-000000000016';
  v_result:=public.start_storefront_wompi_checkout_request(
    v_request.request_id,v_request.reference,v_request.snapshot_hash,
    v_request.cart_hash,v_request.customer_phone_hash
  );
  IF v_result->>'success' IS DISTINCT FROM 'false'
     OR v_result->>'code' IS DISTINCT FROM 'WOMPI_REQUEST_NOT_REPLAYABLE' THEN
    RAISE EXCEPTION 'Sandbox permitió replay de una solicitud con transaction_id: %',v_result;
  END IF;
END;
$resume_published_request$;

CREATE TEMP TABLE _wompi_state_after ON COMMIT PRESERVE ROWS AS
SELECT jsonb_build_object(
  'orders',(SELECT coalesce(jsonb_agg(to_jsonb(o) ORDER BY o.reference),'[]'::jsonb) FROM public.orders o),
  'products',(SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY p.id),'[]'::jsonb) FROM public.products p),
  'inventory_reservations',(SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.id),'[]'::jsonb) FROM public.inventory_reservations r),
  'requests',(SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.request_id),'[]'::jsonb) FROM public.storefront_wompi_checkout_requests q),
  'attempts',(SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.attempt_reference),'[]'::jsonb) FROM public.storefront_wompi_payment_attempts a),
  'locks',(SELECT coalesce(jsonb_agg(to_jsonb(l) ORDER BY l.reference),'[]'::jsonb) FROM public.storefront_wompi_checkout_locks l),
  'coupons',(SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.id),'[]'::jsonb) FROM public.storefront_coupons c),
  'coupon_redemptions',(SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.id),'[]'::jsonb) FROM public.storefront_coupon_redemptions c)
) AS snapshot;

DO $no_writes$
BEGIN
  IF (SELECT snapshot FROM _wompi_state_before)
     IS DISTINCT FROM (SELECT snapshot FROM _wompi_state_after) THEN
    RAISE EXCEPTION 'RPC modificó pedidos, inventario, reservas, solicitudes/intentos/locks o canarios de cupones';
  END IF;
END;
$no_writes$;

SELECT 'PASS: RPC metadatos/roles/estados/vínculos/reintentos/reserva TTL 600s; sin escrituras sobre pedidos, cantidad de inventario, reservas ni cupones.' AS result;
