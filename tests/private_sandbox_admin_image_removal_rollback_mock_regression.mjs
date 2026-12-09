import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { patchPrivateSandboxAdminGalleryOrder } from '../scripts/private_sandbox_admin_gallery_order_patch.mjs';

const rootAdmin = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const patchedAdmin = patchPrivateSandboxAdminGalleryOrder(rootAdmin);
const start = patchedAdmin.indexOf('async function eliminarFotoProducto(');
const end = patchedAdmin.indexOf('\nasync function uploadSizeGuidePhoto(', start);
assert.ok(start >= 0 && end > start, 'the patched product-photo deletion handler must be extractable');
const handler = patchedAdmin.slice(start, end);
new vm.Script(handler);

const updates = [];
const deletes = [];
const alerts = [];
let galleryReloads = 0;

function makeQuery(table) {
  const state = { table, operation: '', payload: null, filters: [], fields: '' };
  const query = {
    update(payload) { state.operation = 'update'; state.payload = structuredClone(payload); return this; },
    delete() { state.operation = 'delete'; return this; },
    eq(column, value) { state.filters.push([column, value]); return this; },
    select(fields) { state.fields = fields; return this; },
    maybeSingle() { return resolveQuery(state); },
    then(resolve, reject) { return resolveQuery(state).then(resolve, reject); },
  };
  return query;
}

function resolveQuery(state) {
  if (state.table === 'products' && state.operation === 'update') {
    updates.push(state);
    if (updates.length === 1) return Promise.resolve({ data: { id: 'product-1' }, error: null });
    return Promise.resolve({ data: null, error: null });
  }
  if (state.table === 'product_images' && state.operation === 'delete') {
    deletes.push(state);
    return Promise.resolve({ data: [], error: null });
  }
  return Promise.resolve({ data: [], error: null });
}

const product = { id: 'product-1', name: 'Producto de prueba', image_url: 'old-primary.webp' };
const gallery = [
  { path: 'old-primary.webp', isPrimary: true, inGallery: true },
  { path: 'next-primary.webp', isPrimary: false, inGallery: true },
];
const context = {
  sb: { from: table => makeQuery(table) },
  adminSessionUserId: 'user-1',
  adminAuthEpoch: 1,
  adminAuthOperationStillCurrent: () => true,
  editingId: 'product-1',
  editingProductImagesLoadError: null,
  editingProductImageLoadToken: 9,
  editingProductImages: gallery,
  productos: [product],
  confirm: () => true,
  alert: message => alerts.push(String(message)),
  toast: () => undefined,
  console: { error() {}, warn() {} },
  loadExistingProductImages: async () => { galleryReloads += 1; },
};
vm.createContext(context);
vm.runInContext(handler, context, { filename: 'private-sandbox-image-removal.js' });
await context.eliminarFotoProducto(0);

assert.equal(updates.length, 2, 'the primary change and rollback must both reach the mocked products table');
assert.deepEqual(updates.map(row => row.payload.image_url), ['next-primary.webp', 'old-primary.webp']);
assert.equal(updates[1].fields, 'id', 'the private patch must request a returned id for rollback confirmation');
assert.equal(deletes.length, 1, 'the gallery delete is attempted before recovery from the simulated zero-row result');
assert.equal(galleryReloads, 1, 'the editor reloads its gallery after the unconfirmed rollback');
assert.ok(alerts.some(message => message.includes('No se pudo confirmar la restauración de la foto principal')),
  'an unconfirmed rollback must produce an explicit warning instead of being reported as restored');
assert.equal(product.image_url, 'old-primary.webp', 'the local product snapshot must not claim the new primary was saved');
assert.equal(gallery.length, 2, 'a failed gallery deletion must not remove the photo from local editor state');

console.log('PASS private_sandbox_admin_image_removal_rollback_mock_regression: un rollback sin fila confirmada detiene el borrado y avisa; no usa R2 ni Supabase reales.');
