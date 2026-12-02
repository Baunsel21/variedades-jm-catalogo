SET search_path = pg_catalog, public;
CREATE OR REPLACE FUNCTION public.confirm_storefront_coupon_redemption(p_reference text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_row public.storefront_coupon_redemptions%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_reconciliation boolean;
BEGIN
  SELECT r.* INTO v_row
    FROM public.storefront_coupon_redemptions AS r
   WHERE r.channel='wompi' AND r.reference=btrim(coalesce(p_reference,''))
   FOR UPDATE;
  IF NOT FOUND THEN
    SELECT o.* INTO v_order
      FROM public.orders AS o
     WHERE o.reference=btrim(coalesce(p_reference,''))
       AND lower(coalesce(o.payment_method,''))='wompi'
       AND o.coupon_id IS NOT NULL
       AND o.coupon_code IS NOT NULL
       AND coalesce(o.coupon_discount_total,0)>0
     LIMIT 1
     FOR UPDATE;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('success',false,'code','COUPON_REDEMPTION_NOT_FOUND','message','No existe una reserva Wompi ni un pedido con cupón para esa referencia.');
    END IF;
    INSERT INTO public.storefront_coupon_redemptions(
      coupon_id,code,channel,reference,customer_hash,discount_total,status,expires_at,
      reconciliation_required,created_at,updated_at,redeemed_at
    ) VALUES (
      v_order.coupon_id,upper(btrim(v_order.coupon_code)),'wompi',btrim(p_reference),
      encode(extensions.digest('missing-ledger:'||btrim(p_reference),'sha256'),'hex'),
      round(v_order.coupon_discount_total)::bigint,'redeemed',now(),true,now(),now(),now()
    ) ON CONFLICT (channel,reference) DO NOTHING;
    SELECT r.* INTO v_row FROM public.storefront_coupon_redemptions AS r
     WHERE r.channel='wompi' AND r.reference=btrim(coalesce(p_reference,'')) FOR UPDATE;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('success',false,'code','COUPON_REDEMPTION_NOT_FOUND','message','No se pudo registrar la redención de conciliación.');
    END IF;
  END IF;
  IF v_row.status='redeemed' THEN
    RETURN jsonb_build_object('success',true,'id',v_row.id,'reference',v_row.reference,'status','redeemed',
      'discount_total',v_row.discount_total,'reconciliation_required',v_row.reconciliation_required,'idempotent',true);
  END IF;
  v_reconciliation:=v_row.status='released' OR v_row.expires_at<=now();
  UPDATE public.storefront_coupon_redemptions AS r
     SET status='redeemed',redeemed_at=coalesce(r.redeemed_at,now()),updated_at=now(),
         reconciliation_required=r.reconciliation_required OR v_reconciliation,
         released_at=CASE WHEN v_row.status='released' THEN r.released_at ELSE NULL END
   WHERE r.id=v_row.id;
  RETURN jsonb_build_object(
    'success',true,'id',v_row.id,'reference',v_row.reference,'status','redeemed',
    'discount_total',v_row.discount_total,'reconciliation_required',v_row.reconciliation_required OR v_reconciliation,
    'expired_reservation',v_reconciliation,'idempotent',false
  );
END;
$function$;
CREATE OR REPLACE FUNCTION public.release_storefront_wompi_coupon_redemption_for_attempt(p_order_reference text, p_attempt_reference text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_order_reference text;
  v_phone_hash text;
  v_latest integer;
  v_lock public.storefront_wompi_checkout_locks%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_attempt public.storefront_wompi_payment_attempts%ROWTYPE;
  v_updated integer;
BEGIN
  SELECT a.order_reference,a.customer_phone_hash INTO v_order_reference,v_phone_hash
    FROM public.storefront_wompi_payment_attempts a
   WHERE a.attempt_reference=p_attempt_reference AND a.order_reference=p_order_reference;
  IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'code','WOMPI_TERMINAL_ATTEMPT_REQUIRED'); END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-reference:'||v_order_reference));
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-phone:'||v_phone_hash));
  SELECT l.* INTO v_lock FROM public.storefront_wompi_checkout_locks l
   WHERE l.reference=v_order_reference FOR UPDATE;
  IF NOT FOUND OR v_lock.customer_phone_hash<>v_phone_hash
     OR v_lock.transaction_id IS DISTINCT FROM (SELECT a.transaction_id FROM public.storefront_wompi_payment_attempts a WHERE a.attempt_reference=p_attempt_reference) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ATTEMPT_LOCK_NOT_FOUND');
  END IF;
  SELECT o.* INTO v_order FROM public.orders o WHERE o.reference=v_order_reference FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'code','WOMPI_ATTEMPT_ORDER_NOT_FOUND'); END IF;
  SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
   WHERE a.attempt_reference=p_attempt_reference AND a.order_reference=p_order_reference FOR UPDATE;
  IF NOT FOUND OR v_attempt.environment<>'prod' OR v_attempt.status NOT IN ('ERROR','DECLINED','VOIDED')
     OR v_attempt.transaction_id IS NULL OR v_attempt.terminal_at IS NULL THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_TERMINAL_ATTEMPT_REQUIRED');
  END IF;
  SELECT max(a.attempt_number) INTO v_latest FROM public.storefront_wompi_payment_attempts a
   WHERE a.order_reference=p_order_reference;
  IF v_latest IS DISTINCT FROM v_attempt.attempt_number THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ATTEMPT_NOT_CURRENT');
  END IF;
  IF lower(v_order.payment_method)<>'wompi'
     OR upper(v_order.payment_status) NOT IN ('PENDING',v_attempt.status)
     OR v_order.transaction_id IS DISTINCT FROM v_attempt.transaction_id
     OR v_order.wompi_reconciliation_required=true OR v_order.coupon_reconciliation_required=true THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ORDER_STATE_CONFLICT');
  END IF;
  UPDATE public.storefront_coupon_redemptions r
     SET status='released',released_attempt_reference=p_attempt_reference,updated_at=now()
   WHERE r.channel='wompi' AND r.reference=p_order_reference AND r.status='reserved'
     AND r.coupon_id=v_order.coupon_id AND r.code=upper(coalesce(v_order.coupon_code,''))
     AND r.discount_total=coalesce(v_order.coupon_discount_total,0)
  RETURNING 1 INTO v_updated;
  IF v_updated IS NULL THEN
    IF EXISTS (SELECT 1 FROM public.storefront_coupon_redemptions r
        WHERE r.channel='wompi' AND r.reference=p_order_reference AND r.status='released'
          AND r.released_attempt_reference=p_attempt_reference) THEN
      RETURN jsonb_build_object('success',true,'idempotent',true,'status','released');
    END IF;
    RETURN jsonb_build_object('success',false,'code','COUPON_REDEMPTION_NOT_FOUND');
  END IF;
  RETURN jsonb_build_object('success',true,'status','released','attempt_reference',p_attempt_reference);
