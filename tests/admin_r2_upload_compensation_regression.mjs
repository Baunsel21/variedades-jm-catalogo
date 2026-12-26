import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const admin = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const csvPreview = readFileSync(new URL('../scripts/admin_csv_preview.mjs', import.meta.url), 'utf8');
function extractFunction(source, name) {
  const start = [
    source.indexOf(`async function ${name}(`),
    source.indexOf(`function ${name}(`),
  ].filter(index => index >= 0).sort((a, b) => a - b)[0];
  assert.notEqual(start, undefined, `Debe existir ${name}.`);
  const paramsStart = source.indexOf('(', start);
  assert.ok(paramsStart > start, `Debe existir la lista de parámetros de ${name}.`);
  let paramsDepth = 0, paramsQuote = '', paramsEscaped = false, bodyOpen = -1;
  for (let index = paramsStart; index < source.length; index += 1) {
    const char = source[index];
    if (paramsQuote) {
      if (paramsEscaped) { paramsEscaped = false; continue; }
      if (char === '\\') { paramsEscaped = true; continue; }
      if (char === paramsQuote) paramsQuote = '';
      continue;
    }
    if (char === '"' || char === "'" || char === '`') { paramsQuote = char; continue; }
    if (char === '(') paramsDepth += 1;
    if (char === ')' && --paramsDepth === 0) {
      bodyOpen = source.indexOf('{', index + 1);
      break;
    }
  }
  assert.ok(bodyOpen >= 0, `Debe existir el cuerpo de ${name}.`);
  const open = bodyOpen;
  let depth = 0, quote = '', escaped = false, lineComment = false, blockComment = false;
  for (let index = open; index < source.length; index += 1) {
    const char = source[index], next = source[index + 1];
    if (lineComment) { if (char === '\n') lineComment = false; continue; }
    if (blockComment) { if (char === '*' && next === '/') { blockComment = false; index += 1; } continue; }
    if (quote) { if (escaped) { escaped = false; continue; } if (char === '\\') { escaped = true; continue; } if (char === quote) quote = ''; continue; }
    if (char === '/' && next === '/') { lineComment = true; index += 1; continue; }
    if (char === '/' && next === '*') { blockComment = true; index += 1; continue; }
    if (char === '"' || char === "'" || char === '`') { quote = char; continue; }
    if (char === '{') depth += 1;
    if (char === '}' && --depth === 0) return source.slice(start, index + 1);
  }
  assert.fail(`La función ${name} no cerró correctamente.`);
}

const uploadProductImagesSource = extractFunction(admin, 'uploadProductImages');
const uploadSizeGuidePhotoSource = extractFunction(admin, 'uploadSizeGuidePhoto');
const uploadVariantPhotosSource = extractFunction(admin, 'uploadVariantPhotos');
const uploadImageToR2Source = extractFunction(admin, 'uploadImageToR2');
const uploadErrorKeySource = extractFunction(admin, 'adminImageUploadErrorWithKey');
const cleanupNoteSource = extractFunction(admin, 'adminImageCleanupNote');

function executeFunction(functionSource, functionName, context) {
  return vm.runInNewContext(`(() => { ${functionSource}; return ${functionName}; })()`, context);
}

const cleanupNote = executeFunction(cleanupNoteSource, 'adminImageCleanupNote', {});
const retainedNote = cleanupNote({ deleted: false, reason: 'atomic-delete-unavailable' });
assert.match(retainedNote, /objeto físico R2 se conserva y su limpieza queda pendiente/);
assert.doesNotMatch(retainedNote, /\b(se eliminó|se borró)\b/i,
  'El estado pendiente no puede afirmar una eliminación física.');
assert.match(csvPreview, /function csvStagingCleanupConfirmed\(result\) \{ return result\?\.ok === true && result\?\.skipped !== true; \}/,
  'El journal de CSV solo se limpia con confirmación explícita y no saltada.');
