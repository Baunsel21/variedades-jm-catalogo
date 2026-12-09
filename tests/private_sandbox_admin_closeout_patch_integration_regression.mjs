import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { patchPrivateSandboxAdminInventoryIdempotency } from '../scripts/private_sandbox_admin_inventory_idempotency_patch.mjs';
import { patchPrivateSandboxAdminGalleryOrder } from '../scripts/private_sandbox_admin_gallery_order_patch.mjs';

const rootAdmin = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const expectedSourceSha256 = '620f762bc5c5ae4813cafa7f3d5ad52ed6c867a4567190e44d1b449ad53c081a';
assert.equal(createHash('sha256').update(rootAdmin).digest('hex'), expectedSourceSha256,
  'the repository admin.html source must remain the approved unchanged reference');

const patchedAdmin = patchPrivateSandboxAdminGalleryOrder(patchPrivateSandboxAdminInventoryIdempotency(rootAdmin));
assert.match(patchedAdmin, /p_request_id:pending\.requestId/);
assert.match(patchedAdmin, /payload\}\)\);/);
assert.match(patchedAdmin, /sort_order:nextSortOrder\+i/);
assert.match(patchedAdmin, /order\("sort_order",\{ascending:false\}\)\.limit\(1\)/);

const inlineScripts = [...patchedAdmin.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
  .filter(([, attrs]) => !/\bsrc\s*=|application\/(?:ld\+json|json)/i.test(attrs))
  .map(([, , body]) => body);
assert.ok(inlineScripts.length > 0, 'patched private admin must retain executable scripts');
for (const [index, source] of inlineScripts.entries()) {
  assert.doesNotThrow(() => new vm.Script(source), `patched inline script #${index + 1} must compile`);
}

console.log(`PASS private_sandbox_admin_closeout_patch_integration_regression: parches POS/galería aplicados; ${inlineScripts.length} scripts compilados; admin.html raíz inalterado.`);
