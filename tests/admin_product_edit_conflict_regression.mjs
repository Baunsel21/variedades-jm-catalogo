import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { patchPrivateSandboxAdminSaveConfirmation } from '../scripts/private_sandbox_admin_save_confirmation_patch.mjs';
import { patchPrivateSandboxProductEditConflictGuard } from '../scripts/private_sandbox_admin_product_edit_conflict_patch.mjs';

const rootAdmin = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const confirmedSaveAdmin = patchPrivateSandboxAdminSaveConfirmation(rootAdmin);
const privateAdmin = patchPrivateSandboxProductEditConflictGuard(confirmedSaveAdmin);

assert.ok(rootAdmin.includes('async function guardarProducto(agregarOtro=false){'),
  'the root admin remains the unmodified source file');
assert.ok(privateAdmin.includes('await assertAdminProductEditSnapshotUnchanged(originalProductId,previousProduct,isCurrent)'),
  'the existing-product flow checks the editor snapshot before its first update');
assert.ok(privateAdmin.indexOf('await assertAdminProductEditSnapshotUnchanged(originalProductId,previousProduct,isCurrent)') <
  privateAdmin.indexOf('.from("products").update(obj)'),
  'the stale snapshot guard precedes the product UPDATE');
assert.ok(privateAdmin.includes("select(fields.join(','))"),
  'the guard compares all product edit fields with a fresh database read');
assert.ok(privateAdmin.includes("error.code = 'PRODUCT_EDIT_CONFLICT'"),
  'stale and deleted product conflicts receive a distinct error code');
assert.ok(privateAdmin.includes('error?.code!=="PRODUCT_EDIT_CONFLICT"'),
  'a pre-write conflict does not claim that the product might already have been saved');
assert.ok(privateAdmin.includes('sb.from("products").select("*").eq("id",originalProductId).maybeSingle()'),
  'the fallback snapshot query retrieves every field needed for comparison');

function extractFunction(source, name) {
  const marker = `async function ${name}(`;
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, `missing ${name}`);
  const open = source.indexOf('{', start);
  let depth = 0, quote = '', escaped = false, lineComment = false, blockComment = false;
  for (let index = open; index < source.length; index += 1) {
    const ch = source[index], next = source[index + 1];
    if (lineComment) { if (ch === '\n') lineComment = false; continue; }
    if (blockComment) { if (ch === '*' && next === '/') { blockComment = false; index += 1; } continue; }
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (ch === '\\') { escaped = true; continue; }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '/' && next === '/') { lineComment = true; index += 1; continue; }
    if (ch === '/' && next === '*') { blockComment = true; index += 1; continue; }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
    if (ch === '{') depth += 1;
    if (ch === '}') { depth -= 1; if (depth === 0) return source.slice(start, index + 1); }
  }
  assert.fail(`unclosed function ${name}`);
}

const helper = extractFunction(privateAdmin, 'assertAdminProductEditSnapshotUnchanged');
const snapshot = {
  code: 'COR-001',
  name: 'Corset demo',
  category: 'Corsets',
  quantity: 8,
  cost_price: 25000,
  sale_price: 50000,
  colors: ['Negro'],
  sizes: ['M'],
  variants: [{ color: 'Negro', size: 'M', stock: 8, image_path: 'products/demo/m.webp' }],
  location: 'Bodega',
  description: 'Descripción',
  size_guide: '',
  size_guide_image: '',
  image_url: 'products/demo/main.webp'
};
function contextFor({ data = snapshot, error = null, active = true } = {}) {
  let calls = 0, selectColumns = '';
  const context = vm.createContext({
    sb: {
      from(table) {
        assert.equal(table, 'products');
        return {
          select(columns) {
            selectColumns = columns;
            return {
              eq(column, value) {
                assert.equal(column, 'id');
                assert.equal(value, 'product-1');
                return { maybeSingle: async () => { calls += 1; return { data, error }; } };
              }
            };
          }
        };
      }
    }
  });
  vm.runInContext(helper, context);
  return {
    call: () => context.assertAdminProductEditSnapshotUnchanged('product-1', snapshot, () => active),
    calls: () => calls,
    columns: () => selectColumns
  };
}

const unchanged = contextFor();
assert.equal(await unchanged.call(), true, 'unchanged product snapshot may be saved');
assert.equal(unchanged.calls(), 1);
const sameDataDifferentObjectKeyOrder = contextFor({
  data: {
    ...snapshot,
    variants: [{
      image_path: 'products/demo/m.webp',
      stock: 8,
      size: 'M',
      color: 'Negro'
    }]
  }
});
assert.equal(await sameDataDifferentObjectKeyOrder.call(), true,
  'the same nested variant data must not be treated as a conflict solely because object keys arrived in a different order');
const changedArrayOrder = contextFor({
  data: {
    ...snapshot,
    colors: ['Rojo', 'Negro']
  }
});
await assert.rejects(changedArrayOrder.call(), error =>
  error.code === 'PRODUCT_EDIT_CONFLICT' && error.changedFields.includes('colors'),
  'array order remains significant because product color/variant ordering can affect the editor');
assert.match(unchanged.columns(), /quantity/);
assert.match(unchanged.columns(), /variants/);
assert.match(unchanged.columns(), /image_url/);

const concurrentlyEdited = contextFor({ data: { ...snapshot, sale_price: 55000 } });
await assert.rejects(concurrentlyEdited.call(), error =>
  error.code === 'PRODUCT_EDIT_CONFLICT' && error.changedFields.includes('sale_price') &&
  /otra sesión/.test(error.message),
  'a product modified in another session must not be overwritten'
);

const deleted = contextFor({ data: null });
await assert.rejects(deleted.call(), error => error.code === 'PRODUCT_EDIT_CONFLICT',
  'a product deleted while the editor was open must not be recreated by an UPDATE');

const readFailure = contextFor({ error: { message: 'network unavailable' } });
await assert.rejects(readFailure.call(), error => error.code === 'PRODUCT_EDIT_SNAPSHOT_CHECK_FAILED',
  'a failed preflight read blocks the edit rather than silently overwriting');

const staleAuth = contextFor({ active: false });
assert.equal(await staleAuth.call(), false, 'an expired admin operation cannot continue after the snapshot read');

const missingSnapshot = vm.createContext({ sb: {} });
vm.runInContext(helper, missingSnapshot);
await assert.rejects(
  () => missingSnapshot.assertAdminProductEditSnapshotUnchanged('product-1', { id: 'product-1' }, () => true),
  error => error.code === 'PRODUCT_EDIT_CONFLICT'
);

console.log('PASS admin_product_edit_conflict_regression: fresh snapshot check, unchanged rows, concurrent edits, deleted products, read failures, auth fencing and private-only source transform.');