assert.match(csvPreview, /const stagingCleanupPending = !!stagingId && !stagingCleanup\.confirmed/);
assert.match(csvPreview, /Las imágenes físicas R2 se conservan; su limpieza queda pendiente/,
  'La UI CSV informa que las imágenes de staging se retienen cuando falla la limpieza.');

function adminContext({ productImagesProbeError = null, productUpdateResult = null, failUploadNumber = 0 } = {}) {
  const cleanupCalls = [];
  let fingerprintNumber = 0, uploadNumber = 0;
  const context = {
    ensureAdminOperationCurrent() {},
    isMissingTableError: error => !!error?.missingTable,
    imageObjectKey: value => String(value || '').trim(),
    uploadFileFingerprint: async () => `hash-${++fingerprintNumber}`,
    uploadImageToR2: async path => {
      uploadNumber += 1;
      const key = String(path).replace(/\.[^/.]+$/, '.webp');
      if (uploadNumber === failUploadNumber) {
        const error = new Error('synthetic R2 PUT outcome uncertain');
        error.r2ObjectKey = key;
        throw error;
      }
      return { key };
    },
    setProductPhotoState() {},
    cleanupFailedAdminImageUpload: async (productId, imagePath) => {
      cleanupCalls.push({ productId, imagePath });
      return { deleted: false, reason: 'atomic-delete-unavailable' };
    },
    adminImageCleanupNote: () => 'mock cleanup safely retained the object',
    editingSizeGuideImagePath: '',
    sizeGuideImageRemoveRequested: false,
    sb: {
      from(table) {
        if (table === 'product_images') return {
          select() { return { limit: async () => ({ data: null, error: productImagesProbeError }) }; },
        };
        if (table === 'products') return {
          update() {
            const builder = {
              eq() { return builder; },
              select() { return builder; },
              maybeSingle: async () => productUpdateResult || { data: { id: 'p-1' }, error: null },
            };
            return builder;
          },
        };
        throw new Error(`Unexpected table ${table}`);
      },
    },
    variantKey: (color, size) => `${String(color || '').toLowerCase()}||${String(size || '').toLowerCase()}`,
    normalizeVariantText: value => String(value || '').toLowerCase(),
  };
  return { context, cleanupCalls };
}

// Mock only the transport: the actual browser uploader prepares WebP and must
// attach the exact attempted PUT key even when fetch rejects after an uncertain PUT.
const annotateContext = { imageObjectKey: value => String(value || '').trim() };
const annotateUploadError = executeFunction(uploadErrorKeySource, 'adminImageUploadErrorWithKey', annotateContext);
for (const originalExtension of ['jpg', 'png', 'webp']) {
  const requests = [];
  const uploadContext = {
    imageObjectKey: value => String(value || '').trim(),
    adminImageUploadErrorWithKey: annotateUploadError,
    captureAdminOperationContext: isCurrent => ({ userId: 'user-1', authEpoch: 1, isCurrent }),
    ensureAdminOperationCurrent() {},
    sb: { auth: { getSession: async () => ({ data: { session: { access_token: 'mock-token', user: { id: 'user-1' } } } }) } },
    assertAdminSessionUserMatches() {},
    prepareProductImageForUpload: async file => ({ ...file, type: 'image/webp', name: 'prepared.webp' }),
    uploadExtension: () => 'webp',
    R2_MIME_EXTENSION: {},
    R2_ALLOWED_IMAGE_TYPES: new Set(['image/webp']),
    R2_EXTENSION_MIME: { webp: 'image/webp' },
    workerObjectUrl: key => `https://mock.invalid/${key}`,
    fetch: async url => { requests.push(url); throw new Error('synthetic connection loss after PUT'); },
    waitForUploadRetry: async () => {},
    verifyUploadedObject: async () => {},
    AbortController,
    setTimeout,
    clearTimeout,
  };
  const uploadImageToR2 = executeFunction(uploadImageToR2Source, 'uploadImageToR2', uploadContext);
  let caught;
  try {
    await uploadImageToR2(`products/p-1/gallery/hash-${originalExtension}.${originalExtension}`, { name: `photo.${originalExtension}`, type: `image/${originalExtension === 'jpg' ? 'jpeg' : originalExtension}` }, () => true, { forceWebp: true });
  } catch (error) { caught = error; }
  assert.ok(caught, 'El mock de red debe producir un fallo de PUT incierto.');
  assert.equal(caught.r2ObjectKey, `products/p-1/gallery/hash-${originalExtension}.webp`, `La clave de ${originalExtension} debe reflejar el objeto WebP realmente solicitado.`);
  assert.equal(requests.length, 4, 'El PUT incierto reintenta la misma clave un número finito de veces.');
  assert.ok(requests.every(url => url.endsWith(`hash-${originalExtension}.webp`)), 'Todos los reintentos apuntan al mismo objeto WebP canónico.');
}

