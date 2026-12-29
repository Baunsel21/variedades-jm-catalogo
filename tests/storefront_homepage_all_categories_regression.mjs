import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const runtime = fs.readFileSync('storefront-homepage.js', 'utf8');
const css = fs.readFileSync('storefront-homepage.css', 'utf8');
const index = fs.readFileSync('index.html', 'utf8');
new vm.Script(runtime, { filename: 'storefront-homepage.js' });

function extractFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `missing function ${name}`);
  const open = source.indexOf('{', start);
  let depth = 0;
  let quote = '';
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (let i = open; i < source.length; i += 1) {
    const char = source[i];
    const next = source[i + 1];
    if (lineComment) { if (char === '\n') lineComment = false; continue; }
    if (blockComment) { if (char === '*' && next === '/') { blockComment = false; i += 1; } continue; }
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (char === '\\') { escaped = true; continue; }
      if (char === quote) quote = '';
      continue;
    }
    if (char === '/' && next === '/') { lineComment = true; i += 1; continue; }
    if (char === '/' && next === '*') { blockComment = true; i += 1; continue; }
    if (char === '"' || char === "'" || char === '`') { quote = char; continue; }
    if (char === '{') depth += 1;
    if (char === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  assert.fail(`unclosed function ${name}`);
}

const categoryRows = [
  { category_id: '7', category_name: 'CORSET', display_name: '\u200B', active: true, is_featured: true, image_url: 'https://images.example/corsets.webp', sort_order: 0 },
  { category_id: '39', category_name: 'CADENA DE CUERPO', display_name: 'BODY CHAIN', active: true, is_featured: true, image_url: 'https://images.example/body-chain.webp', sort_order: 1 },
  { category_id: '40', category_name: 'CINTURILLA', display_name: 'Cinturillas', active: true, is_featured: true, image_url: 'https://images.example/cinturillas.webp', sort_order: 2 }
];
const products = [
  { id: 'corset-available', code: 'COR-001', name: 'Corset', category: 'CORSET', sale_price: 30000, quantity: 1, variants: [], image_url: 'https://images.example/product-corset.webp' },
  { id: 'cinturilla-available', code: 'CIN-001', name: 'Cinturilla', category: 'CINTURILLA', sale_price: 30000, quantity: 1, variants: [], image_url: 'https://images.example/product-cinturilla.webp' },
  { id: 'camison-sold-out', code: 'CAM-002', name: 'Camisón agotado', category: 'CAMISONES', sale_price: 60000, quantity: 0, variants: [{ size: 'M', color: 'Blanco', stock: 0 }], image_url: 'https://images.example/camisones-sold-out.webp' },
  { id: 'camison-stale-variant', code: 'CAM-003', name: 'Camisón variante agotada', category: 'CAMISONES', sale_price: 60000, quantity: 5, variants: [{ size: 'M', color: 'Blanco', stock: 0 }], image_url: 'https://images.example/camisones-stale.webp' },
  { id: 'camison-available', code: 'CAM-001', name: 'Camisón disponible', category: 'CAMISONES', sale_price: 60000, quantity: 1, variants: [{ size: 'M', color: 'Blanco', stock: 1 }], image_url: 'https://images.example/camisones.webp' },
  { id: 'camison-no-price', code: 'CAM-004', name: 'Camisón sin precio', category: 'CAMISONES', sale_price: 0, quantity: 2, variants: [], image_url: 'https://images.example/camisones-unpriced.webp' },
  { id: 'chain-available', code: 'CAD-001', name: 'Cadena', category: 'CADENA DE CUERPO', sale_price: 20000, quantity: 1, variants: [], image_url: 'https://images.example/product-chain.webp' }
];
const categoryContext = {
  window: { __sirevyaHomepageCategoryOrder: ['CORSET', 'CINTURILLA', 'CAMISONES', 'CADENA DE CUERPO'] },
  NON_COMMERCIAL_PRODUCT_CODES: new Set(['SBX-WOMPI-001', 'SBX-WOMPI-002']),
  isSandboxStorefrontPage: () => false,
  isLocalHomepagePreview: () => false,
  homepageConfig: { categories: categoryRows },
  homepageCatalogProducts: () => products,
  sortRows: rows => [...rows].sort((a, b) => Number(a.sort_order) - Number(b.sort_order)),
  productImages: product => [product.image_url],
  safeHttpsUrl: value => /^https:\/\//.test(String(value || '')) ? String(value) : ''
};
const stockHelpers = `${extractFunction(index, 'normalizeVariants')}
${extractFunction(index, 'variantList')}
${extractFunction(index, 'productStockTotal')}`;
const helpers = `${stockHelpers}
${extractFunction(runtime, 'isCommercialHomepageProduct')}
${extractFunction(runtime, 'isHomepageProductAvailableForPurchase')}
${extractFunction(runtime, 'categoryDirectoryKey')}
${extractFunction(runtime, 'allCatalogCategoryRows')}
allCatalogCategoryRows();`;
const directory = vm.runInNewContext(helpers, categoryContext);
assert.deepEqual(Array.from(directory, row => row.categoryName),
  ['CORSET', 'CINTURILLA', 'CAMISONES', 'CADENA DE CUERPO'],
  'the directory follows the catalog manager order');
