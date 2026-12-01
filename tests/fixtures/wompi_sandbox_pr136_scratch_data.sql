\set ON_ERROR_STOP on

-- Synthetic fixtures only; every identifier starts with SCRATCH and every
-- phone is an invalid placeholder sequence. No real customer/payment data.
INSERT INTO auth.users(id)
VALUES ('80000000-0000-4000-8000-000000000001');
INSERT INTO public.products(id,user_id,code,name,quantity)
VALUES
  ('20000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000001','SCRATCH-PROD-1','Synthetic Scratch Product 1',7),
  ('20000000-0000-4000-8000-000000000002','80000000-0000-4000-8000-000000000001','SCRATCH-PROD-2','Synthetic Scratch Product 2',3);
INSERT INTO public.storefront_coupons(id,code,discount_type,discount_value)
VALUES ('40000000-0000-4000-8000-000000000001','SCRATCH20','percent',20);
INSERT INTO public.storefront_coupon_redemptions(
  id,coupon_id,code,channel,reference,customer_hash,discount_total,status,expires_at,released_attempt_reference
) VALUES (
  '50000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001',
  'SCRATCH20','wompi','JMRES-SCRATCH-RETURN-STATE-0012',repeat('c',64),100,'reserved',now()+interval '10 minutes',NULL
);

DO $seed$
DECLARE
  c record;
  v_request_id uuid;
  v_reference text;
  v_attempt_reference text;
  v_phone text;
  v_phone_hash text;
  v_started_at timestamptz;
  v_expires_at timestamptz;
  v_attempt_created_at timestamptz;
  v_transaction_id text;
  v_lock_terminal_at timestamptz;
  v_product_id uuid := '20000000-0000-4000-8000-000000000001';
  v_reservation_product_id uuid;
  v_cart_hash text := repeat('a',64);
  v_snapshot_hash text := repeat('b',64);
  v_terminal_at timestamptz;
  v_secondary_request_id uuid;
  v_secondary_reference text;
  v_secondary_attempt_reference text;
  v_secondary_transaction_id text;
