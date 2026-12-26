-- Solo scratch local: outbox y recibos sintéticos. El runner destruye la base efímera.
BEGIN;

DO $status_receipt_permissions$
BEGIN
  IF NOT has_function_privilege('service_role','public.whatsapp_ai_record_provider_status(text,text,timestamp with time zone,text,text)','EXECUTE')
     OR NOT has_function_privilege('service_role','public.whatsapp_ai_record_provider_status_batch(jsonb)','EXECUTE')
     OR NOT has_function_privilege('service_role','public.whatsapp_ai_purge_provider_status_receipts(integer)','EXECUTE')
     OR has_function_privilege('anon','public.whatsapp_ai_record_provider_status(text,text,timestamp with time zone,text,text)','EXECUTE')
     OR has_function_privilege('anon','public.whatsapp_ai_record_provider_status_batch(jsonb)','EXECUTE')
     OR has_function_privilege('authenticated','public.whatsapp_ai_record_provider_status(text,text,timestamp with time zone,text,text)','EXECUTE')
     OR has_function_privilege('authenticated','public.whatsapp_ai_record_provider_status_batch(jsonb)','EXECUTE')
     OR EXISTS (
       SELECT 1 FROM pg_catalog.pg_proc p
       CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
       WHERE p.oid IN (
         'public.whatsapp_ai_record_provider_status(text,text,timestamp with time zone,text,text)'::regprocedure,
         'public.whatsapp_ai_record_provider_status_batch(jsonb)'::regprocedure
       )
         AND acl.grantee=0 AND acl.privilege_type='EXECUTE'
     ) THEN
    RAISE EXCEPTION 'FAIL: grants RPC de recibos no son exclusivos de service_role';
  END IF;
  IF has_table_privilege('service_role','public.whatsapp_ai_provider_status_receipts','SELECT')
     OR has_table_privilege('service_role','public.whatsapp_ai_provider_status_receipts','INSERT')
     OR has_table_privilege('service_role','public.whatsapp_ai_provider_status_receipts','UPDATE')
     OR has_table_privilege('service_role','public.whatsapp_ai_provider_status_receipts','DELETE')
     OR NOT (SELECT c.relrowsecurity FROM pg_catalog.pg_class c WHERE c.oid='public.whatsapp_ai_provider_status_receipts'::regclass) THEN
    RAISE EXCEPTION 'FAIL: tabla de recibos no está aislada por RPC/RLS';
  END IF;
  IF has_table_privilege('service_role','public.whatsapp_ai_outbox','UPDATE')
     OR has_table_privilege('service_role','public.whatsapp_ai_outbox','DELETE') THEN
    RAISE EXCEPTION 'FAIL: la prueba encontró DML directo service_role sobre outbox';
  END IF;
END;
$status_receipt_permissions$;

INSERT INTO public.whatsapp_ai_outbox
  (dedupe_key,recipient_hash,recipient_ciphertext,payload,expires_at,status,provider_message_id,provider_status)
VALUES
  ('synthetic-status-read',repeat('a',64),'','{}'::jsonb,clock_timestamp()+interval '1 day','sent','wamid.synthetic-status-read','accepted'),
  ('synthetic-status-failed',repeat('b',64),'','{}'::jsonb,clock_timestamp()+interval '1 day','sent','wamid.synthetic-status-failed','accepted'),
  ('synthetic-status-mismatch',repeat('c',64),'','{}'::jsonb,clock_timestamp()+interval '1 day','sent','wamid.synthetic-status-mismatch','accepted'),
  ('synthetic-status-batch',repeat('f',64),'','{}'::jsonb,clock_timestamp()+interval '1 day','sent','wamid.synthetic-status-batch','accepted'),
  ('synthetic-status-race',repeat('d',64),'','{}'::jsonb,clock_timestamp()+interval '1 day','processing',NULL,'sending');

SET ROLE service_role;
DO $status_receipt_events$
DECLARE
  v_time timestamptz:=clock_timestamp()-interval '4 seconds';
  v_read_time timestamptz:=clock_timestamp()-interval '2 seconds';
  v_failed_time timestamptz:=clock_timestamp()-interval '4 seconds';
  v_hash_a text:=repeat('a',64);
  v_hash_b text:=repeat('b',64);
  v_hash_d text:=repeat('d',64);
  v_hash_f text:=repeat('f',64);
  v_batch_time timestamptz:=clock_timestamp()-interval '3 seconds';
  v_batch_read_time timestamptz:=clock_timestamp()-interval '2 seconds';
  v_too_many jsonb;
