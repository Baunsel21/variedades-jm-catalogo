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
  { category_id: '7', category_name: 'CORSET', display_name: 'Corsets', active: true, is_featured: true, image_url: 'https://images.example/corsets.webp', sort_order: 0 },
  { category_id: '39', category_name: 'CADENA DE CUERPO', display_name: 'BODY CHAIN', active: true, is_featured: true, image_url: 'https://images.example/body-chain.webp', sort_order: 1 },
  { category_id: '40', category_name: 'CINTURILLA', display_name: 'Cinturillas', active: true, is_featured: true, image_url: 'https://images.example/cinturillas.webp', sort_order: 2 }
];
const products = [
  { category: 'CORSET', image_url: 'https://images.example/product-corset.webp' },
  { category: 'CINTURILLA', image_url: 'https://images.example/product-cinturilla.webp' },
  { category: 'CAMISONES', image_url: 'https://images.example/camisones.webp' },
  { category: 'CADENA DE CUERPO', image_url: 'https://images.example/product-chain.webp' }
];
const categoryContext = {
  window: { __sirevyaHomepageCategoryOrder: ['CORSET', 'CINTURILLA', 'CAMISONES', 'CADENA DE CUERPO'] },
  homepageConfig: { categories: categoryRows },
  homepageCatalogProducts: () => products,
  sortRows: rows => [...rows].sort((a, b) => Number(a.sort_order) - Number(b.sort_order)),
  productImages: product => [product.image_url],
  safeHttpsUrl: value => /^https:\/\//.test(String(value || '')) ? String(value) : ''
};
const helpers = `${extractFunction(runtime, 'categoryDirectoryKey')}
${extractFunction(runtime, 'allCatalogCategoryRows')}
allCatalogCategoryRows();`;
const directory = vm.runInNewContext(helpers, categoryContext);
assert.deepEqual(Array.from(directory, row => row.categoryName),
  ['CORSET', 'CINTURILLA', 'CAMISONES', 'CADENA DE CUERPO'],
  'the directory follows the catalog manager order');
assert.deepEqual(Array.from(directory, row => row.displayName),
  ['Corsets', 'Cinturillas', 'Camisones', 'BODY CHAIN'],
  'configured editorial labels are retained and missing labels are presented cleanly');
assert.equal(directory[2].image, 'https://images.example/camisones.webp',
  'a category without a configured homepage tile uses a real catalog product photo');
assert.equal(directory[2].productsCount, 1);

const mosaicStart = runtime.indexOf('function renderFeaturedCategories()');
const mosaicEnd = runtime.indexOf('\n  function ', mosaicStart + 10);
assert.ok(mosaicStart >= 0 && mosaicEnd > mosaicStart);
const mosaic = runtime.slice(mosaicStart, mosaicEnd);
assert.match(mosaic, /category\.is_featured === true/,
  'the homepage mosaic continues to show only its featured categories');
assert.match(mosaic, /ensureCollectionsHeadingControls\(region\)/);
assert.match(runtime, /data-home-directory-category/);
assert.match(runtime, /navigateToCategory\(categoryName\)/,
  'directory tiles use the existing category navigation');
assert.match(runtime, /dialog\.showModal\(\)/);
assert.match(css, /\.homepage-collections-heading\s*\{/);
assert.match(css, /\.homepage-collections-dialog\s*\{/);
assert.match(css, /#homepageFeaturedCategories\\s*\\{\\s*margin-bottom:\\s*28px;/s, 'only a small extra gap separates collections from the following product section');
assert.match(css, /\.homepage-collections-directory\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/s);
assert.match(css, /#homepageCategoryTiles\s*>\s*\.homepage-category-tile:first-child\s*\{[^}]*grid-column:\s*1\s*\/\s*-1/s,
  'the one-large/two-small mosaic remains unchanged');
assert.match(index, /storefront-homepage\.js\?v=20261211-collections-directory1/);
assert.match(index, /storefront-homepage\.css\?v=20261211-collections-directory1/);
console.log('PASS full ordered category directory, actual product image fallback, existing category routing, and preserved 1+2 homepage mosaic.');
