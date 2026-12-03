BEGIN;
ALTER POLICY product_cost_profiles_admin_delete ON public.product_cost_profiles
  USING ((SELECT public.is_store_admin()) AND (user_id = (SELECT auth.uid()))
    AND EXISTS (SELECT 1 FROM public.products p WHERE p.id = product_cost_profiles.product_id AND p.user_id = (SELECT auth.uid())));
ALTER POLICY product_cost_profiles_admin_insert ON public.product_cost_profiles
  WITH CHECK ((SELECT public.is_store_admin()) AND (user_id = (SELECT auth.uid()))
    AND EXISTS (SELECT 1 FROM public.products p WHERE p.id = product_cost_profiles.product_id AND p.user_id = (SELECT auth.uid())));
ALTER POLICY product_cost_profiles_admin_select ON public.product_cost_profiles
  USING ((SELECT public.is_store_admin()) AND (user_id = (SELECT auth.uid()))
    AND EXISTS (SELECT 1 FROM public.products p WHERE p.id = product_cost_profiles.product_id AND p.user_id = (SELECT auth.uid())));
ALTER POLICY product_cost_profiles_admin_update ON public.product_cost_profiles
  USING ((SELECT public.is_store_admin()) AND (user_id = (SELECT auth.uid()))
    AND EXISTS (SELECT 1 FROM public.products p WHERE p.id = product_cost_profiles.product_id AND p.user_id = (SELECT auth.uid())))
  WITH CHECK ((SELECT public.is_store_admin()) AND (user_id = (SELECT auth.uid()))
    AND EXISTS (SELECT 1 FROM public.products p WHERE p.id = product_cost_profiles.product_id AND p.user_id = (SELECT auth.uid())));
COMMIT;