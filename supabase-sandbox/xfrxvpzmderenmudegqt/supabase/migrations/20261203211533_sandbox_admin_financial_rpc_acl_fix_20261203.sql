-- Supabase default privileges grant EXECUTE to service_role for new functions.
-- These browser/admin workflows must be callable only through authenticated RPCs.
BEGIN;

REVOKE ALL ON FUNCTION public._sirevya_record_product_cost_history() FROM service_role;
REVOKE ALL ON FUNCTION public._sirevya_expense_supplier_owner() FROM service_role;
REVOKE ALL ON FUNCTION public._sirevya_history_range_valid(date,date) FROM service_role;
REVOKE ALL ON FUNCTION public.admin_upsert_product_cost(uuid,text,numeric,numeric,numeric,date) FROM service_role;
REVOKE ALL ON FUNCTION public.admin_archive_sales(text) FROM service_role;
REVOKE ALL ON FUNCTION public.admin_restore_latest_sales_archive() FROM service_role;
REVOKE ALL ON FUNCTION public.admin_preview_history_archive(text,date,date) FROM service_role;
REVOKE ALL ON FUNCTION public.admin_archive_sales(date,date,text) FROM service_role;
REVOKE ALL ON FUNCTION public.admin_archive_expenses(date,date,text) FROM service_role;
REVOKE ALL ON FUNCTION public.admin_restore_latest_expenses_archive() FROM service_role;

COMMIT;
