import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const historyStart = html.indexOf('function adminHistoryPageInfo(');
const historyEnd = html.indexOf('\nasync function agregarCliente', historyStart);
assert.ok(historyStart >= 0 && historyEnd > historyStart, 'unified history implementation exists');
const historySource = html.slice(historyStart, historyEnd);

const variants = [
  { color: 'Rojo', size: 'M', image_path: 'variant-red.webp' },
  { color: 'Azul', size: 'L', image_path: 'variant-blue.webp' },
];
const fixtures = {
  products: [{ id: 'prod-1', code: 'PJM-01', name: 'Pijama Luna', category: 'Pijamas', image_url: 'main.webp', variants: JSON.stringify(variants) }],
  clients: [{ id: 'client-1', name: 'Ana María', phone: '300-555-0101' }],
  sales: [{
    id: 'sale-pos-1', product_id: 'prod-1', product_code: 'PJM-01', product_name: 'Pijama Luna',
    sale_date: '2026-12-24', created_at: '2026-12-25T04:30:12.000Z', quantity: 1,
    sale_price: 60000, cost_price: 35000, color: 'Rojo', size: 'M', client_id: 'client-1',
    archived_at: null,
  }],
  cod: [{
    id: 'cod-1', reference: 'COD-REF-1', payment_method: 'Contraentrega', status: 'PENDING',
    created_at: '2026-12-25T04:45:00.000Z', customer_name: 'Ana María', customer_phone: '300-555-0101',
    customer_address: 'Calle 1', subtotal: 120000, shipping: 0, total: 120000, archived_at: null,
    items: [
      { product_id: 'prod-1', name: 'Pijama Luna', code: 'PJM-01', color: 'Rojo', size: 'M', quantity: 1, price: 60000, image_url: 'snapshot.webp', category: 'Pijamas' },
      { product_id: 'prod-1', name: 'Pijama Luna', code: 'PJM-01', color: 'Azul', size: 'L', quantity: 1, price: 60000 },
    ],
  }],
  wompi: [{
    id: 'wompi-1', reference: 'WOM-REF-1', payment_method: 'PSE', payment_status: 'APPROVED',
    transaction_id: 'tx-1', created_at: '2026-12-25T05:00:00.000Z', subtotal: 50000,
    shipping: 10000, total: 60000, customer_name: 'Ana María', customer_phone: '300-555-0101',
    items: [{ product_id: 'missing-photo-product', product_name: 'Accesorio sin foto', product_code: 'ACC-01', quantity: 1, price: 50000 }],
  }],
};
function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}
deepFreeze(fixtures);
const sourceSnapshot = JSON.stringify(fixtures);

