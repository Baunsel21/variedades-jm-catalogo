\set ON_ERROR_STOP on

SHOW server_version;

DO $assert_schema$
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.storefront_marketing_events'::regclass) THEN
    RAISE EXCEPTION 'RLS debe estar habilitada';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'public.storefront_marketing_events'::regclass) THEN
    RAISE EXCEPTION 'No se esperaban policies directas para la tabla';
  END IF;
  IF has_table_privilege('anon', 'public.storefront_marketing_events', 'SELECT')
     OR has_table_privilege('authenticated', 'public.storefront_marketing_events', 'SELECT') THEN
    RAISE EXCEPTION 'anon/authenticated no deben leer la tabla directamente';
  END IF;
  IF NOT has_table_privilege('service_role', 'public.storefront_marketing_events', 'INSERT') THEN
    RAISE EXCEPTION 'service_role debe conservar el grant observado';
  END IF;
  IF NOT has_function_privilege('anon', 'public.record_storefront_marketing_event(text,text,text,uuid)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.record_storefront_marketing_event(text,text,text,uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.admin_get_storefront_marketing_metrics(integer)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.admin_get_storefront_marketing_metrics(integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'ACL de las RPC no coincide con el contrato esperado';
  END IF;
  IF (SELECT count(*) FROM pg_constraint
      WHERE conrelid = 'public.storefront_marketing_events'::regclass
        AND conname IN (
          'storefront_marketing_events_campaign_type_check',
          'storefront_marketing_events_event_type_check',
          'storefront_marketing_events_campaign_id_check'
        )
        AND contype = 'c' AND convalidated) <> 3 THEN
    RAISE EXCEPTION 'Faltan las restricciones CHECK validadas de la tabla de campañas';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc
    WHERE oid = 'public.record_storefront_marketing_event(text,text,text,uuid)'::regprocedure
      AND proconfig @> ARRAY['search_path=pg_catalog, public, pg_temp']
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_proc
    WHERE oid = 'public.admin_get_storefront_marketing_metrics(integer)'::regprocedure
      AND proconfig @> ARRAY['search_path=pg_catalog, public, pg_temp']
  ) THEN
    RAISE EXCEPTION 'Las RPC deben fijar search_path con pg_catalog primero';
  END IF;
END
$assert_schema$;

-- La tabla rechaza directamente campañas fuera del contrato.
DO $assert_checks$
BEGIN
  BEGIN
    INSERT INTO public.storefront_marketing_events (campaign_type, campaign_id, event_type, session_key)
    VALUES ('evil', 'x', 'impression', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc');
    RAISE EXCEPTION 'campaign_type inválido debía violar CHECK';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
  BEGIN
    INSERT INTO public.storefront_marketing_events (campaign_type, campaign_id, event_type, session_key)
    VALUES ('popup', 'other', 'impression', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc');
    RAISE EXCEPTION 'popup con id distinto de seasonal debía violar CHECK';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
  BEGIN
    INSERT INTO public.storefront_marketing_events (campaign_type, campaign_id, event_type, session_key)
    VALUES ('combo', repeat('a', 81), 'click', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc');
    RAISE EXCEPTION 'campaign_id demasiado largo debía violar CHECK';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
END
$assert_checks$;

SET ROLE anon;
DO $assert_public_rpc$
BEGIN
  IF NOT public.record_storefront_marketing_event('popup', 'seasonal', 'impression', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') THEN
    RAISE EXCEPTION 'El primer evento válido debía insertarse';
  END IF;
  IF public.record_storefront_marketing_event('popup', 'seasonal', 'impression', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') THEN
    RAISE EXCEPTION 'El evento repetido debía deduplicarse';
  END IF;
  IF public.record_storefront_marketing_event('popup', 'other', 'impression', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb') THEN
    RAISE EXCEPTION 'Un id de popup no permitido debe rechazarse';
  END IF;
  IF public.record_storefront_marketing_event('combo', 'not-a-uuid', 'click', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc') THEN
    RAISE EXCEPTION 'Un id de combo inválido debe rechazarse';
  END IF;
  IF public.record_storefront_marketing_event('combo', '00000000-0000-4000-8000-000000000001', 'bogus', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd') THEN
    RAISE EXCEPTION 'Un tipo de evento inválido debe rechazarse';
  END IF;
  BEGIN
    PERFORM 1 FROM public.storefront_marketing_events;
    RAISE EXCEPTION 'anon no debe consultar la tabla directamente';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
  BEGIN
    PERFORM * FROM public.admin_get_storefront_marketing_metrics(30);
    RAISE EXCEPTION 'anon no debe invocar el RPC administrativo';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END
$assert_public_rpc$;
RESET ROLE;

DO $assert_deduplicated_rows$
BEGIN
  IF (SELECT count(*) FROM public.storefront_marketing_events) <> 1 THEN
    RAISE EXCEPTION 'Debe existir exactamente una fila sintética después de la deduplicación';
  END IF;
END
$assert_deduplicated_rows$;

SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
DO $assert_admin_access$
DECLARE
  v_count bigint;
BEGIN
  SELECT m.event_count INTO v_count
  FROM public.admin_get_storefront_marketing_metrics(-1) AS m
  WHERE m.campaign_type = 'popup'
    AND m.campaign_id = 'seasonal'
    AND m.event_type = 'impression';
  IF v_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'El administrador debe consultar una métrica y el periodo debe acotarse';
  END IF;
END
$assert_admin_access$;

SELECT set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', false);
DO $assert_non_admin_denied$
BEGIN
  BEGIN
    PERFORM * FROM public.admin_get_storefront_marketing_metrics(30);
    RAISE EXCEPTION 'Un authenticated distinto del administrador debe denegarse';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END
$assert_non_admin_denied$;
RESET ROLE;

SELECT 'PASS storefront_marketing_analytics_scratch_regression' AS result;