END;
$function$;
CREATE OR REPLACE FUNCTION public.reserve_storefront_wompi_checkout_lock(p_reference text, p_customer_phone text, p_cart_hash text, p_minutes integer DEFAULT 10)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_reference text:=btrim(coalesce(p_reference,''));
  v_phone text:=public._storefront_coupon_normalized_phone(p_customer_phone);
  v_phone_hash text;
  v_row public.storefront_wompi_checkout_locks%ROWTYPE;
  v_expires_at timestamptz;
BEGIN
  IF v_reference !~ '^[A-Za-z0-9_-]{1,120}$'
     OR v_phone !~ '^[0-9]{10}$'
     OR p_cart_hash IS NULL OR p_cart_hash !~ '^[0-9a-fA-F]{64}$'
     OR p_minutes IS NULL OR p_minutes NOT BETWEEN 1 AND 10 THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_LOCK_INPUT_INVALID','message','No se pudo validar el intento de checkout.');
  END IF;
  v_phone_hash:=encode(extensions.digest(v_phone,'sha256'),'hex');
  v_expires_at:=now()+make_interval(mins=>p_minutes);
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-phone:'||v_phone_hash));

  SELECT l.* INTO v_row FROM public.storefront_wompi_checkout_locks AS l
   WHERE l.customer_phone_hash=v_phone_hash AND l.reconciliation_required=true
   LIMIT 1 FOR UPDATE;
  IF FOUND OR EXISTS (
    SELECT 1 FROM public.orders AS o
     WHERE lower(o.payment_method)='wompi'
       AND (o.wompi_reconciliation_required=true OR o.coupon_reconciliation_required=true)
       AND public._storefront_coupon_normalized_phone(o.phone)=v_phone
  ) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_RECONCILIATION_REQUIRED','message','Existe un pago que requiere revisión manual antes de iniciar otro checkout.');
  END IF;

  UPDATE public.storefront_wompi_checkout_locks AS l
     SET status='pending',expires_at='infinity',updated_at=now()
   WHERE l.customer_phone_hash=v_phone_hash AND l.status='active' AND l.transaction_id IS NOT NULL;
  UPDATE public.storefront_wompi_checkout_locks AS l
     SET status='expired',updated_at=now()
   WHERE l.customer_phone_hash=v_phone_hash AND l.status='active' AND l.expires_at<=now() AND l.transaction_id IS NULL;
  UPDATE public.storefront_wompi_checkout_locks AS l
     SET status='released',expires_at=now(),updated_at=now()
   WHERE l.customer_phone_hash=v_phone_hash AND l.status='terminal_grace' AND l.terminal_at+interval '15 minutes'<=now();

  SELECT l.* INTO v_row FROM public.storefront_wompi_checkout_locks AS l
   WHERE l.customer_phone_hash=v_phone_hash AND l.status='terminal_grace' LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_TERMINAL_GRACE','existing_reference',v_row.reference,'expires_at',v_row.terminal_at+interval '15 minutes','message','El intento anterior terminó. Espera unos minutos antes de volver a iniciar un pago para evitar una aprobación tardía duplicada.');
  END IF;

  SELECT l.* INTO v_row FROM public.storefront_wompi_checkout_locks AS l
   WHERE l.customer_phone_hash=v_phone_hash AND l.status='pending' LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_TRANSACTION_PENDING','existing_reference',v_row.reference,'message','Hay una transacción Wompi pendiente para este teléfono; espera su confirmación antes de iniciar otro pago.');
  END IF;

  SELECT l.* INTO v_row FROM public.storefront_wompi_checkout_locks AS l
   WHERE l.customer_phone_hash=v_phone_hash AND l.status='active' AND l.expires_at>now() LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    IF v_row.reference<>v_reference THEN
      IF v_row.cart_hash=lower(p_cart_hash) THEN
        RETURN jsonb_build_object('success',false,'code','WOMPI_ACTIVE_RESERVATION','existing_reference',v_row.reference,'expires_at',v_row.expires_at,'message','Ya existe una reserva activa para este carrito.');
      END IF;
      RETURN jsonb_build_object('success',false,'code','WOMPI_ACTIVE_OTHER_CART','existing_reference',v_row.reference,'expires_at',v_row.expires_at,'message','Ya hay un checkout activo para este teléfono con otro carrito.');
    END IF;
    IF v_row.checkout_claimed_at IS NOT NULL AND v_row.checkout_claimed_at>now()-make_interval(mins=>p_minutes) THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_CHECKOUT_ALREADY_PREPARED','existing_reference',v_row.reference,'expires_at',v_row.expires_at,'message','Este intento ya preparó una sesión Wompi. Espera a que venza antes de volver a iniciarla.');
    END IF;
    UPDATE public.storefront_wompi_checkout_locks AS l SET expires_at=v_expires_at,checkout_claimed_at=NULL,updated_at=now() WHERE l.reference=v_reference;
    RETURN jsonb_build_object('success',true,'reference',v_reference,'expires_at',v_expires_at,'idempotent',true);
  END IF;

  SELECT l.* INTO v_row FROM public.storefront_wompi_checkout_locks AS l WHERE l.reference=v_reference FOR UPDATE;
  IF FOUND THEN
    IF v_row.customer_phone_hash<>v_phone_hash OR v_row.cart_hash<>lower(p_cart_hash) OR v_row.status IN ('pending','completed') OR v_row.transaction_id IS NOT NULL THEN
      RETURN jsonb_build_object('success',false,'code','WOMPI_REFERENCE_CONFLICT','message','La referencia ya está asociada a otro intento o transacción.');
    END IF;
    UPDATE public.storefront_wompi_checkout_locks AS l SET customer_phone_hash=v_phone_hash,cart_hash=lower(p_cart_hash),status='active',expires_at=v_expires_at,checkout_claimed_at=NULL,transaction_id=NULL,updated_at=now() WHERE l.reference=v_reference;
    RETURN jsonb_build_object('success',true,'reference',v_reference,'expires_at',v_expires_at,'renewed',true);
  END IF;

  INSERT INTO public.storefront_wompi_checkout_locks(reference,customer_phone_hash,cart_hash,status,expires_at)
  VALUES(v_reference,v_phone_hash,lower(p_cart_hash),'active',v_expires_at);
  RETURN jsonb_build_object('success',true,'reference',v_reference,'expires_at',v_expires_at,'idempotent',false);
