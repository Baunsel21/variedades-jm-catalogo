import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appliedSources = [
  ['20261227031747_whatsapp_public_product_details_guarded.sql', '0443e4ad965534d295279d6d270301a0'],
  ['20261227031849_revoke_legacy_public_product_details_rpc.sql', 'f0b71fd486a246afa86f982428ad92ca'],
];

for (const [filename, expected] of appliedSources) {
  const file = path.join(root, 'docs', 'deployment', 'applied-migration-sources', filename);
  const actual = createHash('md5').update(readFileSync(file)).digest('hex');
  assert.equal(actual, expected, `${filename} must match the exact SQL source applied in both Supabase environments.`);
}

console.log(`PASS: ${appliedSources.length} public product details migrations match exact Production and Sandbox SQL fingerprints; no database connection or DDL executed.`);
