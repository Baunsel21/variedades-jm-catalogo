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

const retrySource = extractFunction(admin, 'retryProductPhoto');

// Contrato estático: ninguna ruta de admin.html escribe products directamente.
// Toda escritura del editor (fotos, guía de tallas, variantes, campos) debe pasar por CAS.
const directProductWrites = admin.match(/\.from\((["'])products\1\)\.(update|upsert|delete)\(/g) || [];
assert.deepEqual(directProductWrites, [], 'admin.html no debe tener UPDATE/UPSERT/DELETE directo sobre products.');

const snapshot = { id: 'product-1', name: 'Producto sintético', category: 'Bodys', quantity: 1, image_url: null };

function makeContext(options = {}) {
  const uploadCalls = [];
  const casCalls = [];
  const alerts = [];
  const toasts = [];
  const notifications = [];
  const states = [];
  const product = options.productImageUrl === undefined
    ? { id: 'product-1', name: 'Producto sintético', image_url: null }
    : { id: 'product-1', name: 'Producto sintético', image_url: options.productImageUrl };
  const context = {
    productPhotoUploadFiles: [{ name: 'foto.webp' }],
    adminSessionUserId: 'synthetic-admin',
    adminAuthEpoch: 1,
    adminAuthOperationStillCurrent: () => options.current !== false,
    editingId: options.editingId ?? 'product-1',
    editingProductSnapshot: options.snapshot === undefined ? { ...snapshot } : options.snapshot,
    productos: [product],
    ensureAdminOperationCurrent(isCurrent) {
      if (typeof isCurrent === 'function' && !isCurrent()) {
        const error = new Error('La sesión del administrador cambió durante la operación.');
        error.name = 'StaleAdminOperationError';
        throw error;
      }
    },
    setProductPhotoState(index, state) { states.push([index, state]); },
    uploadProductImages: async (productId, files, userId, isCurrent, expectedSnapshot) => {
      uploadCalls.push({ productId, files, userId, isCurrent, expectedSnapshot });
      if (options.uploadError) throw options.uploadError;
      if (options.uploaded) return options.uploaded;
      return [{ product_id: productId, user_id: userId, image_path: 'products/product-1/gallery/new.webp', sort_order: 0 }];
    },
    saveAdminProductCompareAndSwap: async (productId, expectedSnapshot, patch, isCurrent) => {
      casCalls.push({ productId, expectedSnapshot, patch, isCurrent });
      if (options.casConflict) {
        throw new Error('El producto fue modificado desde otra sesión o pestaña. No se sobrescribieron esos cambios.');
      }
      return { ...expectedSnapshot, ...patch };
    },
    toast(message) { toasts.push(message); },
    notifyPublicCatalogChanged(name, detail) { notifications.push({ name, detail }); },
    alert(message) { alerts.push(String(message)); },
    console: { warn() {} },
  };
  vm.createContext(context);
  return { context, product, uploadCalls, casCalls, alerts, toasts, notifications, states };
}

async function runRetry(options = {}) {
  const state = makeContext(options);
  vm.runInContext(`${retrySource}\nglobalThis.__retry = retryProductPhoto;`, state.context);
  await state.context.__retry(0);
  return state;
}

// 1. Sin snapshot vigente no se sube ni se escribe nada.
const withoutSnapshot = await runRetry({ snapshot: null });
assert.equal(withoutSnapshot.uploadCalls.length, 0, 'Sin snapshot no se sube la foto.');
assert.equal(withoutSnapshot.casCalls.length, 0);
assert.ok(withoutSnapshot.alerts[0]?.includes('versión actual'), 'Se explica que falta la versión vigente.');

// 2. Snapshot de otro producto: tampoco se sube.
const otherSnapshot = await runRetry({ snapshot: { ...snapshot, id: 'product-2' } });
assert.equal(otherSnapshot.uploadCalls.length, 0, 'El snapshot debe pertenecer al mismo producto.');
assert.equal(otherSnapshot.casCalls.length, 0);

// 3. Éxito: el snapshot se entrega a uploadProductImages y la foto principal se guarda con CAS.
const success = await runRetry();
assert.equal(success.uploadCalls.length, 1);
assert.deepEqual(success.uploadCalls[0].expectedSnapshot, snapshot, 'uploadProductImages recibe el snapshot vigente.');
assert.equal(success.casCalls.length, 1, 'Sin foto principal, el reintento la asigna mediante CAS.');
assert.deepEqual(success.casCalls[0].expectedSnapshot, snapshot);
assert.equal(success.casCalls[0].patch.image_url, 'products/product-1/gallery/new.webp');
assert.equal(success.product.image_url, 'products/product-1/gallery/new.webp', 'El cache local se actualiza con la versión confirmada.');
assert.deepEqual(success.states.at(-1), [0, 'success']);
assert.equal(success.notifications[0]?.name, 'product-images-changed');

// 4. Conflicto CAS al asignar la principal: se informa el conflicto y no se marca como guardado.
const conflict = await runRetry({ casConflict: true });
assert.equal(conflict.casCalls.length, 1);
assert.equal(conflict.product.image_url, null, 'Un conflicto no sobrescribe la foto principal en cache.');
assert.notDeepEqual(conflict.states.at(-1), [0, 'success']);
assert.ok(conflict.alerts[0]?.includes('modificado desde otra sesión'), 'Se muestra el conflicto de versión.');
assert.equal(conflict.notifications.length, 0, 'Un conflicto no anuncia cambios públicos.');

// 5. El producto ya tiene foto principal: no se toca la principal.
const keepsPrimary = await runRetry({ productImageUrl: 'primary.webp' });
assert.equal(keepsPrimary.casCalls.length, 0, 'Con principal existente, la nueva foto no la reemplaza.');
assert.equal(keepsPrimary.product.image_url, 'primary.webp');
assert.deepEqual(keepsPrimary.states.at(-1), [0, 'success']);

// 6. Ruta de respaldo (sin tabla product_images): la referencia ya se guardó con CAS dentro de uploadProductImages.
const fallback = await runRetry({ uploaded: [{ product_id: 'product-1', user_id: 'synthetic-admin', image_path: 'products/product-1/gallery/new.webp', sort_order: 0, primaryFallback: true }] });
assert.equal(fallback.casCalls.length, 0, 'La ruta de respaldo no repite la escritura de image_url.');
assert.equal(fallback.product.image_url, null, 'La cache se restablece a la versión abierta del producto.');
assert.deepEqual(fallback.states.at(-1), [0, 'success']);

// 7. Error de carga: estado de error, mensaje claro y sin éxito.
const failure = await runRetry({ uploadError: new Error('La foto se subió a R2, pero Supabase no confirmó la referencia principal.') });
assert.deepEqual(failure.states.at(-1), [0, 'error']);
assert.ok(failure.alerts[0]?.includes('reintentarlo sin duplicarlo'));

// 8. Sesión invalidada: la operación se detiene sin CAS.
const stale = await runRetry({ current: false });
assert.equal(stale.casCalls.length, 0, 'Con la sesión cambiada no se escribe.');
assert.ok(stale.alerts[0]?.includes('sesión'), 'Se informa que la sesión cambió.');

console.log('PASS admin_product_photo_retry_cas_regression: el reintento exige snapshot, usa CAS y no escribe products directamente.');
