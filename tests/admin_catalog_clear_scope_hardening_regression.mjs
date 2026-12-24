import assert from 'node:assert/strict';
import fs from 'node:fs';

const migration = fs.readFileSync('supabase/migrations/20261224131500_catalog_clear_scope_hardening.sql','utf8');
const adminUi = fs.readFileSync('scripts/admin_catalog_backup_restore.mjs','utf8');
const historicalV1 = fs.readFileSync('supabase/migrations/20261211171445_admin_catalog_backup_restore_v1.sql','utf8');

assert.match(migration,/REVOKE ALL ON FUNCTION public\\.admin_catalog_clear_v1\\(integer\\) FROM PUBLIC, anon, authenticated, service_role/);
assert.match(migration,/CREATE OR REPLACE FUNCTION public\\.admin_catalog_clear_v2/);
assert.match(migration,/DELETE FROM public\\.products p[\\s\\S]*?WHERE p\\.user_id = v_user_id/);
assert.doesNotMatch(migration,/DELETE\\s+FROM\\s+public\\.storefront_product_combos\\s*;/i);
assert.match(migration,/Shared category-pair rules, sales, reservations and product-cost history remain intact/);
assert.match(adminUi,/rpc\\('admin_catalog_clear_v2'/);
assert.doesNotMatch(adminUi,/rpc\\('admin_catalog_clear_v1'/);
assert.match(historicalV1,/DELETE FROM public\\.storefront_product_combos/,'Documenta por qué se deshabilita el endpoint heredado.');
console.log('PASS catalog clear scope hardening contract');