BEGIN
  IF public.whatsapp_ai_record_provider_status('wamid.synthetic-status-read','delivered',v_time,v_hash_a,NULL) IS DISTINCT FROM true
     OR public.whatsapp_ai_record_provider_status('wamid.synthetic-status-read','delivered',v_time,v_hash_a,NULL) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'FAIL: evento entregado o su duplicado no fue aceptado idempotentemente';
  END IF;
  IF public.whatsapp_ai_record_provider_status('wamid.synthetic-status-read','read',v_read_time,v_hash_a,NULL) IS DISTINCT FROM true
     OR public.whatsapp_ai_record_provider_status('wamid.synthetic-status-read','delivered',v_time,v_hash_a,NULL) IS DISTINCT FROM true
     OR public.whatsapp_ai_record_provider_status('wamid.synthetic-status-read','failed',clock_timestamp(),v_hash_a,'meta_131000') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'FAIL: recibos posteriores, duplicados o fuera de orden no se procesaron';
  END IF;
  IF public.whatsapp_ai_record_provider_status('wamid.synthetic-status-failed','failed',v_failed_time,v_hash_b,'meta_131026') IS DISTINCT FROM true
     OR public.whatsapp_ai_record_provider_status('wamid.synthetic-status-failed','sent',clock_timestamp(),v_hash_b,NULL) IS DISTINCT FROM true
     OR public.whatsapp_ai_record_provider_status('wamid.synthetic-status-failed','failed',v_failed_time-interval '1 second',v_hash_b,'meta_131999') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'FAIL: el error de envío o su recibo obsoleto no se procesaron';
  END IF;
  IF public.whatsapp_ai_record_provider_status('wamid.synthetic-status-mismatch','delivered',clock_timestamp(),v_hash_a,NULL) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'FAIL: no se aceptó de forma segura el recibo con destinatario no coincidente';
  END IF;
  IF public.whatsapp_ai_record_provider_status('wamid.synthetic-status-race','read',clock_timestamp(),v_hash_d,NULL) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'FAIL: no se pudo guardar el recibo previo al provider_message_id';
  END IF;
  IF public.whatsapp_ai_record_provider_status_batch(jsonb_build_array(
       jsonb_build_object('provider_message_id','wamid.synthetic-status-batch','provider_status','delivered','provider_status_at',v_batch_time,'recipient_hash',v_hash_f,'error_code',NULL),
       jsonb_build_object('provider_message_id','wamid.synthetic-status-batch','provider_status','read','provider_status_at',v_batch_read_time,'recipient_hash',v_hash_f,'error_code',NULL)
     )) IS DISTINCT FROM true
     OR public.whatsapp_ai_record_provider_status_batch(jsonb_build_array(
       jsonb_build_object('provider_message_id','wamid.synthetic-status-batch','provider_status','delivered','provider_status_at',v_batch_time,'recipient_hash',v_hash_f,'error_code',NULL),
       jsonb_build_object('provider_message_id','wamid.synthetic-status-batch','provider_status','read','provider_status_at',v_batch_read_time,'recipient_hash',v_hash_f,'error_code',NULL)
     )) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'FAIL: RPC batch no aplicó o no deduplicó el lote válido';
  END IF;
  IF public.whatsapp_ai_record_provider_status_batch(jsonb_build_array(
       jsonb_build_object('provider_message_id','wamid.synthetic-status-no-partial','provider_status','delivered','provider_status_at',v_batch_time,'recipient_hash',v_hash_f,'error_code',NULL),
       jsonb_build_object('provider_message_id','not-a-wamid','provider_status','read','provider_status_at',v_batch_read_time,'recipient_hash',v_hash_f,'error_code',NULL)
     )) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'FAIL: RPC batch aceptó un lote con un evento inválido';
  END IF;
  SELECT jsonb_agg(jsonb_build_object(
    'provider_message_id','wamid.synthetic-status-too-many.'||g,
    'provider_status','delivered','provider_status_at',v_batch_time,
    'recipient_hash',v_hash_f,'error_code',NULL
  )) INTO v_too_many FROM generate_series(1,201) g;
  IF public.whatsapp_ai_record_provider_status_batch(v_too_many) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'FAIL: RPC batch aceptó más de 200 recibos';
  END IF;
  IF public.whatsapp_ai_record_provider_status('wamid.synthetic-status-read','read',clock_timestamp()+interval '1 hour',v_hash_a,NULL) IS DISTINCT FROM false
     OR public.whatsapp_ai_record_provider_status('not-a-meta-id','read',clock_timestamp(),v_hash_a,NULL) IS DISTINCT FROM false
     OR public.whatsapp_ai_record_provider_status('wamid.null-status',NULL,clock_timestamp(),v_hash_a,NULL) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'FAIL: la RPC aceptó timestamp futuro, provider ID o estado inválido';
  END IF;