assert.deepEqual(Array.from(directory, row => row.displayName),
  ['', 'Cinturillas', 'Camisones', 'BODY CHAIN'],
  'a category with a title embedded in its image has no duplicate directory overlay; remaining editorial labels and fallback labels remain');
assert.equal(directory[0].alt, 'Corset', 'the hidden visual label still has a useful accessible alt label');
assert.equal(directory[2].image, 'https://images.example/camisones.webp',
  'a category without a configured homepage tile uses the first sellable catalog product photo, not a preceding exhausted one');
assert.equal(directory[2].productsCount, 1,
  'Camisones cuenta solo su producto con precio y stock vendible, no el agotado, el stock de variante obsoleto ni el que no tiene precio');

const mosaicStart = runtime.indexOf('function renderFeaturedCategories()');
const mosaicEnd = runtime.indexOf('\n  function ', mosaicStart + 10);
assert.ok(mosaicStart >= 0 && mosaicEnd > mosaicStart);
const mosaic = runtime.slice(mosaicStart, mosaicEnd);
assert.match(mosaic, /category\.is_featured === true/,
  'the homepage mosaic continues to show only its featured categories');
assert.match(mosaic, /ensureCollectionsHeadingControls\(region\)/);
assert.match(runtime, /data-home-directory-category/);
assert.ok(runtime.includes("const titleMarkup = category.displayName ? `<strong>${html(category.displayName)}</strong>` : '';"),
  'the full category directory omits its overlay when the title is already embedded in the image');
assert.match(runtime, /navigateToCategory\(categoryName\)/,
  'directory tiles use the existing category navigation');
assert.match(runtime, /dialog\.showModal\(\)/);
assert.match(css, /\.homepage-collections-heading\s*\{/);
assert.match(css, /\.homepage-collections-dialog\s*\{/);
assert.match(css, /#homepageFeaturedCategories\s*\{\s*margin-bottom:\s*28px;/s, 'only a small extra gap separates collections from the following product section');
assert.match(css, /\.homepage-collections-directory\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/s);
assert.match(css, /#homepageCategoryTiles\s*>\s*\.homepage-category-tile:first-child\s*\{[^}]*grid-column:\s*1\s*\/\s*-1/s,
  'the one-large/two-small mosaic remains unchanged');
assert.match(index, /storefront-homepage\.js\?v=20261229-homepage-price-pair1/);
assert.match(index, /storefront-homepage\.css\?v=20261229-homepage-price-pair1/);
console.log('PASS full ordered category directory, actual product image fallback, existing category routing, and preserved 1+2 homepage mosaic.');