EXCEPTION WHEN unique_violation THEN
  SELECT l.* INTO v_row FROM public.storefront_wompi_checkout_locks AS l WHERE l.customer_phone_hash=v_phone_hash AND l.status IN ('active','pending','terminal_grace') LIMIT 1;
  IF FOUND AND v_row.status='pending' THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_TRANSACTION_PENDING','existing_reference',v_row.reference);
  ELSIF FOUND AND v_row.status='terminal_grace' THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_TERMINAL_GRACE','existing_reference',v_row.reference,'expires_at',v_row.terminal_at+interval '15 minutes');
  ELSIF FOUND AND v_row.status='active' AND v_row.cart_hash=lower(p_cart_hash) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ACTIVE_RESERVATION','existing_reference',v_row.reference,'expires_at',v_row.expires_at);
  ELSIF FOUND THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ACTIVE_OTHER_CART','existing_reference',v_row.reference,'expires_at',v_row.expires_at);
  END IF;
  RETURN jsonb_build_object('success',false,'code','WOMPI_REFERENCE_CONFLICT','message','No se pudo reservar una referencia única para el checkout.');
END;
$function$;
CREATE OR REPLACE FUNCTION public.claim_storefront_wompi_checkout(p_reference text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_reference text:=btrim(coalesce(p_reference,''));
  v_row public.storefront_wompi_checkout_locks%ROWTYPE;
BEGIN
  SELECT l.* INTO v_row FROM public.storefront_wompi_checkout_locks AS l
   WHERE l.reference=v_reference FOR UPDATE;
  IF NOT FOUND OR v_row.status<>'active' OR v_row.expires_at<=now() OR v_row.transaction_id IS NOT NULL THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_LOCK_NOT_ACTIVE');
  END IF;
  IF v_row.checkout_claimed_at IS NOT NULL AND v_row.checkout_claimed_at>now()-interval '10 minutes' THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_CHECKOUT_ALREADY_PREPARED');
  END IF;
  UPDATE public.storefront_wompi_checkout_locks AS l
     SET checkout_claimed_at=now(),updated_at=now()
   WHERE l.reference=v_reference;
  RETURN jsonb_build_object('success',true,'reference',v_reference,'claimed_at',now());
END;
$function$;
CREATE OR REPLACE FUNCTION public.prepare_storefront_wompi_retry_lock(p_reference text, p_customer_phone text, p_cart_hash text, p_minutes integer DEFAULT 10)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_reference text:=btrim(coalesce(p_reference,''));
  v_phone text:=public._storefront_coupon_normalized_phone(p_customer_phone);
  v_phone_hash text;
  v_lock public.storefront_wompi_checkout_locks%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_attempt public.storefront_wompi_payment_attempts%ROWTYPE;
  v_other_reference text;
  v_expires_at timestamptz;
BEGIN
  IF v_reference !~ '^[A-Za-z0-9_-]{1,120}$' OR v_phone !~ '^[0-9]{10}$'
     OR p_cart_hash IS NULL OR p_cart_hash !~ '^[0-9a-fA-F]{64}$'
     OR p_minutes IS NULL OR p_minutes NOT BETWEEN 1 AND 10 THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_RETRY_INPUT_INVALID');
  END IF;
  v_phone_hash:=encode(extensions.digest(v_phone,'sha256'),'hex');
  v_expires_at:=now()+make_interval(mins=>p_minutes);
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-reference:'||v_reference));
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-phone:'||v_phone_hash));

  IF EXISTS (
    SELECT 1 FROM public.storefront_wompi_checkout_locks l
     WHERE l.customer_phone_hash=v_phone_hash AND l.reconciliation_required=true
  ) OR EXISTS (
    SELECT 1 FROM public.orders o
     WHERE lower(o.payment_method)='wompi'
       AND (o.wompi_reconciliation_required=true OR o.coupon_reconciliation_required=true)
       AND public._storefront_coupon_normalized_phone(o.phone)=v_phone
  ) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_RECONCILIATION_REQUIRED');
  END IF;

  SELECT l.* INTO v_lock
    FROM public.storefront_wompi_checkout_locks l
   WHERE l.customer_phone_hash=v_phone_hash
     AND l.cart_hash=lower(p_cart_hash)
     AND l.status IN ('terminal_grace','released')
     AND l.transaction_id IS NOT NULL
   ORDER BY l.terminal_at DESC NULLS LAST,l.updated_at DESC
   LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_NO_RETRYABLE_ORDER');
  END IF;
  IF v_lock.reconciliation_required THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_RECONCILIATION_REQUIRED');
  END IF;
  IF v_lock.terminal_at IS NULL OR v_lock.terminal_at+interval '15 minutes'>now() THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_TERMINAL_GRACE',
      'existing_reference',v_lock.reference,'expires_at',v_lock.terminal_at+interval '15 minutes');
  END IF;

  SELECT o.* INTO v_order FROM public.orders o
   WHERE o.reference=v_lock.reference AND lower(o.payment_method)='wompi'
   FOR UPDATE;
  IF NOT FOUND OR v_order.transaction_id IS DISTINCT FROM v_lock.transaction_id
     OR upper(coalesce(v_order.payment_status,'')) NOT IN ('ERROR','DECLINED','VOIDED')
     OR v_order.wompi_reconciliation_required=true OR v_order.coupon_reconciliation_required=true THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_RECONCILIATION_REQUIRED');
  END IF;

  SELECT a.* INTO v_attempt FROM public.storefront_wompi_payment_attempts a
   WHERE a.order_reference=v_lock.reference
   ORDER BY a.attempt_number DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND OR v_attempt.transaction_id IS DISTINCT FROM v_order.transaction_id
     OR v_attempt.status IS DISTINCT FROM upper(v_order.payment_status)
     OR v_attempt.status NOT IN ('ERROR','DECLINED','VOIDED')
     OR v_attempt.environment<>'prod' OR v_attempt.currency<>'COP'
     OR v_attempt.customer_phone_hash<>v_phone_hash
     OR v_attempt.amount_in_cents<>round(v_order.total::numeric*100)::bigint
     OR v_attempt.terminal_at IS NULL OR v_attempt.terminal_at+interval '15 minutes'>now() THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ATTEMPT_HISTORY_REQUIRED');
  END IF;

  SELECT l.reference INTO v_other_reference
    FROM public.storefront_wompi_checkout_locks l
   WHERE l.customer_phone_hash=v_phone_hash AND l.reference<>v_lock.reference
     AND l.status IN ('active','pending','terminal_grace')
   LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ACTIVE_OTHER_CART','existing_reference',v_other_reference);
  END IF;

  IF v_reference<>v_lock.reference THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_REUSE_EXISTING_ORDER',
      'existing_reference',v_lock.reference,'message','Se reutilizará el pedido anterior; no se creará otro pedido para este carrito.');
  END IF;

  UPDATE public.storefront_wompi_checkout_locks l
     SET status='active',expires_at=v_expires_at,checkout_claimed_at=NULL,
         transaction_id=NULL,terminal_at=NULL,updated_at=now()
   WHERE l.reference=v_lock.reference;
  RETURN jsonb_build_object('success',true,'reference',v_lock.reference,'expires_at',v_expires_at,
    'retry_after_terminal',true,'attempt_number',v_attempt.attempt_number+1);
