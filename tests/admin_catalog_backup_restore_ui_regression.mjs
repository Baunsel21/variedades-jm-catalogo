import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

globalThis.window = {};
globalThis.document = { addEventListener() {} };
const { collectCatalogImageKeys } = await import('../scripts/admin_catalog_backup_restore.mjs');

const worker = 'https://sirevya-images.variedadesjm99.workers.dev';
const catalog = {
  tables: {
    products: [{
      id: '11111111-1111-4111-8111-111111111111',
      image_url: 'products/11111111-1111-4111-8111-111111111111/main.webp',
      size_guide_image: 'products/11111111-1111-4111-8111-111111111111/size-guide/guide.png',
      variants: [{ image_path: 'products/11111111-1111-4111-8111-111111111111/variants/black-m.webp' }]
    }],
    product_images: [
      { image_path: 'products/11111111-1111-4111-8111-111111111111/gallery/01.webp' },
      { image_path: 'products/11111111-1111-4111-8111-111111111111/gallery/01.webp' }
    ]
  }
};
assert.deepEqual(collectCatalogImageKeys(catalog, worker), [
  'products/11111111-1111-4111-8111-111111111111/gallery/01.webp',
  'products/11111111-1111-4111-8111-111111111111/main.webp',
  'products/11111111-1111-4111-8111-111111111111/size-guide/guide.png',
  'products/11111111-1111-4111-8111-111111111111/variants/black-m.webp'
]);
assert.deepEqual(collectCatalogImageKeys({
  tables: {
    products: [{ image_url: 'https://sirevya-images.variedadesjm99.workers.dev/products/abc/main.webp', variants: [] }],
    product_images: []
  }
}, worker), ['products/abc/main.webp']);
assert.throws(() => collectCatalogImageKeys({
  tables: { products: [{ image_url: 'https://external.example/image.jpg' }], product_images: [] }
}, worker), /fotografía externa/);
assert.throws(() => collectCatalogImageKeys({
  tables: { products: [{ image_url: 'products/../private.jpg' }], product_images: [] }
}, worker), /no pertenece al almacenamiento/);

const admin = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const moduleSource = readFileSync(new URL('../scripts/admin_catalog_backup_restore.mjs', import.meta.url), 'utf8');
assert.match(admin, /catalogArchiveDownloadBtn/);
assert.match(admin, /catalogArchiveRestoreBtn/);
assert.match(admin, /catalogArchiveClearBtn/);
assert.match(admin, /admin_catalog_backup_restore\.mjs/);
assert.match(admin, /sirevyaCatalogBackupBridge/);
assert.match(moduleSource, /admin_catalog_export_v1/);
assert.match(moduleSource, /admin_catalog_clear_v2/);
assert.doesNotMatch(moduleSource, /admin_catalog_clear_v1/);
assert.match(moduleSource, /catalogSnapshotFingerprint/);
assert.match(moduleSource, /imageManifest/);
assert.match(moduleSource, /sha256Hex\(image\.bytes\)/);
assert.match(moduleSource, /admin_catalog_restore_v1/);
assert.match(moduleSource, /VACIAR CATALOGO/);
assert.match(moduleSource, /readCatalogBackupZip/);
assert.match(moduleSource, /Authorization: 'Bearer ' \+ state\.session\.access_token/);

console.log('admin_catalog_backup_restore_ui_regression: PASS');
