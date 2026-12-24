import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const admin = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');

function extractFunction(source, name) {
  const start = source.indexOf(`async function ${name}(`);
  assert.notEqual(start, -1, `Debe existir async function ${name}.`);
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
const saveSource = extractFunction(admin, 'guardarProducto');
assert.match(cleanupSource, /select\("image_url,size_guide_image,variants"\)\.limit\(1000\)/);
assert.match(cleanupSource, /select\("image_path"\)\.limit\(1000\)/);
assert.match(cleanupSource, /reason:'still-referenced'/);
assert.match(cleanupSource, /reason:'reference-check-failed'/);
const productReferenceUpdate = saveSource.indexOf('sb.from("products").update(obj)');
const guideUpload = saveSource.indexOf('uploadSizeGuidePhoto(originalProductId,sizeGuideFile,isCurrent)');
const cleanupCall = saveSource.indexOf('deleteOrphanedAdminProductImageIfUnreferenced(originalProductId,previousGuideImage,isCurrent)');
assert.ok(productReferenceUpdate >= 0 && guideUpload > productReferenceUpdate && cleanupCall > guideUpload,
  'La referencia nueva o vacía debe guardarse antes de buscar y retirar el archivo anterior.');
assert.match(saveSource, /sizeGuideImageRemoveRequested/,
  'La retirada explícita de la guía también debe entrar al proceso de limpieza segura.');

const oldKey = 'products/p-1/size-guide/old.webp';
function buildCleanup({ products = [], gallery = [], productError = null, galleryError = null } = {}) {
  const deleted = [];
  const queried = [];
  const responses = {
    products: { data: products, error: productError },
    product_images: { data: gallery, error: galleryError },
  };
  const context = {
    imageObjectKey: value => String(value || '').trim(),
    parseVariants: value => Array.isArray(value) ? value : [],
    sb: {
      from(table) {
        queried.push(table);
        return { select: () => ({ limit: limit => {
          assert.equal(limit, 1000, 'Los escaneos de referencias están acotados.');
          return Promise.resolve(responses[table]);
        } }) };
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

const orphan = buildCleanup();
assert.deepEqual(await orphan.cleanup('p-1', oldKey), { deleted: 1 });
assert.deepEqual(orphan.deleted, [{ productId: 'p-1', key: oldKey }]);
assert.deepEqual(orphan.queried, ['products', 'product_images']);

for (const products of [
  [{ image_url: oldKey, size_guide_image: '', variants: [] }],
  [{ image_url: '', size_guide_image: oldKey, variants: [] }],
  [{ image_url: '', size_guide_image: '', variants: [{ image_path: oldKey }] }],
]) {
  const referenced = buildCleanup({ products });
  const result = await referenced.cleanup('p-1', oldKey);
  assert.equal(result.reason, 'still-referenced');
  assert.equal(referenced.deleted.length, 0, 'Una referencia de producto impide borrar el archivo.');
}

const galleryReference = buildCleanup({ gallery: [{ image_path: oldKey }] });
assert.equal((await galleryReference.cleanup('p-1', oldKey)).reason, 'still-referenced');
assert.equal(galleryReference.deleted.length, 0, 'Una referencia en la galería impide borrar el archivo.');

const failedCheck = buildCleanup({ productError: { message: 'synthetic read failure' } });
assert.equal((await failedCheck.cleanup('p-1', oldKey)).reason, 'reference-check-failed');
assert.equal(failedCheck.deleted.length, 0, 'Un fallo al consultar referencias se cierra sin borrado.');

const fullScan = buildCleanup({ products: Array.from({ length: 1000 }, () => ({ image_url: '', size_guide_image: '', variants: [] })) });
assert.equal((await fullScan.cleanup('p-1', oldKey)).reason, 'reference-check-failed');
assert.equal(fullScan.deleted.length, 0, 'Una lista posiblemente truncada no autoriza la eliminación.');

const external = buildCleanup();
assert.equal((await external.cleanup('p-1', 'https://images.example/old.webp')).reason, 'outside-managed-product');
assert.equal(external.queried.length, 0, 'Las imágenes externas nunca se borran desde R2.');

console.log('PASS: la guía reemplazada/retirada solo elimina archivos R2 sin referencias verificables; todo error conserva el archivo.');
