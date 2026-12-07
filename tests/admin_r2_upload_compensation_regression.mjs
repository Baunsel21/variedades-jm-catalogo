import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const admin = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');

function extractFunction(source, name) {
  let start = source.indexOf(`async function ${name}(`);
  if (start < 0) start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `missing function ${name}`);
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, index + 1);
    }
  }
  assert.fail(`unclosed function ${name}`);
}

const declarations = [
  "let adminSessionUserId='authorized-admin',adminAuthEpoch=3,adminAuthorized=true;",
  'const __state={pages:{},calls:[],deleteCalls:0,authorizationCalls:0,orders:{wompi:{data:[],error:null},cod:{data:[],error:null}},archives:{data:[],error:null},rpcResponses:{},rpcCalls:[],orderCalls:[],archiveCalls:0};',
  'function adminAuthOperationStillCurrent(userId,epoch){return adminAuthorized&&userId===adminSessionUserId&&epoch===adminAuthEpoch}',
  extractFunction(admin, 'ensureAdminOperationCurrent'),
  extractFunction(admin, 'captureAdminOperationContext'),
  'async function assertCurrentAdminAuthorization(userId,epoch){__state.authorizationCalls++;if(!adminAuthOperationStillCurrent(userId,epoch))throw new Error("authorization/session unavailable")}',
  'function imageObjectKey(value){return String(value||"").trim()}',
  'function parseVariants(value){if(Array.isArray(value))return value;try{return JSON.parse(value||"[]")}catch{return []}}',
  'function isMissingTableError(error,table){return ["42P01","PGRST205"].includes(error?.code)&&table==="product_images"}',
  'const sb={from(table){return{select(){const query={order(column,options){__state.calls.push({table,order:column,ascending:options?.ascending});return query},range(start,end){__state.calls.push({table,start,end});const pages=__state.pages[table]||{};return Promise.resolve(pages[start]||{data:[],error:null})}};return query}}},rpc(name,args){__state.rpcCalls.push({name,args});return Promise.resolve(__state.rpcResponses[name]??{data:[],error:null})}};',
  extractFunction(admin, 'fetchAllAdminOrderRows'),
  extractFunction(admin, 'fetchAllOrderArchiveEntries'),
  'async function deleteSingleProductImageFromR2(productId,key,isCurrent){ensureAdminOperationCurrent(isCurrent);__state.deleteCalls++;return{ok:true}}',
  extractFunction(admin, 'adminOrderSnapshotReferencesKey'),
  extractFunction(admin, 'adminProductImageRowReferencesKey'),
  extractFunction(admin, 'adminProductImageHasReference'),
  extractFunction(admin, 'cleanupProductR2ObjectsIfUnreferenced'),
  'globalThis.__api={state:__state,hasReference:adminProductImageHasReference,cleanup:cleanupProductR2ObjectsIfUnreferenced,setPages(pages){__state.pages=pages;__state.calls=[];__state.deleteCalls=0;__state.authorizationCalls=0;__state.orders={wompi:{data:[],error:null},cod:{data:[],error:null}};__state.archives={data:[],error:null};__state.rpcResponses={admin_list_wompi_orders_with_environment:__state.orders.wompi,admin_list_active_cod_orders:__state.orders.cod,admin_list_order_archives:__state.archives};__state.rpcCalls=[];__state.orderCalls=[];__state.archiveCalls=0},setOrders(orders,archives={data:[],error:null}){__state.orders=orders;__state.archives=archives;__state.rpcResponses={admin_list_wompi_orders_with_environment:orders.wompi,admin_list_active_cod_orders:orders.cod,admin_list_order_archives:archives};__state.rpcCalls=[];__state.orderCalls=[];__state.archiveCalls=0},setRpc(name,result){__state.rpcResponses[name]=result;__state.rpcCalls=[]},setAuthorized(value){adminAuthorized=value}};',
].join('\n');

const context = vm.createContext({ Array, Error, Map, Promise, Set, String, console });
vm.runInContext(declarations, context, { filename: 'admin-r2-compensation-harness.js' });
const api = context.__api;
const productId = 'p-42';
const key = `products/${productId}/gallery/photo.webp`;
const emptyProducts = { data: [], error: null };
const emptyGallery = { data: [], error: null };