const fallback = adminContext({
  productImagesProbeError: { missingTable: true },
  productUpdateResult: { data: null, error: { message: 'synthetic main image update failure' } },
});
const uploadProductImages = executeFunction(uploadProductImagesSource, 'uploadProductImages', fallback.context);
await assert.rejects(uploadProductImages('p-1', [{ name: 'main.png' }], 'user-1'), /mock cleanup safely retained the object/);
assert.equal(fallback.cleanupCalls.length, 1, 'Un fallo al guardar image_url activa compensación paginada.');
assert.equal(fallback.cleanupCalls[0].productId, 'p-1');
assert.equal(fallback.cleanupCalls[0].imagePath, 'products/p-1/gallery/hash-1.webp', 'La extensión PNG original se compensa bajo su clave WebP final.');

const uncertainGuide = adminContext({ failUploadNumber: 1 });
const uploadSizeGuidePhoto = executeFunction(uploadSizeGuidePhotoSource, 'uploadSizeGuidePhoto', uncertainGuide.context);
await assert.rejects(uploadSizeGuidePhoto('p-1', { name: 'guide.png' }), /mock cleanup safely retained the object/);
assert.deepEqual(uncertainGuide.cleanupCalls.map(call => call.imagePath), ['products/p-1/size-guide/hash-1.webp'], 'Un PUT incierto de la guía usa la clave WebP adjunta al error.');

const guide = adminContext({
  productUpdateResult: { data: null, error: { message: 'synthetic size guide update failure' } },
});
const uploadGuideAfterUpdateFailure = executeFunction(uploadSizeGuidePhotoSource, 'uploadSizeGuidePhoto', guide.context);
await assert.rejects(uploadGuideAfterUpdateFailure('p-1', { name: 'guide.jpg' }), /mock cleanup safely retained the object/);
assert.equal(guide.cleanupCalls.length, 1, 'Un fallo post-upload de size_guide_image activa compensación.');
assert.equal(guide.cleanupCalls[0].imagePath, 'products/p-1/size-guide/hash-1.webp', 'La entrada JPG se compensa con su clave WebP canónica.');

const variants = adminContext({ failUploadNumber: 2 });
const uploadVariantPhotos = executeFunction(uploadVariantPhotosSource, 'uploadVariantPhotos', variants.context);
await assert.rejects(uploadVariantPhotos('p-1', [], {
  'rojo||m': { name: 'red.webp' },
  'azul||l': { name: 'blue.png' },
}), /synthetic R2 PUT outcome uncertain/);
assert.equal(variants.cleanupCalls.length, 2, 'La carga previa y el PUT incierto pasan por comprobación de referencias.');
assert.deepEqual(variants.cleanupCalls.map(call => call.imagePath), [
  'products/p-1/variants/rojo__m-hash-1.webp',
  'products/p-1/variants/azul__l-hash-2.webp',
]);

console.log('PASS (mock-only): JPG/PNG/WebP uncertain PUTs carry the canonical WebP key; product, guide and variant compensation use it. No R2/Supabase endpoint is contacted.');
