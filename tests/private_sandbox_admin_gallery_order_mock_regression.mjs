import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { patchPrivateSandboxAdminGalleryOrder } from '../scripts/private_sandbox_admin_gallery_order_patch.mjs';

const rootAdmin = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const patchedAdmin = patchPrivateSandboxAdminGalleryOrder(rootAdmin);
const start = patchedAdmin.indexOf('async function uploadProductImages(');
const end = patchedAdmin.indexOf('\nlet productPreviewObjectUrls=', start);
assert.ok(start >= 0 && end > start, 'the patched product gallery uploader must be extractable');
const uploader = patchedAdmin.slice(start, end);
new vm.Script(uploader);

async function runUpload(sortOrderResponse) {
  const queries = [];
  let insertedRows = [];
  const uploadedKeys = [];
  function makeQuery(table) {
    const state = { table, fields: '', filters: [], orderBy: null, limit: null, insertRows: null };
    const query = {
      select(fields) { state.fields = fields; return this; },
      eq(column, value) { state.filters.push([column, value]); return this; },
      in(column, values) { state.filters.push([column, values]); return this; },
      order(column, options) { state.orderBy = [column, options]; return this; },
      limit(value) { state.limit = value; return this; },
      insert(rows) { state.insertRows = JSON.parse(JSON.stringify(rows)); return this; },
      then(resolve, reject) {
        queries.push(JSON.parse(JSON.stringify(state)));
        let response;
        if (state.insertRows) {
          insertedRows = state.insertRows;
          response = { data: state.insertRows.map(row => ({ image_path: row.image_path })), error: null };
        } else if (state.fields === 'sort_order') {
          response = sortOrderResponse;
        } else if (state.limit === 1 && state.fields === 'image_path') {
          response = { data: [], error: null };
        } else if (state.filters.some(([column]) => column === 'image_path')) {
          response = { data: insertedRows.map(row => ({ image_path: row.image_path })), error: null };
        } else {
          response = { data: [], error: null };
        }
        return Promise.resolve(response).then(resolve, reject);
      },
    };
    return query;
  }
  const context = {
    sb: { from: table => makeQuery(table) },
    ensureAdminOperationCurrent: () => undefined,
    isMissingTableError: () => false,
    setProductPhotoState: () => undefined,
    uploadFileFingerprint: async file => file.fingerprint,
    uploadImageToR2: async path => { uploadedKeys.push(path); return { key: path }; },
    imageObjectKey: value => String(value || ''),
    toast: () => undefined,
  };
  vm.createContext(context);
  vm.runInContext(uploader, context);
  let added = null;
  let error = null;
  try {
    added = await context.uploadProductImages(
      'product-1',
      [
        { name: 'front.webp', fingerprint: 'aaa111' },
        { name: 'back.webp', fingerprint: 'bbb222' },
      ],
      'sandbox-admin-1',
      () => true,
      new Set(),
    );
  } catch (caught) {
    error = caught;
  }
  return { queries, insertedRows, uploadedKeys, added, error };
}

const success = await runUpload({ data: [{ sort_order: 4 }], error: null });
assert.equal(success.queries[0].fields, 'image_path', 'the optional gallery table must be probed before upload');
assert.equal(success.queries[1].fields, 'sort_order', 'the latest persisted order must be read before uploading new gallery files');
assert.deepEqual(success.queries[1].orderBy, ['sort_order', { ascending: false }]);
assert.deepEqual(success.insertedRows.map(row => row.sort_order), [5, 6], 'the new batch must follow the existing maximum sort_order');
assert.deepEqual(JSON.parse(JSON.stringify(success.added.map(row => row.sort_order))), [5, 6]);
assert.equal(success.uploadedKeys.length, 2, 'a confirmed order read allows the two selected files to upload');
assert.ok(success.queries.every(query => query.table === 'product_images'));

const failedRead = await runUpload({ data: null, error: { message: 'mock order read denied' } });
assert.ok(failedRead.error?.message.includes('No se pudo comprobar el orden actual'),
  'an order-read error must stop the gallery operation with an explicit message');
assert.equal(failedRead.uploadedKeys.length, 0, 'do not upload to R2 if the persisted gallery order is unknown');
assert.equal(failedRead.insertedRows.length, 0, 'do not insert references after an unconfirmed order read');
assert.equal(failedRead.queries.some(query => query.insertRows), false, 'an order-read failure must precede all gallery inserts');

console.log('PASS private_sandbox_admin_gallery_order_mock_regression: el lote se anexa después de sort_order=4 y una lectura fallida detiene la carga antes de R2 y Supabase.');
