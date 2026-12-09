import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { patchPrivateSandboxAdminGalleryOrder } from '../scripts/private_sandbox_admin_gallery_order_patch.mjs';

const rootAdmin = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const admin = patchPrivateSandboxAdminGalleryOrder(rootAdmin);

function extractFunction(source, name) {
  const marker = `function ${name}(`;
  let start = source.indexOf(marker);
  assert.notEqual(start, -1, `missing ${name}`);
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
  assert.fail(`unclosed function ${name}`);
}

const removeGalleryPhoto = extractFunction(admin, 'eliminarFotoProducto');
new vm.Script(removeGalleryPhoto);

function makeScenario({ deleteResponse, rollbackResponse = { data: { id: 'product-1' }, error: null }, referenceResult = false, removingPrimary = false }) {
  const calls = [];
  const alerts = [];
  const toasts = [];
  const primaryPath = 'products/p1/front.webp';
  const otherPath = 'products/p1/back.webp';
  const selectedPhoto = removingPrimary
    ? { path: primaryPath, isPrimary: true, inGallery: true }
    : { path: otherPath, isPrimary: false, inGallery: true };
  const images = removingPrimary
    ? [selectedPhoto, { path: otherPath, isPrimary: false, inGallery: true }]
    : [{ path: primaryPath, isPrimary: true, inGallery: true }, selectedPhoto];
  const product = { id: 'product-1', name: 'Mock product', image_url: primaryPath };
  const updateResponse = { data: { id: 'product-1' }, error: null };

  function makeQuery(table) {
    const state = { table, operation: '', payload: null, filters: [], selected: '' };
    return {
      update(payload) { state.operation = 'update'; state.payload = payload; return this; },
      delete() { state.operation = 'delete'; return this; },
      eq(column, value) { state.filters.push([column, value]); return this; },
      select(columns) { state.selected = columns; return this; },
      maybeSingle() {
        const isRollback = removingPrimary && state.payload?.image_url === selectedPhoto.path;
        calls.push({ type: isRollback ? 'primary-rollback' : 'primary-update', table, payload: state.payload, filters: state.filters });
        return Promise.resolve(isRollback ? rollbackResponse : updateResponse);
      },
      then(resolve, reject) {
        calls.push({ type: 'gallery-delete', table, filters: state.filters, selected: state.selected });
        return Promise.resolve(deleteResponse).then(resolve, reject);
      },
    };
  }

  const context = vm.createContext({
    adminSessionUserId: 'sandbox-admin',
    adminAuthEpoch: 7,
    adminAuthOperationStillCurrent: (userId, epoch) => userId === 'sandbox-admin' && epoch === 7,
    sb: { from: table => makeQuery(table) },
    editingId: 'product-1',
    editingProductImagesLoadError: null,
    editingProductImages: images,
    editingProductImageLoadToken: 11,
    productos: [product],
    confirm: () => true,
    alert: message => alerts.push(String(message)),
    toast: message => toasts.push(String(message)),
    renderExistingProductPhotoPreview: () => calls.push({ type: 'render' }),
    notifyPublicCatalogChanged: () => calls.push({ type: 'catalog-notify' }),
    adminProductImageHasReference: async () => {
      calls.push({ type: 'reference-check' });
      if (referenceResult instanceof Error) throw referenceResult;
      return referenceResult;
    },
    deleteSingleProductImageFromR2: async (_productId, path) => {
      calls.push({ type: 'r2-delete', path });
    },
    loadExistingProductImages: async () => {
      calls.push({ type: 'reload' });
    },
    console: { error() {}, warn() {} },
  });
  vm.runInContext(removeGalleryPhoto, context);
  return { context, calls, alerts, toasts, product, selectedPhoto, primaryPath, otherPath };
}

const confirmedDelete = makeScenario({
  deleteResponse: { data: [{ image_path: 'products/p1/front.webp' }], error: null },
  referenceResult: false,
  removingPrimary: true,
});
await confirmedDelete.context.eliminarFotoProducto(0);
const updateIndex = confirmedDelete.calls.findIndex(call => call.type === 'primary-update');
const galleryDeleteIndex = confirmedDelete.calls.findIndex(call => call.type === 'gallery-delete');
const referenceIndex = confirmedDelete.calls.findIndex(call => call.type === 'reference-check');
const r2DeleteIndex = confirmedDelete.calls.findIndex(call => call.type === 'r2-delete');
assert.ok(updateIndex >= 0 && updateIndex < galleryDeleteIndex,
  'a primary image reference must move to its replacement before the gallery row is deleted');
assert.ok(galleryDeleteIndex < referenceIndex && referenceIndex < r2DeleteIndex,
  'R2 deletion must wait for both the Supabase reference change and a no-references check');
