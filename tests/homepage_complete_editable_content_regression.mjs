import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const editor = read('../admin/_assets/_storefront-homepage-admin.js');
const renderer = read('../storefront-homepage.js');
const storefrontCss = read('../storefront-homepage.css');
const homepage = read('../index.html');
const adminHomepage = read('../admin-homepage.html');
const migration = read('../supabase/migrations/20261210210000_homepage_editable_copy_and_empty_states.sql');
const compactHomepageMigration = read('../supabase/migrations/20261210173000_homepage_selection_two_products.sql');

assert.match(editor, /LABEL_DEFAULTS = Object\.freeze/);
for (const field of ['collections_title', 'view_more_label', 'product_image_placeholder']) {
  assert.match(editor, new RegExp(field), 'The editor must support the homepage copy field ' + field + '.');
}
assert.match(editor, /collection: 'labels'/, 'Homepage labels must be editable in the admin.');
assert.match(editor, /Texto si el bloque está vacío/, 'Each homepage block must have an editable empty-state message.');
assert.match(editor, /const emptyMessage = String\(row\.empty_message \|\| ''\)\.trim\(\)/);
assert.match(editor, /empty_message: emptyMessage/);
assert.match(editor, /comparePricesControl\(row, index\)/);
assert.match(editor, /Cantidad visible en la portada/);
assert.match(editor, /“Ver más” abre el resto de los seleccionados/);
assert.match(editor, /originalPrice <= currentPrice/, 'The old price must remain greater than the real current price.');
assert.match(editor, /makeVideoUpload\(index, 'video_url'/, 'Hero video upload must remain available.');
assert.match(editor, /function productIdOptions\(value\)/,
  'Banner product destinations must be selectable from the loaded real catalog.');
assert.match(editor, /makeSelect\('Producto de destino', row\.link_product_id, productIdOptions\(row\.link_product_id\)/,
  'The product CTA should use a catalog-backed selector rather than requiring a UUID to be pasted.');
assert.match(editor, /El botón de la portada abrirá directamente la ficha del producto seleccionado/,
  'The editor must explain what the product destination does.');
assert.match(editor, /if \(!window\.confirm\(.*Quitar .* de la portada/,
  'Removing a banner or collection must require confirmation before changing the draft.');
assert.match(editor, /Cada mosaico abre su propia vista de catálogo con URL independiente/,
  'The editor must explain that homepage collections open independent URL-backed catalog views.');
assert.match(adminHomepage, /_storefront-homepage-admin\.js\?v=20261229-category-toggle-switch1/,
  'Production must request the visible category-name toggle script.');
assert.match(editor, /makeCheck\('Mostrar nombre sobre la imagen'/,
  'Production category cards must expose the name visibility control.');
assert.match(editor, /nameToggle\.classList\.add\('category-name-toggle'\)/,
  'The category name control must be presented as a clear switch.');
assert.doesNotMatch(editor, /SECTION_KEYS = \[[^\]]*'favorites'/, 'No Favorites block may be exposed in the homepage editor.');

assert.match(renderer, /collections_title: String\(rawLabels\.collections_title/);
assert.match(renderer, /homepageConfig\.labels\?\.view_more_label/);
assert.match(renderer, /entry\.section\.empty_message/);
assert.match(renderer, /homepage-empty-section-message/);
assert.match(renderer, /<del class="commercialOldPrice">/);
assert.match(renderer, /<strong class="commercialPromoPrice">/);
assert.match(storefrontCss, /\.homepage-empty-section-message/);
assert.match(homepage, /id="homepageCollectionsTitle"/);

assert.match(migration, /'collections_title', 'Nuestras Colecciones'/);
assert.match(migration, /'empty_message'/);
assert.match(compactHomepageMigration, /jsonb_set\(section\.value, '\{product_limit\}', '2'::jsonb/);
assert.match(compactHomepageMigration, /Preserve the selected product IDs/);
assert.match(migration, /STOREFRONT_HOMEPAGE_LABELS_INVALID/);
assert.doesNotMatch(migration, /cleanup_inventory_reservations/i, 'The homepage copy migration must not reference inventory cleanup.');
assert.doesNotMatch(migration, /UPDATE\s+public\.(?:products|orders)\b/i, 'The migration must not change products or orders.');
assert.doesNotMatch(migration, /online_payments_enabled|wompi|pse|telegram/i, 'The migration must not touch payments or notifications.');

console.log('homepage_complete_editable_content_regression: PASS (editable copy, empty blocks, hero media, previous prices, no Favorites)');

assert.match(editor, /callPublicCatalogRpc\('get_public_catalog_readonly'\)/, 'Production homepage editor must use read-only catalog RPC.');
assert.doesNotMatch(editor, /callPublicCatalogRpc\('get_public_catalog'\)/, 'Production homepage editor must not call cleanup-on-read legacy RPC.');
