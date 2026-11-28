grant select on table public.storefront_wompi_checkout_locks to service_role;

do $$
begin
  if not has_table_privilege('service_role', 'public.storefront_wompi_checkout_locks', 'select') then
    raise exception 'WOMPI_EXPIRY_RECONCILER_LOCK_SELECT_GRANT_MISSING';
  end if;
end
$$;
