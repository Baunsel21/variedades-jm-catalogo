BEGIN;

-- Same row ownership predicates as before, evaluated once per statement where
-- possible. Keep the product ownership subquery intact.
ALTER POLICY admin_history_actions_admin_read ON public.admin_history_actions
  USING ((SELECT public.is_store_admin()) AND (user_id = (SELECT auth.uid())));

ALTER POLICY clients_admin_delete ON public.clients
  USING ((SELECT public.is_store_admin()) AND (user_id = (SELECT auth.uid())));
ALTER POLICY clients_admin_insert ON public.clients
  WITH CHECK ((SELECT public.is_store_admin()) AND (user_id = (SELECT auth.uid())));
ALTER POLICY clients_admin_select ON public.clients
  USING ((SELECT public.is_store_admin()) AND (user_id = (SELECT auth.uid())));
ALTER POLICY clients_admin_update ON public.clients
  USING ((SELECT public.is_store_admin()) AND (user_id = (SELECT auth.uid())))
  WITH CHECK ((SELECT public.is_store_admin()) AND (user_id = (SELECT auth.uid())));

ALTER POLICY expenses_admin_delete ON public.expenses
  USING ((SELECT public.is_store_admin()) AND (user_id = (SELECT auth.uid())));
ALTER POLICY expenses_admin_insert ON public.expenses
  WITH CHECK ((SELECT public.is_store_admin()) AND (user_id = (SELECT auth.uid())));
ALTER POLICY expenses_admin_select ON public.expenses
  USING ((SELECT public.is_store_admin()) AND (user_id = (SELECT auth.uid())));
ALTER POLICY expenses_admin_update ON public.expenses
  USING ((SELECT public.is_store_admin()) AND (user_id = (SELECT auth.uid())))
  WITH CHECK ((SELECT public.is_store_admin()) AND (user_id = (SELECT auth.uid())));

ALTER POLICY inventory_movements_admin_read ON public.inventory_movements
  USING ((SELECT public.is_store_admin()) AND (user_id = (SELECT auth.uid())));

ALTER POLICY product_cost_history_admin_read ON public.product_cost_history
  USING ((SELECT public.is_store_admin()) AND (user_id = (SELECT auth.uid())));

ALTER POLICY product_cost_profiles_admin_delete ON public.product_cost_profiles
  USING (
    (SELECT public.is_store_admin()) AND (user_id = (SELECT auth.uid()))
    AND EXISTS (SELECT 1 FROM public.products p
                WHERE p.id = product_cost_profiles.product_id
                  AND p.user_id = (SELECT auth.uid()))
  );
ALTER POLICY product_cost_profiles_admin_insert ON public.product_cost_profiles
  WITH CHECK (
    (SELECT public.is_store_admin()) AND (user_id = (SELECT auth.uid()))
    AND EXISTS (SELECT 1 FROM public.products p
                WHERE p.id = product_cost_profiles.product_id
                  AND p.user_id = (SELECT auth.uid()))
  );
ALTER POLICY product_cost_profiles_admin_select ON public.product_cost_profiles
  USING (
    (SELECT public.is_store_admin()) AND (user_id = (SELECT auth.uid()))
    AND EXISTS (SELECT 1 FROM public.products p
                WHERE p.id = product_cost_profiles.product_id
                  AND p.user_id = (SELECT auth.uid()))
  );
ALTER POLICY product_cost_profiles_admin_update ON public.product_cost_profiles
  USING (
    (SELECT public.is_store_admin()) AND (user_id = (SELECT auth.uid()))
    AND EXISTS (SELECT 1 FROM public.products p
                WHERE p.id = product_cost_profiles.product_id
                  AND p.user_id = (SELECT auth.uid()))
  )
  WITH CHECK (
    (SELECT public.is_store_admin()) AND (user_id = (SELECT auth.uid()))
    AND EXISTS (SELECT 1 FROM public.products p
                WHERE p.id = product_cost_profiles.product_id
                  AND p.user_id = (SELECT auth.uid()))
  );

ALTER POLICY sales_admin_read ON public.sales
  USING ((SELECT public.is_store_admin()) AND (user_id = (SELECT auth.uid())));

ALTER POLICY suppliers_admin_delete ON public.suppliers
  USING ((SELECT public.is_store_admin()) AND (user_id = (SELECT auth.uid())));
ALTER POLICY suppliers_admin_insert ON public.suppliers
  WITH CHECK ((SELECT public.is_store_admin()) AND (user_id = (SELECT auth.uid())));
ALTER POLICY suppliers_admin_select ON public.suppliers
  USING ((SELECT public.is_store_admin()) AND (user_id = (SELECT auth.uid())));
ALTER POLICY suppliers_admin_update ON public.suppliers
  USING ((SELECT public.is_store_admin()) AND (user_id = (SELECT auth.uid())))
  WITH CHECK ((SELECT public.is_store_admin()) AND (user_id = (SELECT auth.uid())));

COMMIT;