END;
$function$;
CREATE OR REPLACE FUNCTION public.set_storefront_wompi_checkout_state(p_reference text, p_state text, p_transaction_id text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_reference text:=btrim(coalesce(p_reference,''));
  v_state text:=lower(btrim(coalesce(p_state,'')));
  v_transaction_id text:=nullif(btrim(coalesce(p_transaction_id,'')),'');
  v_other_reference text;
  v_phone text;
  v_phone_hash text;
  v_new_expires_at timestamptz;
  v_found boolean;
  v_row public.storefront_wompi_checkout_locks%ROWTYPE;
BEGIN
  IF v_state NOT IN ('pending','terminal_grace','completed','released') OR v_reference !~ '^[A-Za-z0-9_-]{1,120}$'
     OR (v_transaction_id IS NOT NULL AND v_transaction_id !~ '^[A-Za-z0-9_-]{1,120}$')
     OR (v_state IN ('pending','terminal_grace','completed') AND v_transaction_id IS NULL) THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_LOCK_STATE_INVALID');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-reference:'||v_reference));
  SELECT l.customer_phone_hash INTO v_phone_hash
    FROM public.storefront_wompi_checkout_locks AS l
   WHERE l.reference=v_reference;
  v_found:=FOUND;
  IF v_found THEN
    PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-phone:'||v_phone_hash));
  END IF;
  SELECT l.* INTO v_row FROM public.storefront_wompi_checkout_locks AS l
   WHERE l.reference=v_reference FOR UPDATE;
  v_found:=FOUND;
  IF NOT v_found AND v_state IN ('pending','terminal_grace') THEN
    SELECT public._storefront_coupon_normalized_phone(o.phone) INTO v_phone
      FROM public.orders AS o
     WHERE o.reference=v_reference AND lower(o.payment_method)='wompi'
     LIMIT 1;
    IF v_phone ~ '^[0-9]{10}$' THEN
      v_phone_hash:=encode(extensions.digest(v_phone,'sha256'),'hex');
      PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-phone:'||v_phone_hash));
      v_new_expires_at:=CASE WHEN v_state='pending' THEN 'infinity'::timestamptz ELSE now()+interval '15 minutes' END;
      BEGIN
        INSERT INTO public.storefront_wompi_checkout_locks(
          reference,customer_phone_hash,cart_hash,status,expires_at,transaction_id,terminal_at
        ) VALUES(
          v_reference,v_phone_hash,repeat('0',64),v_state,v_new_expires_at,v_transaction_id,
          CASE WHEN v_state='terminal_grace' THEN now() ELSE NULL END
        );
        RETURN jsonb_build_object('success',true,'found',true,'state',v_state,'legacy_lock_created',true);
      EXCEPTION WHEN unique_violation THEN
        INSERT INTO public.storefront_wompi_checkout_locks(
          reference,customer_phone_hash,cart_hash,status,expires_at,transaction_id,terminal_at,reconciliation_required
        ) VALUES(
          v_reference,v_phone_hash,repeat('0',64),'released',now(),v_transaction_id,
          CASE WHEN v_state='terminal_grace' THEN now() ELSE NULL END,v_state='pending'
        ) ON CONFLICT (reference) DO NOTHING;
        SELECT l.* INTO v_row FROM public.storefront_wompi_checkout_locks AS l
         WHERE l.reference=v_reference;
        v_found:=FOUND;
        IF v_found THEN
          SELECT l.reference INTO v_other_reference
            FROM public.storefront_wompi_checkout_locks AS l
           WHERE l.customer_phone_hash=v_phone_hash AND l.reference<>v_reference
             AND l.status IN ('active','pending','terminal_grace')
           LIMIT 1;
          RETURN jsonb_build_object('success',true,'found',true,'state',v_row.status,
            'late_approval_conflict',v_state='pending' AND v_other_reference IS NOT NULL,
            'terminal_lock_conflict',v_state='terminal_grace' AND v_other_reference IS NOT NULL,
            'other_reference',v_other_reference);
        END IF;
      END;
    END IF;
  END IF;
  IF NOT v_found THEN RETURN jsonb_build_object('success',true,'found',false,'state',v_state); END IF;
  IF v_row.transaction_id IS NOT NULL AND v_transaction_id IS NOT NULL
     AND v_row.transaction_id<>v_transaction_id THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_TRANSACTION_LOCK_CONFLICT');
  END IF;
  IF v_row.transaction_id IS NOT NULL AND v_transaction_id IS NULL AND v_state='released' THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_TRANSACTION_LOCK_CONFLICT');
  END IF;
  IF v_state='terminal_grace' AND v_row.status<>'completed' AND v_row.terminal_at IS NOT NULL
     AND v_row.terminal_at+interval '15 minutes'<=now() THEN
    UPDATE public.storefront_wompi_checkout_locks AS l
       SET status='released',expires_at=now(),transaction_id=coalesce(v_transaction_id,l.transaction_id),updated_at=now()
     WHERE l.reference=v_reference;
    RETURN jsonb_build_object('success',true,'found',true,'state','released','grace_expired',true);
  END IF;
  IF v_state='pending' AND v_row.status IN ('released','expired') THEN
    SELECT l.reference INTO v_other_reference
      FROM public.storefront_wompi_checkout_locks AS l
     WHERE l.customer_phone_hash=v_row.customer_phone_hash
       AND l.reference<>v_reference AND l.status IN ('active','pending','terminal_grace')
     LIMIT 1 FOR UPDATE;
    IF FOUND THEN
      UPDATE public.storefront_wompi_checkout_locks AS l
         SET transaction_id=coalesce(v_transaction_id,l.transaction_id),
             reconciliation_required=true,updated_at=now()
       WHERE l.reference=v_reference;
      RETURN jsonb_build_object(
        'success',true,'found',true,'state',v_row.status,'late_approval_conflict',true,
        'other_reference',v_other_reference
      );
    END IF;
  END IF;
  IF v_state='terminal_grace' AND v_row.status IN ('released','expired') THEN
    SELECT l.reference INTO v_other_reference
      FROM public.storefront_wompi_checkout_locks AS l
     WHERE l.customer_phone_hash=v_row.customer_phone_hash
       AND l.reference<>v_reference AND l.status IN ('active','pending','terminal_grace')
     LIMIT 1 FOR UPDATE;
    IF FOUND THEN
      UPDATE public.storefront_wompi_checkout_locks AS l
         SET transaction_id=coalesce(v_transaction_id,l.transaction_id),
             terminal_at=coalesce(l.terminal_at,now()),updated_at=now()
       WHERE l.reference=v_reference;
      RETURN jsonb_build_object(
        'success',true,'found',true,'state',v_row.status,'terminal_lock_conflict',true,
        'other_reference',v_other_reference
      );
    END IF;
  END IF;
  IF v_row.reconciliation_required=true AND v_state IN ('completed','released','terminal_grace') THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_RECONCILIATION_REQUIRED',
      'state',v_row.status,'reconciliation_required',true);
  END IF;
  IF v_row.status='completed' AND v_state<>'completed' THEN
    RETURN jsonb_build_object('success',true,'found',true,'idempotent',true,'state','completed');
  END IF;
  UPDATE public.storefront_wompi_checkout_locks AS l
     SET status=v_state,
         transaction_id=coalesce(v_transaction_id,l.transaction_id),
         terminal_at=CASE WHEN v_state='terminal_grace' THEN coalesce(l.terminal_at,now()) ELSE l.terminal_at END,
         expires_at=CASE
           WHEN v_state='pending' THEN 'infinity'::timestamptz
           WHEN v_state='terminal_grace' THEN coalesce(l.terminal_at,now())+interval '15 minutes'
           ELSE now()
         END,
         updated_at=now()
   WHERE l.reference=v_reference;
  RETURN jsonb_build_object('success',true,'found',true,'state',v_state);
END;
$function$;
