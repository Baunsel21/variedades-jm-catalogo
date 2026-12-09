-- Solo para tests/coupons_concurrency_local_regression.sh dentro del scratch local.
-- La base scratch se elimina al terminar tests/run_checkout_coupons_cedula_local.sh.
INSERT INTO public.storefront_coupons(
  code,discount_type,discount_value,minimum_subtotal,global_limit,per_customer_limit,enabled
) VALUES
  ('ISSUE179_GLOBAL_RACE','fixed_amount',5000,0,1,NULL,true),
  ('ISSUE179_CUSTOMER_RACE','fixed_amount',5000,0,NULL,1,true);
