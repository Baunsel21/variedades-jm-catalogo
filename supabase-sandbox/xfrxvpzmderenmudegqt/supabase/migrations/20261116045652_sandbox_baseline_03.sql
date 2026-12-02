SET search_path = pg_catalog, public;
CREATE OR REPLACE FUNCTION public.reserve_inventory(p_reference text, p_items jsonb, p_minutes integer DEFAULT 10)
 RETURNS TABLE(success boolean, message text, expires_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_exp timestamptz := now() + make_interval(mins => GREATEST(1, LEAST(COALESCE(p_minutes, 10), 10)));
  v_existing_exp timestamptz;
  r record;
  v_product public.products%ROWTYPE;
  v_reserved integer := 0;
  v_qty integer := 0;
  v_total_stock integer := 0;
  v_variant_count integer := 0;
  v_variant_stock integer := 0;
  v_variant_available integer := 0;
  v_color_key text;
  v_size_key text;
BEGIN
  IF COALESCE(trim(p_reference), '') = '' OR length(p_reference) > 200 THEN
    RETURN QUERY SELECT false, 'Falta una referencia de reserva válida.', NULL::timestamptz;
    RETURN;
  END IF;
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
    RETURN QUERY SELECT false, 'El carrito debe ser una lista de productos.', NULL::timestamptz;
    RETURN;
  END IF;
  IF jsonb_array_length(p_items) < 1 OR jsonb_array_length(p_items) > 50 THEN
    RETURN QUERY SELECT false, 'El carrito debe contener entre 1 y 50 líneas de productos.', NULL::timestamptz;
    RETURN;
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) AS j(value)
     WHERE COALESCE(trim(j.value->>'id'), '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        OR COALESCE(j.value->>'qty', '') !~ '^[0-9]+$'
        OR length(COALESCE(j.value->>'qty', '')) > 3
  ) THEN
    RETURN QUERY SELECT false, 'Una línea del carrito tiene un producto o una cantidad no válidos.', NULL::timestamptz;
    RETURN;
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) AS j(value)
     WHERE (j.value->>'qty')::integer < 1 OR (j.value->>'qty')::integer > 100
  ) THEN
    RETURN QUERY SELECT false, 'Cada cantidad debe estar entre 1 y 100 unidades.', NULL::timestamptz;
    RETURN;
  END IF;

  PERFORM public.cleanup_inventory_reservations();
  PERFORM pg_advisory_xact_lock(hashtext('jm_inventory_reservation:' || p_reference));
  SELECT MAX(ir.expires_at) INTO v_existing_exp
    FROM public.inventory_reservations AS ir
   WHERE ir.reference = p_reference
     AND ((ir.expires_at > now() AND (lower(COALESCE(ir.status, '')) = 'active' OR upper(COALESCE(ir.status, '')) IN ('PENDING','WHATSAPP_RESERVED'))) OR upper(COALESCE(ir.status, '')) = 'WHATSAPP_CONFIRMED');
  IF v_existing_exp IS NOT NULL THEN
    IF EXISTS (
      WITH wanted AS (
        SELECT (j.value->>'id')::uuid AS product_id,
               CASE WHEN lower(trim(COALESCE(j.value->>'color',''))) IN ('','sin color') THEN '' ELSE lower(trim(j.value->>'color')) END AS color_key,
               CASE WHEN lower(trim(COALESCE(j.value->>'size',''))) IN ('','unica','única') THEN '' ELSE lower(trim(j.value->>'size')) END AS size_key,
               SUM((j.value->>'qty')::integer)::integer AS qty
          FROM jsonb_array_elements(p_items) AS j(value)
         GROUP BY (j.value->>'id')::uuid,
                  CASE WHEN lower(trim(COALESCE(j.value->>'color',''))) IN ('','sin color') THEN '' ELSE lower(trim(j.value->>'color')) END,
                  CASE WHEN lower(trim(COALESCE(j.value->>'size',''))) IN ('','unica','única') THEN '' ELSE lower(trim(j.value->>'size')) END
      ), held AS (
        SELECT ir.product_id,
               CASE WHEN lower(trim(COALESCE(ir.color,''))) IN ('','sin color') THEN '' ELSE lower(trim(ir.color)) END AS color_key,
               CASE WHEN lower(trim(COALESCE(ir.size,''))) IN ('','unica','única') THEN '' ELSE lower(trim(ir.size)) END AS size_key,
               SUM(ir.quantity)::integer AS qty
          FROM public.inventory_reservations AS ir
         WHERE ir.reference = p_reference
           AND ir.expires_at > now()
           AND lower(COALESCE(ir.status,'')) = 'active'
         GROUP BY ir.product_id,
                  CASE WHEN lower(trim(COALESCE(ir.color,''))) IN ('','sin color') THEN '' ELSE lower(trim(ir.color)) END,
                  CASE WHEN lower(trim(COALESCE(ir.size,''))) IN ('','unica','única') THEN '' ELSE lower(trim(ir.size)) END
      )
      SELECT 1
        FROM wanted AS w
        FULL JOIN held AS h
          ON h.product_id = w.product_id
         AND h.color_key = w.color_key
         AND h.size_key = w.size_key
       WHERE w.product_id IS NULL
          OR h.product_id IS NULL
          OR w.qty <> h.qty
    ) THEN
      RETURN QUERY SELECT false, 'Esta referencia ya tiene una reserva activa para otro carrito. Inicia una nueva reserva.', NULL::timestamptz;
      RETURN;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.inventory_reservations AS ir
       WHERE ir.reference = p_reference
         AND ir.expires_at > now()
         AND upper(COALESCE(ir.status,'')) IN ('PENDING','WHATSAPP_RESERVED','WHATSAPP_CONFIRMED')
    ) THEN
      RETURN QUERY SELECT false, 'Esta referencia pertenece a una reserva anterior. Inicia un nuevo intento de compra.', NULL::timestamptz;
      RETURN;
    END IF;

    RETURN QUERY SELECT true, 'La reserva existente sigue activa; no se duplicó.', v_existing_exp;
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.inventory_reservations AS ir
     WHERE ir.reference = p_reference
       AND ir.expires_at > now()
       AND upper(COALESCE(ir.status,'')) IN ('PENDING','WHATSAPP_RESERVED','WHATSAPP_CONFIRMED')
  ) THEN
    RETURN QUERY SELECT false, 'Esta referencia pertenece a una reserva anterior. Inicia un nuevo intento de compra.', NULL::timestamptz;
    RETURN;
  END IF;

  FOR r IN
    SELECT DISTINCT (j.value->>'id')::uuid AS product_id
      FROM jsonb_array_elements(p_items) AS j(value)
     ORDER BY product_id
  LOOP
    SELECT p.* INTO v_product
      FROM public.products AS p
     WHERE p.id = r.product_id
     FOR UPDATE;
    IF NOT FOUND THEN
      RETURN QUERY SELECT false, 'Uno de los productos ya no existe.', NULL::timestamptz;
      RETURN;
    END IF;
  END LOOP;

  FOR r IN
    SELECT (j.value->>'id')::uuid AS product_id,
           SUM((j.value->>'qty')::integer)::integer AS requested_qty
      FROM jsonb_array_elements(p_items) AS j(value)
     GROUP BY (j.value->>'id')::uuid
     ORDER BY product_id
  LOOP
    SELECT p.* INTO v_product FROM public.products AS p WHERE p.id = r.product_id;
    SELECT COALESCE(SUM(ir.quantity), 0)::integer INTO v_reserved
      FROM public.inventory_reservations AS ir
     WHERE ir.product_id = r.product_id AND ((ir.expires_at > now() AND (lower(COALESCE(ir.status, '')) = 'active' OR upper(COALESCE(ir.status, '')) IN ('PENDING','WHATSAPP_RESERVED'))) OR upper(COALESCE(ir.status, '')) = 'WHATSAPP_CONFIRMED');

    IF jsonb_typeof(COALESCE(v_product.variants, '[]'::jsonb)) = 'array'
       AND jsonb_array_length(COALESCE(v_product.variants, '[]'::jsonb)) > 0 THEN
      SELECT COALESCE(SUM(GREATEST(0, COALESCE((v.value->>'stock')::integer, 0))), 0)::integer
        INTO v_total_stock
        FROM jsonb_array_elements(v_product.variants) AS v(value);
    ELSE
      v_total_stock := GREATEST(0, COALESCE(v_product.quantity, 0));
    END IF;

    IF GREATEST(0, v_total_stock - v_reserved) < r.requested_qty THEN
      RETURN QUERY SELECT false, 'No hay suficientes unidades disponibles; una parte del producto está reservada por otro pedido.', NULL::timestamptz;
      RETURN;
    END IF;
  END LOOP;

  FOR r IN
    SELECT (j.value->>'id')::uuid AS product_id,
           MAX(trim(COALESCE(j.value->>'color', ''))) AS color,
           MAX(trim(COALESCE(j.value->>'size', ''))) AS size,
           CASE WHEN lower(trim(COALESCE(j.value->>'color', ''))) IN ('', 'sin color') THEN '' ELSE lower(trim(j.value->>'color')) END AS color_key,
           CASE WHEN lower(trim(COALESCE(j.value->>'size', ''))) IN ('', 'unica','única') THEN '' ELSE lower(trim(j.value->>'size')) END AS size_key,
           SUM((j.value->>'qty')::integer)::integer AS requested_qty
      FROM jsonb_array_elements(p_items) AS j(value)
     GROUP BY (j.value->>'id')::uuid,
              CASE WHEN lower(trim(COALESCE(j.value->>'color', ''))) IN ('', 'sin color') THEN '' ELSE lower(trim(j.value->>'color')) END,
              CASE WHEN lower(trim(COALESCE(j.value->>'size', ''))) IN ('', 'unica','única') THEN '' ELSE lower(trim(j.value->>'size')) END
     ORDER BY product_id, color_key, size_key
  LOOP
    SELECT p.* INTO v_product FROM public.products AS p WHERE p.id = r.product_id;
    IF jsonb_typeof(COALESCE(v_product.variants, '[]'::jsonb)) = 'array'
       AND jsonb_array_length(COALESCE(v_product.variants, '[]'::jsonb)) > 0 THEN
      WITH variant_base AS (
        SELECT v.value AS variant, v.ordinality,
               CASE WHEN lower(trim(COALESCE(v.value->>'color', ''))) IN ('', 'sin color') THEN '' ELSE lower(trim(v.value->>'color')) END AS color_key,
               CASE WHEN lower(trim(COALESCE(v.value->>'size', ''))) IN ('', 'unica', 'única') THEN '' ELSE lower(trim(v.value->>'size')) END AS size_key,
               GREATEST(0, COALESCE((v.value->>'stock')::integer, 0) - COALESCE(sr.reserved_qty, 0))::integer AS stock_after_specific
          FROM jsonb_array_elements(v_product.variants) WITH ORDINALITY AS v(value, ordinality)
          LEFT JOIN LATERAL (
            SELECT COALESCE(SUM(ir.quantity), 0)::integer AS reserved_qty
              FROM public.inventory_reservations AS ir
             WHERE ir.product_id = r.product_id AND ((ir.expires_at > now() AND (lower(COALESCE(ir.status, '')) = 'active' OR upper(COALESCE(ir.status, '')) IN ('PENDING','WHATSAPP_RESERVED'))) OR upper(COALESCE(ir.status, '')) = 'WHATSAPP_CONFIRMED')
               AND NOT (COALESCE(trim(ir.color), '') = '' AND COALESCE(trim(ir.size), '') = '')
               AND (CASE WHEN lower(trim(COALESCE(ir.color, ''))) IN ('', 'sin color') THEN '' ELSE lower(trim(ir.color)) END) =
                   (CASE WHEN lower(trim(COALESCE(v.value->>'color', ''))) IN ('', 'sin color') THEN '' ELSE lower(trim(v.value->>'color')) END)
               AND (CASE WHEN lower(trim(COALESCE(ir.size, ''))) IN ('', 'unica', 'única') THEN '' ELSE lower(trim(ir.size)) END) =
                   (CASE WHEN lower(trim(COALESCE(v.value->>'size', ''))) IN ('', 'unica', 'única') THEN '' ELSE lower(trim(v.value->>'size')) END)
          ) AS sr ON true
      ), variant_available AS (
        SELECT vb.*,
               GREATEST(0, vb.stock_after_specific - LEAST(
                 vb.stock_after_specific,
                 GREATEST(0, COALESCE(gr.reserved_qty, 0) - COALESCE(SUM(vb.stock_after_specific) OVER (
                   ORDER BY vb.ordinality ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
                 ), 0))
               ))::integer AS available_stock
          FROM variant_base AS vb
          CROSS JOIN LATERAL (
            SELECT COALESCE(SUM(ir.quantity), 0)::integer AS reserved_qty
              FROM public.inventory_reservations AS ir
             WHERE ir.product_id = r.product_id AND ((ir.expires_at > now() AND (lower(COALESCE(ir.status, '')) = 'active' OR upper(COALESCE(ir.status, '')) IN ('PENDING','WHATSAPP_RESERVED'))) OR upper(COALESCE(ir.status, '')) = 'WHATSAPP_CONFIRMED')
               AND COALESCE(trim(ir.color), '') = '' AND COALESCE(trim(ir.size), '') = ''
          ) AS gr
      )
      SELECT COUNT(*)::integer, COALESCE(MAX(va.available_stock), 0)::integer
        INTO v_variant_count, v_variant_available
        FROM variant_available AS va
       WHERE va.color_key = r.color_key AND va.size_key = r.size_key;

      IF v_variant_count = 0 THEN
        RETURN QUERY SELECT false, 'La combinación de color/talla ya no existe. Recarga el catálogo y vuelve a intentarlo.', NULL::timestamptz;
        RETURN;
      ELSIF v_variant_count > 1 THEN
        RETURN QUERY SELECT false, 'Hay variantes duplicadas con el mismo color/talla. Revisa el inventario antes de vender.', NULL::timestamptz;
        RETURN;
      ELSIF v_variant_available < r.requested_qty THEN
        RETURN QUERY SELECT false, 'Esa talla/color está agotada o reservada por otro cliente.', NULL::timestamptz;
        RETURN;
      END IF;
    END IF;
  END LOOP;

  INSERT INTO public.inventory_reservations(reference, product_id, quantity, color, size, expires_at, status)
  SELECT p_reference,
         (j.value->>'id')::uuid,
         SUM((j.value->>'qty')::integer)::integer,
         MAX(trim(COALESCE(j.value->>'color', ''))),
         MAX(trim(COALESCE(j.value->>'size', ''))),
         v_exp,
         'active'
    FROM jsonb_array_elements(p_items) AS j(value)
   GROUP BY (j.value->>'id')::uuid,
            CASE WHEN lower(trim(COALESCE(j.value->>'color', ''))) IN ('', 'sin color') THEN '' ELSE lower(trim(j.value->>'color')) END,
            CASE WHEN lower(trim(COALESCE(j.value->>'size', ''))) IN ('', 'unica', 'única') THEN '' ELSE lower(trim(j.value->>'size')) END;

  RETURN QUERY SELECT true, 'Inventario reservado durante 10 minutos por color/talla.', v_exp;
