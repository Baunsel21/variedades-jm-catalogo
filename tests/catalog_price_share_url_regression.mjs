import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const patterns = [
  /function normalizeText\(v\)\{[\s\S]*?\n\}/,
  /function catalogSizeFilterKey\(value\)\{[\s\S]*?\n\}/,
  /function catalogShareVariantValues\(params,key\)\{[\s\S]*?\n\}/,
  /function catalogShareSelectedValues\(selection,names\)\{[\s\S]*?\n\}/,
  /function syncCatalogPublicFilterParams\(url\)\{[\s\S]*?\n\}/,
  /function catalogShareSortValue\(value\)\{[^\n]*\}/,
  /function removeLegacyCatalogAvailabilityParam\(\)\{[\s\S]*?\n\}/,
  /function restoreCatalogPublicFiltersFromUrl\(\)\{[\s\S]*?\n\}/,
  /function syncCatalogPublicFilterUrlState\(\)\{[\s\S]*?\n\}/,
];
const helpers = patterns.map(pattern => source.match(pattern)?.[0]);
assert.ok(helpers.every(Boolean), 'Se conservan helpers URL de filtros temporales, categoría y orden.');

for (const removed of ['copyCatalogPriceFilterLink', 'buildCatalogPriceFilterUrl', 'catalogPriceMin', 'catalogPriceMax']) {
  assert.equal(source.includes(removed), false, `No queda acción ni estado URL de precio: ${removed}.`);
}
assert.doesNotMatch(helpers[7], /min_price|max_price/, 'Los enlaces antiguos no vuelven a aplicar precio.');
assert.match(helpers[8], /delete\('min_price'\).*delete\('max_price'\)/,
  'Los parámetros heredados de precio se eliminan al sincronizar.');
