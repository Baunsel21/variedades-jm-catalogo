-- These functions are trigger-only helpers, not callable RPCs.
-- Remove Supabase default EXECUTE grants from every browser/service role.
BEGIN;

REVOKE ALL ON FUNCTION public._sirevya_record_product_cost_history() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._sirevya_expense_supplier_owner() FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