assert.equal(confirmedDelete.calls[r2DeleteIndex].path, confirmedDelete.primaryPath);
assert.equal(confirmedDelete.product.image_url, confirmedDelete.otherPath,
  'the product record must point to the confirmed replacement after primary removal');
assert.equal(confirmedDelete.context.editingProductImages.length, 1,
  'the editor removes the photo only after Supabase confirms the gallery row');
assert.equal(confirmedDelete.alerts.length, 0);

for (const [label, deleteResponse] of [
  ['delete error', { data: null, error: { message: 'mock RLS denial' } }],
  ['zero affected rows', { data: [], error: null }],
]) {
  const failedDelete = makeScenario({ deleteResponse, removingPrimary: false });
  await failedDelete.context.eliminarFotoProducto(1);
  assert.equal(failedDelete.calls.some(call => call.type === 'r2-delete'), false,
    `${label}: R2 must not be deleted when Supabase did not confirm the gallery reference removal`);
  assert.equal(failedDelete.calls.some(call => call.type === 'reference-check'), false,
    `${label}: reference checks cannot authorize cleanup after a failed database delete`);
  assert.equal(failedDelete.context.editingProductImages.length, 2,
    `${label}: the editor must not remove the unconfirmed gallery item locally`);
  assert.ok(failedDelete.calls.some(call => call.type === 'reload'),
    `${label}: the gallery must be reloaded after the failed operation`);
  assert.equal(failedDelete.alerts.length, 1, `${label}: the admin receives a visible failure`);
}

const confirmedRollback = makeScenario({
  deleteResponse: { data: [], error: null },
  removingPrimary: true,
});
await confirmedRollback.context.eliminarFotoProducto(0);
assert.ok(confirmedRollback.calls.some(call => call.type === 'primary-rollback'),
  'a failed primary-image deletion must attempt to restore and confirm the old primary');
assert.equal(confirmedRollback.calls.some(call => call.type === 'r2-delete'), false,
  'the file must remain when gallery deletion fails, even after a successful primary rollback');
assert.equal(confirmedRollback.alerts.some(message => message.includes('No se pudo confirmar la restauración')), false,
  'a confirmed rollback must not be reported as uncertain');
assert.equal(confirmedRollback.context.editingProductImages.length, 2,
  'a failed gallery deletion must keep both photos in the editor after rollback');

const unconfirmedRollback = makeScenario({
  deleteResponse: { data: [], error: null },
  rollbackResponse: { data: null, error: null },
  removingPrimary: true,
});
await unconfirmedRollback.context.eliminarFotoProducto(0);
assert.ok(unconfirmedRollback.calls.some(call => call.type === 'primary-rollback'),
  'a failed primary-image deletion must request a confirmed rollback row');
assert.equal(unconfirmedRollback.calls.some(call => call.type === 'r2-delete'), false,
  'an unconfirmed primary rollback must never proceed to physical image cleanup');
assert.ok(unconfirmedRollback.alerts.some(message => message.includes('No se pudo confirmar la restauración')),
  'the admin must be told when Supabase does not confirm restoration of the old primary image');
assert.equal(unconfirmedRollback.context.editingProductImages.length, 2,
  'an unconfirmed rollback must keep both gallery entries in the editor');

const stillReferenced = makeScenario({
  deleteResponse: { data: [{ image_path: 'products/p1/back.webp' }], error: null },
  referenceResult: true,
  removingPrimary: false,
});
await stillReferenced.context.eliminarFotoProducto(1);
assert.ok(stillReferenced.calls.some(call => call.type === 'reference-check'),
  'a successful row removal must be followed by a paginated reference check');
assert.equal(stillReferenced.calls.some(call => call.type === 'r2-delete'), false,
  'an object that is still referenced elsewhere must remain in R2');
assert.ok(stillReferenced.alerts.some(message => message.includes('todavía está referenciado')),
  'the admin must be told why the physical object was retained');

const uncertainReferences = makeScenario({
  deleteResponse: { data: [{ image_path: 'products/p1/back.webp' }], error: null },
  referenceResult: new Error('mock reference query timeout'),
  removingPrimary: false,
});
await uncertainReferences.context.eliminarFotoProducto(1);
assert.equal(uncertainReferences.calls.some(call => call.type === 'r2-delete'), false,
  'an uncertain reference query must never trigger physical deletion');
assert.ok(uncertainReferences.alerts.some(message => message.includes('no se envió DELETE a R2')),
  'the admin must be told the file was retained when reference status is unknown');

console.log('PASS private_sandbox_admin_gallery_delete_mock_regression: Supabase confirma la referencia antes de R2; error, cero filas, rollback principal no confirmado, referencias restantes o consulta incierta bloquean el borrado físico.');
