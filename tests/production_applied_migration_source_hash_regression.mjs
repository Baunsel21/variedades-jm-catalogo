import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// MD5 values were read from the exact SQL source stored in
// supabase_migrations.schema_migrations.statements for Production.
// This test checks only local migration source bytes; it never connects to Supabase.
const appliedSources = [
  ['20261214001519_public_catalog_rpc_cleanup_separation.sql', 'd4c8eb925270baa1fc788a17da2bae55'],
  ['20261213164053_revoke_anon_combo_admin_list_access.sql', 'd615e3fe363caf8ed256e3ee9474c6af'],
  ['20261112015220_20261114010000_web_order_tracking_and_change_log.sql', '462341195b26097ac5ecf5005124d450'],
  ['20261114175050_admin_suppliers_expenses.sql', 'fbfe6d3c8c8cdc78c3a6dadad1ac1e8a'],
  ['20261210131233_enable_editorial_homepage_carousel.sql', '10a2032a8643b9d669b925508a41c1fa'],
  ['20261210165616_public_catalog_readonly_seo_rpc.sql', '4634cca44809588cc75fd2cb206e94fa'],
  ['20261108012529_disable_legacy_business_reset.sql', 'd540dcaf4aa0766083d8b59741bc03c4'],
  ['20261211024733_homepage_admin_legacy_contract_compat_20261211.sql', '32319875db76cd59594e60f8dea3a253'],
  ['20261224182527_reject_non_finite_admin_amounts_20261224.sql', 'ece97cd6a2ce1e022a0610d2afd49de9'],
];

for (const [filename, expected] of appliedSources) {
  const file = path.join(root, 'supabase', 'migrations', filename);
  const actual = createHash('md5').update(readFileSync(file)).digest('hex');
  assert.equal(actual, expected, `${filename} must preserve the exact applied Production SQL source.`);
}

console.log(`PASS: ${appliedSources.length} Production migration files match the remote applied SQL fingerprints; no database connection or DDL executed.`);
