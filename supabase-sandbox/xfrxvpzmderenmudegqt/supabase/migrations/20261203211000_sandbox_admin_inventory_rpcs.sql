-- Sandbox-only administrative inventory RPCs. Every stock mutation and its
-- append-only ledger row commit in one transaction. Browser table writes remain denied.
DO $preflight$
BEGIN
  IF to_regclass('public.products') IS NULL
     OR to_regclass('public.inventory_reservations') IS NULL
     OR to_regclass('public.inventory_movements') IS NULL
     OR to_regclass('public.sales') IS NULL
     OR to_regprocedure('auth.uid()') IS NULL
     OR to_regprocedure('public.is_store_admin()') IS NULL THEN
    RAISE EXCEPTION 'SANDBOX_ADMIN_INVENTORY_PREFLIGHT_REQUIRED_RELATION_OR_GUARD_MISSING';
  END IF;
END;
$preflight$;

CREATE OR REPLACE FUNCTION public._sirevya_variant_color_key(p_value text)
RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE
SET search_path = pg_catalog
AS $$
  SELECT CASE WHEN lower(btrim(coalesce(p_value,''))) IN ('','sin color') THEN '' ELSE lower(btrim(p_value)) END
$$;

CREATE OR REPLACE FUNCTION public._sirevya_variant_size_key(p_value text)
RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE
SET search_path = pg_catalog
AS $$
  SELECT CASE WHEN lower(btrim(coalesce(p_value,''))) IN ('','unica','única') THEN '' ELSE lower(btrim(p_value)) END
$$;

CREATE OR REPLACE FUNCTION public._sirevya_reserved_quantity(
  p_product_id uuid,
  p_color text DEFAULT '',
  p_size text DEFAULT '',
  p_all boolean DEFAULT false
)
RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT coalesce(sum(ir.quantity),0)::integer
  FROM public.inventory_reservations AS ir
  WHERE ir.product_id=p_product_id
    AND ((ir.expires_at>now() AND (lower(coalesce(ir.status,''))='active'
          OR upper(coalesce(ir.status,'')) IN ('PENDING','WHATSAPP_RESERVED')))
         OR upper(coalesce(ir.status,''))='WHATSAPP_CONFIRMED')
    AND (p_all OR (
      public._sirevya_variant_color_key(ir.color)=public._sirevya_variant_color_key(p_color)
      AND public._sirevya_variant_size_key(ir.size)=public._sirevya_variant_size_key(p_size)
    ));
$$;

