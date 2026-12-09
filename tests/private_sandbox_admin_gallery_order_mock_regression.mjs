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

const queries = [];
let insertedRows = [];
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
        response = { data: [{ sort_order: 4 }], error: null };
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
  uploadImageToR2: async path => ({ key: path }),
  imageObjectKey: value => String(value || ''),
  toast: () => undefined,
};
vm.createContext(context);
vm.runInContext(uploader, context);
const isCurrent = () => true;
const files = [
  { name: 'front.webp', fingerprint: 'aaa111' },
  { name: 'back.webp', fingerprint: 'bbb222' },
];
const added = await context.uploadProductImages('product-1', files, 'sandbox-admin-1', isCurrent, new Set());

assert.equal(queries[0].fields, 'image_path', 'the optional gallery table must be probed before upload');
assert.equal(queries[1].fields, 'sort_order', 'the latest persisted order must be read before uploading new gallery files');
assert.deepEqual(queries[1].orderBy, ['sort_order', { ascending: false }]);
assert.deepEqual(insertedRows.map(row => row.sort_order), [5, 6], 'the new batch must follow the existing maximum sort_order');
assert.deepEqual(JSON.parse(JSON.stringify(added.map(row => row.sort_order))), [5, 6]);
assert.ok(queries.every(query => query.table === 'product_images'));
console.log('PASS private_sandbox_admin_gallery_order_mock_regression: el lote nuevo consulta el último orden y se anexa después de sort_order=4.');
