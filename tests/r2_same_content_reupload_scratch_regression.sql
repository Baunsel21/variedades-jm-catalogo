\set ON_ERROR_STOP on
SET request.jwt.claim.sub='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

DO $same_content$
DECLARE
  v_result jsonb;
  v_key text:='products/product-1/gallery/fingerprint.webp';
  v_hash text:=repeat('a',64);
BEGIN
  INSERT INTO sirevya_private.r2_product_image_state(object_key,state,content_sha256,deleted_at)
  VALUES(v_key,'deleted',v_hash,now());
  v_result:=public.sirevya_begin_r2_product_image_upload(v_key,'11111111-1111-4111-8111-111111111111'::uuid,v_hash);
  IF v_result->>'claimed'<>'true' THEN
    RAISE EXCEPTION 'TEST FAILED: matching SHA did not reclaim the deleted key: %',v_result;
  END IF;
  IF (SELECT state FROM sirevya_private.r2_product_image_state WHERE object_key=v_key)<>'uploading'
     OR (SELECT content_sha256 FROM sirevya_private.r2_product_image_state WHERE object_key=v_key)<>v_hash
     OR (SELECT deleted_at FROM sirevya_private.r2_product_image_state WHERE object_key=v_key) IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED: same-content re-upload did not clear the old tombstone';
  END IF;
END
$same_content$;

DO $different_content$
DECLARE
  v_result jsonb;
  v_key text:='products/product-1/gallery/fingerprint.webp';
  v_hash text:=repeat('a',64);
BEGIN
  UPDATE sirevya_private.r2_product_image_state
     SET state='deleted',operation_token=NULL,lease_until=NULL,content_sha256=v_hash,deleted_at=now()
   WHERE object_key=v_key;
  v_result:=public.sirevya_begin_r2_product_image_upload(v_key,'22222222-2222-4222-8222-222222222222'::uuid,repeat('b',64));
  IF v_result->>'claimed'<>'false' OR v_result->>'reason'<>'tombstoned' THEN
    RAISE EXCEPTION 'TEST FAILED: different content bypassed the deleted-key tombstone: %',v_result;
  END IF;
  IF (SELECT state FROM sirevya_private.r2_product_image_state WHERE object_key=v_key)<>'deleted'
     OR (SELECT content_sha256 FROM sirevya_private.r2_product_image_state WHERE object_key=v_key)<>v_hash THEN
    RAISE EXCEPTION 'TEST FAILED: rejected different-content upload changed tombstone state';
  END IF;
END
$different_content$;

DO $incomplete_states$
DECLARE
  v_result jsonb;
  v_key text:='products/product-1/gallery/fingerprint.webp';
  v_hash text:=repeat('a',64);
BEGIN
  UPDATE sirevya_private.r2_product_image_state SET state='deleting',deleted_at=NULL WHERE object_key=v_key;
  v_result:=public.sirevya_begin_r2_product_image_upload(v_key,'33333333-3333-4333-8333-333333333333'::uuid,v_hash);
  IF v_result->>'claimed'<>'false' OR v_result->>'reason'<>'tombstoned' THEN
    RAISE EXCEPTION 'TEST FAILED: deleting state was not blocked';
  END IF;
  UPDATE sirevya_private.r2_product_image_state SET state='delete_failed',deleted_at=NULL WHERE object_key=v_key;
  v_result:=public.sirevya_begin_r2_product_image_upload(v_key,'44444444-4444-4444-8444-444444444444'::uuid,v_hash);
  IF v_result->>'claimed'<>'false' OR v_result->>'reason'<>'tombstoned' THEN
    RAISE EXCEPTION 'TEST FAILED: delete_failed state was not blocked';
  END IF;
  UPDATE sirevya_private.r2_product_image_state SET state='deleted',content_sha256=NULL,deleted_at=now() WHERE object_key=v_key;
  v_result:=public.sirevya_begin_r2_product_image_upload(v_key,'55555555-5555-4555-8555-555555555555'::uuid,v_hash);
  IF v_result->>'claimed'<>'false' OR v_result->>'reason'<>'tombstoned' THEN
    RAISE EXCEPTION 'TEST FAILED: deleted state without preserved SHA was reused';
  END IF;
END
$incomplete_states$;

SELECT 'PASS r2_same_content_reupload_scratch_regression' AS result;
