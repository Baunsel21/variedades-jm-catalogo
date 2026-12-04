CREATE TABLE public.web_orders (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  client_reference text NOT NULL,
  payment_method text NOT NULL,
  customer_name text,
  customer_cedula text,
  customer_phone text,
  customer_email text,
  customer_city text,
  customer_address text,
  customer_neighborhood text,
  items jsonb,
  total numeric,
  discount_total numeric,
  shipping numeric,
  coupon_code text,
  coupon_discount_total numeric
);

CREATE OR REPLACE FUNCTION public.create_contra_delivery_order_with_quote(
  p_client_reference text,
  p_customer_name text,
  p_customer_cedula text,
  p_customer_phone text,
  p_customer_email text,
  p_customer_city text,
  p_customer_address text,
  p_customer_neighborhood text,
  p_items jsonb,
  p_expected_total numeric,
  p_expected_discount_total numeric
)
RETURNS jsonb
LANGUAGE plpgsql
AS $function$
DECLARE
  v_order public.web_orders%ROWTYPE;
BEGIN
  SELECT w.*
    INTO v_order
    FROM public.web_orders AS w
   WHERE w.client_reference = btrim(p_client_reference)
     AND w.payment_method = 'Contra entrega'
   LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'success', true, 'duplicate', true, 'order_id', v_order.id,
      'total', v_order.total, 'discount_total', v_order.discount_total,
      'shipping', v_order.shipping
    );
  END IF;

  INSERT INTO public.web_orders (
    client_reference, payment_method, customer_name, customer_cedula,
    customer_phone, customer_email, customer_city, customer_address,
    customer_neighborhood, items, total, discount_total, shipping
  ) VALUES (
    btrim(p_client_reference), 'Contra entrega', p_customer_name, p_customer_cedula,
    p_customer_phone, p_customer_email, p_customer_city, p_customer_address,
    p_customer_neighborhood, p_items, p_expected_total,
    p_expected_discount_total, 0
  ) RETURNING * INTO v_order;

  RETURN jsonb_build_object(
    'success', true, 'duplicate', false, 'order_id', v_order.id,
    'total', v_order.total, 'discount_total', v_order.discount_total,
    'shipping', v_order.shipping
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_contra_delivery_order_with_coupon(
  p_client_reference text,
  p_customer_name text,
  p_customer_cedula text,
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
AS $function$
DECLARE
  v_order public.web_orders%ROWTYPE;
BEGIN
  SELECT w.*
    INTO v_order
    FROM public.web_orders AS w
   WHERE w.client_reference = btrim(p_client_reference)
     AND w.payment_method = 'Contra entrega'
   LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'success', true, 'duplicate', true, 'order_id', v_order.id,
      'total', v_order.total, 'discount_total', v_order.discount_total,
      'coupon_discount_total', v_order.coupon_discount_total,
      'shipping', v_order.shipping, 'coupon_code', v_order.coupon_code
    );
  END IF;

  INSERT INTO public.web_orders (
    client_reference, payment_method, customer_name, customer_cedula,
    customer_phone, customer_email, customer_city, customer_address,
    customer_neighborhood, items, total, discount_total, shipping,
    coupon_code, coupon_discount_total
  ) VALUES (
    btrim(p_client_reference), 'Contra entrega', p_customer_name, p_customer_cedula,
    p_customer_phone, p_customer_email, p_customer_city, p_customer_address,
    p_customer_neighborhood, p_items, p_expected_total,
    p_expected_discount_total, 0, upper(btrim(p_coupon_code)),
    p_expected_coupon_discount_total
  ) RETURNING * INTO v_order;

  RETURN jsonb_build_object(
    'success', true, 'duplicate', false, 'order_id', v_order.id,
    'total', v_order.total, 'discount_total', v_order.discount_total,
    'coupon_discount_total', v_order.coupon_discount_total,
    'shipping', v_order.shipping, 'coupon_code', v_order.coupon_code
  );
END;
$function$;