for (const [label, row] of [
  ['main image_url', { id: 'p-42', image_url: key, size_guide_image: '', variants: [] }],
  ['size_guide_image', { id: 'p-42', image_url: '', size_guide_image: key, variants: [] }],
  ['variant image_path', { id: 'p-42', image_url: '', size_guide_image: '', variants: [{ color: 'Rojo', size: 'M', image_path: key }] }],
]) {
  api.setPages({ products: { 0: { data: [row], error: null } }, product_images: { 0: emptyGallery } });
  const result = await api.cleanup(productId, [key], () => true);
  assert.deepEqual(Array.from(result.referenced), [key], `${label}: existing product reference must preserve the R2 object`);
  assert.equal(api.state.deleteCalls, 0, `${label}: no physical DELETE is allowed for a referenced key`);
}

api.setPages({
  products: { 0: emptyProducts },
  product_images: { 0: { data: [{ id: 'gallery-row-1', image_path: key }], error: null } },
});
const galleryReference = await api.cleanup(productId, [key], () => true);
assert.deepEqual(Array.from(galleryReference.referenced), [key], 'product_images.image_path must preserve the object');
assert.equal(api.state.deleteCalls, 0, 'gallery reference must prevent physical deletion');

api.setPages({ products: { 0: emptyProducts }, product_images: { 0: emptyGallery } });
api.setOrders(
  { wompi: { data: [{ id: 'old-wompi-order', items: [{ id: 'deleted-product', image_url: key }] }], error: null },
    cod: { data: [], error: null } },
  { data: [], error: null },
);
const historicalWompiReference = await api.cleanup(productId, [key], () => true);
assert.deepEqual(Array.from(historicalWompiReference.referenced), [key], 'a historical Wompi order item image_url snapshot must preserve the R2 object');
assert.equal(api.state.deleteCalls, 0, 'historical Wompi image snapshots must block physical deletion');

api.setPages({ products: { 0: emptyProducts }, product_images: { 0: emptyGallery } });
api.setOrders(
  { wompi: { data: [], error: null },
    cod: { data: [{ id: 'legacy-cod-order', items: JSON.stringify([{ image_path: key }]) }], error: null } },
  { data: [], error: null },
);
const legacyCodReference = await api.cleanup(productId, [key], () => true);
assert.deepEqual(Array.from(legacyCodReference.referenced), [key], 'legacy COD order JSON image_path snapshots must preserve the R2 object');
assert.equal(api.state.deleteCalls, 0, 'legacy COD image snapshots must block physical deletion');

api.setPages({ products: { 0: emptyProducts }, product_images: { 0: emptyGallery } });
api.setOrders(
  { wompi: { data: [{ id: 'corrupt-wompi-order', items: '[{"image_url":' }], error: null },
    cod: { data: [], error: null } },
  { data: [], error: null },
);
const corruptWompiSnapshot = await api.cleanup(productId, [key], () => true);
assert.deepEqual(Array.from(corruptWompiSnapshot.referenced), [key],
  'an unparseable JSON-looking historical order snapshot must be treated as unknown and preserve the R2 object');
assert.equal(api.state.deleteCalls, 0, 'corrupt Wompi snapshot must never authorize physical deletion');

api.setPages({
  products: { 0: { data: [{ id: 'p-corrupt', image_url: '', size_guide_image: '', variants: '[{"color":"Rojo","image_path":' }], error: null } },
  product_images: { 0: emptyGallery },
});
api.setOrders(
  { wompi: { data: [], error: null }, cod: { data: [], error: null } },
  { data: [], error: null },
);
const corruptVariants = await api.cleanup(productId, [key], () => true);
assert.deepEqual(Array.from(corruptVariants.referenced), [key],
  'malformed variant JSON must not be interpreted as proof that no variant references the image');
assert.equal(api.state.deleteCalls, 0, 'malformed variant JSON must fail closed');