const ids = [
  'buscarVenta', 'salesHistoryDate', 'salesHistoryFrom', 'salesHistoryTo', 'salesHistorySource',
  'salesHistoryStatus', 'salesHistoryPayment', 'salesHistoryProduct', 'salesHistoryCategory',
  'salesHistoryClient', 'salesHistoryReference', 'salesCount', 'salesHistorySourceStatus',
  'listaVentas', 'ventasPagination', 'refreshSalesHistoryBtn',
];
const elements = Object.fromEntries(ids.map(id => [id, { value: '', textContent: '', innerHTML: '', dataset: {} }]));
function dateKeyColombia(raw) {
  const date = new Date(String(raw || ''));
  if (!Number.isFinite(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date);
  const part = key => parts.find(value => value.type === key)?.value || '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}
let context;
context = vm.createContext({
  ADMIN_HISTORY_PAGE_SIZE: 100,
  SALES_HISTORY_TIME_ZONE: 'America/Bogota',
  salesHistoryPage: 1, salesHistoryQuery: null, salesHistoryExpandedAll: false,
  salesHistoryExpandedByKey: new Map(), salesHistoryPosLoaded: true,
  salesHistoryPosLoadError: '', salesHistoryProductsLoadError: '',
  salesHistoryPageEntries: [], salesHistoryTotalRows: 0, salesHistoryPageLoaded: false, salesHistoryMetadataLoaded: false, salesHistoryLoaded: false, salesHistoryLoading: false, salesHistoryLoadError: '',
  salesHistoryPageHasMore: false, salesHistoryPageCache: new Map(), salesHistoryCursorByPage: new Map([[1, null]]), salesHistoryCountCache: new Map(),
  salesHistoryRequestToken: 0, salesHistoryInFlight: new Map(), salesHistorySearchTimer: null,
  adminSessionUserId: 'admin-1', adminAuthEpoch: 1, adminAuthOperationStillCurrent: () => true,
  assertCurrentAdminAuthorization: async () => true, lockAdminPanel: () => {},
  setTimeout: () => 1, clearTimeout: () => {}, console: { error: () => {}, warn: () => {} },
  expensesHistoryPage: 1, inventoryMovementLogPage: 1, inventoryMovementLogFilterKey: null,
  ventas: fixtures.sales, productos: fixtures.products, clientes: fixtures.clients,
  pedidos: fixtures.cod, pedidosLoadError: '', wompiAdminOrders: fixtures.wompi,
  wompiAdminOrdersLoaded: true, wompiAdminOrdersLoadError: '',
  adminDeferredModuleLoaded: { clients: true, suppliers: false, expenses: false, movements: false, orders: true },
  moduleLoadErrors: { clients: '', expenses: '', movements: '' },
  INVENTORY_MOVEMENT_LOG_TIME_ZONE: 'America/Bogota',
  $: id => elements[id] ?? null,
  esc: value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;'),
  money: value => `$${Number(value) || 0}`,
  isValidAdminReportDate: value => {
    const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return false;
    const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  },
  orderDateKeyColombia: dateKeyColombia,
  contraDeliveryOrders: () => context.pedidos,
  isContraDeliveryOrder: row => /contra|cod/i.test(String(row?.payment_method || '')),
  pedidoEstadoLabel: value => ({ PENDING: 'Pendiente', APPROVED: 'Aprobado' }[String(value).toUpperCase()] || String(value)),
  parseVariants: value => Array.isArray(value) ? value : JSON.parse(String(value || '[]')),
  variantKey: (color, size) => `${String(color || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase()}|${String(size || '').trim().toLowerCase()}`,
  getImageUrl: path => path ? `https://img.test/${String(path)}` : '',
});
vm.runInContext(historySource, context);
context.salesHistoryPageEntries = Array.from(context.getSalesHistoryEntries());
context.salesHistoryTotalRows = context.salesHistoryPageEntries.length;
context.salesHistoryPageLoaded = true;
context.salesHistoryMetadataLoaded = true;
context.salesHistoryLoaded = true;

const before = JSON.stringify({ products: fixtures.products, clients: fixtures.clients, sales: fixtures.sales, cod: fixtures.cod, wompi: fixtures.wompi });
context.renderVentas();
const entries = Array.from(context.getSalesHistoryEntries());
assert.equal(entries.length, 3, 'POS, COD and Wompi are shown as separate read-only records.');
assert.deepEqual(entries.map(entry => entry.key).sort(), ['cod:cod-1', 'pos:sale-pos-1', 'wompi:wompi-1']);
assert.equal(new Set(entries.map(entry => entry.key)).size, 3, 'Source plus ID provides identity; matching customers are not merged.');
assert.equal(entries.find(entry => entry.source === 'pos').dateKey, '2026-12-24', 'POS uses the stored sale_date rather than the timestamp date.');
assert.equal(entries.find(entry => entry.source === 'cod').dateKey, '2026-12-24', 'Orders use their created_at in America/Bogota.');
assert.equal(context.salesHistoryTimeLabel('2026-12-25T04:30:12.000Z'), '23:30:12', 'Bogota time is converted from the real timestamp with seconds.');
assert.equal(context.salesHistoryTimeLabel(''), 'Hora no disponible', 'Missing timestamps are not estimated.');
const posEntry = entries.find(entry => entry.source === 'pos');
const noPosDate = context.salesHistoryEntry('pos', { id: 'pos-no-date', created_at: '2026-12-25T04:30:12.000Z', quantity: 1, sale_price: 1 });
assert.equal(noPosDate.dateKey, '', 'A POS sale without sale_date does not substitute created_at.');
assert.equal(context.salesHistoryDateLabel(noPosDate), 'Fecha no disponible');
const nullAmountEntry = context.salesHistoryEntry('pos', { id: 'pos-null-amount', quantity: null, sale_price: null, cost_price: null, sale_date: '2026-12-24' });
assert.equal(nullAmountEntry.total, null, 'Null amounts are not coerced to zero.');
assert.equal(context.salesHistoryHasNumber(null), false);
context.salesHistoryExpandedAll = true;
const nullAmountCard = context.salesHistoryEntryMarkup(nullAmountEntry);
assert.match(nullAmountCard, /Importe no registrado/);
assert.doesNotMatch(nullAmountCard, /Ganancia estimada POS/, 'Missing cost/price does not invent a zero gain.');
context.salesHistoryExpandedAll = false;
assert.match(elements.listaVentas.innerHTML, /23:30:12/);
assert.match(elements.listaVentas.innerHTML, /23:45:00/);
assert.match(elements.listaVentas.innerHTML, /00:00:00/);
assert.match(elements.listaVentas.innerHTML, /America\/Bogota/);
assert.match(elements.salesHistorySource.innerHTML, /Venta POS/);
assert.match(elements.salesHistorySource.innerHTML, /Pedido Wompi/);
assert.match(elements.salesHistorySourceStatus.innerHTML, /Historial unificado POS, contraentrega y Wompi/);
assert.match(elements.salesHistorySourceStatus.innerHTML, /no se cargan facetas completas/);
assert.match(html, /id="salesHistoryStatus" type="search"/);
assert.match(html, /id="salesHistoryPayment" type="search"/);
assert.match(html, /id="buscarVenta" type="search"[^>]*disabled/);
assert.match(html, /id="salesHistoryProduct" disabled/);
assert.match(html, /id="salesHistoryCategory" disabled/);
assert.match(html, /se posponen[\s\S]*?varios segundos/);
assert.doesNotMatch(html, /loadSalesHistoryOptionsBtn|loadSalesHistoryFilterOptions|callSalesHistoryRpc\('admin_get_sales_history_filter_options'/);

elements.salesHistorySource.value = 'cod';
elements.salesHistoryStatus.value = 'Pendiente';
elements.salesHistoryPayment.value = 'Contraentrega';
const activeFilters = context.getSalesHistoryFilters();
assert.equal(activeFilters.status, 'cod:pendiente', 'A selected source scopes the typed state to the fast scalar filter.');
assert.equal(activeFilters.payment, 'contraentrega');
const activeRpcArgs = context.salesHistoryRpcArgs(activeFilters);
assert.equal(activeRpcArgs.p_search, null);
assert.equal(activeRpcArgs.p_product, null);
assert.equal(activeRpcArgs.p_category, null);
assert.equal(activeRpcArgs.p_status, 'cod:pendiente');
assert.equal(activeRpcArgs.p_payment, 'contraentrega');
elements.salesHistorySource.value = '';
elements.salesHistoryStatus.value = 'pending';
assert.match(context.getSalesHistoryFilters().validationError, /selecciona una fuente o escribe pos:/);
elements.salesHistoryStatus.value = 'wompi:approved';
assert.equal(context.getSalesHistoryFilters().status, 'wompi:approved', 'A namespaced exact state remains usable without selecting a source.');
elements.salesHistorySource.value = '';
elements.salesHistoryStatus.value = '';
elements.salesHistoryPayment.value = '';

// AND combination across date, source, state, payment, client and reference stays exact.
const codEntry = entries.find(entry => entry.source === 'cod');
const combined = {
  search: '', date: '2026-12-24', fromDate: '2026-12-24', toDate: '2026-12-24',
  source: 'cod', status: codEntry.statusKey, payment: codEntry.paymentKey,
  product: '', category: '', client: 'ana maria', reference: 'cod-ref-1', rangeValid: true,
};
assert.deepEqual(Array.from(context.filterSalesHistoryEntries(entries, combined), entry => entry.key), ['cod:cod-1']);
assert.deepEqual(Array.from(context.filterSalesHistoryEntries(entries, { ...combined, reference: 'no-match' })), [], 'One failed condition excludes the row.');
assert.deepEqual(Array.from(context.filterSalesHistoryEntries(entries, { ...combined, fromDate: '2026-12-25' })), [], 'Date range is inclusive and AND-combined.');
assert.deepEqual(Array.from(context.filterSalesHistoryEntries(entries, { ...combined, rangeValid: false })), [], 'Invalid dates fail closed.');
assert.equal(context.salesHistoryStatusLabel(context.salesHistoryEntry('cod', { id: 'unknown-state', created_at: '2026-12-25T04:45:00Z', items: [] })), 'Estado no disponible', 'Missing state is never invented.');

const codLines = codEntry.items;
assert.equal(codLines.length, 2, 'Each order line is retained.');
assert.deepEqual(Array.from(codLines[0].imagePaths), ['snapshot.webp', 'variant-red.webp', 'main.webp'], 'Snapshot photo precedes matching variant and main product photo.');
assert.deepEqual(Array.from(codLines[1].imagePaths), ['variant-blue.webp', 'main.webp'], 'Variant fallback precedes main photo when snapshot image is absent.');
const photoMarkup = context.salesHistoryPhotoMarkup(codEntry, codLines[0]);
assert.match(photoMarkup, /data-sales-history-fallbacks=/, 'Broken image URLs can continue through ordered fallbacks.');
const onErrorHandler = photoMarkup.match(/onerror="([^"]*)"/)?.[1]?.replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&');
assert.ok(onErrorHandler, 'Photo markup includes an error fallback handler.');
assert.doesNotThrow(() => new Function(onErrorHandler), 'Image fallback handler is valid JavaScript.');
const missingImageItem = context.salesHistoryNormalizeItem({ product_id: 'missing-photo-product', product_name: 'Accesorio sin foto' });
assert.match(context.salesHistoryPhotoMarkup(entries.find(entry => entry.source === 'wompi'), missingImageItem), /is-empty/, 'Missing photo renders a visual fallback instead of breaking history.');
const collapsedCard = context.salesHistoryEntryMarkup(codEntry);
assert.doesNotMatch(collapsedCard, /salesHistoryDetails/, 'Compact row keeps details collapsed.');
assert.match(collapsedCard, /PJM-01 — Pijama Luna/);
context.salesHistoryExpandedAll = true;
const expandedCard = context.salesHistoryEntryMarkup(codEntry);
assert.equal((expandedCard.match(/class="salesHistoryProduct"/g) || []).length, 2, 'Expanded COD order shows both products vertically.');
assert.match(expandedCard, /snapshot\.webp/);
assert.match(expandedCard, /Azul \/ L/);
assert.match(context.salesHistoryEntryMarkup(posEntry), /data-sales-history-receipt=/, 'POS receipt remains available in the expanded/complete view.');
context.salesHistoryExpandedAll = false;
context.toggleSalesHistoryEntry({ dataset: { salesHistoryKey: 'cod:cod-1' } });
assert.equal(context.salesHistoryExpandedByKey.get('cod:cod-1'), true, 'Individual expansion is retained by source plus ID.');
assert.match(elements.listaVentas.innerHTML, /data-sales-history-key="cod:cod-1" aria-expanded="true"/);
context.setSalesHistoryExpanded(true);
assert.equal(context.salesHistoryExpandedAll, true, 'Global expand control applies to visible rows.');
context.setSalesHistoryExpanded(false);
assert.equal(context.salesHistoryExpandedAll, false, 'Global collapse control applies to visible rows.');
for (const id of ['salesHistoryDate', 'salesHistoryFrom', 'salesHistoryTo', 'salesHistorySource', 'salesHistoryStatus', 'salesHistoryPayment', 'salesHistoryClient', 'salesHistoryReference']) elements[id].value = 'clear me';
context.clearSalesHistoryFilters();
for (const id of ['salesHistoryDate', 'salesHistoryFrom', 'salesHistoryTo', 'salesHistorySource', 'salesHistoryStatus', 'salesHistoryPayment', 'salesHistoryClient', 'salesHistoryReference']) assert.equal(elements[id].value, '', `${id} is cleared.`);

context.salesHistoryPageEntries = []; context.salesHistoryTotalRows = 0; context.salesHistoryLoaded = false;
context.salesHistoryPageLoaded = false; context.salesHistoryMetadataLoaded = false;
context.salesHistoryLoading = false; context.salesHistoryLoadError = 'permission denied';
context.renderVentas();
assert.equal(elements.salesCount.textContent, 'No disponible');
assert.match(elements.listaVentas.innerHTML, /No se pudo consultar el historial/);
assert.doesNotMatch(elements.listaVentas.innerHTML, /No hay ventas ni pedidos que coincidan/);
context.salesHistoryLoadError = ''; context.salesHistoryLoading = true;
context.renderVentas();
assert.match(elements.listaVentas.innerHTML, /Consultando la primera página/);
assert.doesNotMatch(elements.listaVentas.innerHTML, /No hay ventas ni pedidos que coincidan/);
context.salesHistoryLoading = false; context.salesHistoryPageLoaded = true; context.salesHistoryMetadataLoaded = true; context.salesHistoryLoaded = true; context.salesHistoryTotalRows = 0;
context.renderVentas();
assert.match(elements.listaVentas.innerHTML, /No hay ventas ni pedidos que coincidan/);
assert.equal(elements.salesCount.textContent, '0 resultados', 'A truly empty successful RPC is distinguished from an error.');

assert.equal(JSON.stringify({ products: fixtures.products, clients: fixtures.clients, sales: fixtures.sales, cod: fixtures.cod, wompi: fixtures.wompi }), before, 'Rendering/filtering does not mutate products, clients, sales, or orders.');
assert.equal(JSON.stringify(fixtures), sourceSnapshot, 'All frozen synthetic input fixtures remain unchanged.');
assert.doesNotMatch(historySource.slice(historySource.indexOf('function renderVentas(')), /\bsb\.(?:from|rpc)|\bfetch\s*\(/, 'History rendering performs no writes or network request.');
console.log('PASS admin sales history (source identity, Bogota timestamps, AND filters, multi-item photos/fallbacks, expansion, and read-only fixtures).');
