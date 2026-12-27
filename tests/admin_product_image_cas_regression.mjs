import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const admin = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');

function extractFunction(source, name) {
  const start = source.indexOf(`async function ${name}(`);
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

const setPrimarySource = extractFunction(admin, 'setPrimaryProductPhoto');
const removeSource = extractFunction(admin, 'eliminarFotoProducto');
const product = { id: 'product-1', name: 'Producto sintético', image_url: 'primary.webp' };
const snapshot = { ...product, category: 'Blusas', quantity: 2 };
const editingImages = [
  { path: 'primary.webp', url: 'primary.webp', isPrimary: true, inGallery: true, sortOrder: 0 },
  { path: 'replacement.webp', url: 'replacement.webp', isPrimary: false, inGallery: true, sortOrder: 1 },
];

function makeContext(options = {}) {
  const casCalls = [];
  const fromCalls = [];
  const dbWrites = [];
  const loggedErrors = [];
  let images = editingImages.map(image => ({ ...image }));
  const makeQuery = table => {
    let mode = 'select';
    const query = {
      select() { return query; },
      eq() { return query; },
      order() { return query; },
      update(patch) { mode = 'update'; dbWrites.push({ table, mode, patch }); return query; },
      insert(row) { mode = 'insert'; dbWrites.push({ table, mode, row }); return query; },
      delete() { mode = 'delete'; dbWrites.push({ table, mode }); return query; },
      then(resolve, reject) {
        if (mode === 'update' && options.failGalleryUpdate) {
          return Promise.resolve({ data: [], error: { message: 'fallo sintético de actualización de galería' } }).then(resolve, reject);
        }
        const data = mode === 'select'
          ? [{ image_path: 'primary.webp', sort_order: 0 }, { image_path: 'replacement.webp', sort_order: 1 }]
          : [{ image_path: 'primary.webp' }];
        return Promise.resolve({ data, error: null }).then(resolve, reject);
      },
    };
    return query;
  };
  const context = {
    adminSessionUserId: 'synthetic-admin',
    adminAuthEpoch: 1,
    adminAuthOperationStillCurrent: () => true,
    editingId: 'product-1',
    editingProductImageLoadToken: 7,
    editingProductImagesLoadError: null,
    editingProductImages: images,
    editingProductSnapshot: { ...snapshot },
    productPhotoOrderSaving: false,
    productos: [{ ...product }],
    sb: {
      from(table) { fromCalls.push(table); return makeQuery(table); },
    },
    saveAdminProductCompareAndSwap: async (...args) => {
      casCalls.push(args);
      if (options.casHandler) return options.casHandler(args);
      throw new Error('El producto fue modificado desde otra sesión. CONFLICT');
    },
    renderExistingProductPhotoPreview() {},
    loadExistingProductImages: async () => {},
    getImageUrl: value => String(value || ''),
    notifyPublicCatalogChanged() {},
    toast() { throw new Error('No debe mostrarse éxito ante un conflicto CAS.'); },
    alert() {},
    confirm: () => true,
    console: { error: (...args) => loggedErrors.push(args), warn() {} },
  };
  vm.createContext(context);
  return { context, casCalls, fromCalls, dbWrites, loggedErrors };
}

async function runFunction(source, name, index, options = {}) {
  const state = makeContext(options);
  vm.runInContext(`${source}\nglobalThis.__runImageOperation = ${name};`, state.context);
  const result = await state.context.__runImageOperation(index);
  return { ...state, result };
}

const primaryAttempt = await runFunction(setPrimarySource, 'setPrimaryProductPhoto', 1);
assert.equal(primaryAttempt.result, false, 'La selección devuelve fallo si el snapshot se volvió obsoleto.');
assert.equal(primaryAttempt.casCalls.length, 1, 'La nueva imagen se intenta guardar mediante CAS.');
assert.equal(primaryAttempt.casCalls[0][0], 'product-1');
assert.deepEqual(primaryAttempt.casCalls[0][1], snapshot, 'CAS compara la fila abierta por el editor.');
assert.equal(primaryAttempt.casCalls[0][2].image_url, 'replacement.webp');
assert.deepEqual(primaryAttempt.fromCalls, ['product_images'], 'El conflicto ocurre después de leer y antes de editar el orden de la galería.');
assert.equal(primaryAttempt.context.productos[0].image_url, 'primary.webp', 'El cache local conserva la imagen principal previa.');
assert.deepEqual(primaryAttempt.dbWrites, [], 'Un conflicto CAS no deja cambios parciales en product_images.');
assert.ok(!primaryAttempt.dbWrites.some(write => write.table === 'products'), 'El mock no recibe un write ciego a products.');

const removeAttempt = await runFunction(removeSource, 'eliminarFotoProducto', 0);
assert.equal(removeAttempt.casCalls.length, 1, 'Retirar la foto principal primero exige CAS.');
assert.deepEqual(removeAttempt.casCalls[0][1], snapshot);
assert.equal(removeAttempt.casCalls[0][2].image_url, 'replacement.webp');
assert.equal(removeAttempt.loggedErrors.length, 1, 'El conflicto de retiro queda reportado por el panel.');
assert.deepEqual(removeAttempt.fromCalls, [], 'Un conflicto CAS detiene la retirada antes de borrar la fila de galería.');
assert.deepEqual(removeAttempt.dbWrites, [], 'El conflicto no borra ni reescribe referencias.');
assert.equal(removeAttempt.context.productos[0].image_url, 'primary.webp');

const afterPrimaryChange = { ...snapshot, image_url: 'replacement.webp' };
const afterRollback = { ...snapshot, image_url: 'primary.webp' };
let casVersion = 0;
const galleryFailure = await runFunction(setPrimarySource, 'setPrimaryProductPhoto', 1, {
  failGalleryUpdate: true,
  casHandler: async () => casVersion++ === 0 ? afterPrimaryChange : afterRollback,
});
assert.equal(galleryFailure.result, false, 'Un error de galería no presenta la operación como exitosa.');
assert.equal(galleryFailure.casCalls.length, 2, 'El error posterior al CAS intenta restaurar la foto principal.');
assert.deepEqual(galleryFailure.casCalls[1][1], afterPrimaryChange, 'El rollback compara la versión retornada por el primer CAS.');
assert.equal(galleryFailure.casCalls[1][2].image_url, 'primary.webp');
assert.equal(galleryFailure.context.productos[0].image_url, 'primary.webp', 'El rollback restaura el cache del editor.');
assert.ok(galleryFailure.dbWrites.every(write => write.table === 'product_images'), 'La operación de galería no escribe products directamente.');

console.log('PASS admin_product_image_cas_regression: conflictos no dejan writes parciales; errores posteriores revierten solo con el snapshot CAS retornado.');
