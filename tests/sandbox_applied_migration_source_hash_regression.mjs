import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const project = 'supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations';

// MD5 values are fingerprints of the exact SQL stored in
// supabase_migrations.schema_migrations.statements at Sandbox.
// These tests are local-only: no database connection or migration execution.
const appliedSources = [
  ['20261204163529_sandbox_restore_public_coupon_settings_rpc_20261204.sql', '6007bf18123f0af893196b6c9d50f1a2'],
  ['20261204211508_sandbox_restore_public_coupon_settings_rpc.sql', '6007bf18123f0af893196b6c9d50f1a2'],
  ['20261205181721_sandbox_storefront_shipping_policy_20261205.sql', '70b638fb677b1fe491e1f4641a0815a1'],
  ['20261205210347_sandbox_realtime_public_catalog_policies_20261205.sql', '684ecb44b95a4c434cd8fad1f54a84c3'],
  ['20261209203734_sandbox_homepage_presentation_20261209.sql', '6336b4c27b0dbe2d734b6221bf6cf656'],
  ['20261209204557_sandbox_homepage_category_options_20261209.sql', '6311ead63f7a31a32d664f584d2da7d3'],
  ['20261211171135_admin_catalog_backup_restore_v1_sandbox_check.sql', '63f78672891177d60dcb5783ce53cc95'],
  ['20261211171432_admin_catalog_backup_restore_v1_final_sandbox_validation.sql', '1a96825a21c6a6e5a4e6a33358a5e8a2'],
  ['20261213195831_remove_favorites_from_homepage_default.sql', 'ae3611cf7d715cb13cd59eba33798b01'],
];

for (const [filename, expected] of appliedSources) {
  const file = path.join(root, project, filename);
  const actual = createHash('md5').update(readFileSync(file)).digest('hex');
  assert.equal(actual, expected, `${filename} must preserve the exact applied Sandbox SQL source.`);
}

console.log(`PASS: ${appliedSources.length} Sandbox migration files match their recorded applied SQL fingerprints; no database connection or DDL executed.`);
