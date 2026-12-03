BEGIN;

-- Sandbox-only parity hardening. The expense BEFORE trigger is the authoritative
-- supplier ownership check; the four extra policies duplicate the base policies.
DROP POLICY IF EXISTS expenses_admin_supplier_select ON public.expenses;
DROP POLICY IF EXISTS expenses_admin_supplier_insert ON public.expenses;
DROP POLICY IF EXISTS expenses_admin_supplier_update ON public.expenses;
DROP POLICY IF EXISTS expenses_admin_supplier_delete ON public.expenses;

DO $$
DECLARE
  v_trigger_oid oid;
  v_function_oid oid;
  v_definition text;
BEGIN
  SELECT t.oid, t.tgfoid INTO v_trigger_oid, v_function_oid
  FROM pg_trigger t
  JOIN pg_class c ON c.oid = t.tgrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = 'expenses'
    AND t.tgname = 'expenses_supplier_owner_guard'
    AND NOT t.tgisinternal;

  IF v_trigger_oid IS NULL OR v_function_oid IS NULL THEN
    RAISE EXCEPTION 'EXPENSE_SUPPLIER_OWNER_TRIGGER_MISSING';
  END IF;

  v_definition := pg_get_functiondef(v_function_oid);
  IF position('EXPENSE_SUPPLIER_OWNER_MISMATCH' IN v_definition) = 0 THEN
    RAISE EXCEPTION 'EXPENSE_SUPPLIER_OWNER_TRIGGER_GUARD_MISSING';
  END IF;
END
$$;

-- The Sandbox rebuild had accidentally exposed these trigger-only helpers
-- to anon/authenticated; restore the intended least-privilege ACL.
REVOKE ALL ON FUNCTION public._sirevya_expense_supplier_owner() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._sirevya_record_product_cost_history() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._sirevya_expense_supplier_owner() TO postgres, service_role;
GRANT EXECUTE ON FUNCTION public._sirevya_record_product_cost_history() TO postgres, service_role;

COMMIT;
