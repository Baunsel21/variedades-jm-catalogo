import assert from 'node:assert/strict';
import { createCatalogBackupZip, readCatalogBackupZip } from '../scripts/admin_catalog_backup_archive.mjs';

const catalog = {
  format: 'sirevya-catalog-backup',
  version: 1,
  exported_at: '2026-12-11T17:00:00.000Z',
  owner_id: 'admin-user-1',
  tables: {
    products: [{ id: 'product-1', code: 'COR-001', name: 'Corset', sale_price: 55000, quantity: 4,
      colors: ['Negro'], sizes: ['M'], variants: [{ color: 'Negro', size: 'M', stock: 4 }],
      image_url: 'products/product-1/main.webp' }],
    product_images: [{ id: 'gallery-1', product_id: 'product-1', image_path: 'products/product-1/gallery/01.webp', sort_order: 0 }],
    categories: [{ id: 1, name: 'Corset', sort_order: 0 }],
    product_cost_profiles: [],
    product_cost_history_links: [],
    storefront_product_combos: [],
    sales_product_links: [],
    inventory_reservation_links: [],
  },
};
const imageBytes = new TextEncoder().encode('synthetic image bytes for a local archive test');
const secondaryBytes = new Uint8Array([0, 1, 2, 3, 254, 255]);
const zip = await createCatalogBackupZip({
  catalog,
  projectRef: 'hnlbbtnfmbnbkcgegufa',
  images: [
    { key: 'products/product-1/main.webp', bytes: imageBytes, contentType: 'image/webp' },
    { key: 'products/product-1/gallery/01.webp', bytes: secondaryBytes, contentType: 'image/webp' },
  ],
});
assert.equal(zip.type, 'application/zip');
assert.ok(zip.size > imageBytes.length + secondaryBytes.length);

const restored = await readCatalogBackupZip(zip, 'hnlbbtnfmbnbkcgegufa');
assert.equal(restored.catalog.owner_id, 'admin-user-1');
assert.equal(restored.manifest.product_count, 1);
assert.equal(restored.manifest.image_count, 2);
assert.deepEqual(restored.catalog.tables.products[0].variants[0], { color: 'Negro', size: 'M', stock: 4 });
assert.equal(restored.images.length, 2);
assert.deepEqual([...restored.images.find(x => x.key.endsWith('main.webp')).bytes], [...imageBytes]);
assert.deepEqual([...restored.images.find(x => x.key.endsWith('01.webp')).bytes], [...secondaryBytes]);

await assert.rejects(
  () => readCatalogBackupZip(zip, 'another-project-ref'),
  /CATALOG_ARCHIVE_PROJECT_OR_FORMAT_MISMATCH/,
);

const damaged = new Uint8Array(await zip.arrayBuffer());
const needle = new TextEncoder().encode('synthetic image bytes for a local archive test');
let position = -1;
outer: for (let i = 0; i <= damaged.length - needle.length; i += 1) {
  for (let j = 0; j < needle.length; j += 1) if (damaged[i + j] !== needle[j]) continue outer;
  position = i; break;
}
assert.notEqual(position, -1);
damaged[position + 3] ^= 0xff;
await assert.rejects(
  () => readCatalogBackupZip(new Blob([damaged], { type: 'application/zip' }), 'hnlbbtnfmbnbkcgegufa'),
  /CATALOG_ARCHIVE_ZIP_CHECKSUM_INVALID/,
);

const invalidCatalog = { ...catalog, owner_id: '' };
await assert.rejects(
  () => createCatalogBackupZip({ catalog: invalidCatalog, projectRef: 'hnlbbtnfmbnbkcgegufa', images: [] }),
  /CATALOG_ARCHIVE_CATALOG_INVALID/,
);

const photoFreeCatalog = JSON.parse(JSON.stringify(catalog));
photoFreeCatalog.tables.products[0].image_url = '';
photoFreeCatalog.tables.product_images = [];
const photoFreeZip = await createCatalogBackupZip({
  catalog: photoFreeCatalog,
  projectRef: 'hnlbbtnfmbnbkcgegufa',
  images: [],
});
const photoFreeRestored = await readCatalogBackupZip(photoFreeZip, 'hnlbbtnfmbnbkcgegufa');
assert.equal(photoFreeRestored.catalog.tables.products.length, 1);
assert.equal(photoFreeRestored.images.length, 0);

console.log('admin_catalog_backup_archive_regression: PASS');