BEGIN
  FOR c IN
    SELECT * FROM (VALUES
      (1,'DECLINED','active',false,false,false,false,false,false,false),
      (2,'ERROR','active',false,false,false,false,false,false,false),
      (3,'VOIDED','active',false,false,false,false,false,false,false),
      (4,'PENDING','active',false,false,false,false,false,false,false),
      (5,'APPROVED','CONVERTED',false,false,false,false,false,false,false),
      (6,'APPROVED_LATE','active',false,false,false,true,false,true,false),
      (7,'DECLINED','EXPIRED',true,false,false,false,false,false,false),
      (8,'DECLINED','active',false,true,false,false,false,false,false),
      (9,'DECLINED','active',false,false,true,false,false,false,false),
      (10,'DECLINED','active',false,false,false,false,false,false,false),
      (11,'DECLINED','active',false,false,false,true,false,false,false),
      (12,'DECLINED','active',false,false,false,false,true,false,false),
      (13,'DECLINED','active',false,false,false,false,false,true,false),
      (14,'DECLINED','active',false,false,false,false,false,false,false),
      (15,'DECLINED','active',false,false,false,false,false,false,false),
      (16,'INITIATED','active',false,false,false,false,false,false,false),
      (17,'DECLINED','active',false,false,false,false,false,false,true),
      (18,'DECLINED','active',false,false,false,false,false,false,false),
      (19,'DECLINED','active',false,false,false,false,false,false,false),
      (20,'DECLINED','EXPIRED',true,false,false,false,false,false,false),
      (21,'DECLINED','EXPIRED',true,false,false,false,false,false,false),
      (22,'DECLINED','EXPIRED',true,false,false,true,false,false,false),
      (23,'DECLINED','EXPIRED',true,false,false,false,false,false,false),
      (24,'DECLINED','EXPIRED',true,false,false,false,false,false,false),
      (25,'DECLINED','EXPIRED',true,false,false,false,false,false,false),
      (26,'DECLINED','EXPIRED',true,false,false,false,false,false,false),
      (27,'INITIATED','active',false,false,false,false,false,false,false)
    ) AS scenarios(
      n,status,reservation_status,is_expired,order_mismatch,reservation_mismatch,
      order_wompi_reconciliation,order_coupon_reconciliation,lock_reconciliation,manual_disposition
    )
  LOOP
    v_request_id := format('90000000-0000-4000-8000-%s',lpad(c.n::text,12,'0'))::uuid;
    v_reference := CASE WHEN c.n=1 THEN 'SBX-00000000000000000000000000000001' ELSE format('JMRES-SCRATCH-RETURN-STATE-%s',lpad(c.n::text,4,'0')) END;
    v_attempt_reference := 'SW-'||upper(replace(v_request_id::text,'-',''));
    v_phone := lpad(c.n::text,10,'0');
    v_phone_hash := encode(extensions.digest(public._storefront_coupon_normalized_phone(v_phone),'sha256'),'hex');
    v_started_at := CASE WHEN c.is_expired THEN transaction_timestamp()-interval '25 minutes'
                         ELSE transaction_timestamp()-interval '1 minute' END;
    v_expires_at := v_started_at+interval '10 minutes';
    v_attempt_created_at := CASE WHEN c.is_expired THEN transaction_timestamp()-interval '20 minutes'
                                 ELSE transaction_timestamp()-interval '30 seconds' END;
    v_terminal_at := CASE WHEN c.status IN ('DECLINED','ERROR','VOIDED')
      THEN CASE WHEN c.n=21 THEN transaction_timestamp()-interval '14 minutes'
                WHEN c.n=25 THEN transaction_timestamp()-interval '16 minutes'
                WHEN c.n=26 THEN transaction_timestamp()-interval '20 minutes'
                ELSE v_attempt_created_at+interval '1 second' END
      ELSE NULL END;
    v_lock_terminal_at := CASE WHEN c.n=25 THEN transaction_timestamp()-interval '10 minutes'
      WHEN c.n=26 THEN transaction_timestamp()-interval '16 minutes' ELSE v_terminal_at END;
    v_transaction_id := CASE WHEN c.n=27 THEN NULL ELSE format('TX-SCRATCH-%s',lpad(c.n::text,4,'0')) END;
    v_reservation_product_id := CASE WHEN c.reservation_mismatch
      THEN '20000000-0000-4000-8000-000000000002'::uuid ELSE v_product_id END;

    INSERT INTO public.storefront_wompi_checkout_requests(
      request_id,reference,snapshot_hash,cart_hash,customer_phone_hash,state,
      attempt_reference,amount_in_cents,order_created_by_request,expires_at,published_at
    ) VALUES (
      v_request_id,v_reference,v_snapshot_hash,v_cart_hash,v_phone_hash,'published',
      v_attempt_reference,200000,true,
      CASE WHEN c.n=7 THEN transaction_timestamp()+interval '10 minutes'
           WHEN c.n=18 THEN transaction_timestamp()-interval '1 minute'
           ELSE v_expires_at END,
      v_attempt_created_at
    );

    INSERT INTO public.orders(
      reference,items,total,payment_method,payment_status,transaction_id,phone,
      coupon_id,coupon_code,coupon_discount_total,
      wompi_reconciliation_required,coupon_reconciliation_required
    ) VALUES (
      v_reference,
      jsonb_build_array(jsonb_build_object('id',v_product_id::text,'qty','1')),
      CASE WHEN c.order_mismatch THEN 1000 ELSE 2000 END,
      CASE WHEN c.order_mismatch THEN 'Cash' ELSE 'Wompi' END,
      CASE WHEN c.status IN ('INITIATED','APPROVED_LATE') THEN 'PENDING' ELSE c.status END,
      v_transaction_id,v_phone,
      CASE WHEN c.n=12 THEN '40000000-0000-4000-8000-000000000001'::uuid ELSE NULL END,
      CASE WHEN c.n=12 THEN 'SCRATCH20' ELSE NULL END,
      CASE WHEN c.n=12 THEN 100 ELSE 0 END,
      c.order_wompi_reconciliation,
      c.order_coupon_reconciliation
    );

    INSERT INTO public.storefront_wompi_checkout_locks(
      reference,customer_phone_hash,cart_hash,status,expires_at,transaction_id,terminal_at,
      reconciliation_required,checkout_request_id
    ) VALUES (
      v_reference,v_phone_hash,v_cart_hash,
      CASE WHEN c.n=24 THEN 'terminal_grace'
           WHEN c.n IN (19,20,21,22,23,25,26) THEN 'expired' ELSE 'active' END,
      CASE WHEN c.n=7 THEN transaction_timestamp()+interval '10 minutes'
           WHEN c.n=24 THEN transaction_timestamp()+interval '5 minutes'
           WHEN c.n=19 THEN transaction_timestamp()-interval '1 minute'
           WHEN c.n IN (20,21,22,23) THEN v_expires_at
           ELSE v_expires_at END,
      v_transaction_id,v_lock_terminal_at,c.lock_reconciliation,v_request_id
    );

    INSERT INTO public.storefront_wompi_payment_attempts(
      attempt_reference,wompi_reference,is_legacy,order_reference,attempt_number,
      environment,amount_in_cents,currency,cart_hash,customer_phone_hash,status,
      transaction_id,created_at,terminal_at,checkout_request_id,manual_disposition,manual_verified_at
    ) VALUES (
      v_attempt_reference,v_attempt_reference,false,v_reference,1,'test',200000,'COP',
      v_cart_hash,v_phone_hash,c.status,v_transaction_id,v_attempt_created_at,
      v_terminal_at,
      v_request_id,
      CASE WHEN c.manual_disposition THEN 'NO_TRANSACTION_VERIFIED' ELSE NULL END,
      CASE WHEN c.manual_disposition THEN v_attempt_created_at+interval '1 second' ELSE NULL END
    );

    INSERT INTO public.inventory_reservations(
      product_id,quantity,reference,status,expires_at,created_at,color,size
    ) VALUES (
      v_reservation_product_id,1,v_reference,c.reservation_status,v_expires_at,v_started_at,'',''
    );
  END LOOP;

  -- A second active attempt tied to the expired terminal request vetoes safeToRenew.
  v_request_id := '90000000-0000-4000-8000-000000000023';
  v_reference := 'JMRES-SCRATCH-RETURN-STATE-0023';
  v_secondary_attempt_reference := 'SW-20000000000040008000000000000023';
  INSERT INTO public.storefront_wompi_payment_attempts(
    attempt_reference,wompi_reference,is_legacy,order_reference,attempt_number,
    environment,amount_in_cents,currency,cart_hash,customer_phone_hash,status,
    transaction_id,checkout_request_id
  ) VALUES (
    v_secondary_attempt_reference,v_secondary_attempt_reference,false,v_reference,2,
    'test',200000,'COP',repeat('c',64),repeat('d',64),'PENDING',
    'TX-SCRATCH-OTHER-PENDING-0023',v_request_id
  );

  -- A second pending attempt linked to the same request and order must veto retry,
  -- even with intentionally different hashes (synthetic inconsistent/hostile row).
  v_request_id := '90000000-0000-4000-8000-000000000010';
  v_reference := 'JMRES-SCRATCH-RETURN-STATE-0010';
  v_secondary_attempt_reference := 'SW-20000000000040008000000000000010';
  INSERT INTO public.storefront_wompi_payment_attempts(
    attempt_reference,wompi_reference,is_legacy,order_reference,attempt_number,
    environment,amount_in_cents,currency,cart_hash,customer_phone_hash,status,
    transaction_id,checkout_request_id
  ) VALUES (
    v_secondary_attempt_reference,v_secondary_attempt_reference,false,v_reference,2,
    'test',200000,'COP',repeat('c',64),repeat('d',64),'PENDING',
    'TX-SCRATCH-OTHER-PENDING',v_request_id
  );

  -- Separate terminal attempts prove that a pending reconciliation on another
  -- order or lock sharing this cart+phone prevents a retry.
  FOR c IN
    SELECT * FROM (VALUES (14,true,false),(15,false,true)) AS blockers(n,other_order_reconciliation,other_lock_reconciliation)
  LOOP
    v_request_id := format('91000000-0000-4000-8000-%s',lpad(c.n::text,12,'0'))::uuid;
    v_reference := format('JMRES-SCRATCH-RETURN-STATE-OTHER-%s',lpad(c.n::text,4,'0'));
    v_secondary_attempt_reference := 'SW-'||upper(replace(v_request_id::text,'-',''));
    v_phone := lpad(c.n::text,10,'0');
    v_phone_hash := encode(extensions.digest(public._storefront_coupon_normalized_phone(v_phone),'sha256'),'hex');
    v_secondary_transaction_id := format('TX-SCRATCH-OTHER-RECON-%s',lpad(c.n::text,4,'0'));

    INSERT INTO public.storefront_wompi_checkout_requests(
      request_id,reference,snapshot_hash,cart_hash,customer_phone_hash,state,
      attempt_reference,amount_in_cents,expires_at,published_at
    ) VALUES (
      v_request_id,v_reference,repeat('e',64),v_cart_hash,v_phone_hash,'terminal',
      v_secondary_attempt_reference,200000,transaction_timestamp()-interval '1 minute',
      transaction_timestamp()-interval '1 minute'
    );
    INSERT INTO public.orders(
      reference,items,total,payment_method,payment_status,transaction_id,phone,
      wompi_reconciliation_required,coupon_reconciliation_required
    ) VALUES (
      v_reference,
      jsonb_build_array(jsonb_build_object('id','20000000-0000-4000-8000-000000000001','qty','1')),
      2000,'Wompi','DECLINED',v_secondary_transaction_id,v_phone,
      c.other_order_reconciliation,false
    );
    INSERT INTO public.storefront_wompi_checkout_locks(
      reference,customer_phone_hash,cart_hash,status,expires_at,transaction_id,
      reconciliation_required,checkout_request_id
    ) VALUES (
      v_reference,v_phone_hash,v_cart_hash,'completed',
      transaction_timestamp()-interval '1 minute',v_secondary_transaction_id,
      c.other_lock_reconciliation,v_request_id
    );
    INSERT INTO public.storefront_wompi_payment_attempts(
      attempt_reference,wompi_reference,is_legacy,order_reference,attempt_number,
      environment,amount_in_cents,currency,cart_hash,customer_phone_hash,status,
      transaction_id,created_at,terminal_at,checkout_request_id
    ) VALUES (
      v_secondary_attempt_reference,v_secondary_attempt_reference,false,v_reference,1,
      'test',200000,'COP',v_cart_hash,v_phone_hash,'DECLINED',
      v_secondary_transaction_id,transaction_timestamp()-interval '2 minutes',
      transaction_timestamp()-interval '1 minute',v_request_id
    );
  END LOOP;