CREATE OR REPLACE FUNCTION public._sirevya_variant_availability(
  p_product_id uuid,
  p_color text,
  p_size text
)
RETURNS TABLE(variant_count bigint, variant_stock integer, available_stock integer, reserved_stock integer)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH product AS (
    SELECT coalesce(variants,'[]'::jsonb) AS variants
    FROM public.products WHERE id=p_product_id
  ), global_reservations AS (
    SELECT coalesce(sum(ir.quantity),0)::integer AS quantity
    FROM public.inventory_reservations ir
    WHERE ir.product_id=p_product_id
      AND ((ir.expires_at>now() AND (lower(coalesce(ir.status,''))='active'
            OR upper(coalesce(ir.status,'')) IN ('PENDING','WHATSAPP_RESERVED')))
           OR upper(coalesce(ir.status,''))='WHATSAPP_CONFIRMED')
      AND public._sirevya_variant_color_key(ir.color)=''
      AND public._sirevya_variant_size_key(ir.size)=''
  ), base AS (
    SELECT v.value,
           v.ordinality,
           public._sirevya_variant_color_key(v.value->>'color') AS color_key,
           public._sirevya_variant_size_key(v.value->>'size') AS size_key,
           greatest(0,coalesce((v.value->>'stock')::integer,0))::integer AS raw_stock,
           coalesce(specific.quantity,0)::integer AS specific_reserved,
           greatest(0,greatest(0,coalesce((v.value->>'stock')::integer,0)) - coalesce(specific.quantity,0))::integer AS stock_after_specific,
           g.quantity AS generic_reserved
    FROM product p
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(p.variants)='array' THEN p.variants ELSE '[]'::jsonb END
    ) WITH ORDINALITY AS v(value,ordinality)
    CROSS JOIN global_reservations g
    LEFT JOIN LATERAL (
      SELECT coalesce(sum(ir.quantity),0)::integer AS quantity
      FROM public.inventory_reservations ir
      WHERE ir.product_id=p_product_id
        AND ((ir.expires_at>now() AND (lower(coalesce(ir.status,''))='active'
              OR upper(coalesce(ir.status,'')) IN ('PENDING','WHATSAPP_RESERVED')))
             OR upper(coalesce(ir.status,''))='WHATSAPP_CONFIRMED')
        AND NOT (public._sirevya_variant_color_key(ir.color)=''
                 AND public._sirevya_variant_size_key(ir.size)='')
        AND public._sirevya_variant_color_key(ir.color)=public._sirevya_variant_color_key(v.value->>'color')
        AND public._sirevya_variant_size_key(ir.size)=public._sirevya_variant_size_key(v.value->>'size')
    ) specific ON true
  ), available AS (
    SELECT b.*,
      greatest(0,b.stock_after_specific - least(
        b.stock_after_specific,
        greatest(0,b.generic_reserved - coalesce(sum(b.stock_after_specific) OVER (
          ORDER BY b.ordinality ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
        ),0))
      ))::integer AS available_stock
    FROM base b
  )
  SELECT count(*)::bigint,
         coalesce(max(a.raw_stock),0)::integer,
         coalesce(max(a.available_stock),0)::integer,
         coalesce(max(a.specific_reserved + a.stock_after_specific-a.available_stock),0)::integer
  FROM available a
  WHERE a.color_key=public._sirevya_variant_color_key(p_color)
    AND a.size_key=public._sirevya_variant_size_key(p_size);
$$;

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
  PERFORM pg_advisory_xact_lock(hashtextextended(v_user_id::text||':movement:'||v_request_id::text,0));
  SELECT * INTO v_prior FROM public.inventory_movements
   WHERE user_id=v_user_id AND operation_key=v_request_id;
  IF FOUND THEN
    IF v_prior.product_id=p_product_id AND v_prior.type=v_type AND v_prior.quantity=p_quantity
       AND v_prior.color=v_color AND v_prior.size=v_size AND v_prior.motive=v_motive THEN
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
    v_variant_label:=concat_ws(' / ',nullif(v_color,''),nullif(v_size,''));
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
  v_logged_motive:=CASE WHEN v_variant_label='' THEN v_motive ELSE concat_ws(' — ',nullif(v_motive,''),'Variante: '||v_variant_label) END;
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

