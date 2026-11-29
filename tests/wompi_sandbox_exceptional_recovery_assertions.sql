-- Synthetic assertions for 20261129130000_sandbox_wompi_exceptional_approved_recovery.sql.
-- Run as postgres in a disposable PostgreSQL 17 database. Recovery calls run as service_role.
\set ON_ERROR_STOP on
CREATE SCHEMA test;
GRANT USAGE ON SCHEMA test TO service_role;
CREATE TABLE test.cases (
  n integer PRIMARY KEY, ref text NOT NULL, attempt text NOT NULL, tx text NOT NULL,
  request_id uuid NOT NULL, product_id uuid NOT NULL, amount bigint NOT NULL,
  attempt_created timestamptz NOT NULL, res_expires timestamptz NOT NULL, stock integer NOT NULL);
GRANT SELECT ON test.cases TO service_role;
INSERT INTO auth.users(id) VALUES ('00000000-0000-4000-8000-0000000000aa');

CREATE FUNCTION test.seed(p_n integer, p_lines jsonb DEFAULT '[{"color":"","size":"","qty":3}]',
                          p_stock integer DEFAULT 10, p_variants jsonb DEFAULT '[]')
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_ref text := 'SBX-'||upper(md5('exc-ref-'||p_n));
  v_att text := 'SW-'||upper(md5('exc-att-'||p_n));
  v_tx text := 'SBXTX-'||p_n||'-'||substr(md5('tx'||p_n),1,8);
  v_req uuid := ('00000000-0000-4000-8000-'||lpad(p_n::text,12,'0'))::uuid;
  v_prod uuid := ('10000000-0000-4000-8000-'||lpad(p_n::text,12,'0'))::uuid;
  v_cart text := encode(sha256(convert_to('cart'||p_n,'UTF8')),'hex');
  v_phone text := encode(sha256(convert_to('phone'||p_n,'UTF8')),'hex');
  v_att_created timestamptz := now()-interval '30 minutes';
  v_res_created timestamptz := v_att_created-interval '1 second';
  v_qty integer; v_amount bigint; l jsonb; v_items jsonb := '[]';
BEGIN
  SELECT sum((x->>'qty')::integer) INTO v_qty FROM jsonb_array_elements(p_lines) x;
  v_amount := v_qty*2000*100;
  INSERT INTO public.products(id,user_id,code,name,quantity,variants,sale_price)
  VALUES (v_prod,'00000000-0000-4000-8000-0000000000aa','SBX-EXC-'||p_n,'Producto '||p_n,p_stock,p_variants,2000);
  FOR l IN SELECT * FROM jsonb_array_elements(p_lines) LOOP
    v_items := v_items || jsonb_build_array(jsonb_build_object('id',v_prod,'qty',(l->>'qty')::integer,'code','SBX-EXC-'||p_n,
      'name','Producto '||p_n,'color',l->>'color','size',l->>'size','price',2000));
    INSERT INTO public.inventory_reservations(product_id,quantity,reference,status,expires_at,created_at,color,size)
    VALUES (v_prod,(l->>'qty')::integer,v_ref,'EXPIRED',v_res_created+interval '600 seconds',v_res_created,l->>'color',l->>'size');
  END LOOP;
  INSERT INTO public.storefront_wompi_checkout_requests(request_id,reference,snapshot_hash,cart_hash,customer_phone_hash,state,
    attempt_reference,amount_in_cents,order_created_by_request,expires_at,published_at,created_at)
  VALUES (v_req,v_ref,v_cart,v_cart,v_phone,'published',v_att,v_amount,true,v_res_created+interval '600 seconds',v_att_created,v_res_created);
  INSERT INTO public.orders(reference,customer_name,phone,items,subtotal,shipping,total,payment_method,payment_status,transaction_id,
    order_status,wompi_reconciliation_required)
  VALUES (v_ref,'Cliente sintético','30000000'||lpad(p_n::text,2,'0'),v_items,v_qty*2000,0,v_qty*2000,'wompi','PENDING',v_tx,'NUEVO',true);
  INSERT INTO public.storefront_wompi_payment_attempts(attempt_reference,wompi_reference,order_reference,attempt_number,environment,
    amount_in_cents,currency,cart_hash,customer_phone_hash,status,transaction_id,created_at,verified_at,checkout_request_id)
  VALUES (v_att,v_att,v_ref,1,'test',v_amount,'COP',v_cart,v_phone,'APPROVED',v_tx,v_att_created,v_att_created+interval '3 minutes',v_req);
  INSERT INTO public.storefront_wompi_checkout_locks(reference,customer_phone_hash,cart_hash,status,expires_at,transaction_id,
    reconciliation_required,checkout_request_id)
  VALUES (v_ref,v_phone,v_cart,'pending','infinity',v_tx,true,v_req);
  INSERT INTO test.cases VALUES (p_n,v_ref,v_att,v_tx,v_req,v_prod,v_amount,v_att_created,v_res_created+interval '600 seconds',p_stock);
