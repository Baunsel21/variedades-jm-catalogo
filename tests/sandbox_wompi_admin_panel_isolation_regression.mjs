import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const panelPath = path.join(root, 'sandbox', 'admin-wompi-recovery.html');
const generatorPath = path.join(root, 'scripts', 'generate_product_seo.mjs');

assert.equal(
  existsSync(panelPath),
  false,
  'the authenticated Sandbox recovery panel must not be published from the main Pages branch',
);

const generator = readFileSync(generatorPath, 'utf8');
assert.doesNotMatch(
  generator,
  /admin-wompi-recovery\.html/,
  'the public SEO/Pages generator must never copy the private recovery panel',
);
assert.match(generator, /async function copySandboxStaticFiles/);
assert.match(generator, /await copySandboxStaticFiles\(resolvedRoot, resolvedOut\)/);

console.log('PASS sandbox_wompi_admin_panel_isolation_regression: recovery panel is absent from the Pages main tree and explicitly excluded from the public static generator.');
