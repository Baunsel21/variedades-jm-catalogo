BEGIN;

DO $preflight$
DECLARE
  v_sha_type text;
BEGIN
  IF to_regclass('sirevya_private.r2_product_image_state') IS NULL
     OR to_regprocedure('auth.uid()') IS NULL
     OR to_regprocedure('public.is_store_admin()') IS NULL
     OR to_regprocedure('sirevya_private.r2_product_key_is_valid(text)') IS NULL
     OR to_regprocedure('sirevya_private.r2_serialize_reference_writes()') IS NULL
     OR to_regprocedure('public.sirevya_begin_r2_product_image_upload(text,uuid,text)') IS NULL THEN
    RAISE EXCEPTION 'Sandbox R2 same-content re-upload prerequisites are missing';
  END IF;
  SELECT c.data_type INTO v_sha_type
    FROM information_schema.columns AS c
   WHERE c.table_schema='sirevya_private'
     AND c.table_name='r2_product_image_state'
     AND c.column_name='content_sha256';
  IF v_sha_type IS DISTINCT FROM 'text' THEN
    RAISE EXCEPTION 'Sandbox R2 object state content_sha256 column is missing or incompatible';
  END IF;
END
$preflight$;

CREATE OR REPLACE FUNCTION public.sirevya_begin_r2_product_image_upload(
  p_object_key text,
  p_operation_token uuid,
  p_sha256 text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO pg_catalog, public, sirevya_private, pg_temp
AS $function$
DECLARE
  v_state text;
  v_lease_until timestamptz;
  v_existing_sha256 text;
BEGIN
  IF auth.uid() IS NULL OR COALESCE(public.is_store_admin(),false) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'R2 image write requires an authenticated store admin'
      USING ERRCODE='42501';
  END IF;
  IF NOT sirevya_private.r2_product_key_is_valid(p_object_key)
     OR p_operation_token IS NULL
     OR p_sha256 IS NULL
     OR p_sha256 !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid R2 image upload claim'
      USING ERRCODE='22023';
  END IF;

  PERFORM sirevya_private.r2_serialize_reference_writes();
  SELECT s.state,s.lease_until,s.content_sha256
    INTO v_state,v_lease_until,v_existing_sha256
    FROM sirevya_private.r2_product_image_state AS s
   WHERE s.object_key=p_object_key
   FOR UPDATE;

  IF v_state IN ('deleting','delete_failed')
     OR (v_state='deleted' AND v_existing_sha256 IS DISTINCT FROM p_sha256) THEN
    RETURN jsonb_build_object('claimed',false,'verification_complete',true,'reason','tombstoned');
  END IF;
  IF v_state='uploading' AND v_lease_until > clock_timestamp() THEN
    RETURN jsonb_build_object('claimed',false,'verification_complete',true,'reason','upload_in_progress');
  END IF;

  INSERT INTO sirevya_private.r2_product_image_state(
    object_key,state,operation_token,lease_until,content_sha256,last_error_code,deleted_at,updated_at
  ) VALUES (
    p_object_key,'uploading',p_operation_token,clock_timestamp()+interval '15 minutes',p_sha256,NULL,NULL,clock_timestamp()
  )
  ON CONFLICT (object_key) DO UPDATE
    SET state='uploading',
        operation_token=EXCLUDED.operation_token,
        lease_until=EXCLUDED.lease_until,
        content_sha256=EXCLUDED.content_sha256,
        last_error_code=NULL,
        deleted_at=NULL,
        updated_at=clock_timestamp();

  RETURN jsonb_build_object('claimed',true,'verification_complete',true,'state','uploading');
END;
$function$;

COMMENT ON TABLE sirevya_private.r2_product_image_state IS
  'Sandbox R2 object operation state. Deleting and failed-delete keys stay blocked; a deleted key can be re-uploaded only when the complete SHA-256 matches its preserved tombstone.';

COMMIT;
