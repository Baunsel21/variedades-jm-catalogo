import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  assertManageableImageReference,
  createProductGalleryOperations,
  isProductionImageReference,
  normalizeProductGallery,
  ProductGalleryAdminError
} from '../sandbox/_assets/_product-gallery-admin.js';

const USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_USER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PRODUCT_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const ROW_IDS = [
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
  'ffffffff-ffff-4fff-8fff-ffffffffffff',
  '11111111-1111-4111-8111-111111111111'
];

function deepCopy(value) {
  return JSON.parse(JSON.stringify(value));
}

function galleryRow(index, path, order) {
  return { id: ROW_IDS[index], product_id: PRODUCT_ID, user_id: USER_ID, image_path: path, sort_order: order };
}

function memoryHarness({ imageUrl = 'main.webp', gallery = [], failUpdateAt = 0, wrongSessionUser = '' } = {}) {
  const db = {
    product: { id: PRODUCT_ID, user_id: USER_ID, name: 'Producto de prueba', code: 'T-01', image_url: imageUrl },
    gallery: deepCopy(gallery)
  };
  let updateCalls = 0;
  let insertCounter = 3;
  const context = {
    authenticated: true,
    authorized: true,
    userId: USER_ID,
    accessToken: 'mock-session-token',
    sessionEpoch: 3,
    editorEpoch: 5,
    selectedProductId: PRODUCT_ID,
    selectionEpoch: 7
  };

  const adapter = {
    async authorize(snapshot) {
      if (!context.authenticated || !context.accessToken) throw new ProductGalleryAdminError('sesión inválida', 'SESSION_REQUIRED');
      if (snapshot.userId !== USER_ID || (wrongSessionUser && snapshot.userId !== wrongSessionUser)) {
        throw new ProductGalleryAdminError('sesión no coincide con el administrador', 'SESSION_MISMATCH');
      }
      return true;
    },
    async listProducts(userId) {
      if (userId !== USER_ID) return [];
      return [{ id: db.product.id, user_id: db.product.user_id, name: db.product.name, code: db.product.code, image_url: db.product.image_url }];
    },
    async readProduct(productId, userId) {
      if (productId !== PRODUCT_ID || userId !== USER_ID) throw new ProductGalleryAdminError('filtro RLS inválido', 'PRODUCT_READ_BLOCKED');
      return { product: deepCopy(db.product), gallery: deepCopy(db.gallery).sort((a, b) => a.sort_order - b.sort_order) };
    },
    async updateGalleryOrder({ row, productId, userId, expectedOrder, sortOrder }) {
      updateCalls += 1;
      if (failUpdateAt && updateCalls === failUpdateAt) throw new ProductGalleryAdminError('fallo DML simulado', 'SUPABASE_ERROR');
      const target = db.gallery.find(item => item.id === row.id && item.product_id === productId && item.user_id === userId && item.sort_order === expectedOrder);
      if (!target) throw new ProductGalleryAdminError('actualización sin fila precisa', 'GALLERY_UPDATE_UNCONFIRMED');
      target.sort_order = sortOrder;
      return deepCopy(target);
    },
    async insertGallery({ productId, userId, imagePath, sortOrder }) {
      const row = {
        id: ROW_IDS[insertCounter++] || `22222222-2222-4222-8222-22222222222${insertCounter}`,
        product_id: productId,
        user_id: userId,
        image_path: imagePath,
        sort_order: sortOrder
      };
      db.gallery.push(row);
      return deepCopy(row);
    },
    async deleteInsertedGalleryRow({ row, productId, userId }) {
      const index = db.gallery.findIndex(item => item.id === row.id && item.product_id === productId && item.user_id === userId && item.image_path === row.image_path);
      if (index < 0) throw new ProductGalleryAdminError('rollback DB relation not found', 'ROLLBACK_UNCONFIRMED');
      db.gallery.splice(index, 1);
      return true;
    },
    async updatePrimary({ productId, userId, expectedImageUrl, imageUrl: nextUrl }) {
      if (productId !== PRODUCT_ID || userId !== USER_ID || (db.product.image_url ?? null) !== (expectedImageUrl ?? null)) {
        throw new ProductGalleryAdminError('concurrencia en imagen principal', 'PRIMARY_UPDATE_UNCONFIRMED');
      }
      db.product.image_url = nextUrl;
      return deepCopy(db.product);
    }
  };
  return { db, context, adapter, operations: createProductGalleryOperations(adapter, () => ({ ...context })) };
}

function ordersByPath(rows) {
  return Object.fromEntries(rows.map(row => [row.image_path, row.sort_order]));
}

// The real normalizer must pin the principal and retain deterministic sort_order ordering.
{
  const product = { id: PRODUCT_ID, user_id: USER_ID, image_url: 'main.webp' };
  const normalized = normalizeProductGallery(product, [
    galleryRow(0, 'third.webp', 9),
    galleryRow(1, 'main.webp', 5),
    galleryRow(2, 'first.webp', 1)
  ]);
  assert.deepEqual(normalized.map(row => row.image_path), ['main.webp', 'first.webp', 'third.webp']);
  assert.equal(normalized[0].isPrimary, true);
  assert.equal(normalized[0].inGallery, true);
}

