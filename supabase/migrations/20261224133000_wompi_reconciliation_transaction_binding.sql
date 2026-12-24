-- Bind a verified Wompi transaction to its order when marking reconciliation.
-- Never overwrite a different transaction ID; keep the order blocked for manual review.
BEGIN;

CREATE OR REPLACE FUNCTION public.mark_storefront_wompi_reconciliation(
  p_reference text,
  p_transaction_id text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
DECLARE
  v_reference text:=btrim(coalesce(p_reference,''));
  v_transaction_id text:=btrim(coalesce(p_transaction_id,''));
  v_phone text;
  v_phone_hash text;
  v_existing_transaction_id text;
  v_transaction_linked boolean:=false;
  v_transaction_link_conflict boolean:=false;
  v_order_rows integer:=0;
  v_lock_rows integer:=0;
BEGIN
  IF v_reference !~ '^[A-Za-z0-9_-]{1,120}$'
     OR v_transaction_id !~ '^[A-Za-z0-9_-]{1,120}$' THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_RECONCILIATION_INPUT_INVALID');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-reference:'||v_reference));

  SELECT public._storefront_coupon_normalized_phone(o.phone)
    INTO v_phone
    FROM public.orders AS o
   WHERE o.reference=v_reference AND lower(o.payment_method)='wompi';

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ORDER_NOT_FOUND');
  END IF;

  IF v_phone ~ '^[0-9]{10}
  v_transaction_linked := v_existing_transaction_id IS NULL
    OR v_existing_transaction_id=v_transaction_id;
  v_transaction_link_conflict := v_existing_transaction_id IS NOT NULL
    AND v_existing_transaction_id<>v_transaction_id;

  -- Bind the verified transaction only when the order has no transaction yet.
  -- A conflicting ID is never allowed to overwrite an existing order link;
  -- the order is still marked for manual reconciliation to block another checkout.
  UPDATE public.orders AS o
     SET transaction_id=CASE
           WHEN o.transaction_id IS NULL OR btrim(o.transaction_id)='' THEN v_transaction_id
           ELSE o.transaction_id
         END,
         wompi_reconciliation_required=true,
         updated_at=now()
   WHERE o.reference=v_reference AND lower(o.payment_method)='wompi';
  GET DIAGNOSTICS v_order_rows = ROW_COUNT;

  UPDATE public.storefront_wompi_checkout_locks AS l
     SET reconciliation_required=true,updated_at=now()
   WHERE l.reference=v_reference;
  GET DIAGNOSTICS v_lock_rows = ROW_COUNT;

  RETURN jsonb_build_object(
    'success',v_order_rows=1,
    'reference',v_reference,
    'order_flag_updated',v_order_rows=1,
    'lock_flag_updated',v_lock_rows=1,
    'lock_missing',v_lock_rows=0,
    'transaction_linked',v_transaction_linked,
    'transaction_link_conflict',v_transaction_link_conflict
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.mark_storefront_wompi_reconciliation(text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.mark_storefront_wompi_reconciliation(text,text) TO service_role;


COMMIT;
 THEN
    v_phone_hash:=encode(extensions.digest(v_phone,'sha256'),'hex');
    PERFORM pg_advisory_xact_lock(hashtext('storefront-wompi-phone:'||v_phone_hash));
  END IF;

  -- Acquire the row lock only after the reference and customer locks, matching
  -- the established Wompi lock order and avoiding lock-order inversion.
  SELECT nullif(btrim(o.transaction_id),'')
    INTO v_existing_transaction_id
    FROM public.orders AS o
   WHERE o.reference=v_reference AND lower(o.payment_method)='wompi'
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_ORDER_NOT_FOUND');
  END IF;

  v_transaction_linked := v_existing_transaction_id IS NULL
    OR v_existing_transaction_id=v_transaction_id;
  v_transaction_link_conflict := v_existing_transaction_id IS NOT NULL
    AND v_existing_transaction_id<>v_transaction_id;

  -- Bind the verified transaction only when the order has no transaction yet.
  -- A conflicting ID is never allowed to overwrite an existing order link;
  -- the order is still marked for manual reconciliation to block another checkout.
  UPDATE public.orders AS o
     SET transaction_id=CASE
           WHEN o.transaction_id IS NULL OR btrim(o.transaction_id)='' THEN v_transaction_id
           ELSE o.transaction_id
         END,
         wompi_reconciliation_required=true,
         updated_at=now()
   WHERE o.reference=v_reference AND lower(o.payment_method)='wompi';
  GET DIAGNOSTICS v_order_rows = ROW_COUNT;

  UPDATE public.storefront_wompi_checkout_locks AS l
     SET reconciliation_required=true,updated_at=now()
   WHERE l.reference=v_reference;
  GET DIAGNOSTICS v_lock_rows = ROW_COUNT;

  RETURN jsonb_build_object(
    'success',v_order_rows=1,
    'reference',v_reference,
    'order_flag_updated',v_order_rows=1,
    'lock_flag_updated',v_lock_rows=1,
    'lock_missing',v_lock_rows=0,
    'transaction_linked',v_transaction_linked,
    'transaction_link_conflict',v_transaction_link_conflict
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.mark_storefront_wompi_reconciliation(text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.mark_storefront_wompi_reconciliation(text,text) TO service_role;


COMMIT;
