-- Sandbox-only COD order status transitions. The implementation is scoped to the
-- selected COD order/reference and never invokes global reservation cleanup/finalization.
DO $preflight$
BEGIN
  IF to_regclass('public.web_orders') IS NULL
     OR to_regclass('public.inventory_reservations') IS NULL
     OR to_regclass('public.inventory_movements') IS NULL
     OR to_regclass('public.products') IS NULL
     OR to_regprocedure('auth.uid()') IS NULL
     OR to_regprocedure('public.is_store_admin()') IS NULL THEN
    RAISE EXCEPTION 'SANDBOX_COD_STATUS_PREFLIGHT_REQUIRED_RELATION_OR_GUARD_MISSING';
  END IF;
END;
$preflight$;

CREATE OR REPLACE FUNCTION public._sirevya_cod_inventory_operation_key(p_reference text,p_reservation_id uuid)
RETURNS uuid
LANGUAGE sql IMMUTABLE PARALLEL SAFE
SET search_path = pg_catalog
AS $$
  SELECT (substr(md5('sirevya:cod-finalize:'||p_reference||':'||p_reservation_id::text),1,8)||'-'||
          substr(md5('sirevya:cod-finalize:'||p_reference||':'||p_reservation_id::text),9,4)||'-'||
          substr(md5('sirevya:cod-finalize:'||p_reference||':'||p_reservation_id::text),13,4)||'-'||
          substr(md5('sirevya:cod-finalize:'||p_reference||':'||p_reservation_id::text),17,4)||'-'||
          substr(md5('sirevya:cod-finalize:'||p_reference||':'||p_reservation_id::text),21,12))::uuid
$$;

