-- Sandbox-only correction: compare an inventory replay against the exact
-- decorated motive stored by the original variant movement. No policy changes.
DO $preflight$
BEGIN
  IF to_regclass('public.products') IS NULL
     OR to_regclass('public.inventory_movements') IS NULL
     OR to_regprocedure('public._sirevya_variant_availability(uuid,text,text)') IS NULL
     OR to_regprocedure('public.admin_adjust_inventory_movement_secure(uuid,text,integer,text,text,text,uuid)') IS NULL THEN
    RAISE EXCEPTION 'SANDBOX_INVENTORY_VARIANT_REPLAY_PREFLIGHT_REQUIRED_OBJECT_MISSING';
  END IF;
END;
$preflight$;

CREATE OR REPLACE FUNCTION public.admin_adjust_inventory_movement_secure(
  p_product_id uuid,
  p_type text,
  p_quantity integer,
  p_motive text DEFAULT '',
  p_color text DEFAULT '',
  p_size text DEFAULT '',
  p_request_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_type text := lower(btrim(coalesce(p_type,'')));
  v_color text := btrim(coalesce(p_color,''));
  v_size text := btrim(coalesce(p_size,''));
  v_motive text := btrim(coalesce(p_motive,''));
  v_request_id uuid := coalesce(p_request_id,gen_random_uuid());
  v_product public.products%ROWTYPE;
  v_prior public.inventory_movements%ROWTYPE;
  v_variants jsonb;
  v_new_variants jsonb;
  v_variant_count bigint;
  v_current integer;
  v_available integer;
  v_reserved integer;
  v_next integer;
  v_total bigint;
  v_stock_after integer;
  v_variant_label text := '';
  v_logged_motive text;
  v_movement_id uuid;
BEGIN
  IF v_user_id IS NULL OR public.is_store_admin() IS DISTINCT FROM true THEN
    RETURN jsonb_build_object('success',false,'code','ADMIN_REQUIRED','message','Se requiere una sesión de administrador.');
  END IF;
  IF p_product_id IS NULL OR v_type NOT IN ('entrada','salida','ajuste')
     OR p_quantity IS NULL OR p_quantity<1 OR p_quantity>100000
     OR octet_length(v_motive)>300 OR v_motive ~ '[[:cntrl:]]' THEN
    RETURN jsonb_build_object('success',false,'code','INVENTORY_MOVEMENT_INPUT_INVALID','message','Tipo, cantidad o motivo del movimiento no son válidos.');
  END IF;

  -- Match the persisted motive before checking the idempotency key. Variant
  -- movements store this suffix, while the caller resends the raw motive.
  v_variant_label:=concat_ws(' / ',nullif(v_color,''),nullif(v_size,''));
  v_logged_motive:=CASE WHEN v_variant_label='' THEN v_motive ELSE concat_ws(' — ',nullif(v_motive,''),'Variante: '||v_variant_label) END;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_user_id::text||':movement:'||v_request_id::text,0));
  SELECT * INTO v_prior FROM public.inventory_movements
   WHERE user_id=v_user_id AND operation_key=v_request_id;
  IF FOUND THEN
    IF v_prior.product_id=p_product_id AND v_prior.type=v_type AND v_prior.quantity=p_quantity
       AND v_prior.color=v_color AND v_prior.size=v_size AND v_prior.motive=v_logged_motive THEN
      RETURN jsonb_build_object('success',true,'idempotent_replay',true,'movement_id',v_prior.id,'stock_after',v_prior.stock_after,'message','El movimiento ya se registró; no se volvió a modificar el stock.');
    END IF;
    RETURN jsonb_build_object('success',false,'code','INVENTORY_REQUEST_ID_REUSED','message','El identificador de solicitud ya fue usado para otro movimiento.');
  END IF;
  SELECT * INTO v_product FROM public.products
   WHERE id=p_product_id AND user_id=v_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success',false,'code','PRODUCT_NOT_OWNED','message','El producto no existe o no pertenece a esta tienda.');
  END IF;
  IF v_product.quantity<0 THEN
    RETURN jsonb_build_object('success',false,'code','PRODUCT_STOCK_INVALID','message','El stock guardado es negativo. Corrige el inventario antes de registrar movimientos.');
  END IF;
  v_variants:=coalesce(v_product.variants,'[]'::jsonb);
  IF jsonb_typeof(v_variants)='array' AND jsonb_array_length(v_variants)>0 THEN
    IF v_color='' AND v_size='' THEN
      RETURN jsonb_build_object('success',false,'code','VARIANT_REQUIRED','message','Selecciona una variante antes de modificar el inventario.');
    END IF;
    SELECT a.variant_count,a.variant_stock,a.available_stock,a.reserved_stock
      INTO v_variant_count,v_current,v_available,v_reserved
      FROM public._sirevya_variant_availability(p_product_id,v_color,v_size) a;
    IF v_variant_count=0 THEN
      RETURN jsonb_build_object('success',false,'code','VARIANT_NOT_FOUND','message','La combinación de color/talla no existe.');
    ELSIF v_variant_count>1 THEN
      RETURN jsonb_build_object('success',false,'code','VARIANT_AMBIGUOUS','message','Hay variantes duplicadas con el mismo color/talla; corrige el catálogo antes de cambiar el stock.');
    END IF;
  ELSE
    IF v_color<>'' OR v_size<>'' THEN
      RETURN jsonb_build_object('success',false,'code','VARIANT_NOT_SUPPORTED','message','El producto ya no tiene variantes. Actualiza el catálogo antes de registrar el movimiento.');
    END IF;
    v_current:=v_product.quantity;
    v_reserved:=public._sirevya_reserved_quantity(p_product_id,'','',true);
    v_available:=greatest(0,v_current-v_reserved);
  END IF;
  IF v_type='entrada' THEN
    IF v_current>2147483647-p_quantity THEN
      RETURN jsonb_build_object('success',false,'code','STOCK_OVERFLOW','message','La cantidad resultante excedería el límite permitido.');
    END IF;
    v_next:=v_current+p_quantity;
  ELSIF v_type='salida' THEN
    IF v_available<p_quantity THEN
      RETURN jsonb_build_object('success',false,'code','INSUFFICIENT_UNRESERVED_STOCK','message','La salida excede el stock disponible después de reservas vigentes.');
    END IF;
    v_next:=v_current-p_quantity;
  ELSE
    IF p_quantity<v_reserved THEN
      RETURN jsonb_build_object('success',false,'code','ADJUSTMENT_BELOW_RESERVED_STOCK','message','El nuevo stock no puede quedar por debajo de las unidades reservadas.');
    END IF;
    v_next:=p_quantity;
  END IF;
  IF jsonb_typeof(v_variants)='array' AND jsonb_array_length(v_variants)>0 THEN
    SELECT coalesce(jsonb_agg(
      CASE WHEN public._sirevya_variant_color_key(x.value->>'color')=public._sirevya_variant_color_key(v_color)
             AND public._sirevya_variant_size_key(x.value->>'size')=public._sirevya_variant_size_key(v_size)
           THEN jsonb_set(x.value,'{stock}',to_jsonb(v_next),true) ELSE x.value END
      ORDER BY x.ordinality),'[]'::jsonb),
      coalesce(sum(CASE WHEN public._sirevya_variant_color_key(x.value->>'color')=public._sirevya_variant_color_key(v_color)
                         AND public._sirevya_variant_size_key(x.value->>'size')=public._sirevya_variant_size_key(v_size)
                        THEN v_next ELSE greatest(0,coalesce((x.value->>'stock')::integer,0)) END),0)::bigint
      INTO v_new_variants,v_total
      FROM jsonb_array_elements(v_variants) WITH ORDINALITY x(value,ordinality);
    IF v_total>2147483647 THEN
      RETURN jsonb_build_object('success',false,'code','STOCK_OVERFLOW','message','El stock total de variantes excedería el límite permitido.');
    END IF;
    v_stock_after:=v_total::integer;
    UPDATE public.products SET variants=v_new_variants,quantity=v_stock_after WHERE id=p_product_id;
  ELSE
    v_stock_after:=v_next;
    UPDATE public.products SET quantity=v_stock_after WHERE id=p_product_id;
  END IF;
  INSERT INTO public.inventory_movements(
    user_id,product_id,product_code,product_name,type,quantity,stock_after,motive,color,size,operation_key
  ) VALUES (
    v_user_id,p_product_id,v_product.code,v_product.name,v_type,p_quantity,v_stock_after,v_logged_motive,v_color,v_size,v_request_id
  ) RETURNING id INTO v_movement_id;
  RETURN jsonb_build_object('success',true,'movement_id',v_movement_id,'stock_after',v_stock_after,'message','Movimiento registrado y stock actualizado en una sola transacción.');
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('success',false,'code','INVENTORY_MOVEMENT_FAILED','message',SQLERRM);
END;
$$;

-- Preserve the existing administrative-only execution boundary.
REVOKE ALL ON FUNCTION public.admin_adjust_inventory_movement_secure(uuid,text,integer,text,text,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.admin_adjust_inventory_movement_secure(uuid,text,integer,text,text,text,uuid) TO authenticated;
NOTIFY pgrst, 'reload schema';