END;
$seed$;


-- Sandbox-specific allowed state: expired before submission means there is no
-- Wompi transaction. It must never be treated as a provider-verified terminal.
DO $sandbox_extra$ DECLARE v_req uuid:='92000000-0000-4000-8000-000000000027';
  v_ref text:='SBX-00000000000000000000000000000027';
  v_attempt text:='SW-92000000000040008000000000000027';
  v_phone text:='0000000027';
  v_hash text:=encode(extensions.digest(public._storefront_coupon_normalized_phone(v_phone),'sha256'),'hex');
BEGIN
  INSERT INTO public.storefront_wompi_checkout_requests(request_id,reference,snapshot_hash,cart_hash,customer_phone_hash,state,attempt_reference,amount_in_cents,order_created_by_request,expires_at,published_at)
  VALUES(v_req,v_ref,repeat('b',64),repeat('a',64),v_hash,'published',v_attempt,200000,true,now()+interval '10 minutes',now()-interval '1 minute');
  INSERT INTO public.orders(reference,items,total,payment_method,payment_status,transaction_id,phone)
  VALUES(v_ref,jsonb_build_array(jsonb_build_object('id','20000000-0000-4000-8000-000000000001','qty','1')),2000,'Wompi','PENDING',NULL,v_phone);
  INSERT INTO public.storefront_wompi_checkout_locks(reference,customer_phone_hash,cart_hash,status,expires_at,transaction_id,checkout_request_id)
  VALUES(v_ref,v_hash,repeat('a',64),'active',now()+interval '10 minutes',NULL,v_req);
  INSERT INTO public.storefront_wompi_payment_attempts(attempt_reference,wompi_reference,is_legacy,order_reference,attempt_number,environment,amount_in_cents,currency,cart_hash,customer_phone_hash,status,transaction_id,created_at,checkout_request_id)
  VALUES(v_attempt,v_attempt,false,v_ref,1,'test',200000,'COP',repeat('a',64),v_hash,'EXPIRED_BEFORE_SUBMISSION',NULL,now()-interval '1 minute',v_req);
  INSERT INTO public.inventory_reservations(product_id,quantity,reference,status,expires_at,created_at,color,size)
  VALUES('20000000-0000-4000-8000-000000000001',1,v_ref,'active',now()+interval '9 minutes',now()-interval '1 minute','','');

  -- A provider-approved attempt against a locally pending order must be surfaced
  -- by the approved-order guard as reconciliation-required.
  INSERT INTO public.storefront_wompi_checkout_requests(request_id,reference,snapshot_hash,cart_hash,customer_phone_hash,state,attempt_reference,amount_in_cents,order_created_by_request,expires_at,published_at)
  VALUES('93000000-0000-4000-8000-000000000028','JMRES-SCRATCH-GUARD-APPROVED-0028',repeat('b',64),repeat('a',64),
    encode(extensions.digest('0000000028','sha256'),'hex'),'published','SW-93000000000040008000000000000028',200000,true,now()+interval '10 minutes',now()-interval '1 minute');
  INSERT INTO public.orders(reference,items,total,payment_method,payment_status,transaction_id,phone)
  VALUES('JMRES-SCRATCH-GUARD-APPROVED-0028',jsonb_build_array(jsonb_build_object('id','20000000-0000-4000-8000-000000000001','qty','1')),2000,'Wompi','PENDING',NULL,'0000000028');
  INSERT INTO public.storefront_wompi_checkout_locks(reference,customer_phone_hash,cart_hash,status,expires_at,checkout_request_id)
  VALUES('JMRES-SCRATCH-GUARD-APPROVED-0028',encode(extensions.digest('0000000028','sha256'),'hex'),repeat('a',64),'pending',now()+interval '10 minutes','93000000-0000-4000-8000-000000000028');
  INSERT INTO public.storefront_wompi_payment_attempts(attempt_reference,wompi_reference,is_legacy,order_reference,attempt_number,environment,amount_in_cents,currency,cart_hash,customer_phone_hash,status,transaction_id,created_at,checkout_request_id)
  VALUES('SW-93000000000040008000000000000028','SW-93000000000040008000000000000028',false,'JMRES-SCRATCH-GUARD-APPROVED-0028',1,'test',200000,'COP',repeat('a',64),encode(extensions.digest('0000000028','sha256'),'hex'),'APPROVED','TX-SCRATCH-APPROVED-0028',now()-interval '1 minute','93000000-0000-4000-8000-000000000028');
