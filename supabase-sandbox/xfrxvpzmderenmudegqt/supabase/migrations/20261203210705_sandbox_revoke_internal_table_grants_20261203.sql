REVOKE ALL PRIVILEGES ON TABLE
  public.orders,
  public.store_settings,
  public.storefront_cod_settings,
  public.storefront_product_combos,
  public.storefront_shipping_rule_destinations,
  public.storefront_shipping_rules,
  public.storefront_shipping_settings,
  public.storefront_wompi_payment_attempts
FROM PUBLIC, anon, authenticated;
