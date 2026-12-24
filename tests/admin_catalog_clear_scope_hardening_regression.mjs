import assert from 'node:assert/strict';
import fs from 'node:fs';

const migration = fs.readFileSync('supabase/migrations/20261224131500_catalog_clear_scope_hardening.sql','utf8');
const adminUi = fs.readFileSync('scripts/admin_catalog_backup_restore.mjs','utf8');
const historicalV1 = fs.readFileSync('supabase/migrations/20261211171445_admin_catalog_backup_restore_v1.sql','utf8');

assert.ok(migration.includes('REVOKE ALL ON FUNCTION public.admin_catalog_clear_v1(integer) FROM PUBLIC, anon, authenticated, service_role'));
assert.ok(migration.includes('CREATE OR REPLACE FUNCTION public.admin_catalog_clear_v2'));
assert.ok(migration.includes('DELETE FROM public.products p'));
assert.ok(!/DELETE\\s+FROM\\s+public\\.storefront_product_combos\\s*;/i.test(migration));
assert.ok(migration.includes('Shared category-pair rules, sales, reservations and product-cost history remain intact'));
assert.ok(adminUi.includes("rpc('admin_catalog_clear_v2'"));
assert.ok(!adminUi.includes("rpc('admin_catalog_clear_v1'"));
assert.ok(historicalV1.includes('DELETE FROM public.storefront_product_combos'));
console.log('PASS catalog clear scope hardening contract');
