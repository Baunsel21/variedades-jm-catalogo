import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

for (const removed of [
  'catalogPriceFilters',
  'catalogPriceMin',
  'catalogPriceMax',
  'catalogPriceFilterStatus',
  'parseCatalogPriceRange',
  'readCatalogPriceRange',
  'catalogProductMatchesPriceRange',
  'clearCatalogPriceFilter',
  'copyCatalogPriceFilterLink',
  'buildCatalogPriceFilterUrl',
  'Precio (COP)',
  'aria-label="Copiar enlace de filtros públicos del catálogo"',
]) {
  assert.equal(source.includes(removed), false, `Se retiró únicamente el control de rango de precio: ${removed}.`);
}

assert.match(source, /function catalogProductSortPrice\(product\)/, 'El orden por precio sigue usando el precio de catálogo.');
assert.match(source, /else if\(sort==='price_asc'\) arr\.sort\(\(a,b\)=>compareCatalogPrice\(a,b,1\)\)/);
assert.match(source, /else if\(sort==='price_desc'\) arr\.sort\(\(a,b\)=>compareCatalogPrice\(a,b,-1\)\)/);
assert.match(source, /id="categoryButtons"/, 'La navegación de categorías se conserva.');
for (const forbidden of [
  'favoritesOnlyToggle',
  'favoritesFilterButton',
  'productFavoriteButton',
  'data-favorite-id',
  'toggleCatalogFavorite',
  'toggleFavoriteFilter',
  'SIREVYA_CATALOG_FAVORITES_KEY',
  'sirevya_catalog_favorites_v1',
]) {
  assert.equal(source.includes(forbidden), false, `Los favoritos deben permanecer eliminados del catálogo: ${forbidden}.`);
}
assert.doesNotMatch(source, /[♥♡]/, 'No deben aparecer corazones en las tarjetas públicas.');
assert.doesNotMatch(source, /id="detailShare"|function shareProduct\(/,
  'No se reintroduce la acción de compartir producto que fue retirada del diseño.');
assert.match(source, /function clearCatalogFilters\(\)/, 'La acción general de limpiar filtros se conserva.');
assert.match(source, /id="filterMinPrice"/, 'El filtro lateral permite introducir un precio mínimo.');
assert.match(source, /id="filterMaxPrice"/, 'El filtro lateral permite introducir un precio máximo.');
assert.match(source, /function readCatalogPriceBounds\(\)/, 'El rango de precio se lee desde los controles del drawer.');
assert.match(source, /function catalogProductMatchesPriceBounds\(product,bounds\)/, 'El rango de precio se aplica al catálogo.');
assert.match(source, /catalogProductMatchesPriceBounds\(p,priceBounds\)/, 'El render filtra por los límites mínimo y máximo.');
const clearStart=source.indexOf('function clearCatalogFilters()');
const clearEnd=source.indexOf('let catalogCardRevealObserver',clearStart);
const clearFn=source.slice(clearStart,clearEnd);
assert.ok(clearFn.includes("if($('filterMinPrice'))$('filterMinPrice').value='';"));
assert.ok(clearFn.includes("if($('filterMaxPrice'))$('filterMaxPrice').value='';"));
assert.match(source, /function restoreCatalogPublicFiltersFromUrl\(\)/);
assert.match(source, /function syncCatalogPublicFilterUrlState\(\)/);
assert.match(source, /url\.searchParams\.delete\('min_price'\);url\.searchParams\.delete\('max_price'\)/,
  'Los enlaces antiguos dejan de aplicar el rango retirado.');
assert.doesNotMatch(source, /searchParams\.(?:get|set)\('(min_price|max_price)'/,
  'El navegador no restaura ni genera un filtro de rango oculto.');


// Exercise the actual price-bound helpers without invoking any backend or mutating catalog data.
function extractFunction(name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `missing ${name}`);
  const open = source.indexOf('{', start);
  let depth = 0, quote = '', escaped = false, lineComment = false, blockComment = false;
  for (let i = open; i < source.length; i += 1) {
    const ch = source[i], next = source[i + 1];
    if (lineComment) { if (ch === '\n') lineComment = false; continue; }
    if (blockComment) { if (ch === '*' && next === '/') { blockComment = false; i += 1; } continue; }
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (ch === '\\') { escaped = true; continue; }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '/' && next === '/') { lineComment = true; i += 1; continue; }
    if (ch === '/' && next === '*') { blockComment = true; i += 1; continue; }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
    if (ch === '{') depth += 1;
    if (ch === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  assert.fail(`unclosed function ${name}`);
}
const priceNodes = {
  filterMinPrice: { value: '50000' },
  filterMaxPrice: { value: '70000' },
};
const priceContext = vm.createContext({ $: id => priceNodes[id] ?? null });
vm.runInContext([
  extractFunction('readCatalogPriceBounds'),
  extractFunction('catalogProductMatchesPriceBounds'),
].join('\n'), priceContext);
const selectedBounds = priceContext.readCatalogPriceBounds();
assert.deepEqual({ min: selectedBounds.min, max: selectedBounds.max, valid: selectedBounds.valid },
  { min: 50000, max: 70000, valid: true });
assert.equal(priceContext.catalogProductMatchesPriceBounds({ sale_price: 60000 }, selectedBounds), true);
assert.equal(priceContext.catalogProductMatchesPriceBounds({ sale_price: 49999 }, selectedBounds), false);
assert.equal(priceContext.catalogProductMatchesPriceBounds({ sale_price: 70001 }, selectedBounds), false);
priceNodes.filterMinPrice.value = '80000';
priceNodes.filterMaxPrice.value = '40000';
const invertedBounds = priceContext.readCatalogPriceBounds();
assert.equal(invertedBounds.valid, false, 'An inverted range must not silently broaden the catalog.');
assert.equal(priceContext.catalogProductMatchesPriceBounds({ sale_price: 60000 }, invertedBounds), false);
priceNodes.filterMinPrice.value = '';
priceNodes.filterMaxPrice.value = '';
assert.equal(priceContext.catalogProductMatchesPriceBounds({ sale_price: 60000 }, priceContext.readCatalogPriceBounds()), true);

console.log('catalog_price_filter_regression: OK (rango mínimo/máximo activo, COP validado, orden por precio y favoritos retirados del catálogo)');