END $$;

-- Provider evidence exactly as the Edge Function builds it from GET /v1/transactions/{id}.
CREATE FUNCTION test.provider(p_n integer, p_patch jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT (jsonb_build_object('id',c.tx,'reference',c.attempt,'amount_in_cents',c.amount,'currency','COP','status','APPROVED',
    'environment','test','source','WOMPI_SANDBOX_API','created_at',c.attempt_created+interval '60 seconds',
    'finalized_at',c.attempt_created+interval '90 seconds','checked_at',now()) || p_patch)
  FROM test.cases c WHERE c.n=p_n $$;
CREATE FUNCTION test.recover(p_n integer, p_patch jsonb DEFAULT '{}', p_tx text DEFAULT NULL, p_ref text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.recover_storefront_wompi_exceptional_approved_sandbox(coalesce(p_tx,c.tx), coalesce(p_ref,c.ref),
    test.provider(p_n, p_patch), '00000000-0000-4000-8000-0000000000ad')
  FROM test.cases c WHERE c.n=p_n $$;
GRANT EXECUTE ON FUNCTION test.provider(integer,jsonb), test.recover(integer,jsonb,text,text) TO service_role;

CREATE FUNCTION test.ok(p_cond boolean, p_msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF p_cond IS DISTINCT FROM true THEN RAISE EXCEPTION 'ASSERTION FAILED: %', p_msg; END IF; END $$;
CREATE FUNCTION test.expect(p_result jsonb, p_code text, p_msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF coalesce(p_result->>'code','') <> p_code THEN
    RAISE EXCEPTION 'ASSERTION FAILED [%]: expected %, got %', p_msg, p_code, p_result;
  END IF;
END $$;
GRANT EXECUTE ON FUNCTION test.expect(jsonb,text,text), test.ok(boolean,text) TO service_role;

-- Nothing about the order may change after a rejection.
CREATE FUNCTION test.untouched(p_n integer, p_msg text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE c test.cases%ROWTYPE;
BEGIN
  SELECT * INTO c FROM test.cases WHERE n=p_n;
  PERFORM test.ok((SELECT payment_status='PENDING' AND wompi_reconciliation_required FROM public.orders WHERE reference=c.ref), p_msg||': order changed');
  PERFORM test.ok((SELECT quantity=c.stock FROM public.products WHERE id=c.product_id), p_msg||': stock changed');
  PERFORM test.ok(NOT EXISTS (SELECT 1 FROM public.inventory_reservations WHERE reference=c.ref AND status='CONVERTED'), p_msg||': reservation converted');
  PERFORM test.ok(NOT EXISTS (SELECT 1 FROM public.inventory_reservations WHERE reference=c.ref AND status='active' AND expires_at>now()), p_msg||': reservation revived');
  PERFORM test.ok((SELECT status='pending' AND reconciliation_required FROM public.storefront_wompi_checkout_locks WHERE reference=c.ref), p_msg||': lock changed');
  PERFORM test.ok(NOT EXISTS (SELECT 1 FROM public.sirevya_wompi_inventory_reconciliation WHERE reference=c.ref AND reconciliation_status='RESOLVED'), p_msg||': ledger resolved');
  PERFORM test.ok((SELECT count(*)=1 FROM public.orders WHERE reference=c.ref), p_msg||': duplicate order');
END $$;
CREATE FUNCTION test.audited(p_n integer, p_code text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM test.ok(EXISTS (SELECT 1 FROM public.sandbox_wompi_exceptional_recovery_audit a JOIN test.cases c ON c.n=p_n
    WHERE a.order_reference=c.ref AND a.code=p_code), 'audit evidence missing for '||p_code);
END $$;

-- ---------------------------------------------------------------- catalogue / ACL
SELECT test.ok(p.prosecdef AND pg_get_userbyid(p.proowner)='postgres'
       AND p.proconfig @> ARRAY['search_path=pg_catalog, public, pg_temp'], 'SECURITY DEFINER, owner postgres, fixed search_path')
  FROM pg_proc p WHERE p.oid='public.recover_storefront_wompi_exceptional_approved_sandbox(text,text,jsonb,uuid)'::regprocedure;
SELECT test.ok(has_function_privilege('service_role','public.recover_storefront_wompi_exceptional_approved_sandbox(text,text,jsonb,uuid)','EXECUTE')
  AND NOT has_function_privilege('anon','public.recover_storefront_wompi_exceptional_approved_sandbox(text,text,jsonb,uuid)','EXECUTE')
  AND NOT has_function_privilege('authenticated','public.recover_storefront_wompi_exceptional_approved_sandbox(text,text,jsonb,uuid)','EXECUTE'),
  'EXECUTE only for service_role');
SELECT test.ok(NOT has_table_privilege('anon','public.sandbox_wompi_exceptional_recovery_audit','SELECT')
  AND NOT has_table_privilege('authenticated','public.sandbox_wompi_exceptional_recovery_audit','SELECT')
  AND NOT has_table_privilege('service_role','public.sandbox_wompi_exceptional_recovery_audit','INSERT'), 'audit table ACL');

-- ---------------------------------------------------------------- seeds
SELECT test.seed(1);   -- valid recovery + replay + reconciler compatibility
SELECT test.seed(2);   -- provider id mismatch
SELECT test.seed(3);   -- nonexistent transaction
SELECT test.seed(4);   -- provider reference mismatch
SELECT test.seed(5);   -- wrong order reference
SELECT test.seed(6);   -- amount mismatch
SELECT test.seed(7);   -- currency mismatch
SELECT test.seed(8);   -- environment/source mismatch
SELECT test.seed(9);   -- provider status not APPROVED
SELECT test.seed(10);  -- attempt PENDING/DECLINED
SELECT test.seed(11);  -- order cancelled
SELECT test.seed(12);  -- reservation missing
SELECT test.seed(13);  -- reservation still live
SELECT test.seed(14);  -- reservation active but TTL elapsed (positive)
SELECT test.seed(15);  -- reservation not valid at attempt
SELECT test.seed(16);  -- reservation not valid at payment
SELECT test.seed(17);  -- product mismatch
SELECT test.seed(18);  -- quantity mismatch
SELECT test.seed(19, '[{"color":"Rojo","size":"M","qty":2}]', 4, '[{"color":"Rojo","size":"M","stock":2},{"color":"Azul","size":"M","stock":2}]'); -- colour mismatch
SELECT test.seed(20, '[{"color":"Rojo","size":"M","qty":2}]', 4, '[{"color":"Rojo","size":"M","stock":2},{"color":"Rojo","size":"L","stock":2}]'); -- size mismatch
SELECT test.seed(21, '[{"color":"Verde","size":"M","qty":1}]', 4, '[{"color":"Rojo","size":"M","stock":4}]'); -- variant absent
SELECT test.seed(22, '[{"color":"Rojo","size":"M","qty":2},{"color":"Azul","size":"M","qty":1}]', 9, '[{"color":"Rojo","size":"M","stock":5},{"color":"Azul","size":"M","stock":4}]'); -- variants positive
SELECT test.seed(23);  -- duplicate reservation rows
SELECT test.seed(24);  -- extra released reservation
SELECT test.seed(25, '[{"color":"","size":"","qty":3}]', 2); -- insufficient stock
SELECT test.seed(26, '[{"color":"","size":"","qty":3}]', 4); -- stock held by another live checkout
SELECT test.seed(27);  -- coupon pending
SELECT test.seed(28);  -- transaction reused by another order
SELECT test.seed(29);  -- other reconciliation pending
SELECT test.seed(30);  -- existing ledger + inbox rows (positive)
SELECT test.seed(31);  -- contradictory inbox
SELECT test.seed(32);  -- forced failure after finalizer => rollback
SELECT test.seed(33);  -- newer attempt
SELECT test.seed(34);  -- lock completed
SELECT test.seed(35);  -- request cancelled
SELECT test.seed(36);  -- provider evidence incomplete
SELECT test.seed(37);  -- order total mismatch
SELECT test.seed(38);  -- attempt environment prod

-- Mutations that set up each negative case (as postgres).
UPDATE public.storefront_wompi_payment_attempts SET status='PENDING' WHERE attempt_reference=(SELECT attempt FROM test.cases WHERE n=10);
UPDATE public.orders SET order_status='CANCELADO' WHERE reference=(SELECT ref FROM test.cases WHERE n=11);
DELETE FROM public.inventory_reservations WHERE reference=(SELECT ref FROM test.cases WHERE n=12);
UPDATE public.inventory_reservations SET status='active', expires_at=now()+interval '5 minutes' WHERE reference=(SELECT ref FROM test.cases WHERE n=13);
UPDATE public.inventory_reservations SET status='active' WHERE reference=(SELECT ref FROM test.cases WHERE n=14);
UPDATE public.inventory_reservations SET expires_at=(SELECT attempt_created FROM test.cases WHERE n=15) WHERE reference=(SELECT ref FROM test.cases WHERE n=15);
UPDATE public.inventory_reservations SET product_id=(SELECT product_id FROM test.cases WHERE n=1) WHERE reference=(SELECT ref FROM test.cases WHERE n=17);
UPDATE public.inventory_reservations SET quantity=2 WHERE reference=(SELECT ref FROM test.cases WHERE n=18);
UPDATE public.inventory_reservations SET color='Azul' WHERE reference=(SELECT ref FROM test.cases WHERE n=19);
UPDATE public.inventory_reservations SET size='L' WHERE reference=(SELECT ref FROM test.cases WHERE n=20);
INSERT INTO public.inventory_reservations(product_id,quantity,reference,status,expires_at,created_at)
  SELECT product_id,quantity,reference,status,expires_at,created_at FROM public.inventory_reservations WHERE reference=(SELECT ref FROM test.cases WHERE n=23);
UPDATE public.inventory_reservations SET quantity=2 WHERE reference=(SELECT ref FROM test.cases WHERE n=23);
UPDATE public.orders SET items=jsonb_set(items,'{0,qty}','4') WHERE reference=(SELECT ref FROM test.cases WHERE n=23);
INSERT INTO public.inventory_reservations(product_id,quantity,reference,status,expires_at,created_at)
  SELECT product_id,1,reference,'RELEASED',expires_at,created_at FROM public.inventory_reservations WHERE reference=(SELECT ref FROM test.cases WHERE n=24);
INSERT INTO public.inventory_reservations(product_id,quantity,reference,status,expires_at)
  SELECT product_id,2,'SBX-OTHER-LIVE-CHECKOUT-26','active',now()+interval '5 minutes' FROM test.cases WHERE n=26;
UPDATE public.orders SET coupon_reconciliation_required=true WHERE reference=(SELECT ref FROM test.cases WHERE n=27);
INSERT INTO public.orders(reference,items,total,payment_status,transaction_id) SELECT 'SBX-REUSED-'||n,'[]',1,'APPROVED',tx FROM test.cases WHERE n=28;
INSERT INTO public.sirevya_wompi_inventory_reconciliation(transaction_id,reference,amount_in_cents,reason)
  SELECT 'SBXTX-OTHER-29',ref,amount,'synthetic pending' FROM test.cases WHERE n=29;
INSERT INTO public.sirevya_wompi_inventory_reconciliation(transaction_id,reference,amount_in_cents,reason,details)
  SELECT tx,ref,amount,'APPROVED_AFTER_RESERVATION_EXPIRED','{"origin":"webhook"}' FROM test.cases WHERE n=30;
INSERT INTO public.storefront_wompi_webhook_inbox(event_key,transaction_id,wompi_reference,attempt_reference,order_reference,checkout_request_id,
  provider_status,amount_in_cents,currency,environment,event_timestamp,signature_checksum,processing_state,provider_verified_at)
  SELECT encode(sha256(convert_to('evt'||n,'UTF8')),'hex'),tx,attempt,attempt,ref,request_id,'APPROVED',amount,'COP','test','1794853192',
         encode(sha256(convert_to('sig'||n,'UTF8')),'hex'),'review',now()-interval '20 minutes' FROM test.cases WHERE n=30;
INSERT INTO public.storefront_wompi_webhook_inbox(event_key,transaction_id,wompi_reference,attempt_reference,order_reference,checkout_request_id,
  provider_status,amount_in_cents,currency,environment,event_timestamp,signature_checksum,processing_state)
  SELECT encode(sha256(convert_to('evt'||n,'UTF8')),'hex'),tx,attempt,attempt,ref,request_id,'DECLINED',amount,'COP','test','1794853192',
         encode(sha256(convert_to('sig'||n,'UTF8')),'hex'),'review' FROM test.cases WHERE n=31;
CREATE FUNCTION test.fail_order_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN IF NEW.reference=(SELECT ref FROM test.cases WHERE n=32) THEN RAISE EXCEPTION 'synthetic failure after finalizer'; END IF; RETURN NEW; END $$;
CREATE TRIGGER test_fail_order_update BEFORE UPDATE ON public.orders FOR EACH ROW EXECUTE FUNCTION test.fail_order_update();
INSERT INTO public.storefront_wompi_payment_attempts(attempt_reference,wompi_reference,order_reference,attempt_number,environment,amount_in_cents,
  cart_hash,customer_phone_hash,status,checkout_request_id)
  SELECT 'SW-'||upper(md5('exc-att-33-b')),'SW-'||upper(md5('exc-att-33-b')),ref,2,'test',amount,a.cart_hash,a.customer_phone_hash,'DECLINED',request_id
    FROM test.cases c JOIN public.storefront_wompi_payment_attempts a ON a.attempt_reference=c.attempt WHERE n=33;
UPDATE public.storefront_wompi_checkout_locks SET status='completed' WHERE reference=(SELECT ref FROM test.cases WHERE n=34);
UPDATE public.storefront_wompi_checkout_requests SET state='cancelled' WHERE request_id=(SELECT request_id FROM test.cases WHERE n=35);
UPDATE public.orders SET total=total+1 WHERE reference=(SELECT ref FROM test.cases WHERE n=37);
UPDATE public.storefront_wompi_payment_attempts SET environment='prod' WHERE attempt_reference=(SELECT attempt FROM test.cases WHERE n=38);

SELECT count(*) AS orders_before FROM public.orders \gset
SELECT count(*) AS attempts_before FROM public.storefront_wompi_payment_attempts \gset
SELECT count(*) AS reservations_before FROM public.inventory_reservations \gset

-- ---------------------------------------------------------------- calls as service_role
SET ROLE service_role;
SELECT test.expect(test.recover(1), 'SBX_EXC_RECOVERED', 'valid recovery');
SELECT test.expect(test.recover(1), 'SBX_EXC_ALREADY_PROCESSED', 'idempotent replay');
SELECT test.expect(test.recover(1, '{"checked_at":null}'::jsonb || jsonb_build_object('checked_at',now())), 'SBX_EXC_ALREADY_PROCESSED', 'second replay');
SELECT test.expect(test.recover(2, '{"id":"SBXTX-SOMETHING-ELSE"}'), 'SBX_EXC_PROVIDER_TRANSACTION_MISMATCH', 'wrong transaction');
SELECT test.expect(test.recover(3, '{"id":"SBXTX-DOES-NOT-EXIST"}', 'SBXTX-DOES-NOT-EXIST'), 'SBX_EXC_ATTEMPT_NOT_FOUND', 'nonexistent transaction');
SELECT test.expect(test.recover(4, '{"reference":"SW-00000000000000000000000000000000"}'), 'SBX_EXC_PROVIDER_REFERENCE_MISMATCH', 'wrong provider reference');
SELECT test.expect(test.recover(5, '{}', NULL, (SELECT ref FROM test.cases WHERE n=6)), 'SBX_EXC_ATTEMPT_NOT_FOUND', 'wrong order reference');
SELECT test.expect(test.recover(5, '{}', NULL, 'NOT-A-REFERENCE'), 'SBX_EXC_INVALID_INPUT', 'invalid reference format');
SELECT test.expect(test.recover(6, '{"amount_in_cents":100}'), 'SBX_EXC_AMOUNT_MISMATCH', 'wrong amount');
SELECT test.expect(test.recover(6, '{"amount_in_cents":"600000"}'), 'SBX_EXC_PROVIDER_AMOUNT_MISMATCH', 'amount not numeric');
SELECT test.expect(test.recover(7, '{"currency":"USD"}'), 'SBX_EXC_PROVIDER_CURRENCY_MISMATCH', 'wrong currency');
SELECT test.expect(test.recover(8, '{"environment":"prod"}'), 'SBX_EXC_PROVIDER_ENVIRONMENT_MISMATCH', 'wrong environment');
SELECT test.expect(test.recover(8, '{"source":"WOMPI_PRODUCTION_API"}'), 'SBX_EXC_PROVIDER_ENVIRONMENT_MISMATCH', 'wrong source');
SELECT test.expect(test.recover(9, '{"status":"PENDING"}'), 'SBX_EXC_PROVIDER_NOT_APPROVED', 'PENDING');
SELECT test.expect(test.recover(9, '{"status":"DECLINED"}'), 'SBX_EXC_PROVIDER_NOT_APPROVED', 'DECLINED');
SELECT test.expect(test.recover(9, '{"status":"VOIDED"}'), 'SBX_EXC_PROVIDER_NOT_APPROVED', 'VOIDED');
SELECT test.expect(test.recover(9, '{"status":"ERROR"}'), 'SBX_EXC_PROVIDER_NOT_APPROVED', 'ERROR');
SELECT test.expect(test.recover(10), 'SBX_EXC_ATTEMPT_STATE_CONFLICT', 'attempt PENDING never converted to approved');
SELECT test.expect(test.recover(11), 'SBX_EXC_ORDER_STATE_CONFLICT', 'cancelled order');
SELECT test.expect(test.recover(12), 'SBX_EXC_RESERVATION_NOT_FOUND', 'reservation missing');
SELECT test.expect(test.recover(13), 'SBX_EXC_RESERVATION_NOT_EXPIRED', 'live reservation belongs to normal flow');
SELECT test.expect(test.recover(14), 'SBX_EXC_RECOVERED', 'active reservation with elapsed TTL');
SELECT test.expect(test.recover(15), 'SBX_EXC_RESERVATION_NOT_VALID_AT_ATTEMPT', 'reservation expired before attempt');
SELECT test.expect(test.recover(16, jsonb_build_object('created_at',(SELECT res_expires+interval '1 second' FROM test.cases WHERE n=16))),
  'SBX_EXC_RESERVATION_NOT_VALID_AT_PAYMENT', 'payment created after reservation expiry');
SELECT test.expect(test.recover(17), 'SBX_EXC_PRODUCT_MISMATCH', 'product mismatch');
SELECT test.expect(test.recover(18), 'SBX_EXC_QUANTITY_MISMATCH', 'quantity mismatch');
SELECT test.expect(test.recover(19), 'SBX_EXC_VARIANT_MISMATCH', 'colour mismatch');
SELECT test.expect(test.recover(20), 'SBX_EXC_VARIANT_MISMATCH', 'size mismatch');
SELECT test.expect(test.recover(21), 'SBX_EXC_VARIANT_MISMATCH', 'variant not in product');
SELECT test.expect(test.recover(22), 'SBX_EXC_RECOVERED', 'multi-variant recovery');
SELECT test.expect(test.recover(23), 'SBX_EXC_MULTIPLE_RESERVATIONS', 'duplicate reservation rows');
SELECT test.expect(test.recover(24), 'SBX_EXC_RESERVATION_STATE_CONFLICT', 'incompatible extra reservation');
SELECT test.expect(test.recover(25), 'SBX_EXC_INSUFFICIENT_STOCK', 'insufficient stock');
SELECT test.expect(test.recover(26), 'SBX_EXC_INSUFFICIENT_STOCK', 'stock held by a live checkout');
SELECT test.expect(test.recover(27), 'SBX_EXC_COUPON_RECONCILIATION_PENDING', 'coupon pending');
SELECT test.expect(test.recover(28), 'SBX_EXC_TRANSACTION_REUSED', 'transaction reused');
SELECT test.expect(test.recover(29), 'SBX_EXC_OTHER_RECONCILIATION_PENDING', 'other reconciliation pending');
SELECT test.expect(test.recover(30), 'SBX_EXC_RECOVERED', 'existing ledger and inbox are resolved');
SELECT test.expect(test.recover(31), 'SBX_EXC_INBOX_CONFLICT', 'contradictory webhook');
SELECT test.expect(test.recover(32), 'SBX_EXC_ROLLED_BACK', 'failure after finalizer');
SELECT test.expect(test.recover(33), 'SBX_EXC_ATTEMPT_NOT_CURRENT', 'newer attempt');
SELECT test.expect(test.recover(34), 'SBX_EXC_LOCK_CONFLICT', 'lock completed');
SELECT test.expect(test.recover(35), 'SBX_EXC_REQUEST_MISMATCH', 'request cancelled');
SELECT test.expect(test.recover(36, '{"created_at":null}'), 'SBX_EXC_PROVIDER_EVIDENCE_INCOMPLETE', 'provider created_at missing');
SELECT test.expect(test.recover(36, jsonb_build_object('checked_at',now()-interval '2 hours')), 'SBX_EXC_PROVIDER_EVIDENCE_INCOMPLETE', 'stale provider read');
SELECT test.expect(test.recover(37), 'SBX_EXC_AMOUNT_MISMATCH', 'order total mismatch');
SELECT test.expect(test.recover(38), 'SBX_EXC_ATTEMPT_ENVIRONMENT_MISMATCH', 'attempt environment prod');
-- Direct writes stay forbidden to the service role on the audit table.
DO $$ BEGIN
  BEGIN INSERT INTO public.sandbox_wompi_exceptional_recovery_audit(transaction_id,order_reference,outcome,code) VALUES ('x','y','RECOVERED','SBX_EXC_X');
        RAISE EXCEPTION 'service_role could insert audit';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- ---------------------------------------------------------------- state checks
SELECT test.ok((SELECT count(*) FROM public.orders)=:orders_before, 'no order created');
SELECT test.ok((SELECT count(*) FROM public.storefront_wompi_payment_attempts)=:attempts_before, 'no attempt created');
SELECT test.ok((SELECT count(*) FROM public.inventory_reservations)=:reservations_before, 'no reservation created');

-- Case 1: atomic recovery of the original reservation, TTL evidence preserved.
SELECT test.ok((SELECT payment_status='APPROVED' AND NOT wompi_reconciliation_required AND transaction_id=c.tx
  FROM public.orders o JOIN test.cases c ON c.ref=o.reference WHERE c.n=1), 'order approved');
SELECT test.ok((SELECT quantity=7 FROM public.products WHERE id=(SELECT product_id FROM test.cases WHERE n=1)), 'stock discounted once (10-3)');
SELECT test.ok((SELECT bool_and(r.status='CONVERTED' AND r.expires_at=c.res_expires AND r.expires_at-r.created_at=interval '600 seconds') AND count(*)=1
  FROM public.inventory_reservations r JOIN test.cases c ON c.ref=r.reference WHERE c.n=1), 'original reservation converted, 600 s TTL kept');
SELECT test.ok((SELECT status='completed' AND NOT reconciliation_required FROM public.storefront_wompi_checkout_locks WHERE reference=(SELECT ref FROM test.cases WHERE n=1)), 'lock completed');
SELECT test.ok((SELECT status='APPROVED' AND terminal_at IS NOT NULL FROM public.storefront_wompi_payment_attempts WHERE attempt_reference=(SELECT attempt FROM test.cases WHERE n=1)), 'attempt terminal');
SELECT test.ok((SELECT state='terminal' FROM public.storefront_wompi_checkout_requests WHERE request_id=(SELECT request_id FROM test.cases WHERE n=1)), 'request terminal');
SELECT test.ok((SELECT reconciliation_status='RESOLVED' AND reason='SANDBOX_EXCEPTIONAL_APPROVED_RECOVERY' FROM public.sirevya_wompi_inventory_reconciliation
  WHERE transaction_id=(SELECT tx FROM test.cases WHERE n=1)), 'ledger resolved');
SELECT test.ok((SELECT count(*) FILTER (WHERE outcome='RECOVERED')=1 AND count(*) FILTER (WHERE outcome='ALREADY_PROCESSED')=2
  FROM public.sandbox_wompi_exceptional_recovery_audit WHERE order_reference=(SELECT ref FROM test.cases WHERE n=1)), 'audit trail of recovery and replays');
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.sandbox_wompi_exceptional_recovery_audit WHERE provider_evidence ?| ARRAY['customer_email','payment_method','customer_data']), 'no PII stored');

-- Compatibility with finalizer / confirmation wrapper / cleanup / release after recovery.
SELECT test.ok((public.finalize_inventory_reservation((SELECT ref FROM test.cases WHERE n=1))->>'already_finalized')::boolean, 'finalizer idempotent');
SELECT test.ok((public.confirm_inventory_reservation((SELECT ref FROM test.cases WHERE n=1))->>'already_finalized')::boolean, 'confirm wrapper idempotent');
SELECT public.cleanup_inventory_reservations();
BEGIN; SET LOCAL sirevya.inventory_cleanup_mode='maintenance'; SELECT public.cleanup_inventory_reservations(); COMMIT;
SELECT public.release_inventory_reservation((SELECT ref FROM test.cases WHERE n=1));
SELECT test.ok((SELECT quantity=7 FROM public.products WHERE id=(SELECT product_id FROM test.cases WHERE n=1)), 'no double discount nor release after cleanup/finalize/release');
SELECT test.ok((SELECT bool_and(status='CONVERTED') FROM public.inventory_reservations WHERE reference=(SELECT ref FROM test.cases WHERE n=1)), 'reservation stays converted');
SELECT test.ok((SELECT quantity=10 FROM public.products WHERE id=(SELECT product_id FROM test.cases WHERE n=2)), 'cleanup did not return stock for EXPIRED active holds');

-- Case 14 and 22 positive variants.
SELECT test.ok((SELECT quantity=7 FROM public.products WHERE id=(SELECT product_id FROM test.cases WHERE n=14)), 'case 14 discounted once');
SELECT test.ok((SELECT quantity=6 AND variants @> '[{"color":"Rojo","size":"M","stock":3},{"color":"Azul","size":"M","stock":3}]'
  FROM public.products WHERE id=(SELECT product_id FROM test.cases WHERE n=22)), 'variant stocks discounted per line');
-- Case 30: existing ledger merged, inbox processed.
SELECT test.ok((SELECT reconciliation_status='RESOLVED' AND details ? 'origin' AND details ? 'sandbox_exceptional_recovery'
  FROM public.sirevya_wompi_inventory_reconciliation WHERE transaction_id=(SELECT tx FROM test.cases WHERE n=30)), 'ledger NEEDS_REVIEW resolved and merged');
SELECT test.ok((SELECT processing_state='processed' FROM public.storefront_wompi_webhook_inbox WHERE transaction_id=(SELECT tx FROM test.cases WHERE n=30)), 'inbox processed');

-- Every rejected case left the order untouched and recorded evidence.
SELECT test.untouched(n, 'case '||n) FROM test.cases WHERE n NOT IN (1,13,14,22,30,34);
SELECT test.ok((SELECT order_status='CANCELADO' AND payment_status='PENDING' FROM public.orders WHERE reference=(SELECT ref FROM test.cases WHERE n=11)), 'case 11 untouched');
SELECT test.ok((SELECT status='PENDING' FROM public.storefront_wompi_payment_attempts WHERE attempt_reference=(SELECT attempt FROM test.cases WHERE n=10)), 'case 10 attempt stays PENDING');
SELECT test.ok((SELECT status='active' AND expires_at>now() FROM public.inventory_reservations WHERE reference=(SELECT ref FROM test.cases WHERE n=13)), 'case 13 live hold untouched');
SELECT test.ok((SELECT quantity=10 FROM public.products WHERE id=(SELECT product_id FROM test.cases WHERE n=13)), 'case 13 stock untouched');
SELECT test.ok((SELECT status='completed' FROM public.storefront_wompi_checkout_locks WHERE reference=(SELECT ref FROM test.cases WHERE n=34)), 'case 34 lock untouched');
SELECT test.ok((SELECT reconciliation_status='NEEDS_REVIEW' FROM public.sirevya_wompi_inventory_reconciliation WHERE transaction_id='SBXTX-OTHER-29'), 'case 29 ledger untouched');
SELECT test.ok((SELECT processing_state='review' FROM public.storefront_wompi_webhook_inbox WHERE transaction_id=(SELECT tx FROM test.cases WHERE n=31)), 'case 31 inbox untouched');
SELECT test.ok((SELECT bool_and(quantity=c.stock) FROM public.products p JOIN test.cases c ON c.product_id=p.id WHERE c.n IN (10,11,24,28,29,31,34,35)), 'rejected cases keep stock');
-- Rollback case: reservation back to EXPIRED with original expiry.
SELECT test.ok((SELECT bool_and(r.status='EXPIRED' AND r.expires_at=c.res_expires) FROM public.inventory_reservations r JOIN test.cases c ON c.ref=r.reference WHERE c.n=32), 'rollback restored reservation');
SELECT test.audited(n, code) FROM (VALUES (2,'SBX_EXC_PROVIDER_TRANSACTION_MISMATCH'),(9,'SBX_EXC_PROVIDER_NOT_APPROVED'),(10,'SBX_EXC_ATTEMPT_STATE_CONFLICT'),
  (15,'SBX_EXC_RESERVATION_NOT_VALID_AT_ATTEMPT'),(19,'SBX_EXC_VARIANT_MISMATCH'),(25,'SBX_EXC_INSUFFICIENT_STOCK'),(28,'SBX_EXC_TRANSACTION_REUSED'),
  (32,'SBX_EXC_ROLLED_BACK')) v(n,code);
DROP TRIGGER test_fail_order_update ON public.orders;

-- Seed for the concurrency check run by the shell runner.
SELECT test.seed(40);
SELECT 'PASS exceptional recovery assertions' AS result;