EXCEPTION WHEN OTHERS THEN
  RETURN QUERY SELECT false, 'No se pudo reservar el inventario: ' || SQLERRM, NULL::timestamptz;
END;
$function$;
CREATE OR REPLACE FUNCTION public.reserve_order_inventory(p_reference text, p_items jsonb, p_minutes integer DEFAULT 10)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    v_success boolean;
    v_message text;
    v_exp timestamptz;
BEGIN
    SELECT x.success, x.message, x.expires_at
      INTO v_success, v_message, v_exp
      FROM public.reserve_inventory(p_reference, p_items, p_minutes) AS x;

    RETURN jsonb_build_object(
        'success', COALESCE(v_success, false),
        'message', v_message,
        'reference', p_reference,
        'expires_at', v_exp
    );
END;
$function$;
CREATE OR REPLACE FUNCTION public.reserve_storefront_coupon_redemption(p_coupon_code text, p_channel text, p_reference text, p_customer_email text, p_customer_phone text, p_discount_total bigint, p_expires_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_code text:=upper(btrim(coalesce(p_coupon_code,'')));
  v_channel text:=lower(btrim(coalesce(p_channel,'')));
  v_reference text:=btrim(coalesce(p_reference,''));
  v_normalized_email text;
  v_normalized_phone text;
  v_customer_hash text;
  v_coupon public.storefront_coupons%ROWTYPE;
  v_existing public.storefront_coupon_redemptions%ROWTYPE;
  v_global_count bigint;
  v_customer_count bigint;
  v_id uuid;
  v_reopen_terminal boolean:=false;
  v_expires_at timestamptz:=now()+interval '10 minutes';
BEGIN
  IF v_channel NOT IN ('wompi','cod') OR v_reference='' OR length(v_reference)>200 THEN
    RETURN jsonb_build_object('success',false,'code','COUPON_REDEMPTION_INPUT_INVALID','message','La reserva del cupón no tiene un canal o referencia válidos.');
  END IF;
  IF v_code !~ '^[A-Z0-9][A-Z0-9_-]{0,63}$' OR p_discount_total IS NULL OR p_discount_total<=0 THEN
    RETURN jsonb_build_object('success',false,'code','COUPON_REDEMPTION_INPUT_INVALID','message','La reserva del cupón no tiene código o descuento válidos.');
  END IF;
  IF p_expires_at IS NOT NULL THEN
    IF p_expires_at<=now() OR p_expires_at>now()+interval '10 minutes' THEN
      RETURN jsonb_build_object('success',false,'code','COUPON_EXPIRY_INVALID','message','La expiración del cupón no coincide con la reserva segura de inventario.');
    END IF;
    v_expires_at:=p_expires_at;
  END IF;
  v_normalized_email:=lower(btrim(coalesce(p_customer_email,'')));
  v_normalized_phone:=public._storefront_coupon_normalized_phone(p_customer_phone);
  v_customer_hash:=public._storefront_coupon_customer_hash(v_normalized_email,v_normalized_phone);
  PERFORM pg_advisory_xact_lock(hashtext('storefront-coupon-reference:'||v_channel||':'||v_reference));
  SELECT r.* INTO v_existing FROM public.storefront_coupon_redemptions r
   WHERE r.channel=v_channel AND r.reference=v_reference FOR UPDATE;
  IF FOUND THEN
    IF v_existing.code IS DISTINCT FROM v_code OR v_existing.customer_hash IS DISTINCT FROM v_customer_hash
       OR v_existing.discount_total IS DISTINCT FROM p_discount_total THEN
      RETURN jsonb_build_object('success',false,'code','COUPON_REFERENCE_CONFLICT','message','La referencia ya existe con otros datos de cupón.');
    END IF;
    IF v_existing.status='released' THEN
      SELECT EXISTS (
        SELECT 1
          FROM public.storefront_wompi_payment_attempts a
          JOIN public.orders o ON o.reference=a.order_reference
         WHERE a.order_reference=v_reference
           AND a.attempt_number=(SELECT max(ax.attempt_number) FROM public.storefront_wompi_payment_attempts ax WHERE ax.order_reference=v_reference)
           AND a.attempt_reference=v_existing.released_attempt_reference
           AND a.status IN ('ERROR','DECLINED','VOIDED') AND a.environment='prod' AND a.currency='COP'
           AND a.transaction_id=o.transaction_id AND a.transaction_id IS NOT NULL
           AND a.terminal_at IS NOT NULL AND a.terminal_at+interval '15 minutes'<=now()
           AND upper(coalesce(o.payment_status,''))=a.status AND lower(o.payment_method)='wompi'
           AND o.coupon_id=v_existing.coupon_id AND upper(coalesce(o.coupon_code,''))=v_code
           AND coalesce(o.coupon_discount_total,0)=p_discount_total
           AND o.wompi_reconciliation_required=false AND o.coupon_reconciliation_required=false
           AND v_existing.reconciliation_required=false
      ) INTO v_reopen_terminal;
      IF v_channel<>'wompi' OR NOT v_reopen_terminal THEN
        RETURN jsonb_build_object('success',false,'code','COUPON_REFERENCE_RELEASED','message','La referencia ya liberó su reserva y no puede reutilizarse.');
      END IF;
    END IF;

    IF (v_existing.status='reserved' AND v_existing.expires_at<=now()) OR v_reopen_terminal THEN
      IF v_channel='cod' AND EXISTS (SELECT 1 FROM public.web_orders w WHERE w.client_reference=v_reference) THEN
        RETURN jsonb_build_object('success',false,'code','COUPON_REFERENCE_ALREADY_USED','message','La referencia COD ya tiene un pedido y no puede renovar el cupón.');
      END IF;
      SELECT c.* INTO v_coupon FROM public.storefront_coupons c WHERE c.id=v_existing.coupon_id FOR UPDATE;
      IF NOT FOUND OR NOT v_coupon.enabled OR (v_coupon.starts_at IS NOT NULL AND v_coupon.starts_at>now())
         OR (v_coupon.end_at IS NOT NULL AND v_coupon.end_at<=now()) THEN
        RETURN jsonb_build_object('success',false,'code','COUPON_NOT_ACTIVE','message','El cupón ya no está vigente.');
      END IF;
      IF v_coupon.per_customer_limit IS NOT NULL
         AND (length(v_normalized_email)>254 OR v_normalized_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
              OR v_normalized_phone !~ '^[0-9]{10}$') THEN
        RETURN jsonb_build_object('success',false,'code','COUPON_CUSTOMER_REQUIRED','message','Este cupón requiere correo y teléfono para validar su límite por cliente.');
      END IF;
      SELECT count(*) INTO v_global_count FROM public.storefront_coupon_redemptions r
       WHERE r.coupon_id=v_coupon.id AND r.id<>v_existing.id
         AND (r.status='redeemed' OR (r.status='reserved' AND r.expires_at>now()));
      IF v_coupon.global_limit IS NOT NULL AND v_global_count>=v_coupon.global_limit THEN
        RETURN jsonb_build_object('success',false,'code','COUPON_GLOBAL_LIMIT','message','El cupón alcanzó su límite de usos.');
      END IF;
      SELECT count(*) INTO v_customer_count FROM public.storefront_coupon_redemptions r
       WHERE r.coupon_id=v_coupon.id AND r.id<>v_existing.id AND r.customer_hash=v_customer_hash
         AND (r.status='redeemed' OR (r.status='reserved' AND r.expires_at>now()));
      IF v_coupon.per_customer_limit IS NOT NULL AND v_customer_count>=v_coupon.per_customer_limit THEN
        RETURN jsonb_build_object('success',false,'code','COUPON_CUSTOMER_LIMIT','message','Ya alcanzaste el límite de uso de este cupón.');
      END IF;
      UPDATE public.storefront_coupon_redemptions r
         SET status='reserved',expires_at=v_expires_at,reconciliation_required=false,
             released_attempt_reference=NULL,updated_at=now()
       WHERE r.id=v_existing.id;
      RETURN jsonb_build_object('success',true,'id',v_existing.id,'coupon_id',v_existing.coupon_id,
        'coupon_code',v_existing.code,'channel',v_existing.channel,'reference',v_existing.reference,
        'discount_total',v_existing.discount_total,'status','reserved','expires_at',v_expires_at,
        'reconciliation_required',false,'idempotent',true,
        'renewed_after_expiry',v_existing.status='reserved' AND v_existing.expires_at<=now(),
        'reopened_after_terminal',v_reopen_terminal);
    END IF;
    IF v_existing.status='reserved' AND p_expires_at IS NOT NULL AND v_existing.expires_at IS DISTINCT FROM v_expires_at THEN
      UPDATE public.storefront_coupon_redemptions r SET expires_at=v_expires_at,updated_at=now() WHERE r.id=v_existing.id;
    END IF;
    RETURN jsonb_build_object('success',true,'id',v_existing.id,'coupon_id',v_existing.coupon_id,
      'coupon_code',v_existing.code,'channel',v_existing.channel,'reference',v_existing.reference,
      'discount_total',v_existing.discount_total,'status',v_existing.status,
      'expires_at',CASE WHEN v_existing.status='reserved' AND p_expires_at IS NOT NULL THEN v_expires_at ELSE v_existing.expires_at END,
      'reconciliation_required',v_existing.reconciliation_required,'idempotent',true);
  END IF;

  SELECT c.* INTO v_coupon FROM public.storefront_coupons c WHERE c.code=v_code FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'code','COUPON_INVALID','message','El cupón no existe.'); END IF;
  IF NOT v_coupon.enabled OR (v_coupon.starts_at IS NOT NULL AND v_coupon.starts_at>now())
     OR (v_coupon.end_at IS NOT NULL AND v_coupon.end_at<=now()) THEN
    RETURN jsonb_build_object('success',false,'code','COUPON_NOT_ACTIVE','message','El cupón no está vigente.');
  END IF;
  IF v_coupon.per_customer_limit IS NOT NULL
     AND (length(v_normalized_email)>254 OR v_normalized_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
          OR v_normalized_phone !~ '^[0-9]{10}$') THEN
    RETURN jsonb_build_object('success',false,'code','COUPON_CUSTOMER_REQUIRED','message','Este cupón requiere correo y teléfono para validar su límite por cliente.');
  END IF;
  SELECT count(*) INTO v_global_count FROM public.storefront_coupon_redemptions r
   WHERE r.coupon_id=v_coupon.id AND (r.status='redeemed' OR (r.status='reserved' AND r.expires_at>now()));
  IF v_coupon.global_limit IS NOT NULL AND v_global_count>=v_coupon.global_limit THEN
    RETURN jsonb_build_object('success',false,'code','COUPON_GLOBAL_LIMIT','message','El cupón alcanzó su límite de usos.');
  END IF;
  SELECT count(*) INTO v_customer_count FROM public.storefront_coupon_redemptions r
   WHERE r.coupon_id=v_coupon.id AND r.customer_hash=v_customer_hash
     AND (r.status='redeemed' OR (r.status='reserved' AND r.expires_at>now()));
  IF v_coupon.per_customer_limit IS NOT NULL AND v_customer_count>=v_coupon.per_customer_limit THEN
    RETURN jsonb_build_object('success',false,'code','COUPON_CUSTOMER_LIMIT','message','Ya alcanzaste el límite de uso de este cupón.');
  END IF;
  INSERT INTO public.storefront_coupon_redemptions(coupon_id,code,channel,reference,customer_hash,discount_total,status,expires_at,
    reconciliation_required,created_at,updated_at)
  VALUES(v_coupon.id,v_coupon.code,v_channel,v_reference,v_customer_hash,p_discount_total,'reserved',v_expires_at,false,now(),now())
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('success',true,'id',v_id,'coupon_id',v_coupon.id,'coupon_code',v_coupon.code,
    'channel',v_channel,'reference',v_reference,'discount_total',p_discount_total,'status','reserved',
    'expires_at',v_expires_at,'reconciliation_required',false,'idempotent',false);