END;
$status_receipt_events$;
RESET ROLE;

DO $status_receipt_assertions$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.whatsapp_ai_outbox
     WHERE dedupe_key='synthetic-status-read' AND provider_status='read'
       AND provider_status_at IS NOT NULL AND provider_error_code IS NULL
  ) THEN RAISE EXCEPTION 'FAIL: read no prevaleció sobre delivered/failed duplicados tardíos'; END IF;
  IF (SELECT count(*) FROM public.whatsapp_ai_provider_status_receipts
       WHERE provider_message_id='wamid.synthetic-status-read'
         AND provider_status='delivered')<>1 THEN
    RAISE EXCEPTION 'FAIL: el evento entregado duplicado generó más de un recibo';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.whatsapp_ai_outbox
     WHERE dedupe_key='synthetic-status-failed' AND provider_status='failed'
       AND provider_error_code='meta_131026' AND provider_error_at IS NOT NULL
       AND provider_error_at<provider_status_at
  ) THEN RAISE EXCEPTION 'FAIL: el fallo Meta no conservó su código seguro'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.whatsapp_ai_outbox
     WHERE dedupe_key='synthetic-status-batch' AND provider_status='read'
  ) OR (SELECT count(*) FROM public.whatsapp_ai_provider_status_receipts
         WHERE provider_message_id='wamid.synthetic-status-batch')<>2 THEN
    RAISE EXCEPTION 'FAIL: RPC batch perdió eventos o no mantuvo idempotencia';
  END IF;
  IF EXISTS (SELECT 1 FROM public.whatsapp_ai_provider_status_receipts
              WHERE provider_message_id='wamid.synthetic-status-no-partial') THEN
    RAISE EXCEPTION 'FAIL: validación previa del batch dejó un prefijo parcialmente escrito';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.whatsapp_ai_outbox
     WHERE dedupe_key='synthetic-status-mismatch' AND provider_status='accepted'
  ) THEN RAISE EXCEPTION 'FAIL: un hash de destinatario distinto actualizó otra outbox'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.whatsapp_ai_provider_status_receipts
     WHERE provider_message_id='wamid.synthetic-status-mismatch' AND applied_at IS NOT NULL
  ) THEN RAISE EXCEPTION 'FAIL: un recibo de destinatario distinto se marcó aplicado'; END IF;

  INSERT INTO public.whatsapp_ai_provider_status_receipts
    (provider_message_id,recipient_hash,provider_status,provider_status_at,created_at)
  VALUES ('wamid.synthetic-status-race',repeat('d',64),'read',clock_timestamp(),clock_timestamp())
  ON CONFLICT DO NOTHING;
  UPDATE public.whatsapp_ai_outbox
     SET provider_message_id='wamid.synthetic-status-race',status='sent',provider_status='accepted',
         sent_at=clock_timestamp(),lease_until=NULL,lease_token=NULL
   WHERE dedupe_key='synthetic-status-race';
  IF NOT EXISTS (
    SELECT 1 FROM public.whatsapp_ai_outbox
     WHERE dedupe_key='synthetic-status-race' AND provider_status='read' AND provider_status_at IS NOT NULL
  ) THEN RAISE EXCEPTION 'FAIL: el trigger no aplicó el recibo que llegó antes de aceptar el mensaje'; END IF;

  INSERT INTO public.whatsapp_ai_provider_status_receipts
    (provider_message_id,recipient_hash,provider_status,provider_status_at,created_at)
  VALUES ('wamid.synthetic-status-old',repeat('e',64),'failed',clock_timestamp()-interval '8 days',clock_timestamp()-interval '8 days');
END;
$status_receipt_assertions$;

SET ROLE service_role;
SELECT public.whatsapp_ai_purge_provider_status_receipts(1) AS synthetic_expired_receipts_purged;
RESET ROLE;
DO $status_receipt_purge_assertion$
BEGIN
  IF EXISTS (SELECT 1 FROM public.whatsapp_ai_provider_status_receipts WHERE provider_message_id='wamid.synthetic-status-old') THEN
    RAISE EXCEPTION 'FAIL: la purga acotada no retiró el recibo expirado sintético';
  END IF;
END;
$status_receipt_purge_assertion$;

ROLLBACK;
SELECT 'PASS: recibos Meta idempotentes en RPC individual y batch, límite de 200, validación sin escrituras parciales, estados fuera de orden monotónicos, código de error monotónico, matching por hash, carrera pre-aceptación, purga y ACL RPC-only.' AS whatsapp_provider_status_receipts_regression;
