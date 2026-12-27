import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const admin = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');

function extractFunction(source, name) {
  const start = [
    source.indexOf(`async function ${name}(`),
    source.indexOf(`function ${name}(`),
  ].filter(index => index >= 0).sort((a, b) => a - b)[0];
  assert.notEqual(start, undefined, `Debe existir ${name}.`);
  const open = source.indexOf('{', start);
  let depth = 0;
  let quote = '';
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (let index = open; index < source.length; index += 1) {
    const char = source[index];
    const next = source[index + 1];
    if (lineComment) { if (char === '\n') lineComment = false; continue; }
    if (blockComment) { if (char === '*' && next === '/') { blockComment = false; index += 1; } continue; }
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
  assert.fail(`La función ${name} no cerró correctamente.`);
}

const cleanupSource = extractFunction(admin, 'deleteOrphanedAdminProductImageIfUnreferenced');
const bulkDeleteSource = extractFunction(admin, 'deleteProductImagesFromR2');
const singleDeleteSource = extractFunction(admin, 'deleteSingleProductImageFromR2');
const singlePhotoSource = extractFunction(admin, 'eliminarFotoProducto');
const productDeleteSource = extractFunction(admin, 'borrarProducto');
const saveSource = extractFunction(admin, 'guardarProducto');
assert.match(cleanupSource, /const pageSize=500/);
assert.match(cleanupSource, /\.select\(columns\)\.order\('id',\{ascending:true\}\)/);
assert.match(cleanupSource, /\.range\(offset,offset\+pageSize-1\)/);
assert.match(cleanupSource, /reason:'still-referenced'/);
assert.match(cleanupSource, /reason:'reference-check-failed'/);
assert.match(cleanupSource, /reason:'atomic-delete-unavailable'/);
assert.match(cleanupSource, /'products','id,image_url,size_guide_image,variants'/);
assert.match(cleanupSource, /'product_images','id,image_path'/);
assert.match(cleanupSource, /'web_orders','id,items'/, 'Los snapshots de artículos COD incluyen referencias históricas de imágenes.');
assert.match(cleanupSource, /'orders','id,items'/, 'Los snapshots de artículos Wompi incluyen referencias históricas de imágenes.');
assert.match(cleanupSource, /POS history resolves its image from products\.image_url/);
assert.match(bulkDeleteSource, /reason:'atomic-delete-unavailable'/);
assert.match(singleDeleteSource, /reason:'atomic-delete-unavailable'/);
assert.doesNotMatch(singleDeleteSource, /\bfetch\s*\(|method\s*:\s*['"]DELETE['"]/i,
  'La ruta de borrado individual no envía DELETE físico desde el navegador.');
assert.doesNotMatch(bulkDeleteSource, /\bfetch\s*\(|method\s*:\s*['"]DELETE['"]/i,
  'La ruta de borrado masivo no envía DELETE físico desde el navegador.');
assert.match(singlePhotoSource, /sb\.from\('product_images'\)\.delete\(\)/,
  'El DELETE permitido de la galería solo retira la referencia guardada en Supabase.');
assert.match(singlePhotoSource, /Quitar únicamente la referencia de esta foto/);
assert.match(singlePhotoSource, /El objeto físico R2 se conservará; su limpieza queda pendiente/);
assert.match(singlePhotoSource, /saveAdminProductCompareAndSwap\(productId,editingProductSnapshot,\{image_url:nextPrimary\},isEditorCurrent\)/,
  'La retirada de la referencia principal requiere CAS sobre el snapshot cargado.');
assert.match(singlePhotoSource, /saveAdminProductCompareAndSwap\(productId,primarySnapshotAfterChange,\{image_url:oldPrimary\},isEditorCurrent\)/,
  'El rollback de la referencia principal solo procede si la versión CAS sigue igual.');
assert.doesNotMatch(singlePhotoSource, /from\(['"]products['"]\)\.update\(\{image_url:/,
  'La referencia principal no usa updates ciegos por ID.');
assert.match(singlePhotoSource, /referenceRemovalConfirmed=removingPrimary\|\|photo\.inGallery/);
assert.match(singlePhotoSource, /Referencia de la foto quitada de Supabase; objeto físico R2 conservado\. Limpieza pendiente\./);
assert.doesNotMatch(singlePhotoSource, /Foto eliminada correctamente/,
  'El éxito no afirma que se eliminó físicamente la foto.');
assert.match(productDeleteSource, /Producto eliminado de la base; objetos físicos R2 conservados\. Limpieza pendiente\./);
assert.match(productDeleteSource, /Sus objetos físicos R2 se conservarán; la limpieza queda pendiente/);
assert.doesNotMatch(productDeleteSource, /deleteProductImagesFromR2\(/,
  'Borrar el producto no intenta limpiar objetos R2 desde el navegador.');
assert.match(admin, /Si la RPC rechaza el lote o la importación queda interrumpida o incierta, los objetos físicos R2 se conservan y su limpieza queda pendiente/,
  'La descripción de importación CSV no promete limpiar físicamente las imágenes de staging.');
const productReferenceUpdate = saveSource.indexOf('await saveAdminProductCompareAndSwap(originalProductId,editingProductSnapshot,obj,isCurrent)');
const guideUpload = saveSource.indexOf('await uploadSizeGuidePhoto(originalProductId,sizeGuideFile,isCurrent,editingProductSnapshot)');
const cleanupCall = saveSource.indexOf('deleteOrphanedAdminProductImageIfUnreferenced(originalProductId,previousGuideImage,isCurrent)');
assert.ok(productReferenceUpdate >= 0 && guideUpload > productReferenceUpdate && cleanupCall > guideUpload,
  'El CAS debe confirmar la referencia nueva o vacía antes de subir la guía y revisar la referencia anterior para limpieza física.');
assert.match(saveSource, /sizeGuideImageRemoveRequested/,
  'La retirada explícita de la guía también debe entrar al proceso de limpieza segura.');

const oldKey = 'products/p-1/size-guide/old.webp';
function buildCleanup({ products = [], gallery = [], webOrders = [], orders = [], productError = null,
  galleryError = null, webOrdersError = null, ordersError = null, productErrorOffset = null,
  galleryErrorOffset = null, webOrdersErrorOffset = null, ordersErrorOffset = null,
  isCurrent = () => true } = {}) {
  const deleted = [];
  const queried = [];
  const responses = { products, product_images: gallery, web_orders: webOrders, orders };
  const errors = { products: productError, product_images: galleryError, web_orders: webOrdersError, orders: ordersError };
  const errorOffsets = { products: productErrorOffset, product_images: galleryErrorOffset,
    web_orders: webOrdersErrorOffset, orders: ordersErrorOffset };
  const context = {
    imageObjectKey: value => String(value || '').trim(),
    parseVariants: value => Array.isArray(value) ? value : [],
    isCurrent,
    sb: {
      from(table) {
        return {
          select(columns) {
            const query = {
              columns,
              order(column, options) { query.ordering = [column, options]; return query; },
              range(start, end) {
                queried.push({ table, columns, start, end, ordering: query.ordering });
                if (errors[table] && (errorOffsets[table] === null || errorOffsets[table] === start))
                  return Promise.resolve({ data: null, error: errors[table] });
                return Promise.resolve({ data: responses[table].slice(start, end + 1), error: null });
              },
            };
            return query;
          },
        };
      },
    },
    deleteSingleProductImageFromR2: async (productId, key) => {
      deleted.push({ productId, key });
      return { deleted: 1 };
    },
  };
  const cleanup = vm.runInNewContext(`(() => { ${cleanupSource}; return deleteOrphanedAdminProductImageIfUnreferenced; })()`, context);
  return { cleanup, deleted, queried };
}

const bulkWarnings = [];
const bulkDelete = vm.runInNewContext(`(() => { ${bulkDeleteSource}; return deleteProductImagesFromR2; })()`, {
  ensureAdminOperationCurrent() {},
  captureAdminOperationContext: isCurrent => ({ userId: 'admin-A', authEpoch: 1, isCurrent }),
  sb: { auth: { getSession: async () => ({ data: { session: { user: { id: 'admin-A' }, access_token: 'synthetic-admin-token' } } }) } },
  assertAdminSessionUserMatches(session, operation) {
    assert.equal(session?.user?.id, operation.userId);
    assert.equal(operation.userId, 'admin-A');
  },
  console: { warn: message => bulkWarnings.push(message) },
});
assert.deepEqual({ ...(await bulkDelete('p-1')) }, { ok: false, deleted: 0, skipped: true, reason: 'atomic-delete-unavailable' });
assert.equal(bulkWarnings.length, 1, 'El borrado masivo informa que el objeto queda retenido.');
const singleDelete = vm.runInNewContext(`(() => { ${singleDeleteSource}; return deleteSingleProductImageFromR2; })()`, {
  imageObjectKey: value => String(value || '').trim(),
});
assert.deepEqual({ ...(await singleDelete('p-1', oldKey)) }, { deleted: 0, skipped: true, reason: 'atomic-delete-unavailable' });
assert.deepEqual({ ...(await singleDelete('p-1', oldKey, () => false)) }, { skipped: true, reason: 'stale-operation' },
  'Una operación obsoleta se omite sin pedir borrado físico a R2.');

const orphan = buildCleanup();
assert.deepEqual({ ...(await orphan.cleanup('p-1', oldKey)) }, { skipped: true, reason: 'atomic-delete-unavailable' });
assert.deepEqual(orphan.deleted, [], 'Aunque el escaneo parezca limpio, el panel no borra sin garantía transaccional.');
assert.deepEqual(orphan.queried.map(query => [query.table, query.start, query.end]), [
  ['products', 0, 499], ['product_images', 0, 499], ['web_orders', 0, 499], ['orders', 0, 499],
]);
assert.ok(orphan.queried.every(query => query.ordering?.[0] === 'id'), 'Cada lectura usa un orden estable por ID.');

for (const products of [
  [{ id: 'p-1', image_url: oldKey, size_guide_image: '', variants: [] }],
  [{ id: 'p-1', image_url: '', size_guide_image: oldKey, variants: [] }],
  [{ id: 'p-1', image_url: '', size_guide_image: '', variants: [{ image_path: oldKey }] }],
]) {
  const referenced = buildCleanup({ products });
  const result = await referenced.cleanup('p-1', oldKey);
  assert.equal(result.reason, 'still-referenced');
  assert.equal(referenced.deleted.length, 0, 'Una referencia de producto impide borrar el archivo.');
}

const galleryReference = buildCleanup({ gallery: [{ id: 'image-1', image_path: oldKey }] });
assert.equal((await galleryReference.cleanup('p-1', oldKey)).reason, 'still-referenced');
assert.equal(galleryReference.deleted.length, 0, 'Una referencia en la galería impide borrar el archivo.');

for (const table of ['webOrders', 'orders']) {
  for (const items of [
    [{ product_id: 'p-1', image_url: oldKey }],
    JSON.stringify([{ product_id: 'p-1', variants: [{ image_path: oldKey }] }]),
  ]) {
    const historical = buildCleanup({ [table]: [{ id: 'history-1', items }] });
    assert.equal((await historical.cleanup('p-1', oldKey)).reason, 'still-referenced', `${table}.items conserva una referencia histórica.`);
    assert.equal(historical.deleted.length, 0, 'Una venta/pedido histórico impide borrar el objeto.');
  }
}

const beyondOldLimit = buildCleanup({
  products: Array.from({ length: 1201 }, (_, index) => ({ id: String(index).padStart(4, '0'), image_url: '', size_guide_image: '', variants: [] })),
});
assert.deepEqual({ ...(await beyondOldLimit.cleanup('p-1', oldKey)) }, { skipped: true, reason: 'atomic-delete-unavailable' });
assert.deepEqual(beyondOldLimit.queried.filter(query => query.table === 'products').map(query => query.start), [0, 500, 1000],
  'La revisión completa continúa hasta el final, incluso más allá de 1000 productos.');
assert.equal(beyondOldLimit.deleted.length, 0, 'Un barrido completo sigue conservando el objeto ante la carrera no transaccional.');

const lateProductReference = buildCleanup({
  products: Array.from({ length: 1201 }, (_, index) => ({
    id: String(index).padStart(4, '0'), image_url: index === 1111 ? oldKey : '', size_guide_image: '', variants: [],
  })),
});
assert.equal((await lateProductReference.cleanup('p-1', oldKey)).reason, 'still-referenced');
assert.equal(lateProductReference.deleted.length, 0, 'Una referencia posterior a la fila 1000 bloquea el borrado.');
assert.deepEqual(lateProductReference.queried.filter(query => query.table === 'products').map(query => query.start), [0, 500, 1000]);

const lateGalleryReference = buildCleanup({
  gallery: Array.from({ length: 1100 }, (_, index) => ({ id: String(index).padStart(4, '0'), image_path: index === 1090 ? oldKey : 'products/p-1/gallery/other.webp' })),
});
assert.equal((await lateGalleryReference.cleanup('p-1', oldKey)).reason, 'still-referenced');
assert.equal(lateGalleryReference.deleted.length, 0, 'Una referencia de galería posterior a la fila 1000 bloquea el borrado.');

const failedFirstPage = buildCleanup({ productError: { message: 'synthetic read failure' } });
assert.equal((await failedFirstPage.cleanup('p-1', oldKey)).reason, 'reference-check-failed');
assert.equal(failedFirstPage.deleted.length, 0, 'Un error de lectura cierra sin borrado.');

const failedLaterPage = buildCleanup({
  products: Array.from({ length: 1200 }, (_, index) => ({ id: String(index), image_url: '', size_guide_image: '', variants: [] })),
  productError: { message: 'synthetic page 2 failure' }, productErrorOffset: 500,
});
assert.equal((await failedLaterPage.cleanup('p-1', oldKey)).reason, 'reference-check-failed');
assert.equal(failedLaterPage.deleted.length, 0, 'El error en una página intermedia también conserva el objeto.');
assert.ok(failedLaterPage.queried.some(query => query.table === 'products' && query.start === 500));

const failedHistoryScan = buildCleanup({ ordersError: { message: 'synthetic history scan failure' } });
assert.equal((await failedHistoryScan.cleanup('p-1', oldKey)).reason, 'reference-check-failed');
assert.equal(failedHistoryScan.deleted.length, 0, 'Si no se puede consultar el historial duradero, el objeto se conserva.');

const stale = buildCleanup({ isCurrent: () => false });
assert.equal((await stale.cleanup('p-1', oldKey, () => false)).reason, 'stale-operation');
assert.equal(stale.queried.length, 0, 'Una operación de administración obsoleta no consulta ni borra.');

const external = buildCleanup();
assert.equal((await external.cleanup('p-1', 'https://images.example/old.webp')).reason, 'outside-managed-product');
assert.equal(external.queried.length, 0, 'Las imágenes externas nunca se borran desde R2.');

console.log('PASS (mock-only): referencias de producto, galería y snapshots COD/Wompi se escanean por páginas; errores y TOCTOU conservan el objeto.');
