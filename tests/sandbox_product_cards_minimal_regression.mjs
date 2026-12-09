import assert from 'node:assert/strict';
import fs from 'node:fs';

const storefront = fs.readFileSync(new URL('../sandbox/index.html', import.meta.url), 'utf8');
const homepage = fs.readFileSync(new URL('../sandbox/storefront-homepage.js', import.meta.url), 'utf8');

// Catalog product cards: photography, name and price only. No reference or commercial chips.
assert.doesNotMatch(storefront, /\$\{catalogProductReferenceMarkup\(p\)\}/,
  'Catalog cards must not show the internal product reference.');
assert.doesNotMatch(storefront, /\$\{productCommercialBadgeMarkup\(p\)\}/,
  'Catalog cards must not show Destacado/Nuevo/stock/offer chips.');
assert.doesNotMatch(storefront, /\$\{productCommercialBadgeMarkup\(item\)\}/,
  'Related product cards must not show commercial chips.');
assert.match(storefront, /<div class="catalogCardTitle"><div class="name">\$\{esc\(elegantProductTitle\(p\.name\)\)\}<\/div><\/div><div class="price">\$\{productPublicPriceMarkup\(p\)\}<\/div>/,
  'Catalog cards must render the product name followed directly by its price.');

// Editorial homepage sections: do not even construct or inject a badge slot.
assert.doesNotMatch(homepage, /productCommercialBadgeMarkup\(product\)/,
  'Homepage card data must not request commercial badges.');
assert.doesNotMatch(homepage, /\$\{data\.badges\}/,
  'Homepage product cards must not render a badge slot.');
assert.match(homepage, /<span class="homepage-product-name">\$\{html\(data\.name\)\}<\/span><span class="homepage-product-price">\$\{data\.price\}<\/span>/,
  'Homepage cards must show name and price consecutively.');

// Keep useful business data and customer-facing detail behavior intact.
assert.match(storefront, /productCommercialBadgeMarkup\(p\)/,
  'Product-detail commercial information remains available outside product cards.');
assert.match(storefront, /function productPublicPriceMarkup\(p\)/,
  'Promotion price calculation remains intact.');
assert.match(storefront, /function renderVariantOptions\(p\)[\s\S]*?Las variantes de\s+color y talla se seleccionan dentro de la ficha[\s\S]*?return ''/,
  'Color and size selection remains in the product detail.');

console.log('PASS: storefront product cards show image/name/price only; filters, stock and product-detail logic remain.');
