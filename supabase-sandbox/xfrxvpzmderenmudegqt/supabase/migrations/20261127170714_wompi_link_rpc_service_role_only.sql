BEGIN;
REVOKE ALL ON FUNCTION public.link_storefront_wompi_transaction(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.link_storefront_wompi_transaction(text, text) TO service_role;
COMMIT;