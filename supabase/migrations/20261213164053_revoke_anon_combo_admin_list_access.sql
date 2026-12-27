-- Admin combo listing requires a signed-in administrator; block anonymous RPC execution.
REVOKE ALL ON FUNCTION public.admin_list_storefront_product_combos_v2() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_storefront_product_combos_v2() TO authenticated, service_role;
