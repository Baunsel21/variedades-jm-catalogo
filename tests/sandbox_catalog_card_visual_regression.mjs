import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync(new URL('../sandbox/index.html', import.meta.url), 'utf8');
const homepage = fs.readFileSync(new URL('../sandbox/storefront-homepage.js', import.meta.url), 'utf8');

function exactFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `Missing function ${name}`);
  const open = source.indexOf('{', start);
  assert.ok(open > start, `Missing body for ${name}`);
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}') depth -= 1;
    if (depth === 0) return source.slice(start, index + 1);
  }
  assert.fail(`Unclosed function ${name}`);
}

const commerce = vm.createContext({ money: value => `$${Number(value).toLocaleString('en-US')}` });
vm.runInContext([
  exactFunction(html, 'productPromotionPrice'),
  exactFunction(html, 'productPublicPriceMarkup'),
].join('\n'), commerce, { timeout: 1000 });

const context = vm.createContext({
  cart: [],
  productImages: product => product.image_url ? [product.image_url] : [],
  esc: value => String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]),
  elegantProductTitle: value => String(value ?? '').trim(),
  catalogPublicStockTotal: product => Number(product.available_stock) || 0,
  hasOwnActiveReservationForProduct: () => false,
  productPublicPriceMarkup: commerce.productPublicPriceMarkup,
});
vm.runInContext(exactFunction(html, 'renderCatalogProductCard'), context, { timeout: 1000 });

const product = {
  id: 'synthetic-card-001',
  name: 'Corset <Editorial>',
  code: 'SKU-DO-NOT-DISPLAY',
  image_url: 'https://images.synthetic.invalid/corset.webp',
  sale_price: 100000,
  promo_price: 75000,
  promo_starts_at: '2020-01-01T00:00:00Z',
  promo_ends_at: '2099-01-01T00:00:00Z',
  is_featured: true,
  is_new: true,
  available_stock: 2,
  last_units_threshold: 3,
  stock_reliable: true,
  colors: ['Rubí'],
  sizes: ['S'],
  variants: [{ color: 'Rubí', size: 'S', stock: 2 }],
};
const markup = context.renderCatalogProductCard(product);
assert.match(markup, /<img[^>]+data-src="https:\/\/images\.synthetic\.invalid\/corset\.webp"/,
  'The card retains its product photograph.');
assert.match(markup, /<div class="name">Corset &lt;Editorial&gt;<\/div>/,
  'The card displays the safely escaped product name.');
assert.match(markup, /<del class="commercialOldPrice">\$100,000<\/del><strong class="commercialPromoPrice">\$75,000<\/strong>/,
  'The card displays the real-time promotional price calculation.');
assert.doesNotMatch(markup, /SKU-DO-NOT-DISPLAY|Ref\.|productReference/,
  'Internal product references are not displayed.');
assert.doesNotMatch(markup, /Destacado|Nuevo|Oferta|Últimas unidades|commercialBadge|inventoryLock|RESERVADO \/ AGOTADO/,
  'Commercial and stock labels are not displayed on product cards.');
assert.doesNotMatch(markup, /colorDot|sizeOption|variantOptions|cartButton|favorite/,
  'Cards contain no extra selector, cart or Favorites controls.');
assert.match(markup, /class="card inventoryUnavailable"|class="card "/,
  'Availability remains represented in the existing card state.');
assert.equal(product.code, 'SKU-DO-NOT-DISPLAY', 'Removing its public label does not mutate internal identifiers.');
assert.equal(product.is_featured, true, 'Commercial filter metadata remains intact.');
assert.equal(product.stock_reliable, true, 'Inventory metadata remains intact.');
assert.equal(product.variants[0].stock, 2, 'Variant stock remains intact.');

const regularProduct = { ...product, promo_price: 250000 };
const regularMarkup = context.renderCatalogProductCard(regularProduct);
assert.match(regularMarkup, /<div class="price">\$100,000<\/div>/,
  'An invalid promotion falls back to the regular public price.');
assert.doesNotMatch(regularMarkup, /commercialOldPrice|commercialPromoPrice/);

assert.match(html, /function productCommercialBadgeMarkup\(/,
  'Commercial badge rules remain available outside product tiles.');
assert.match(html, /detailBadges\.innerHTML=productCommercialBadgeMarkup\(p\)/,
  'Product detail keeps its commercial information.');
assert.match(html, /renderDetailVariants\(p,firstColor,firstSize\)/,
  'Product detail keeps functional color and size selection.');
assert.match(html, /updateDetailStockNotice\(p\)/,
  'Product detail keeps availability alerts.');
assert.match(html, /productMatchesCommercialFilters\(p\)/,
  'Commercial metadata and filters remain connected.');
assert.doesNotMatch(html, /function catalogProductReferenceMarkup\s*\(/,
  'The obsolete public-reference renderer is removed.');

assert.doesNotMatch(homepage, /productCommercialBadgeMarkup\(product\)|data\.badges/,
  'Homepage best-seller and offer cards do not inject commercial badges.');
assert.match(homepage, /<span class="homepage-product-name">\$\{html\(data\.name\)\}<\/span><span class="homepage-product-price">\$\{data\.price\}<\/span>/,
  'Homepage product cards retain their configured name and calculated price.');
assert.doesNotMatch(html, /productCommercialBadgeMarkup\(item\)/,
  'Related-product tiles do not inject a commercial badge.');

console.log('PASS sandbox_catalog_card_visual_regression: product tiles show only photo, name and correctly calculated price; internal SKU, commercial tags and card selectors are absent while inventory, commercial filters, variants, gallery and availability remain functional in product detail.');
