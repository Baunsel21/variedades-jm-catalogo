BEGIN;

ALTER TABLE public.web_orders
  ADD COLUMN IF NOT EXISTS customer_cedula_type text;

DO $constraint$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_catalog.pg_constraint AS c
     WHERE c.conrelid = 'public.web_orders'::regclass
       AND c.conname = 'web_orders_customer_cedula_type_check'
  ) THEN
    ALTER TABLE public.web_orders
      ADD CONSTRAINT web_orders_customer_cedula_type_check
      CHECK (
        customer_cedula_type IS NULL
        OR customer_cedula_type IN ('CC', 'CE', 'NIT', 'PP', 'TI', 'DNI', 'RG', 'OTHER')
      ) NOT VALID;
  END IF;
END;
$constraint$;

ALTER TABLE public.web_orders
  VALIDATE CONSTRAINT web_orders_customer_cedula_type_check;

CREATE OR REPLACE FUNCTION public.create_contra_delivery_order_with_cedula_type(
  p_client_reference text,
  p_customer_name text,
  p_customer_cedula text,
  p_customer_cedula_type text,
  p_customer_phone text,
  p_customer_email text,
  p_customer_city text,
  p_customer_address text,
  p_customer_neighborhood text,
  p_items jsonb,
  p_coupon_code text,
  p_expected_total numeric,
  p_expected_discount_total numeric,
  p_expected_coupon_discount_total numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_coupon_code text := upper(btrim(coalesce(p_coupon_code, '')));
  v_result jsonb;
  v_order_id uuid;
  v_existing_cedula_type text;
  v_updated_rows integer;
BEGIN
  IF p_customer_cedula_type IS NULL
     OR p_customer_cedula_type NOT IN ('CC', 'CE', 'NIT', 'PP', 'TI', 'DNI', 'RG', 'OTHER') THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'COD_CEDULA_TYPE_INVALID',
      'message', 'El tipo de documento seleccionado no es válido.'
    );
  END IF;

  IF btrim(coalesce(p_client_reference, '')) = ''
     OR length(btrim(p_client_reference)) > 200 THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'COD_REFERENCE_INVALID',
      'message', 'La referencia del pedido no es válida.'
    );
  END IF;

  -- Serialize new-wrapper retries; use the existing coupon lock namespace for
  -- coupon orders so calls through the existing coupon RPC remain coordinated.
  IF v_coupon_code <> '' THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtext('storefront-cod-coupon-reference:' || btrim(p_client_reference))
    );
    v_result := public.create_contra_delivery_order_with_coupon(
      p_client_reference,
      p_customer_name,
      p_customer_cedula,
      p_customer_phone,
      p_customer_email,
      p_customer_city,
      p_customer_address,
      p_customer_neighborhood,
      p_items,
      p_coupon_code,
      p_expected_total,
      p_expected_discount_total,
      p_expected_coupon_discount_total
    );
  ELSE
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtext('storefront-cod-cedula-type-reference:' || btrim(p_client_reference))
    );
    v_result := public.create_contra_delivery_order_with_quote(
      p_client_reference,
      p_customer_name,
      p_customer_cedula,
      p_customer_phone,
      p_customer_email,
      p_customer_city,
      p_customer_address,
      p_customer_neighborhood,
      p_items,
      p_expected_total,
      p_expected_discount_total
    );
  END IF;

  IF v_result IS NULL
     OR jsonb_typeof(v_result) IS DISTINCT FROM 'object'
     OR jsonb_typeof(v_result->'success') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'La respuesta de la RPC COD delegada es nula o incompleta; la transacción fue revertida.';
  END IF;

  IF (v_result->>'success')::boolean IS NOT TRUE THEN
    RETURN v_result;
  END IF;

  IF coalesce((v_result->>'duplicate')::boolean, false) THEN
    v_order_id := nullif(v_result->>'order_id', '')::uuid;
    IF v_order_id IS NOT NULL THEN
      SELECT w.customer_cedula_type
        INTO v_existing_cedula_type
        FROM public.web_orders AS w
       WHERE w.id = v_order_id
         AND w.client_reference = btrim(p_client_reference)
         AND w.payment_method = 'Contra entrega'
       FOR SHARE;
    END IF;

    IF v_order_id IS NULL
       OR NOT FOUND
       OR v_existing_cedula_type IS DISTINCT FROM p_customer_cedula_type THEN
      RETURN jsonb_build_object(
        'success', false,
        'duplicate', true,
        'code', 'COD_CEDULA_TYPE_CONFLICT',
        'existing_order_id', v_order_id,
        'message', 'Ya existe un pedido COD con otro tipo de documento o sin tipo histórico. No se modificó el pedido anterior.'
      );
    END IF;

    RETURN v_result;
  END IF;

  v_order_id := nullif(v_result->>'order_id', '')::uuid;
  IF v_order_id IS NULL THEN
    RAISE EXCEPTION 'La respuesta COD no contiene un identificador de pedido; la transacción fue revertida.';
  END IF;

  -- The delegated RPC has just inserted this order. Never backfill or change a
  -- prior order: a non-NULL value here means the insert result was inconsistent.
  UPDATE public.web_orders AS w
     SET customer_cedula_type = p_customer_cedula_type
   WHERE w.id = v_order_id
     AND w.client_reference = btrim(p_client_reference)
     AND w.payment_method = 'Contra entrega'
     AND w.customer_cedula_type IS NULL;
  GET DIAGNOSTICS v_updated_rows = ROW_COUNT;
  IF v_updated_rows <> 1 THEN
    RAISE EXCEPTION 'No se pudo persistir el tipo de documento del pedido COD recién creado; la transacción fue revertida.';
  END IF;

  RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION public.create_contra_delivery_order_with_cedula_type(
  text, text, text, text, text, text, text, text, text, jsonb, text, numeric, numeric, numeric
) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_contra_delivery_order_with_cedula_type(
  text, text, text, text, text, text, text, text, text, jsonb, text, numeric, numeric, numeric
) TO anon, authenticated;

COMMIT;
