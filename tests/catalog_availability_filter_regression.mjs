import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const official = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const sandbox = fs.readFileSync(new URL('../sandbox/index.html', import.meta.url), 'utf8');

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

for (const [name, html] of [['catálogo oficial', official], ['catálogo Sandbox (solo contrato de filtros y URL)', sandbox]]) {
  assert.doesNotMatch(html, /catalogAvailabilityFilter|catalogProductMatchesAvailability|catalogProductPassesAvailability|setCatalogAvailabilityFilter|filterAvailabilityField/,
    `${name}: no se restaura el filtro de disponibilidad retirado.`);
  assert.doesNotMatch(html, /<option\s+value="(?:available|all|sold_out)"/i,
    `${name}: no quedan opciones Disponibles/Todos/Agotados.`);
  assert.match(html, /function removeLegacyCatalogAvailabilityParam\(\)/,
    `${name}: hay limpieza compatible con enlaces antiguos.`);
  assert.match(html, /window\.addEventListener\?\.\('popstate',removeLegacyCatalogAvailabilityParam\)/,
    `${name}: las entradas antiguas de Atrás/Adelante también se limpian.`);
  assert.match(html, /searchParams\.delete\('availability'\)/,
    `${name}: se elimina el parámetro heredado de URL.`);
  assert.doesNotMatch(html, /searchParams\.(?:get|set)\('availability'/,
    `${name}: availability ya no se restaura ni se vuelve a escribir.`);
  assert.match(html, /id="filterCategory"/);
  assert.match(html, /id="filterColorToggle"/);
  assert.match(html, /id="filterSizeToggle"/);
  assert.match(html, /id="sort"/);
  assert.match(html, /productMatchesCatalogVariantFilters\(p,chosenColors,chosenSizes\)/,
    `${name}: los filtros de color y talla siguen aplicándose.`);

  const cleanupSource = extractFunction(html, 'removeLegacyCatalogAvailabilityParam');
  const urlHarness = createAvailabilityUrlContext();
  vm.runInContext(cleanupSource, urlHarness.context);
  assert.equal(urlHarness.context.removeLegacyCatalogAvailabilityParam(), true);
  assert.equal(urlHarness.url.searchParams.has('availability'), false, `${name}: elimina availability antiguo.`);
  assert.equal(urlHarness.url.searchParams.get('release'), 'preview', `${name}: conserva parámetros ajenos.`);
  assert.equal(urlHarness.url.searchParams.get('categoria'), 'Camisones', `${name}: conserva categoría.`);
  assert.equal(urlHarness.url.searchParams.get('sort'), 'price_desc', `${name}: conserva orden.`);
  assert.equal(urlHarness.url.searchParams.get('keep'), 'yes', `${name}: conserva otros parámetros.`);
  assert.equal(urlHarness.url.hash, '#catalog', `${name}: conserva el hash.`);
  assert.equal(urlHarness.history.state.preserve, 'history-state', `${name}: conserva el estado del historial.`);
  assert.equal(urlHarness.replaceStateCalls, 1, `${name}: limpia con replaceState sin añadir una entrada.`);
}

const renderStart = official.indexOf('function render(){');
const renderEnd = official.indexOf('function catalogProductSortPrice', renderStart);
assert.ok(renderStart >= 0 && renderEnd > renderStart, 'Se localiza el render del catálogo oficial.');
const render = official.slice(renderStart, renderEnd);
const filter = render.match(/let arr=productos\.filter\((p=>\{[\s\S]*?\n\s*\})\);/);
assert.ok(filter, 'Se localiza el predicado real del catálogo oficial.');
assert.match(filter[1], /productIsPubliclyPurchasable\(p\)/,
  'El listado oficial excluye productos que la disponibilidad pública no permite comprar.');
assert.doesNotMatch(render, /RESERVADO \/ AGOTADO|inventoryUnavailable/,
  'El catálogo oficial no renderiza tarjetas bloqueadas para productos no comprables.');
assert.match(render, /\$\('count'\)\.textContent=arr\.length/,
  'El contador se calcula a partir de los productos comprables ya filtrados.');
assert.match(render, /productos\.filter\(productIsPubliclyPurchasable\)\.map/,
  'La portada pública también recibe únicamente productos comprables.');
assert.doesNotMatch(render, /productos\s*=\s*productos\.filter/,
  'El filtro afecta la vista, no elimina productos de la fuente interna del carrito/catálogo.');

const ownReservationIds = new Set();
const availabilityContext = vm.createContext({
  hasOwnActiveReservationForProduct: id => ownReservationIds.has(String(id)),
});
for (const name of ['normalizeVariants', 'variantList', 'productStockTotal', 'productHasPublicStock', 'productIsBlockedForThisDevice', 'productIsPubliclyPurchasable']) {
  vm.runInContext(extractFunction(official, name), availabilityContext);
}
const availableVariant = { id: 'variant-available', name: 'Camisón disponible', category: 'Camisones', sale_price: 60000, quantity: 2, variants: [{ color: 'Rojo', size: 'S', stock: 0 }, { color: 'Rojo', size: 'M', stock: 2 }] };
const exhausted = { id: 'synthetic-zero-stock', code: 'SYN-1', name: 'Camisón rojo', category: 'Camisones', sale_price: 25000, quantity: 0, variants: [{ color: 'Rojo', size: 'M', stock: 0 }] };
const staleVariantJson = { id: 'synthetic-stale-variant', name: 'Camisón agotado', sale_price: 25000, quantity: 0, variants: [{ color: 'Rojo', size: 'M', stock: 4 }] };
const reservedByAnotherShopper = { id: 'synthetic-active-hold', name: 'Camisón reservado', sale_price: 25000, quantity: 0, variants: [{ color: 'Rojo', size: 'M', stock: 0 }] };
const noAvailableVariants = { id: 'synthetic-variant-exhausted', name: 'Camisón variante agotada', sale_price: 25000, quantity: 5, variants: [{ color: 'Rojo', size: 'M', stock: 0 }] };
assert.equal(availabilityContext.productIsPubliclyPurchasable(availableVariant), true,
  'Basta con que una variante color/talla tenga disponibilidad positiva.');
assert.equal(availabilityContext.productIsPubliclyPurchasable(exhausted), false,
  'El producto agotado no es comprable.');
assert.equal(availabilityContext.productIsPubliclyPurchasable(staleVariantJson), false,
  'El agregado cero prevalece sobre variantes JSON antiguas con stock positivo.');
assert.equal(availabilityContext.productIsPubliclyPurchasable(reservedByAnotherShopper), false,
  'Una reserva activa que reduce la cantidad pública a cero bloquea el producto para otro comprador.');
assert.equal(availabilityContext.productIsPubliclyPurchasable(noAvailableVariants), false,
  'El producto con agregado positivo pero todas sus variantes agotadas no es comprable.');
assert.equal(availabilityContext.productIsPubliclyPurchasable({ ...availableVariant, sale_price: 0 }), false,
  'Un producto sin precio de venta válido sigue excluido.');

const ownReserved = { ...reservedByAnotherShopper, id: 'synthetic-own-hold' };
ownReservationIds.add(ownReserved.id);
assert.equal(availabilityContext.productIsPubliclyPurchasable(ownReserved), true,
  'El comprador conserva visible su producto con una reserva propia vigente para continuar el mismo checkout.');
ownReservationIds.delete(ownReserved.id);
assert.equal(availabilityContext.productIsPubliclyPurchasable(ownReserved), false,
  'Al vencer/liberarse la reserva propia, un producto aún sin stock vuelve a ocultarse.');
const afterReservationRelease = { ...availableVariant, id: 'synthetic-released', quantity: 1, variants: [{ color: 'Rojo', size: 'M', stock: 1 }] };
assert.equal(availabilityContext.productIsPubliclyPurchasable(afterReservationRelease), true,
  'Cuando la disponibilidad publicada vuelve a ser positiva, el producto reaparece en la siguiente actualización.');

let variantArguments;
const filterContext = vm.createContext({
  q: 'camisón',
  cat: 'Camisones',
  chosenColors: ['Rojo'],
  chosenSizes: ['M'],
  editorialProductIds: null,
  priceBounds: { min: null, max: null, valid: true },
  catalogProductMatchesPriceBounds: () => true,
  normalizeText: value => String(value ?? '').toLocaleLowerCase('es'),
  productIsPubliclyPurchasable: availabilityContext.productIsPubliclyPurchasable,
  productMatchesCatalogVariantFilters: (_product, colors, sizes) => {
    variantArguments = [colors, sizes];
    return true;
  },
});
const predicate = vm.runInContext(`(${filter[1]})`, filterContext);
assert.equal(predicate(exhausted), false, 'Ni búsqueda ni categoría muestran un agotado aunque coincidan.');
assert.equal(variantArguments, undefined, 'Los productos no comprables salen antes de aplicar los filtros de variantes.');
assert.equal(predicate(availableVariant), true, 'Un producto disponible sigue en búsqueda y categoría.');
assert.deepEqual(variantArguments, [['Rojo'], ['M']], 'Color y talla continúan delegándose al matcher existente.');
filterContext.q = 'no existe';
assert.equal(predicate(availableVariant), false, 'La búsqueda sigue filtrando productos disponibles.');
filterContext.q = 'camisón';
filterContext.cat = 'Pijamas';
assert.equal(predicate(availableVariant), false, 'La categoría sigue filtrando productos disponibles.');

const availabilitySql = fs.readFileSync(new URL('../supabase/migrations/20261218103037_public_catalog_respect_admin_zero_stock.sql', import.meta.url), 'utf8');
assert.match(availabilitySql, /expires_at > now\(\)/,
  'La fuente existente solo descuenta reservas todavía vigentes; vencidas liberan disponibilidad en la lectura siguiente.');
assert.match(availabilitySql, /lower\(COALESCE\(ir\.status, ''\)\) = 'active'/);
assert.match(availabilitySql, /'PENDING','WHATSAPP_RESERVED','WHATSAPP_CONFIRMED'/,
  'Se conservan los estados heredados de reservas que también bloquean stock.');

console.log('OK catalog_availability_filter_regression: catálogo oficial oculta tarjetas no comprables; variantes, reservas propias, expiración/liberación, contador, búsqueda, categoría, color/talla y URL antigua verificados. El archivo Sandbox solo conserva su contrato independiente de filtros/URL.');
