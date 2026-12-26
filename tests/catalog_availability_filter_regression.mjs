import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const catalogs = [
  { name: 'catálogo oficial', html: fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8') },
  { name: 'catálogo Sandbox', html: fs.readFileSync(new URL('../sandbox/index.html', import.meta.url), 'utf8') },
];

function extract(source, pattern, message) {
  const match = source.match(pattern);
  assert.ok(match, message);
  return match[0];
}

function createAvailabilityUrlContext() {
  let currentUrl = new URL('https://sirevya.com.co/?release=preview&availability=sold_out&categoria=Camisones&sort=price_desc&keep=yes#catalog');
  let replaceStateCalls = 0;
  const location = {
    get origin() { return currentUrl.origin; },
    get pathname() { return currentUrl.pathname; },
    get search() { return currentUrl.search; },
    get hash() { return currentUrl.hash; },
    get href() { return currentUrl.href; },
  };
  const history = {
    state: { preserve: 'history-state' },
    replaceState(state, _title, value) {
      replaceStateCalls += 1;
      this.state = state;
      currentUrl = new URL(value, currentUrl.origin);
    },
  };
  const context = vm.createContext({ URL, window: { location, history } });
  return { context, get url() { return currentUrl; }, history, get replaceStateCalls() { return replaceStateCalls; } };
}

for (const { name, html } of catalogs) {
  assert.doesNotMatch(html, /catalogAvailabilityFilter|catalogProductMatchesAvailability|catalogProductPassesAvailability|setCatalogAvailabilityFilter|filterAvailabilityField/,
    `${name}: se retiraron control, estado y gates del filtro de disponibilidad.`);
  assert.doesNotMatch(html, /<option\s+value="(?:available|all|sold_out)"/i,
    `${name}: no quedan opciones Disponibles/Todos/Agotados.`);
  assert.match(html, /function removeLegacyCatalogAvailabilityParam\(\)/,
    `${name}: hay limpieza compatible con enlaces antiguos.`);
  assert.match(html, /window\.addEventListener\?\.\('popstate',removeLegacyCatalogAvailabilityParam\)/,
    `${name}: las entradas antiguas de Atrás/Adelante también se limpian.`);
  assert.match(html, /searchParams\.delete\('availability'\)/,
    `${name}: el parámetro heredado se elimina en la sincronización de URL.`);
  assert.doesNotMatch(html, /searchParams\.(?:get|set)\('availability'/,
    `${name}: availability ya no se restaura ni se vuelve a escribir.`);
  assert.match(html, /id="filterCategory"/);
  assert.match(html, /id="filterColorToggle"/);
  assert.match(html, /id="filterSizeToggle"/);
  assert.match(html, /id="sort"/);
  assert.match(html, /productMatchesCatalogVariantFilters\(p,chosenColors,chosenSizes\)/,
    `${name}: los filtros de color y talla siguen aplicándose.`);
  assert.match(html, /blocked\?'inventoryUnavailable'/,
    `${name}: las tarjetas siguen identificando productos no comprables.`);

  const renderStart = html.indexOf('function render(){');
  const renderEnd = html.indexOf('function catalogProductSortPrice', renderStart);
  assert.ok(renderStart >= 0 && renderEnd > renderStart, `${name}: se localiza el render del catálogo.`);
  const render = html.slice(renderStart, renderEnd);
  const filter = render.match(/let arr=productos\.filter\((p=>\{[\s\S]*?\n\s*\})\);/);
  assert.ok(filter, `${name}: se localiza el predicado real de filtrado de productos.`);
  assert.doesNotMatch(filter[1], /productStockTotal\s*\(|catalogPublicStockTotal\s*\(|stock\s*<=?\s*0|availability/i,
    `${name}: el stock no excluye productos del listado.`);

  let variantArguments;
  const context = vm.createContext({
    q: 'camisón',
    cat: 'Camisones',
    chosenColors: ['Rojo'],
    chosenSizes: ['M'],
    editorialProductIds: null,
    normalizeText: value => String(value ?? '').toLocaleLowerCase('es'),
    productMatchesCatalogVariantFilters: (_product, colors, sizes) => {
      variantArguments = [colors, sizes];
      return true;
    },
    productMatchesCommercialFilters: () => true,
    homepageSectionProductFilterAllows: () => true,
  });
  const predicate = vm.runInContext(`(${filter[1]})`, context);
  const exhausted = { id: 'synthetic-zero-stock', code: 'SYN-1', name: 'Camisón rojo', category: 'Camisones', sale_price: 25000, quantity: 0, variants: [{ color: 'Rojo', size: 'M', stock: 0 }] };
  assert.equal(predicate(exhausted), true, `${name}: un producto sin stock permanece visible con coincidencia de búsqueda/categoría.`);
  assert.deepEqual(variantArguments, [['Rojo'], ['M']], `${name}: color y talla siguen delegándose al matcher actual.`);
  context.q = 'no existe';
  assert.equal(predicate(exhausted), false, `${name}: búsqueda sigue filtrando normalmente.`);
  context.q = 'camisón';
  context.cat = 'Pijamas';
  assert.equal(predicate(exhausted), false, `${name}: categoría sigue filtrando normalmente.`);

  const cleanupSource = extract(html, /function removeLegacyCatalogAvailabilityParam\(\)\{[\s\S]*?\n\}/,
    `${name}: se extrae el limpiador real de URLs antiguas.`);
  const urlHarness = createAvailabilityUrlContext();
  vm.runInContext(cleanupSource, urlHarness.context);
  assert.equal(urlHarness.context.removeLegacyCatalogAvailabilityParam(), true);
  assert.equal(urlHarness.url.searchParams.has('availability'), false, `${name}: se elimina el parámetro antiguo.`);
  assert.equal(urlHarness.url.searchParams.get('release'), 'preview', `${name}: conserva parámetros ajenos.`);
  assert.equal(urlHarness.url.searchParams.get('categoria'), 'Camisones', `${name}: conserva categoría.`);
  assert.equal(urlHarness.url.searchParams.get('sort'), 'price_desc', `${name}: conserva orden.`);
  assert.equal(urlHarness.url.searchParams.get('keep'), 'yes', `${name}: conserva otros parámetros.`);
  assert.equal(urlHarness.url.hash, '#catalog', `${name}: conserva el hash.`);
  assert.equal(urlHarness.history.state.preserve, 'history-state', `${name}: conserva el estado del historial.`);
  assert.equal(urlHarness.replaceStateCalls, 1, `${name}: limpia con replaceState sin añadir una entrada.`);
}

console.log('OK catalog_availability_filter_regression: el filtro fue retirado en ambas páginas; los agotados permanecen visibles y bloqueados; búsqueda, categoría, color, talla, orden y URL ajena se conservan.');
