-- Reuse only the synthetic helper and seed rows from the existing scratch harness.
CREATE OR REPLACE FUNCTION public.scratch_start_and_prepare(
  p_request_id uuid,p_reference text,p_phone text,p_make_attempt boolean,p_coupon_code text DEFAULT ''
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE v_cart_hash text:=encode(extensions.digest('scratch-cart-v1','sha256'),'hex');
  v_snapshot_hash text:=encode(extensions.digest('scratch-snapshot-'||p_reference,'sha256'),'hex');
  v_phone_hash text:=encode(extensions.digest(public._storefront_coupon_normalized_phone(p_phone),'sha256'),'hex');
  v_raw_items jsonb:=jsonb_build_array(jsonb_build_object('id','11111111-1111-4111-8111-111111111111','qty',1,'color','','size',''));
  v_items jsonb; v_quote jsonb; v_attempt_quote jsonb; v_result jsonb; v_prepared jsonb; v_expiry timestamptz:=now()+interval '10 minutes';
BEGIN
  v_quote:=public.get_storefront_cart_quote_with_coupon(v_raw_items,'Cali',p_coupon_code,'scratch@example.test',p_phone);
  IF coalesce((v_quote->>'success')::boolean,false) IS DISTINCT FROM true THEN RETURN v_quote; END IF;
  v_result:=public.start_storefront_wompi_checkout_request(p_request_id,p_reference,v_snapshot_hash,v_cart_hash,v_phone_hash);
  IF coalesce((v_result->>'success')::boolean,false) IS DISTINCT FROM true THEN RETURN v_result; END IF;
  v_result:=public.advance_storefront_wompi_checkout_request(p_request_id,v_snapshot_hash,'reserve_lock',jsonb_build_object('p_customer_phone',p_phone,'p_cart_hash',v_cart_hash,'p_minutes',10));
  IF coalesce((v_result->>'success')::boolean,false) IS DISTINCT FROM true THEN RETURN v_result; END IF;
  v_prepared:=public.advance_storefront_wompi_checkout_request(p_request_id,v_snapshot_hash,'prepare',jsonb_build_object('p_items',v_raw_items,'p_city','Cali','p_coupon_code',p_coupon_code,'p_customer_email','scratch@example.test','p_customer_phone',p_phone,'p_expected_quote',v_quote));
  IF coalesce((v_prepared->>'success')::boolean,false) IS DISTINCT FROM true THEN RETURN v_prepared; END IF;
  v_quote:=v_prepared->'quote'; v_items:=v_quote->'items';
  v_attempt_quote:=v_quote||jsonb_build_object('original_subtotal',round((v_quote->>'original_subtotal')::numeric),
    'discounted_subtotal',round((v_quote->>'discounted_subtotal')::numeric),'discount_total',round((v_quote->>'discount_total')::numeric),
    'coupon_discount_total',round((v_quote->>'coupon_discount_total')::numeric),'shipping',round((v_quote->>'shipping')::numeric),
    'total',round((v_quote->>'total')::numeric));
  v_result:=public.advance_storefront_wompi_checkout_request(p_request_id,v_snapshot_hash,'claim','{}'::jsonb);
  IF coalesce((v_result->>'success')::boolean,false) IS DISTINCT FROM true THEN RETURN v_result; END IF;
  v_result:=public.advance_storefront_wompi_checkout_request(p_request_id,v_snapshot_hash,'create_order',jsonb_build_object(
    'p_customer_name','Synthetic Scratch Buyer','p_phone',p_phone,'p_city','Cali','p_address','Scratch Address','p_neighborhood','Scratch',
    'p_items',v_items,'p_subtotal',round((v_quote->>'original_subtotal')::numeric)::bigint,
    'p_shipping',round((v_quote->>'shipping')::numeric)::bigint,'p_total',round((v_quote->>'total')::numeric)::bigint,
    'p_coupon_id',v_quote->>'coupon_id','p_coupon_code',v_quote->>'coupon_code',
    'p_coupon_discount_total',round((v_quote->>'coupon_discount_total')::numeric)::bigint));
  IF coalesce((v_result->>'success')::boolean,false) IS DISTINCT FROM true THEN RETURN v_result; END IF;
  IF NOT p_make_attempt THEN RETURN jsonb_build_object('success',true,'state','order_created','snapshot_hash',v_snapshot_hash,
    'cart_hash',v_cart_hash,'phone_hash',v_phone_hash,'quote',v_attempt_quote,'items',v_items); END IF;
  v_result:=public.advance_storefront_wompi_checkout_request(p_request_id,v_snapshot_hash,'begin_attempt',jsonb_build_object(
    'p_customer_name','Synthetic Scratch Buyer','p_customer_phone',p_phone,'p_city','Cali','p_address','Scratch Address',
    'p_neighborhood','Scratch','p_expected_quote',v_attempt_quote,'p_cart_hash',v_cart_hash,'p_is_new_order',true,
    'p_expiration_time',v_expiry,'p_amount_in_cents',round((v_quote->>'total')::numeric*100)::bigint));
  RETURN v_result||jsonb_build_object('snapshot_hash',v_snapshot_hash,'cart_hash',v_cart_hash,'phone_hash',v_phone_hash,'quote',v_attempt_quote,'items',v_items);
END $$;

INSERT INTO auth.users(id) VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
INSERT INTO public.store_settings(id,admin_user_id,storefront_coupons_enabled) VALUES (1,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true);
INSERT INTO public.storefront_shipping_settings(id,national_shipping_cost,free_shipping_threshold) VALUES (1,15000,NULL);
INSERT INTO public.storefront_cod_settings(id,enabled,allowed_cities) VALUES (1,true,ARRAY['Cali']::text[]);
INSERT INTO public.storefront_coupons(id,code,discount_type,discount_value,minimum_subtotal,enabled)
VALUES ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','SCRATCH10','percent',10,0,true);
INSERT INTO public.products(id,user_id,code,name,category,quantity,cost_price,sale_price)
VALUES ('11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','SCRATCH-PR136-1','Synthetic PR136 Scratch Product','Ropa',5,0,2000);