CREATE OR REPLACE FUNCTION public._sirevya_finalize_cod_inventory_reference(p_reference text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  r record;
  v_total integer := 0;
  v_converted integer := 0;
  v_eligible integer := 0;
  v_product public.products%ROWTYPE;
  v_variants jsonb;
  v_new_variants jsonb;
  v_match_count integer;
  v_current_stock integer;
  v_required_stock integer;
  v_next_stock integer;
  v_total_stock bigint;
  v_product_reserved integer;
  v_variant_reserved integer;
  v_variant_key text;
  v_movement_id uuid;
  v_operation_key uuid;
BEGIN
  IF nullif(btrim(coalesce(p_reference,'')),'') IS NULL OR length(p_reference)>200 THEN
    RETURN jsonb_build_object('success',false,'code','COD_INVENTORY_REFERENCE_INVALID','message','La referencia de inventario del pedido no es válida.');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('sirevya-ref:'||p_reference,0));
  PERFORM 1 FROM public.inventory_reservations
   WHERE reference=p_reference
   ORDER BY product_id,color,size,id
   FOR UPDATE;
  GET DIAGNOSTICS v_total=ROW_COUNT;
  IF v_total=0 THEN
    RETURN jsonb_build_object('success',false,'code','COD_RESERVATION_NOT_FOUND','message','No se encontró la reserva del pedido; no se cambió su estado.');
  END IF;
  SELECT (count(*) FILTER (WHERE upper(coalesce(status,''))='CONVERTED'))::integer,
         (count(*) FILTER (WHERE ((upper(coalesce(status,'')) IN ('ACTIVE','PENDING') AND expires_at>now())
                                  OR upper(coalesce(status,''))='WHATSAPP_CONFIRMED')))::integer
    INTO v_converted,v_eligible
    FROM public.inventory_reservations WHERE reference=p_reference;
  IF v_converted=v_total THEN
    IF EXISTS (
      SELECT 1 FROM public.inventory_reservations ir
      JOIN public.products p ON p.id=ir.product_id
      WHERE ir.reference=p_reference
        AND NOT EXISTS (
          SELECT 1 FROM public.inventory_movements im
           WHERE im.user_id=p.user_id
             AND im.operation_key=public._sirevya_cod_inventory_operation_key(p_reference,ir.id)
             AND im.product_id=ir.product_id AND im.type='salida' AND im.quantity=ir.quantity
        )
    ) THEN
      RETURN jsonb_build_object('success',false,'code','COD_RESERVATION_LEDGER_MISSING','message','La reserva figura convertida, pero falta su movimiento de inventario correspondiente. No se cambió el pedido.');
    END IF;
    RETURN jsonb_build_object('success',true,'already_finalized',true,'items_finalized',0,'reference',p_reference);
  END IF;
  IF v_eligible<>v_total THEN
    RETURN jsonb_build_object('success',false,'code','COD_RESERVATION_NOT_ACTIVE','message','La reserva no está completa y vigente. Actualiza el pedido antes de confirmarlo.');
  END IF;

  FOR r IN
    SELECT * FROM public.inventory_reservations
     WHERE reference=p_reference
     ORDER BY product_id,color,size,id
  LOOP
    -- Legacy PENDING/WHATSAPP_CONFIRMED rows were already accounted for by
    -- their original path. Preserve the deployed finalizer contract: convert
    -- their marker without discounting a second time or fabricating a ledger.
    IF upper(coalesce(r.status,'')) IN ('PENDING','WHATSAPP_CONFIRMED') THEN
      UPDATE public.inventory_reservations SET status='CONVERTED'
       WHERE id=r.id AND reference=p_reference;
      IF NOT FOUND THEN RAISE EXCEPTION 'COD_LEGACY_RESERVATION_CONVERSION_CONFLICT'; END IF;
      CONTINUE;
    END IF;
    SELECT * INTO v_product FROM public.products WHERE id=r.product_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'COD_RESERVATION_PRODUCT_MISSING';
    END IF;
    v_variants:=coalesce(v_product.variants,'[]'::jsonb);
    IF jsonb_typeof(v_variants)='array' AND jsonb_array_length(v_variants)>0 THEN
      SELECT count(*)::integer,
             coalesce(max(greatest(0,coalesce((x.value->>'stock')::integer,0))),0)::integer
        INTO v_match_count,v_current_stock
        FROM jsonb_array_elements(v_variants) AS x(value)
       WHERE public._sirevya_variant_color_key(x.value->>'color')=public._sirevya_variant_color_key(r.color)
         AND public._sirevya_variant_size_key(x.value->>'size')=public._sirevya_variant_size_key(r.size);
      IF v_match_count=0 THEN RAISE EXCEPTION 'COD_RESERVATION_VARIANT_MISSING'; END IF;
      IF v_match_count>1 THEN RAISE EXCEPTION 'COD_RESERVATION_VARIANT_AMBIGUOUS'; END IF;
      SELECT coalesce(sum(ir.quantity),0)::integer INTO v_variant_reserved
        FROM public.inventory_reservations ir
       WHERE ir.product_id=r.product_id AND ir.id<>r.id
         AND ((ir.expires_at>now() AND (lower(coalesce(ir.status,''))='active'
               OR upper(coalesce(ir.status,'')) IN ('PENDING','WHATSAPP_RESERVED')))
              OR upper(coalesce(ir.status,''))='WHATSAPP_CONFIRMED')
         AND ((public._sirevya_variant_color_key(ir.color)=public._sirevya_variant_color_key(r.color)
               AND public._sirevya_variant_size_key(ir.size)=public._sirevya_variant_size_key(r.size))
              OR (public._sirevya_variant_color_key(ir.color)='' AND public._sirevya_variant_size_key(ir.size)=''));
      v_required_stock:=v_variant_reserved+r.quantity;
      IF v_current_stock<v_required_stock THEN RAISE EXCEPTION 'COD_RESERVATION_VARIANT_STOCK_INSUFFICIENT'; END IF;
      IF v_current_stock<r.quantity THEN RAISE EXCEPTION 'COD_RESERVATION_VARIANT_STOCK_INSUFFICIENT'; END IF;
      v_next_stock:=v_current_stock-r.quantity;
      SELECT coalesce(jsonb_agg(
        CASE WHEN public._sirevya_variant_color_key(x.value->>'color')=public._sirevya_variant_color_key(r.color)
                   AND public._sirevya_variant_size_key(x.value->>'size')=public._sirevya_variant_size_key(r.size)
             THEN jsonb_set(x.value,'{stock}',to_jsonb(v_next_stock),true) ELSE x.value END
        ORDER BY x.ordinality),'[]'::jsonb),
        coalesce(sum(CASE WHEN public._sirevya_variant_color_key(x.value->>'color')=public._sirevya_variant_color_key(r.color)
                               AND public._sirevya_variant_size_key(x.value->>'size')=public._sirevya_variant_size_key(r.size)
                          THEN v_next_stock ELSE greatest(0,coalesce((x.value->>'stock')::integer,0)) END),0)::bigint
        INTO v_new_variants,v_total_stock
        FROM jsonb_array_elements(v_variants) WITH ORDINALITY x(value,ordinality);
      IF v_total_stock>2147483647 THEN RAISE EXCEPTION 'COD_RESERVATION_STOCK_OVERFLOW'; END IF;
      UPDATE public.products SET variants=v_new_variants,quantity=v_total_stock::integer WHERE id=r.product_id;
      v_variant_key:=lower(public._sirevya_variant_color_key(r.color)||'|'||public._sirevya_variant_size_key(r.size));
    ELSE
      IF public._sirevya_variant_color_key(r.color)<>'' OR public._sirevya_variant_size_key(r.size)<>'' THEN
        RAISE EXCEPTION 'COD_RESERVATION_VARIANT_NOT_SUPPORTED';
      END IF;
      SELECT coalesce(sum(ir.quantity),0)::integer INTO v_product_reserved
        FROM public.inventory_reservations ir
       WHERE ir.product_id=r.product_id AND ir.id<>r.id
         AND ((ir.expires_at>now() AND (lower(coalesce(ir.status,''))='active'
               OR upper(coalesce(ir.status,'')) IN ('PENDING','WHATSAPP_RESERVED')))
              OR upper(coalesce(ir.status,''))='WHATSAPP_CONFIRMED');
      v_required_stock:=v_product_reserved+r.quantity;
      IF v_product.quantity<v_required_stock OR v_product.quantity<r.quantity THEN
        RAISE EXCEPTION 'COD_RESERVATION_STOCK_INSUFFICIENT';
      END IF;
      v_next_stock:=v_product.quantity-r.quantity;
      UPDATE public.products SET quantity=v_next_stock WHERE id=r.product_id;
      v_variant_key:='';
    END IF;

    v_operation_key:=public._sirevya_cod_inventory_operation_key(p_reference,r.id);
    IF EXISTS (SELECT 1 FROM public.inventory_movements WHERE user_id=v_product.user_id AND operation_key=v_operation_key) THEN
      RAISE EXCEPTION 'COD_RESERVATION_LEDGER_CONFLICT';
    END IF;
    INSERT INTO public.inventory_movements(
      user_id,product_id,product_code,product_name,type,quantity,stock_after,motive,color,size,operation_key
    ) VALUES (
      v_product.user_id,r.product_id,v_product.code,v_product.name,'salida',r.quantity,
      CASE WHEN jsonb_typeof(v_variants)='array' AND jsonb_array_length(v_variants)>0 THEN v_total_stock::integer ELSE v_next_stock END,
      'Pedido contraentrega confirmado '||left(p_reference,120),r.color,r.size,v_operation_key
    ) RETURNING id INTO v_movement_id;
    UPDATE public.inventory_reservations SET status='CONVERTED'
     WHERE id=r.id AND reference=p_reference
       AND upper(coalesce(status,''))<>'CONVERTED';
    IF NOT FOUND THEN RAISE EXCEPTION 'COD_RESERVATION_CONVERSION_CONFLICT'; END IF;
  END LOOP;
  RETURN jsonb_build_object('success',true,'already_finalized',false,'items_finalized',v_total,'reference',p_reference);
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('success',false,'code','COD_INVENTORY_FINALIZATION_FAILED','message',SQLERRM);
END;
$$;

