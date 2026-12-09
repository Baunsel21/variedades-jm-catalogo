import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { patchPrivateSandboxAdminSaveConfirmation } from '../scripts/private_sandbox_admin_save_confirmation_patch.mjs';

const adminPath = process.env.SIREVYA_VARIANT_ADMIN_PATH || 'dist/private-sandbox-admin/admin.html';
const admin = fs.readFileSync(adminPath, 'utf8');


const rootAdminSource = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const patchedAdmin = patchPrivateSandboxAdminSaveConfirmation(rootAdminSource);
assert.ok(patchedAdmin.includes('.update(obj).eq("id",originalProductId).select("id").maybeSingle()'),
  'editing a product must request the affected row from PostgREST');
assert.ok(patchedAdmin.includes('if(!updatedProduct?.id)throw new Error("Supabase no confirmó'),
  'an update with no returned row must stop before success and preserve the form');
assert.equal((patchedAdmin.match(/update\\(\\{variants:updatedVariants,quantity:totalVariantStock\\(updatedVariants\\)\\}\\)[^;]*\\.select\\("id"\\)\\.maybeSingle\\(\\)/g)||[]).length, 2,
  'both edit and create variant-photo persistence paths must confirm the affected product row');
assert.ok(patchedAdmin.indexOf('if(!updatedProduct?.id)') < patchedAdmin.indexOf('toast("Producto actualizado correctamente")'),
  'product edit success must be reachable only after the row confirmation');
assert.ok(rootAdminSource.includes('const {error}=await sb.from("products").update(obj).eq("id",originalProductId);'),
  'the public root admin source remains unchanged; only the private builder applies the patch');

function extractFunction(source, name) {
  const marker = `function ${name}(`;
  let start = source.indexOf(marker);
  assert.notEqual(start, -1, `Private Sandbox admin is missing ${name}`);
  if (source.slice(start - 6, start) === 'async ') start -= 6;
  const open = source.indexOf('{', start);
  let depth = 0;
  let quote = '';
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (let index = open; index < source.length; index += 1) {
    const char = source[index];
    const next = source[index + 1];
    if (lineComment) {
      if (char === '\n') lineComment = false;
      continue;
    }
    if (blockComment) {
      if (char === '*' && next === '/') { blockComment = false; index += 1; }
      continue;
    }
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (char === '\\') { escaped = true; continue; }
      if (char === quote) quote = '';
      continue;
    }
    if (char === '/' && next === '/') { lineComment = true; index += 1; continue; }
    if (char === '/' && next === '*') { blockComment = true; index += 1; continue; }
    if (char === '"' || char === "'" || char === '`') { quote = char; continue; }
    if (char === '{') depth += 1;
    if (char === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, index + 1);
    }
  }
  assert.fail(`Unclosed function ${name}`);
}

for (const text of [
  'Reasignar variantes y conservar stock',
  'function reassignHiddenAdminVariants()',
  'La combinación de destino ya tiene otra fotografía',
  'el stock y las fotos compatibles se conservaron'
]) assert.ok(admin.includes(text), `Private Sandbox bundle misses ${text}`);

const dependencies = [
  'variantKey', 'normalizeVariantText', 'normalizeVariantHex', 'parseVariants',
  'normalizeAdminColorName', 'adminVariantHasProtectedData', 'adminVariantKeyCollisions',
  'hiddenAdminVariantsWithData', 'collectVariantDraft'
].map(name => extractFunction(admin, name));

const legacyAlias = [
  { color: '', size: 'M', stock: 4, image_path: 'products/synthetic/no-color.jpg' },
  { color: 'Sin color', size: 'M', stock: 4, image_path: 'products/synthetic/legacy-no-color.jpg' }
];
const collisionContext = vm.createContext({});
vm.runInContext([...dependencies.slice(0, 7), dependencies[7]].join('\n'), collisionContext);
assert.equal(collisionContext.adminVariantKeyCollisions(legacyAlias).length, 1,
  'blank color and its legacy “Sin color” alias must block a silent Map collision');
