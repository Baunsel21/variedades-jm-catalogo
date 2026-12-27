import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sources = [
  ['20261227032505_sirevya_runtime_secret_bootstrap_once.sql', '7651e84c04f019535198d6834c22b402'],
  ['20261227032526_drop_sirevya_runtime_secret_bootstrap_once.sql', 'fe32049cde0b36373a5c6bfd70bf05f5'],
];

for (const [filename, expected] of sources) {
  const file = path.join(root, 'docs', 'deployment', 'applied-migration-sources', filename);
  const actual = createHash('md5').update(readFileSync(file)).digest('hex');
  assert.equal(actual, expected, `${filename} must match the exact historical SQL applied in both environments.`);
}

console.log(`PASS: ${sources.length} one-time runtime-secret migrations are archived with exact Production/Sandbox SQL fingerprints; no database connection or DDL executed.`);