// The actual operation reorders one position and verifies readback from the in-memory adapter.
{
  const harness = memoryHarness({ gallery: [
    galleryRow(0, 'a.webp', 0), galleryRow(1, 'b.webp', 1), galleryRow(2, 'c.webp', 2)
  ] });
  const verified = await harness.operations.moveImage(PRODUCT_ID, ROW_IDS[1], -1);
  assert.deepEqual(ordersByPath(verified.gallery), { 'a.webp': 1, 'b.webp': 0, 'c.webp': 2 });
  assert.deepEqual(ordersByPath(harness.db.gallery), { 'a.webp': 1, 'b.webp': 0, 'c.webp': 2 });
}

// Promoting a gallery photo retains a previously unlisted main image as product_images row.
{
  const harness = memoryHarness({ imageUrl: 'legacy-main.webp', gallery: [galleryRow(0, 'next-main.webp', 0)] });
  const verified = await harness.operations.setPrimaryImage(PRODUCT_ID, ROW_IDS[0]);
  assert.equal(verified.product.image_url, 'next-main.webp');
  assert.ok(verified.gallery.some(row => row.image_path === 'legacy-main.webp'), 'La foto principal anterior queda en product_images.');
  assert.equal(harness.db.product.image_url, 'next-main.webp');
}

// A mid-flight DML failure must not return success; successful earlier writes are rolled back and reread.
{
  const initial = [galleryRow(0, 'a.webp', 0), galleryRow(1, 'b.webp', 1), galleryRow(2, 'c.webp', 2)];
  const harness = memoryHarness({ gallery: initial, failUpdateAt: 2 });
  await assert.rejects(
    harness.operations.moveImage(PRODUCT_ID, ROW_IDS[1], -1),
    error => error instanceof ProductGalleryAdminError && error.code === 'GALLERY_UPDATE_ROLLED_BACK' && /No se confirmó/.test(error.message)
  );
  assert.deepEqual(ordersByPath(harness.db.gallery), { 'a.webp': 0, 'b.webp': 1, 'c.webp': 2 });
}

// Invalid session/user and stale editor state are blocked before DML.
{
  const harness = memoryHarness({ gallery: [galleryRow(0, 'a.webp', 0), galleryRow(1, 'b.webp', 1)], wrongSessionUser: OTHER_USER_ID });
  harness.context.userId = OTHER_USER_ID;
  const before = deepCopy(harness.db.gallery);
  await assert.rejects(harness.operations.moveImage(PRODUCT_ID, ROW_IDS[1], -1), /sesión no coincide/);
  assert.deepEqual(harness.db.gallery, before);
}
{
  const harness = memoryHarness({ gallery: [galleryRow(0, 'a.webp', 0)] });
  harness.context.authenticated = false;
  await assert.rejects(harness.operations.authorize(), error => error?.code === 'SESSION_REQUIRED');
}

// Production storefront, image-worker, and R2 URLs are explicitly forbidden mutation targets.
for (const value of [
  'https://sirevya.com.co/products/a.webp',
  'https://admin.sirevya.com.co/products/a.webp',
  'https://sirevya-images.variedadesjm99.workers.dev/products/a.webp',
  'https://pub-example.r2.dev/products/a.webp'
]) {
  assert.equal(isProductionImageReference(value), true, `Debe reconocer URL de Production: ${value}`);
  assert.throws(() => assertManageableImageReference(value), error => error?.code === 'PRODUCTION_IMAGE_REFERENCE');
}
assert.equal(assertManageableImageReference('products/sandbox/current.webp'), 'products/sandbox/current.webp');

// The in-memory core still rejects a Production reference passed by a malicious caller.
{
  const harness = memoryHarness({ gallery: [galleryRow(0, 'https://sirevya.com.co/old.webp', 0)] });
  await assert.rejects(harness.operations.setPrimaryImage(PRODUCT_ID, ROW_IDS[0]), error => error?.code === 'PRODUCTION_IMAGE_REFERENCE');
  assert.equal(harness.db.product.image_url, 'main.webp');
}

// A selection change while an adapter read is pending invalidates the real operation before DML.
{
  const harness = memoryHarness({ gallery: [galleryRow(0, 'a.webp', 0), galleryRow(1, 'b.webp', 1)] });
  let releaseRead;
  const originalRead = harness.adapter.readProduct;
  harness.adapter.readProduct = async (...args) => {
    await new Promise(resolve => { releaseRead = resolve; });
    return originalRead(...args);
  };
  const pending = harness.operations.moveImage(PRODUCT_ID, ROW_IDS[1], -1);
  while (!releaseRead) await new Promise(resolve => setTimeout(resolve, 0));
  harness.context.selectionEpoch += 1;
  harness.context.selectedProductId = '99999999-9999-4999-8999-999999999999';
  releaseRead();
  await assert.rejects(pending, error => error?.code === 'STALE_EDITOR');
  assert.deepEqual(ordersByPath(harness.db.gallery), { 'a.webp': 0, 'b.webp': 1 });
}

const adminHtml = fs.readFileSync(new URL('../sandbox/_admin.html', import.meta.url), 'utf8');
assert.match(adminHtml, /SANDBOX_BUILDER_COPY_BEGIN: sandbox\/_assets\/_product-gallery-admin\.js/);
assert.match(adminHtml, /SANDBOX_BUILDER_COPY_END: sandbox\/_assets\/_product-gallery-admin\.js/);
assert.match(adminHtml, /<script type="module" src="\.\/\_assets\/\_product-gallery-admin\.js"/);
assert.match(adminHtml, /id="product-gallery-panel"/);

console.log('PASS: Sandbox product gallery order, primary preservation, readback/rollback, session/editor guards, Production URL rejection and builder markers.');