END;
$sandbox_extra$;


-- Direct APPROVED_LATE order state: it must also be surfaced as a hard guard.
INSERT INTO public.storefront_wompi_checkout_requests(request_id,reference,snapshot_hash,cart_hash,customer_phone_hash,state,attempt_reference,amount_in_cents,order_created_by_request,expires_at,published_at)
VALUES('94000000-0000-4000-8000-000000000029','JMRES-SCRATCH-GUARD-LATE-0029',repeat('b',64),repeat('a',64),
  encode(extensions.digest('0000000029','sha256'),'hex'),'terminal','SW-94000000000040008000000000000029',200000,true,now()-interval '1 minute',now()-interval '2 minutes');
INSERT INTO public.orders(reference,items,total,payment_method,payment_status,transaction_id,phone,wompi_reconciliation_required)
VALUES('JMRES-SCRATCH-GUARD-LATE-0029',jsonb_build_array(jsonb_build_object('id','20000000-0000-4000-8000-000000000001','qty','1')),2000,'Wompi','APPROVED_LATE','TX-SCRATCH-LATE-0029','0000000029',true);
INSERT INTO public.storefront_wompi_checkout_locks(reference,customer_phone_hash,cart_hash,status,expires_at,transaction_id,terminal_at,reconciliation_required,checkout_request_id)
VALUES('JMRES-SCRATCH-GUARD-LATE-0029',encode(extensions.digest('0000000029','sha256'),'hex'),repeat('a',64),'expired',now()-interval '1 minute','TX-SCRATCH-LATE-0029',now()-interval '1 minute',true,'94000000-0000-4000-8000-000000000029');
INSERT INTO public.storefront_wompi_payment_attempts(attempt_reference,wompi_reference,is_legacy,order_reference,attempt_number,environment,amount_in_cents,currency,cart_hash,customer_phone_hash,status,transaction_id,created_at,terminal_at,checkout_request_id)
VALUES('SW-94000000000040008000000000000029','SW-94000000000040008000000000000029',false,'JMRES-SCRATCH-GUARD-LATE-0029',1,'test',200000,'COP',repeat('a',64),encode(extensions.digest('0000000029','sha256'),'hex'),'APPROVED_LATE','TX-SCRATCH-LATE-0029',now()-interval '2 minutes',now()-interval '1 minute','94000000-0000-4000-8000-000000000029');
