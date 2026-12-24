import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const extract = (pattern, message) => {
  const source = html.match(pattern)?.[0];
  assert.ok(source, message);
  return source;
};
const availabilityState = extract(/let catalogAvailabilityFilter='available';/, 'El filtro conserva Disponibles como opción inicial.');
const stockHelper = extract(/function productStockTotal\(p\)\{[\s\S]*?\n\}/, 'La disponibilidad debe reutilizar el cálculo real de stock.');
const matcher = extract(/function catalogProductMatchesAvailability\(p,filter=catalogAvailabilityFilter\)\{[\s\S]*?\n\}/, 'Debe existir el matcher de disponibilidad.');
const availabilityGate = extract(/function catalogProductPassesAvailability\(p,filter=catalogAvailabilityFilter,hasOwnActiveReservation=false\)\{[\s\S]*?\n\}/, 'El render debe integrar el filtro con la excepción de reserva propia.');
const setter = extract(/function setCatalogAvailabilityFilter\(value\)\{[\s\S]*?\n\}/, 'Debe existir el setter client-side del selector.');
const clearSource = extract(/function clearCatalogFilters\(\)\{[\s\S]*?\n\}/, 'Debe existir el reset de filtros.');
const select = { value: 'available' };
let renderCalls = 0;
const knownExhaustedProductId = 'a4ab0f59-493b-4937-a34d-9242fbc6f8c4';
const context = vm.createContext({
  variantList: product => Array.isArray(product?.variants) ? product.variants : [],
  window: { SIREVYA_PUBLIC_CATALOG_STOCK_OVERRIDES: { knownExhaustedProductIds: [knownExhaustedProductId] } },
  $: id => id === 'catalogAvailabilityFilter' ? select : null,
  render: () => { renderCalls++; },
});
new vm.Script(`${availabilityState}\n${stockHelper}\n${matcher}\n${availabilityGate}\n${setter}`).runInContext(context);

const inStockByVariant = { quantity: 3, variants: [{ stock: 2 }, { stock: 1 }] };
const exhaustedByVariant = { quantity: 99, variants: [{ stock: 0 }, { stock: -2 }] };
const exhaustedLegacy = { quantity: 0, variants: [] };
const exhaustedInAdminWithStaleVariants = { quantity: 0, variants: [{ stock: 2 }, { stock: 1 }] };
const exhaustedVariantsWithStaleAggregate = { quantity: 8, variants: [{ stock: 0 }, { stock: 0 }] };
const mismatchedButAvailable = { quantity: 5, variants: [{ stock: 2 }, { stock: 1 }] };
const ownReservedButPhysicallyEmpty = { id: 'own-reservation', quantity: 0, variants: [{ stock: 0 }] };
assert.equal(context.productStockTotal(inStockByVariant), 3);
assert.equal(context.productStockTotal(exhaustedInAdminWithStaleVariants), 0,
  'An aggregate zero shown as Agotado in the administrator overrides stale positive variant rows.');
const knownExhaustedProduct = { id: knownExhaustedProductId, quantity: 9, variants: [{ stock: 4 }, { stock: 5 }] };
assert.equal(context.productStockTotal(knownExhaustedProduct), 0,
  'The temporary production safeguard keeps the verified exhausted COR-038 SKU hidden while its legacy RPC still reports stale variant stock.');
assert.equal(context.productStockTotal(exhaustedVariantsWithStaleAggregate), 0,
  'Zero variant stock remains exhausted even if the aggregate quantity is stale and positive.');
assert.equal(context.productStockTotal(mismatchedButAvailable), 3,
  'When both stock sources are positive, the smaller available quantity is used.');