assert.match(helpers[8], /delete\('availability'\)/, 'La sincronización elimina availability heredado.');
assert.doesNotMatch(helpers[7] + helpers[8], /(?:get|set)\('availability'/,
  'availability no se recupera ni vuelve a persistir.');

const nodes = {
  category: { value: 'Camisones' },
  sort: { value: 'recent' },
};
let currentUrl = new URL('https://sirevya.com.co/?release=preview&email=customer%40example.com&categoria=Camisones&min_price=25000&max_price=60000&availability=sold_out&sort=price_desc&color=Rojo&size=M#old');
let replaceCalls = 0;
const popstateHandlers = [];
const location = {
  get origin() { return currentUrl.origin; },
  get pathname() { return currentUrl.pathname; },
  get search() { return currentUrl.search; },
  get hash() { return currentUrl.hash; },
  get href() { return currentUrl.href; },
};
const history = {
  state: { keep: true },
  replaceState(state, _title, url) {
    replaceCalls += 1;
    this.state = state;
    currentUrl = new URL(url, currentUrl.origin);
  },
};
const context = vm.createContext({
  URL,
  URLSearchParams,
  selectedCatalogColors: new Set(),
  selectedCatalogColorNames: new Map(),
  selectedCatalogSizes: new Set(),
  selectedCatalogSizeNames: new Map(),
  window: { location, history, addEventListener: (event, handler) => { if (event === 'popstate') popstateHandlers.push(handler); } },
  $: id => nodes[id] ?? null,
});
vm.runInContext(`const CATALOG_SHARE_FILTER_VALUE_LIMIT=12;\nconst CATALOG_SHARE_FILTER_LENGTH_LIMIT=48;\n${helpers.join('\n')}\nwindow.addEventListener?.('popstate',removeLegacyCatalogAvailabilityParam);`, context);

context.restoreCatalogPublicFiltersFromUrl();
assert.equal(currentUrl.searchParams.has('availability'), false, 'Al cargar se borra availability sin restaurar un filtro de stock.');
assert.equal(currentUrl.searchParams.get('sort'), 'price_desc', 'El orden válido sigue restaurándose.');
assert.deepEqual([...context.selectedCatalogColors], [], 'El filtro de color no se restaura desde una URL anterior.');
assert.deepEqual([...context.selectedCatalogSizes], [], 'El filtro de talla no se restaura desde una URL anterior.');
assert.equal(popstateHandlers.length, 1, 'Se registra limpieza para entradas de Atrás/Adelante.');

currentUrl = new URL('https://sirevya.com.co/?availability=all&release=back&sort=price_desc&categoria=Camisones#back');
popstateHandlers[0]();
assert.equal(currentUrl.searchParams.has('availability'), false, 'Atrás/Adelante también elimina una URL histórica que recupere availability.');
assert.equal(currentUrl.searchParams.get('release'), 'back');
assert.equal(currentUrl.searchParams.get('sort'), 'price_desc');
assert.equal(currentUrl.hash, '#back');

currentUrl = new URL('https://sirevya.com.co/?release=preview&email=customer%40example.com&categoria=Camisones&min_price=25000&max_price=60000&availability=sold_out&sort=price_desc&color=Rojo&size=M#old');
context.syncCatalogPublicFilterUrlState();
assert.equal(currentUrl.searchParams.get('release'), 'preview', 'Conserva parámetros previos ajenos al catálogo.');
assert.equal(currentUrl.searchParams.get('email'), 'customer@example.com', 'No reescribe datos personales existentes.');
assert.equal(currentUrl.searchParams.has('min_price'), false, 'El rango antiguo se elimina.');
assert.equal(currentUrl.searchParams.has('max_price'), false, 'El rango antiguo se elimina.');
assert.equal(currentUrl.searchParams.has('availability'), false, 'availability heredado no se conserva.');
assert.equal(currentUrl.searchParams.get('sort'), 'price_desc');
assert.equal(currentUrl.searchParams.get('categoria'), 'Camisones');
assert.deepEqual(currentUrl.searchParams.getAll('color'), [], 'La sincronización elimina color de la URL para mantenerlo temporal.');
assert.deepEqual(currentUrl.searchParams.getAll('size'), [], 'La sincronización elimina talla de la URL para mantenerla temporal.');
assert.equal(currentUrl.hash, '#old', 'Conserva el hash existente.');
assert.equal(replaceCalls, 3, 'Carga, navegación histórica y sincronización reemplazan entradas sin apilar historial.');

for (const sort of ['recent', 'best_selling', 'name_asc', 'price_asc', 'price_desc', 'stock_desc']) {
  assert.equal(context.catalogShareSortValue(sort), sort, `Orden público permitido: ${sort}.`);
}
assert.equal(context.catalogShareSortValue('javascript:alert(1)'), null, 'Rechaza valores de orden desconocidos.');
assert.equal(context.catalogSizeFilterKey('Única'), '', 'No serializa la talla única.');

const invalidUrl = new URL('https://sirevya.com.co/?color=previous&size=previous');
context.selectedCatalogColors.clear();
context.selectedCatalogColorNames.clear();
for (let index = 0; index < 13; index += 1) {
  const key = `color-${index}`;
  context.selectedCatalogColors.add(key);
  context.selectedCatalogColorNames.set(key, key);
}
assert.equal(context.syncCatalogPublicFilterParams(invalidUrl), true, 'Los filtros de color y talla se descartan sin afectar parámetros ajenos.');
assert.equal(invalidUrl.searchParams.has('color'), false, 'No genera un URL parcial si excede el límite.');
assert.deepEqual(invalidUrl.searchParams.getAll('size'), [], 'No conserva tallas heredadas en la URL.');

assert.match(source, /function categoryFromUrl\(cats\)/, 'La categoría sigue integrándose con la navegación pública.');
assert.doesNotMatch(source, /id="detailShare"|shareCurrentProductLink|Copiar enlace de este producto/, 'La acción Compartir producto permanece retirada.');
assert.match(source, /function openDirectProductFromLocation\(\)/, 'Los enlaces directos de producto se conservan.');
assert.match(source, /restoreCatalogPublicFiltersFromUrl\(\);/);
const restoreCallIndex = source.indexOf('\nrestoreCatalogPublicFiltersFromUrl();');
const initialLoadCallIndex = source.lastIndexOf('\nload();');
assert.ok(restoreCallIndex >= 0 && initialLoadCallIndex > restoreCallIndex,
  'La limpieza de la URL ocurre antes de cargar productos.');
assert.doesNotMatch(helpers.join('\n'), /\.rpc\(|fetch\(/i, 'La sincronización URL no llama al backend.');

assert.match(source, /if\(event\.persisted\)\{[\s\S]*?selectedCatalogColors\.clear\(\)/,
  'El retorno desde BFCache limpia el filtro de color.');
assert.match(source, /if\(event\.persisted\)\{[\s\S]*?selectedCatalogSizes\.clear\(\)/,
  'El retorno desde BFCache limpia el filtro de talla.');

console.log('catalog_price_share_url_regression: OK (availability se elimina; categoría, orden, parámetros ajenos y hash se conservan; color/talla siguen temporales).');
