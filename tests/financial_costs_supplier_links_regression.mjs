import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const migration = readFileSync('supabase/migrations/20261116010000_financial_costs_supplier_links.sql', 'utf8');
const policyCleanup = readFileSync('supabase/migrations/20261203212000_expenses_supplier_policy_deduplication.sql', 'utf8');
const sandboxTriggerAcl = readFileSync('supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261203211650_sandbox_admin_trigger_helper_acl_fix_20261203.sql', 'utf8');
const financialScratch = readFileSync('tests/run_financial_costs_supplier_scratch.sh', 'utf8');
const rlsOptimization = readFileSync('supabase/migrations/20261203213000_optimize_rls_initplans.sql', 'utf8');
const sandboxRlsOptimization = readFileSync('supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261203211806_sandbox_optimize_rls_initplans.sql', 'utf8');
const admin = readFileSync('admin.html', 'utf8');
assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.product_cost_profiles/);
assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.product_cost_history/);
assert.match(migration, /purchase_cost numeric\(14,2\)/);
assert.match(migration, /import_cost numeric\(14,2\)/);
assert.match(migration, /other_cost numeric\(14,2\)/);
assert.match(migration, /AFTER INSERT OR UPDATE OF purchase_cost, import_cost, other_cost, effective_from/);
assert.match(migration, /admin_upsert_product_cost/);
assert.match(migration, /EXPENSE_SUPPLIER_OWNER_MISMATCH/);
assert.match(migration, /supplier_id uuid REFERENCES public\.suppliers/);
assert.match(migration, /product_cost_history_admin_read/);
assert.match(migration, /REVOKE ALL ON TABLE public\.product_cost_profiles, public\.product_cost_history FROM PUBLIC, anon, authenticated/);
for (const policy of ['select','insert','update','delete']) {
  assert.match(policyCleanup, new RegExp('DROP POLICY IF EXISTS expenses_admin_supplier_' + policy));
}
assert.match(policyCleanup, /expenses_supplier_owner_guard/);
for (const policy of [
  'admin_history_actions_admin_read',
  'expenses_admin_delete','expenses_admin_insert','expenses_admin_select','expenses_admin_update',
  'product_cost_history_admin_read',
  'product_cost_profiles_admin_delete','product_cost_profiles_admin_insert','product_cost_profiles_admin_select','product_cost_profiles_admin_update',
  'suppliers_admin_delete','suppliers_admin_insert','suppliers_admin_select','suppliers_admin_update'
]) {
  assert.match(rlsOptimization, new RegExp('ALTER POLICY ' + policy));
}
for (const policy of [
  'admin_history_actions_admin_read',
  'clients_admin_delete','clients_admin_insert','clients_admin_select','clients_admin_update',
  'expenses_admin_delete','expenses_admin_insert','expenses_admin_select','expenses_admin_update',
  'inventory_movements_admin_read',
  'product_cost_history_admin_read',
  'product_cost_profiles_admin_delete','product_cost_profiles_admin_insert','product_cost_profiles_admin_select','product_cost_profiles_admin_update',
  'sales_admin_read',
  'suppliers_admin_delete','suppliers_admin_insert','suppliers_admin_select','suppliers_admin_update'
]) {
  assert.match(sandboxRlsOptimization, new RegExp('ALTER POLICY ' + policy));
}
assert.match(rlsOptimization, /\(SELECT public\.is_store_admin\(\)\)/);
assert.match(rlsOptimization, /\(SELECT auth\.uid\(\)\)/);
assert.match(sandboxRlsOptimization, /\(SELECT public\.is_store_admin\(\)\)/);
assert.match(sandboxRlsOptimization, /\(SELECT auth\.uid\(\)\)/);
assert.ok(sandboxRlsOptimization.includes('AND EXISTS (SELECT 1 FROM public.products p'));
assert.ok(rlsOptimization.includes('AND EXISTS (SELECT 1 FROM public.products p'));
assert.match(rlsOptimization, /p\.user_id = \(SELECT auth\.uid\(\)\)/);
assert.match(sandboxRlsOptimization, /p\.user_id = \(SELECT auth\.uid\(\)\)/);
assert.match(policyCleanup, /EXPENSE_SUPPLIER_OWNER_MISMATCH/);
assert.ok(policyCleanup.includes('REVOKE ALL ON FUNCTION public._sirevya_expense_supplier_owner() FROM PUBLIC, anon, authenticated, service_role;'));
assert.ok(policyCleanup.includes('REVOKE ALL ON FUNCTION public._sirevya_record_product_cost_history() FROM PUBLIC, anon, authenticated, service_role;'));
assert.doesNotMatch(policyCleanup, /GRANT EXECUTE ON FUNCTION public\._sirevya_(?:expense_supplier_owner|record_product_cost_history)\(\)[^;]*service_role/);
assert.ok(sandboxTriggerAcl.includes('REVOKE ALL ON FUNCTION public._sirevya_expense_supplier_owner() FROM PUBLIC, anon, authenticated, service_role;'));
assert.ok(sandboxTriggerAcl.includes('REVOKE ALL ON FUNCTION public._sirevya_record_product_cost_history() FROM PUBLIC, anon, authenticated, service_role;'));
assert.ok(financialScratch.includes('20261116030000_restrict_financial_trigger_functions.sql'), 'the PostgreSQL scratch test must reproduce the earlier service_role grants before applying the final revocation.');
assert.match(financialScratch, /has_function_privilege\('service_role','public\._sirevya_expense_supplier_owner\(\)','EXECUTE'\)/);
assert.match(financialScratch, /has_function_privilege\('service_role','public\._sirevya_record_product_cost_history\(\)','EXECUTE'\)/);
assert.ok(financialScratch.includes('expect_sql_error "service_role expense owner trigger rejects mismatched supplier"'));
assert.ok(financialScratch.includes('PASS service_role cost-history trigger recorded INSERT and UPDATE'));
assert.match(admin, /id="gProveedor"/);
assert.match(admin, /supplier_id:supplierId/);
assert.match(admin, /filtroGastosProveedor/);
console.log('financial_costs_supplier_links_regression: PASS (candidate schema, historical snapshots, supplier owner guard, admin selectors)');