EXCEPTION WHEN unique_violation THEN
  RETURN jsonb_build_object('success',false,'code','COUPON_REFERENCE_CONFLICT','message','La referencia ya fue reservada en otra transacción.');
END;
$function$;
CREATE OR REPLACE FUNCTION public.release_storefront_coupon_redemption(p_reference text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_row public.storefront_coupon_redemptions%ROWTYPE;
BEGIN
  SELECT r.* INTO v_row
    FROM public.storefront_coupon_redemptions AS r
   WHERE r.channel='wompi' AND r.reference=btrim(coalesce(p_reference,''))
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success',false,'code','COUPON_REDEMPTION_NOT_FOUND','message','No existe una reserva Wompi para esa referencia.');
  END IF;
  IF v_row.status='redeemed' THEN
    RETURN jsonb_build_object('success',false,'code','COUPON_ALREADY_REDEEMED','message','El cupón ya fue consumido; no se puede liberar.');
  END IF;
  IF v_row.status='released' THEN
    RETURN jsonb_build_object('success',true,'id',v_row.id,'reference',v_row.reference,'status','released','idempotent',true);
  END IF;
  UPDATE public.storefront_coupon_redemptions AS r
     SET status='released',released_at=coalesce(r.released_at,now()),updated_at=now()
   WHERE r.id=v_row.id;
  RETURN jsonb_build_object('success',true,'id',v_row.id,'reference',v_row.reference,'status','released','idempotent',false);
END;
$function$;
CREATE OR REPLACE FUNCTION public.expire_storefront_coupon_redemption(p_reference text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_reference text:=btrim(coalesce(p_reference,''));
  v_row public.storefront_coupon_redemptions%ROWTYPE;
BEGIN
  IF v_reference='' THEN RETURN jsonb_build_object('success',false,'code','COUPON_REFERENCE_INVALID'); END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storefront-coupon-reference:wompi:'||v_reference));
  SELECT r.* INTO v_row FROM public.storefront_coupon_redemptions AS r
   WHERE r.channel='wompi' AND r.reference=v_reference FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success',true,'found',false); END IF;
  IF v_row.status='redeemed' OR v_row.status='released' THEN
    RETURN jsonb_build_object('success',false,'code','COUPON_REFERENCE_FINAL','status',v_row.status);
  END IF;
  UPDATE public.storefront_coupon_redemptions AS r
     SET expires_at=now(),updated_at=now()
   WHERE r.id=v_row.id AND r.status='reserved';
  RETURN jsonb_build_object('success',true,'found',true,'status','reserved','expires_at',now());
END;
$function$;