api.setPages({
  products: { 0: emptyProducts },
  product_images: { 0: emptyGallery },
});
api.setOrders(
  { wompi: { data: [], error: null }, cod: { data: [], error: null } },
  { data: [{ order_data: '{"items":[{"image_url":' }], error: null },
);
const corruptArchiveSnapshot = await api.cleanup(productId, [key], () => true);
assert.deepEqual(Array.from(corruptArchiveSnapshot.referenced), [key],
  'an unparseable archived JSON snapshot must preserve the R2 object');
assert.equal(api.state.deleteCalls, 0, 'corrupt archive snapshot must never authorize physical deletion');

api.setPages({
  products: { 0: emptyProducts },
  product_images: { 0: { data: null, error: { code: '42P01', message: 'optional product_images table is missing' } } },
});
api.setOrders(
  { wompi: { data: [{ items: [{ image_url: key }] }], error: null }, cod: { data: [], error: null } },
  { data: [], error: null },
);
const legacySchemaHistoricalReference = await api.cleanup(productId, [key], () => true);
assert.deepEqual(Array.from(legacySchemaHistoricalReference.referenced), [key], 'a missing optional gallery table must not skip historical order reference scans');
assert.equal(api.state.deleteCalls, 0, 'legacy gallery schema must not permit deleting an image still present in an old order');

api.setPages({ products: { 0: emptyProducts }, product_images: { 0: emptyGallery } });
api.setOrders(
  { wompi: { data: [], error: null }, cod: { data: [], error: null } },
  { data: [{ order_data: { items: [{ image_url: key }] } }], error: null },
);
const archivedReference = await api.cleanup(productId, [key], () => true);
assert.deepEqual(Array.from(archivedReference.referenced), [key], 'archived order_data image snapshots must preserve the R2 object');
assert.equal(api.state.deleteCalls, 0, 'archived order image snapshots must block physical deletion');

const productRows = Array.from({ length: 500 }, (_, index) => ({ id: `p-${String(index).padStart(3, '0')}`, image_url: '', size_guide_image: '', variants: [] }));
const galleryRows = Array.from({ length: 500 }, (_, index) => ({ id: `g-${String(index).padStart(3, '0')}`, image_path: `products/other/${index}.webp` }));
api.setPages({
  products: { 0: { data: productRows, error: null }, 500: { data: [{ id: 'p-last', image_url: '', size_guide_image: '', variants: [] }], error: null } },
  product_images: { 0: { data: galleryRows, error: null }, 500: { data: [{ id: 'g-last', image_path: 'products/other/last.webp' }], error: null } },
});
const confirmedAbsent = await api.cleanup(productId, [key], () => true);
assert.deepEqual(Array.from(confirmedAbsent.deleted), [key], 'the object may be deleted only after all reference pages confirm absence');
assert.equal(api.state.deleteCalls, 1);
assert.deepEqual(
	  Array.from(api.state.calls).filter(call => call.start !== undefined).map(call => [call.table, call.start, call.end]),
  [['products', 0, 499], ['products', 500, 999], ['product_images', 0, 499], ['product_images', 500, 999]],
  'both reference surfaces must be paginated through their full visible result sets',
);
assert.ok(api.state.calls.filter(call => call.order).every(call => call.order === 'id' && call.ascending),
  'pagination must use deterministic primary-key order');

api.setPages({
  products: { 0: emptyProducts },
  product_images: { 0: { data: null, error: { code: '42501', message: 'permission denied' } } },
});
const queryFailure = await api.cleanup(productId, [key], () => true);
assert.equal(queryFailure.deleted.length, 0, 'a failed gallery reference query must fail closed');
assert.equal(queryFailure.pending.length, 1, 'failed reference confirmation must be reported as pending');
assert.equal(api.state.deleteCalls, 0, 'query failure must not issue a physical DELETE');

api.setPages({
  products: { 0: emptyProducts },
  product_images: { 0: { data: null, error: { code: 'PGRST205', message: 'Could not find the table public.product_images in the schema cache' } } },
});
const gallerySchemaCacheFailure = await api.cleanup(productId, [key], () => true);
assert.equal(gallerySchemaCacheFailure.deleted.length, 0,
  'a PostgREST schema-cache miss is ambiguous and must not be treated as proof that the optional gallery table is absent');