CREATE OR REPLACE FUNCTION public.admin_register_inventory_sale_secure(
  p_product_id uuid,
  p_quantity integer,
  p_sale_date date,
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
  v_color text := btrim(coalesce(p_color,''));
  v_size text := btrim(coalesce(p_size,''));
  v_request_id uuid := coalesce(p_request_id,gen_random_uuid());
  v_product public.products%ROWTYPE;
  v_prior public.sales%ROWTYPE;
  v_variants jsonb;
  v_new_variants jsonb;
  v_variant_count bigint;
  v_current integer;
  v_available integer;
  v_reserved integer;
  v_next integer;
  v_total bigint;
  v_stock_after integer;
  v_sale_id uuid;
  v_movement_id uuid;
  v_variant_key text := '';
BEGIN
  IF v_user_id IS NULL OR public.is_store_admin() IS DISTINCT FROM true THEN
    RETURN jsonb_build_object('success',false,'code','ADMIN_REQUIRED','message','Se requiere una sesión de administrador.');
  END IF;
  IF p_product_id IS NULL OR p_quantity IS NULL OR p_quantity<1 OR p_quantity>100
     OR p_sale_date IS NULL THEN
    RETURN jsonb_build_object('success',false,'code','SALE_INPUT_INVALID','message','Producto, cantidad y fecha de venta deben ser válidos.');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_user_id::text||':sale:'||v_request_id::text,0));
  SELECT * INTO v_prior FROM public.sales WHERE user_id=v_user_id AND operation_key=v_request_id;
  IF FOUND THEN
    IF v_prior.product_id=p_product_id AND v_prior.quantity=p_quantity AND v_prior.sale_date=p_sale_date
       AND v_prior.color=v_color AND v_prior.size=v_size THEN
      SELECT id INTO v_movement_id FROM public.inventory_movements
       WHERE user_id=v_user_id AND operation_key=v_request_id LIMIT 1;
      RETURN jsonb_build_object('success',true,'idempotent_replay',true,'sale_id',v_prior.id,'movement_id',v_movement_id,'message','La venta ya se registró; no se volvió a descontar inventario.');
    END IF;
    RETURN jsonb_build_object('success',false,'code','SALE_REQUEST_ID_REUSED','message','El identificador de solicitud ya fue usado para otra venta.');
  END IF;
  SELECT * INTO v_product FROM public.products
   WHERE id=p_product_id AND user_id=v_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success',false,'code','PRODUCT_NOT_OWNED','message','El producto no existe o no pertenece a esta tienda.');
  END IF;
  IF v_product.quantity<0 OR v_product.sale_price<0 OR v_product.cost_price<0 THEN
    RETURN jsonb_build_object('success',false,'code','PRODUCT_FINANCIAL_OR_STOCK_INVALID','message','El stock o los precios guardados no son válidos.');
  END IF;
  v_variants:=coalesce(v_product.variants,'[]'::jsonb);
  IF jsonb_typeof(v_variants)='array' AND jsonb_array_length(v_variants)>0 THEN
    IF v_color='' AND v_size='' THEN
      RETURN jsonb_build_object('success',false,'code','VARIANT_REQUIRED','message','Selecciona una variante antes de registrar la venta.');
    END IF;
    SELECT a.variant_count,a.variant_stock,a.available_stock,a.reserved_stock
      INTO v_variant_count,v_current,v_available,v_reserved
      FROM public._sirevya_variant_availability(p_product_id,v_color,v_size) a;
    IF v_variant_count=0 THEN
      RETURN jsonb_build_object('success',false,'code','VARIANT_NOT_FOUND','message','La combinación de color/talla ya no existe.');
    ELSIF v_variant_count>1 THEN
      RETURN jsonb_build_object('success',false,'code','VARIANT_AMBIGUOUS','message','Hay variantes duplicadas con el mismo color/talla; no se registró la venta.');
    END IF;
    v_variant_key:=lower(public._sirevya_variant_color_key(v_color)||'|'||public._sirevya_variant_size_key(v_size));
  ELSE
    IF v_color<>'' OR v_size<>'' THEN
      RETURN jsonb_build_object('success',false,'code','VARIANT_NOT_SUPPORTED','message','El producto ya no tiene variantes. Actualiza el catálogo.');
    END IF;
    v_current:=v_product.quantity;
    v_reserved:=public._sirevya_reserved_quantity(p_product_id,'','',true);
    v_available:=greatest(0,v_current-v_reserved);
  END IF;
  IF v_available<p_quantity THEN
    RETURN jsonb_build_object('success',false,'code','INSUFFICIENT_UNRESERVED_STOCK','message','La cantidad excede el stock disponible después de reservas vigentes.');
  END IF;
  v_next:=v_current-p_quantity;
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
      RETURN jsonb_build_object('success',false,'code','STOCK_OVERFLOW','message','El stock total excedería el límite permitido.');
    END IF;
    v_stock_after:=v_total::integer;
    UPDATE public.products SET variants=v_new_variants,quantity=v_stock_after WHERE id=p_product_id;
  ELSE
    v_stock_after:=v_next;
    UPDATE public.products SET quantity=v_stock_after WHERE id=p_product_id;
  END IF;
  INSERT INTO public.sales(
    user_id,product_id,product_code,product_name,quantity,sale_price,cost_price,sale_date,
    color,size,variant_key,operation_key
  ) VALUES (
    v_user_id,p_product_id,v_product.code,v_product.name,p_quantity,v_product.sale_price,v_product.cost_price,
    p_sale_date,v_color,v_size,v_variant_key,v_request_id
  ) RETURNING id INTO v_sale_id;
  INSERT INTO public.inventory_movements(
    user_id,product_id,related_sale_id,product_code,product_name,type,quantity,stock_after,motive,
    color,size,operation_key
  ) VALUES (
    v_user_id,p_product_id,v_sale_id,v_product.code,v_product.name,'salida',p_quantity,v_stock_after,
    'Venta POS',v_color,v_size,v_request_id
  ) RETURNING id INTO v_movement_id;
  RETURN jsonb_build_object('success',true,'sale_id',v_sale_id,'movement_id',v_movement_id,'stock_after',v_stock_after,'message','Venta y salida de inventario registradas en una sola transacción.');
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('success',false,'code','SALE_REGISTRATION_FAILED','message',SQLERRM);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_delete_product_secure(p_product_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_product public.products%ROWTYPE;
  v_deleted integer := 0;
BEGIN
  IF v_user_id IS NULL OR public.is_store_admin() IS DISTINCT FROM true THEN
    RETURN jsonb_build_object('success',false,'code','ADMIN_REQUIRED','message','Se requiere una sesión de administrador.');
  END IF;
  IF p_product_id IS NULL THEN
    RETURN jsonb_build_object('success',false,'code','PRODUCT_ID_REQUIRED','message','Falta el producto.');
  END IF;
  SELECT * INTO v_product FROM public.products
   WHERE id=p_product_id AND user_id=v_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success',false,'code','PRODUCT_NOT_OWNED','message','El producto no existe o no pertenece a esta tienda.');
  END IF;
  IF EXISTS (SELECT 1 FROM public.inventory_reservations WHERE product_id=p_product_id) THEN
    RETURN jsonb_build_object('success',false,'code','PRODUCT_HAS_RESERVATION_HISTORY','message','No se puede eliminar un producto con historial de reservas. Conserva el producto o verifica su historial antes de borrarlo.');
  END IF;
  DELETE FROM public.products WHERE id=p_product_id AND user_id=v_user_id;
  GET DIAGNOSTICS v_deleted=ROW_COUNT;
  IF v_deleted<>1 THEN
    RETURN jsonb_build_object('success',false,'code','PRODUCT_DELETE_CONFLICT','message','El producto cambió durante la operación; no se confirmó el borrado.');
  END IF;
  RETURN jsonb_build_object('success',true,'product_id',p_product_id,'message','Producto eliminado; ventas y movimientos conservan sus snapshots.');
EXCEPTION WHEN foreign_key_violation THEN
  RETURN jsonb_build_object('success',false,'code','PRODUCT_HAS_DEPENDENCIES','message','No se eliminó el producto porque existen referencias que deben conservarse.');
WHEN OTHERS THEN
  RETURN jsonb_build_object('success',false,'code','PRODUCT_DELETE_FAILED','message',SQLERRM);
END;
$$;

REVOKE ALL ON FUNCTION public._sirevya_variant_color_key(text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public._sirevya_variant_size_key(text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public._sirevya_reserved_quantity(uuid,text,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public._sirevya_variant_availability(uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.admin_adjust_inventory_movement_secure(uuid,text,integer,text,text,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.admin_register_inventory_sale_secure(uuid,integer,date,text,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.admin_delete_product_secure(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.admin_adjust_inventory_movement_secure(uuid,text,integer,text,text,text,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_register_inventory_sale_secure(uuid,integer,date,text,text,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delete_product_secure(uuid) TO authenticated;
NOTIFY pgrst, 'reload schema';
