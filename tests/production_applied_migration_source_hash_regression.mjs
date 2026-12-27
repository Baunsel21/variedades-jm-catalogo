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
];

for (const [filename, expected] of appliedSources) {
  const file = path.join(root, 'supabase', 'migrations', filename);
  const actual = createHash('md5').update(readFileSync(file)).digest('hex');
  assert.equal(actual, expected, `${filename} must preserve the exact applied Production SQL source.`);
}

console.log(`PASS: ${appliedSources.length} Production migration files match the remote applied SQL fingerprints; no database connection or DDL executed.`);