CREATE OR REPLACE FUNCTION public._sirevya_release_cod_inventory_reference(p_reference text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_total integer := 0;
  v_converted integer := 0;
  v_unsupported integer := 0;
  v_released integer := 0;
  v_expired integer := 0;
  v_changed integer := 0;
BEGIN
  IF nullif(btrim(coalesce(p_reference,'')),'') IS NULL OR length(p_reference)>200 THEN
    RETURN jsonb_build_object('success',false,'code','COD_INVENTORY_REFERENCE_INVALID','message','La referencia de inventario del pedido no es válida.');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('sirevya-ref:'||p_reference,0));
  PERFORM 1 FROM public.inventory_reservations
   WHERE reference=p_reference ORDER BY product_id,color,size,id FOR UPDATE;
  GET DIAGNOSTICS v_total=ROW_COUNT;
  IF v_total=0 THEN
    RETURN jsonb_build_object('success',false,'code','COD_RESERVATION_NOT_FOUND','message','No se encontró la reserva del pedido; no se cambió su estado.');
  END IF;
  SELECT (count(*) FILTER (WHERE upper(coalesce(status,''))='CONVERTED'))::integer,
         (count(*) FILTER (WHERE upper(coalesce(status,'')) NOT IN ('ACTIVE','RELEASED','EXPIRED')))::integer
    INTO v_converted,v_unsupported
    FROM public.inventory_reservations WHERE reference=p_reference;
  IF v_converted>0 THEN
    RETURN jsonb_build_object('success',false,'code','COD_RESERVATION_ALREADY_CONVERTED','message','El inventario ya fue descontado; no se liberó ni se modificó el pedido.');
  END IF;
  IF v_unsupported>0 THEN
    RETURN jsonb_build_object('success',false,'code','COD_RESERVATION_STATE_UNSUPPORTED','message','La reserva tiene un estado que requiere revisión manual; no se modificó.');
  END IF;
  UPDATE public.inventory_reservations
     SET status=CASE WHEN expires_at<=now() THEN 'EXPIRED' ELSE 'RELEASED' END
   WHERE reference=p_reference AND lower(coalesce(status,''))='active';
  GET DIAGNOSTICS v_changed=ROW_COUNT;
  SELECT (count(*) FILTER (WHERE upper(coalesce(status,''))='RELEASED'))::integer,
         (count(*) FILTER (WHERE upper(coalesce(status,''))='EXPIRED'))::integer
    INTO v_released,v_expired
    FROM public.inventory_reservations WHERE reference=p_reference;
  RETURN jsonb_build_object('success',true,'already_released',v_changed=0,'items_released',v_released,
    'items_expired',v_expired,'inventory_state',CASE WHEN v_released>0 THEN 'released' ELSE 'expired' END,'reference',p_reference);
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('success',false,'code','COD_INVENTORY_RELEASE_FAILED','message',SQLERRM);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_update_web_order_status_secure(
  p_order_id uuid,
  p_status text
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_order public.web_orders%ROWTYPE;
  v_current text;
  v_next text := lower(btrim(coalesce(p_status,'')));
  v_payment_key text;
  v_inventory_state text;
  v_result jsonb;
BEGIN
  IF v_user_id IS NULL OR public.is_store_admin() IS DISTINCT FROM true THEN
    RETURN jsonb_build_object('success',false,'code','ORDER_STATUS_UNAUTHORIZED','message','No tienes autorización para actualizar pedidos.');
  END IF;
  IF p_order_id IS NULL OR v_next='' THEN
    RETURN jsonb_build_object('success',false,'code','ORDER_STATUS_INPUT_INVALID','message','El pedido y el nuevo estado son obligatorios.');
  END IF;
  IF v_next NOT IN ('pendiente','confirmado','enviado','entregado','rechazado','devuelto') THEN
    RETURN jsonb_build_object('success',false,'code','ORDER_STATUS_INVALID','message','El estado solicitado no es válido.');
  END IF;
  SELECT * INTO v_order FROM public.web_orders WHERE id=p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success',false,'code','ORDER_NOT_FOUND','message','No se encontró el pedido. Actualiza la lista e inténtalo de nuevo.');
  END IF;
  v_payment_key:=regexp_replace(lower(btrim(coalesce(v_order.payment_method,''))),'[^a-z0-9]','','g');
  IF v_payment_key NOT LIKE '%contra%' AND v_payment_key NOT IN ('cod','cashondelivery','pagoalrecibir') THEN
    RETURN jsonb_build_object('success',false,'code','ORDER_METHOD_UNSUPPORTED','message','Esta operación administrativa solo cambia pedidos contraentrega.');
  END IF;
  v_current:=lower(btrim(coalesce(v_order.status,'')));
  v_inventory_state:=lower(btrim(coalesce(v_order.inventory_state,'legacy')));
  IF v_current NOT IN ('pendiente','confirmado','enviado','entregado','rechazado','devuelto') THEN
    RETURN jsonb_build_object('success',false,'code','ORDER_STATUS_STATE_INVALID','message','El estado guardado del pedido no es compatible. No se hizo ningún cambio.');
  END IF;
  IF v_current=v_next THEN
    RETURN jsonb_build_object('success',true,'unchanged',true,'status',v_current,'inventory_state',v_inventory_state,'message','El pedido ya tenía ese estado.');
  END IF;
  IF NOT (
       (v_current='pendiente' AND v_next IN ('confirmado','rechazado'))
    OR (v_current='confirmado' AND v_next IN ('enviado','rechazado','devuelto'))
    OR (v_current='enviado' AND v_next IN ('entregado','devuelto'))
    OR (v_current='entregado' AND v_next='devuelto')
  ) THEN
    RETURN jsonb_build_object('success',false,'code','ORDER_STATUS_TRANSITION_INVALID','message','No se permite esa transición de estado. Actualiza la lista y verifica el pedido.');
  END IF;

  IF v_next='confirmado' AND v_inventory_state='reserved' THEN
    IF nullif(btrim(coalesce(v_order.inventory_reference,'')),'') IS NULL THEN
      RETURN jsonb_build_object('success',false,'code','ORDER_INVENTORY_REFERENCE_MISSING','message','El pedido indica una reserva, pero falta su referencia. No se confirmó ni se modificó el inventario.');
    END IF;
    v_result:=public._sirevya_finalize_cod_inventory_reference(v_order.inventory_reference);
    IF coalesce((v_result->>'success')::boolean,false) IS DISTINCT FROM true THEN
      RETURN jsonb_build_object('success',false,'code',coalesce(v_result->>'code','COD_INVENTORY_FINALIZATION_FAILED'),'message',coalesce(v_result->>'message','No se confirmó el pedido porque no se pudo finalizar su reserva.'));
    END IF;
    v_inventory_state:='converted';
  ELSIF v_next='confirmado' AND v_inventory_state='converted' THEN
    IF nullif(btrim(coalesce(v_order.inventory_reference,'')),'') IS NULL THEN
      RETURN jsonb_build_object('success',false,'code','ORDER_INVENTORY_REFERENCE_MISSING','message','El pedido figura con inventario convertido, pero falta la referencia. No se confirmó.');
    END IF;
    v_result:=public._sirevya_finalize_cod_inventory_reference(v_order.inventory_reference);
    IF coalesce((v_result->>'success')::boolean,false) IS DISTINCT FROM true THEN
      RETURN jsonb_build_object('success',false,'code',coalesce(v_result->>'code','COD_INVENTORY_LEDGER_INVALID'),'message',coalesce(v_result->>'message','No se confirmó: no se verificó el ledger del inventario.'));
    END IF;
  ELSIF v_next='confirmado' AND v_inventory_state IN ('released','expired') THEN
    RETURN jsonb_build_object('success',false,'code','ORDER_RESERVATION_NOT_ACTIVE','message','La reserva ya fue liberada o venció. No se confirmó el pedido ni se renovó inventario.');
  ELSIF v_next='rechazado' AND v_inventory_state='reserved' THEN
    IF nullif(btrim(coalesce(v_order.inventory_reference,'')),'') IS NULL THEN
      RETURN jsonb_build_object('success',false,'code','ORDER_INVENTORY_REFERENCE_MISSING','message','El pedido indica una reserva, pero falta su referencia. No se rechazó.');
    END IF;
    v_result:=public._sirevya_release_cod_inventory_reference(v_order.inventory_reference);
    IF coalesce((v_result->>'success')::boolean,false) IS DISTINCT FROM true THEN
      RETURN jsonb_build_object('success',false,'code',coalesce(v_result->>'code','COD_INVENTORY_RELEASE_FAILED'),'message',coalesce(v_result->>'message','No se rechazó el pedido porque no se pudo liberar su reserva.'));
    END IF;
    v_inventory_state:=coalesce(v_result->>'inventory_state','released');
  ELSIF v_next='rechazado' AND v_inventory_state='converted' THEN
    RETURN jsonb_build_object('success',false,'code','ORDER_INVENTORY_ALREADY_COMMITTED','message','El inventario ya se convirtió al confirmar. No se rechazó el pedido ni se alteró el stock. Registra una devolución por el flujo físico correspondiente.');
  ELSIF v_next='devuelto' AND v_inventory_state='converted' THEN
    RETURN jsonb_build_object('success',false,'code','ORDER_RETURN_RESTOCK_REQUIRED','message','No se marcó como devuelto: registra primero la devolución física mediante un movimiento de entrada y verifica el stock.');
  ELSIF v_next='devuelto' AND v_inventory_state='reserved' THEN
    RETURN jsonb_build_object('success',false,'code','ORDER_RETURN_STATE_INVALID','message','La reserva aún está activa. Libérala o finalízala antes de registrar una devolución.');
  END IF;

  UPDATE public.web_orders
     SET status=v_next, inventory_state=v_inventory_state
   WHERE id=p_order_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_STATUS_UPDATE_CONFLICT';
  END IF;
  RETURN jsonb_build_object('success',true,'order_id',p_order_id,'previous_status',v_current,
    'status',v_next,'inventory_state',v_inventory_state,'message','Estado del pedido actualizado de forma atómica.');
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('success',false,'code','ORDER_STATUS_UPDATE_FAILED','message',SQLERRM);
END;
$$;

REVOKE ALL ON FUNCTION public._sirevya_cod_inventory_operation_key(text,uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public._sirevya_finalize_cod_inventory_reference(text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public._sirevya_release_cod_inventory_reference(text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.admin_update_web_order_status_secure(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.admin_update_web_order_status_secure(uuid,text) TO authenticated;
REVOKE INSERT,UPDATE,DELETE,TRUNCATE ON TABLE public.web_orders FROM PUBLIC,anon,authenticated;
GRANT SELECT ON TABLE public.web_orders TO authenticated;
NOTIFY pgrst, 'reload schema';