assert.equal(gallerySchemaCacheFailure.pending.length, 1,
  'ambiguous gallery schema-cache failures must be reported as pending');
assert.equal(api.state.deleteCalls, 0,
  'an ambiguous gallery schema-cache failure must never authorize a physical R2 DELETE');

api.setPages({ products: { 0: emptyProducts }, product_images: { 0: emptyGallery } });
api.setOrders(
  { wompi: { data: null, error: { code: '42501', message: 'orders RPC permission denied' } },
    cod: { data: [], error: null } },
  { data: [], error: null },
);
const orderQueryFailure = await api.cleanup(productId, [key], () => true);
assert.equal(orderQueryFailure.deleted.length, 0, 'a failed historical order reference scan must fail closed');
assert.equal(orderQueryFailure.pending.length, 1);
assert.equal(api.state.deleteCalls, 0, 'order query failure must not issue a physical DELETE');

api.setPages({ products: { 0: emptyProducts }, product_images: { 0: emptyGallery } });
api.setOrders(
  { wompi: { data: [], error: null }, cod: { data: [], error: null } },
  { data: null, error: { code: '42501', message: 'archive RPC permission denied' } },
);
const archiveQueryFailure = await api.cleanup(productId, [key], () => true);
assert.equal(archiveQueryFailure.deleted.length, 0, 'a failed archive reference scan must fail closed');
assert.equal(archiveQueryFailure.pending.length, 1);
assert.equal(api.state.deleteCalls, 0, 'archive query failure must not issue a physical DELETE');

api.setPages({ products: { 0: emptyProducts }, product_images: { 0: emptyGallery } });
api.setAuthorized(false);
const sessionFailure = await api.cleanup(productId, [key], () => true);
assert.equal(sessionFailure.deleted.length, 0, 'a missing or stale administrative session must fail closed');
assert.equal(sessionFailure.pending.length, 1);
assert.equal(api.state.deleteCalls, 0, 'session failure must not issue a physical DELETE');
assert.equal(api.state.calls.length, 0, 'no reference query may run after the current session check fails');


api.setPages({ products: { 0: emptyProducts }, product_images: { 0: emptyGallery } });
api.setOrders(
  { wompi: { data: { items: [] }, error: null }, cod: { data: [], error: null } },
  { data: [], error: null },
);
const malformedWompiResponse = await api.cleanup(productId, [key], () => true);
assert.equal(malformedWompiResponse.deleted.length, 0,
  'a non-array Wompi RPC payload must not be normalized into an empty history');
assert.equal(malformedWompiResponse.pending.length, 1);
assert.equal(api.state.deleteCalls, 0,
  'a malformed Wompi RPC payload must fail closed before R2 DELETE');

api.setPages({ products: { 0: emptyProducts }, product_images: { 0: emptyGallery } });
api.setOrders(
  { wompi: { data: [], error: null }, cod: { data: { items: [] }, error: null } },
  { data: [], error: null },
);
const malformedCodResponse = await api.cleanup(productId, [key], () => true);
assert.equal(malformedCodResponse.deleted.length, 0,
  'a non-array COD RPC payload must not be normalized into an empty history');
assert.equal(malformedCodResponse.pending.length, 1);
assert.equal(api.state.deleteCalls, 0,
  'a malformed COD RPC payload must fail closed before R2 DELETE');

api.setPages({ products: { 0: emptyProducts }, product_images: { 0: emptyGallery } });
api.setOrders(
  { wompi: { data: [], error: null }, cod: { data: [], error: null } },
  { data: { order_data: [] }, error: null },
);
const malformedArchiveResponse = await api.cleanup(productId, [key], () => true);
assert.equal(malformedArchiveResponse.deleted.length, 0,
  'a non-array archive RPC payload must not be normalized into an empty history');
assert.equal(malformedArchiveResponse.pending.length, 1);
assert.equal(api.state.deleteCalls, 0,
  'a malformed archive RPC payload must fail closed before R2 DELETE');

console.log('admin_r2_upload_compensation_regression: PASS (product/gallery refs, active and archived order snapshots, legacy schema fallback, deterministic pagination, confirmed absence, query-error and session fail-closed).');