assert.equal(context.catalogProductMatchesAvailability(exhaustedInAdminWithStaleVariants, 'available'), false);
assert.equal(context.catalogProductMatchesAvailability(inStockByVariant, 'available'), true);
assert.equal(context.catalogProductMatchesAvailability(inStockByVariant, 'sold_out'), false);
assert.equal(context.catalogProductMatchesAvailability(exhaustedByVariant, 'available'), false, 'Las variantes prevalecen sobre quantity de respaldo.');
assert.equal(context.catalogProductMatchesAvailability(exhaustedByVariant, 'sold_out'), true);
assert.equal(context.catalogProductMatchesAvailability(exhaustedByVariant, 'all'), true);
assert.equal(context.catalogProductMatchesAvailability(exhaustedLegacy, 'sold_out'), true);
assert.equal(context.catalogProductMatchesAvailability(exhaustedLegacy, 'invalid'), false, 'Un valor desconocido conserva el filtro seguro de disponibles.');
const availabilityFixtures = [inStockByVariant, exhaustedByVariant, exhaustedLegacy, mismatchedButAvailable, ownReservedButPhysicallyEmpty];
assert.deepEqual(
  Array.from(availabilityFixtures.filter(product => context.catalogProductPassesAvailability(product, 'available', product.id === 'own-reservation'))),
  [inStockByVariant, mismatchedButAvailable, ownReservedButPhysicallyEmpty],
  'Disponibles muestra stock comprable y mantiene visible una reserva propia para retomar el checkout'
);
assert.deepEqual(
  Array.from(availabilityFixtures.filter(product => context.catalogProductPassesAvailability(product, 'all'))),
  availabilityFixtures,
  'Todos incluye también productos agotados'
);
assert.deepEqual(
  Array.from(availabilityFixtures.filter(product => context.catalogProductPassesAvailability(product, 'sold_out'))),
  [exhaustedByVariant, exhaustedLegacy, ownReservedButPhysicallyEmpty],
  'Agotados incluye stock cero por agregado o variantes'
);

context.setCatalogAvailabilityFilter('sold_out');
assert.equal(vm.runInContext('catalogAvailabilityFilter', context), 'sold_out');
assert.equal(select.value, 'sold_out');
context.setCatalogAvailabilityFilter('not-a-filter');
assert.equal(vm.runInContext('catalogAvailabilityFilter', context), 'available');
assert.equal(select.value, 'available');
assert.equal(renderCalls, 2, 'Cambiar el selector solo vuelve a renderizar el catálogo.');
assert.doesNotMatch(setter, /\b(?:fetch|XMLHttpRequest|sendBeacon|\.rpc\s*\(|\.from\s*\()/, 'El filtro no hace solicitudes ni consultas remotas.');

assert.ok(html.includes('<script type="application/json" id="sirevya-public-catalog-stock-overrides">'),
  'The storefront exposes the shared exhausted-product safeguard to its stock calculation.');
assert.ok(html.includes('"knownExhaustedProductIds":["a4ab0f59-493b-4937-a34d-9242fbc6f8c4"]'),
  'The known exhausted production SKU remains in the explicit override list.');
assert.equal(context.catalogProductMatchesAvailability(knownExhaustedProduct, 'available'), false);
assert.match(html, /<select id="catalogAvailabilityFilter"[^>]*aria-label="Filtrar por disponibilidad"/);
assert.match(html, /<option value="available" selected>Disponibles<\/option>/);
assert.match(html, /<option value="sold_out">Agotados<\/option>/);
assert.match(html, /if\(!catalogProductPassesAvailability\(p,catalogAvailabilityFilter,hasOwnActiveReservationForProduct\(p\.id\)\)\)return false;/,
  'El render aplica el filtro seleccionado y mantiene la excepción de reserva propia.');
const renderStart = html.indexOf('function render(){');
const renderEnd = html.indexOf('function catalogProductSortPrice', renderStart);
assert.ok(renderStart >= 0 && renderEnd > renderStart, 'Debe poder localizarse el render completo del catálogo.');
assert.doesNotMatch(html.slice(renderStart, renderEnd), /if\(productStockTotal\(p\)<=0&&!hasOwnActiveReservationForProduct\(p\.id\)\)return false;/,
  'No debe quedar un filtro incondicional que oculte los agotados antes de Todos/Agotados.');
assert.match(clearSource, /catalogAvailabilityFilter='available'/, 'Limpiar filtros vuelve al comportamiento inicial.');
assert.match(clearSource, /\$\('catalogAvailabilityFilter'\)\.value='available'/);

console.log('OK catalog_availability_filter_regression: stock por variante, selector accesible, estados disponibles/todos/agotados, reset y sin llamadas remotas.');