assert.deepEqual(JSON.parse(JSON.stringify(collisionContext.hiddenAdminVariantsWithData(
  [{ color: 'Sin color', size: 'M', stock: 4, image_path: 'products/synthetic/legacy-m.jpg' }],
  [{ color: '', size: 'M', stock: 4, image_path: 'products/synthetic/legacy-m.jpg' }]
))), [], 'a visible uncolored size keeps its legacy stock and photo in the active grid');

const legacyPhoto = 'products/synthetic/legacy-no-color-m.jpg';
const legacyContext = vm.createContext({
  document: { querySelectorAll: selector => selector === '#variantEditorRows .variantAdminStock'
    ? [{ dataset: { varColor: '', varSize: 'M' }, value: '4' }] : [] },
  variantDraft: [],
  variantMemory: [{ color: 'Sin color', size: 'M', stock: 4, image_path: legacyPhoto }],
  variantEditorCollisionError: ''
});
vm.runInContext([...dependencies.slice(0, 5), dependencies[6], extractFunction(admin, 'adminVariantCollisionMessage'), dependencies[8]].join('\n'), legacyContext);
assert.deepEqual(JSON.parse(JSON.stringify(legacyContext.collectVariantDraft())), [
  { color: '', size: 'M', stock: 4, image_path: legacyPhoto }
], 'the draft maps the legacy alias to the active blank-color key exactly once');
assert.deepEqual(JSON.parse(JSON.stringify(legacyContext.variantMemory)), [
  { color: '', size: 'M', stock: 4, image_path: legacyPhoto }
], 'the temporary memory neither duplicates the stock nor loses its photo');

function makeReassignmentContext({ promptAnswer = '1', confirmAnswer = true, sourcePhoto = 'products/synthetic/legacy-m.jpg', targetPhoto = '' } = {}) {
  const rows = [{ dataset: { varColor: 'Rojo', varSize: 'M' }, value: '2' }];
  const memory = [
    { color: 'Sin color', size: 'M', stock: 4, image_path: sourcePhoto },
    { color: 'Rojo', size: 'M', stock: 2, image_path: targetPhoto }
  ];
  const context = vm.createContext({
    document: { querySelectorAll: selector => selector === '#variantEditorRows .variantAdminStock' ? rows : [] },
    variantDraft: [{ color: 'Rojo', size: 'M', stock: 2, image_path: targetPhoto }],
    variantMemory: structuredClone(memory),
    variantEditorCollisionError: '',
    collectVariantDraft: () => [{ color: 'Rojo', size: 'M', stock: 2, image_path: targetPhoto }],
    prompt: () => promptAnswer,
    confirm: () => confirmAnswer,
    alert() {},
    renderVariantEditor() {},
    updateAdminVariantTotal() {},
    toast() {}
  });
  vm.runInContext([
    ...dependencies.slice(0, 5), dependencies[6], dependencies[5],
    extractFunction(admin, 'reassignHiddenAdminVariants')
  ].join('\n'), context);
  return { context, memory };
}

const transfer = makeReassignmentContext();
assert.equal(transfer.context.reassignHiddenAdminVariants(), true);
assert.deepEqual(JSON.parse(JSON.stringify(transfer.context.variantMemory)), [
  { color: 'Rojo', size: 'M', stock: 6, image_path: 'products/synthetic/legacy-m.jpg' }
], 'explicit reassignment adds stock and preserves a compatible variant photo');

const cancelled = makeReassignmentContext({ promptAnswer: null });
assert.equal(cancelled.context.reassignHiddenAdminVariants(), false);
assert.deepEqual(JSON.parse(JSON.stringify(cancelled.context.variantMemory)), cancelled.memory,
  'cancelling target selection leaves all stock and photo references unchanged');

const photoConflict = makeReassignmentContext({ targetPhoto: 'products/synthetic/red-m.jpg' });
assert.equal(photoConflict.context.reassignHiddenAdminVariants(), false);
assert.deepEqual(JSON.parse(JSON.stringify(photoConflict.context.variantMemory)), photoConflict.memory,
  'a distinct existing target photo is never overwritten or unlinked implicitly');

console.log('PASS private_sandbox_admin_variant_safety_regression: Sandbox-only source guard, confirmed-row product/variant saves, legacy alias normalization, explicit stock/photo transfer, cancellation and conflicting-photo protection.');
