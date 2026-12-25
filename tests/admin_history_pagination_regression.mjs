import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
function extractFunction(name) {
  const marker = `function ${name}(`;
  const start = html.indexOf(marker);
  assert.notEqual(start, -1, `missing function ${name}`);
  const open = html.indexOf('{', start);
  let depth = 0, quote = null, escaped = false;
  for (let i = open; i < html.length; i++) {
    const char = html[i];
    if (quote) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === '"' || char === '`') { quote = char; continue; }
    if (char === '{') depth++;
    else if (char === '}' && --depth === 0) return html.slice(start, i + 1);
  }
  assert.fail(`unterminated function ${name}`);
}
function listItemCount(value) { return (value.match(/class="(?:listItem|salesHistoryCard)"/g) || []).length; }

const ids = [
  'buscarVenta', 'salesHistoryDate', 'salesHistoryFrom', 'salesHistoryTo', 'salesHistorySource',
  'salesHistoryStatus', 'salesHistoryPayment', 'salesHistoryProduct', 'salesHistoryCategory',
  'salesHistoryClient', 'salesHistoryReference', 'salesCount', 'salesHistorySourceStatus',
  'listaVentas', 'ventasPagination', 'refreshSalesHistoryBtn', 'gastoTotal', 'listaGastos', 'gastosPagination',
  'movementLogSearch', 'movementLogType', 'movementLogFrom', 'movementLogTo',
  'movementLogStatus', 'listaMovimientos', 'movimientosPagination',
];
const elements = Object.fromEntries(ids.map(id => [id, { value: '', textContent: '', innerHTML: '', dataset: {} }]));
const saleRows = Array.from({ length: 205 }, (_, i) => ({
  id: `sale-${i}`, product_code: `V-${String(i).padStart(3, '0')}`, product_name: `Venta fila ${i}`,
  sale_date: '2026-11-10', created_at: new Date(Date.UTC(2026, 10, 10, 12, 0, i)).toISOString(), quantity: 1,
  sale_price: 100, cost_price: 40, client_id: null, customer_name: `Cliente Venta fila ${i}`,
}));
const mixedRows = [
  { source: 'wompi', row: { id: 'wompi-1', reference: 'WOM-1', payment_method: 'Wompi · PSE', payment_status: 'APPROVED', created_at: '2026-11-10T12:03:00Z', customer_name: 'Lucía', total: 100, items: [] } },
  { source: 'cod', row: { id: 'cod-1', client_reference: 'COD-1', payment_method: 'Contraentrega', status: 'PENDING', created_at: '2026-11-10T12:02:00Z', customer_name: 'Ana María', total: 100, items: [] } },
  { source: 'pos', row: { id: 'pos-1', sale_date: '2026-11-10', created_at: '2026-11-10T12:01:00Z', product_name: 'Venta POS', product_code: 'POS-1', quantity: 1, sale_price: 100 } },
];
let activeRows = saleRows;
const salesRpcCalls = [];
let downloadedRows = 0;
function rowsFor(args) {
  return activeRows.filter(record => {
    const row = record.row || record;
    const source = record.source || 'pos';
    const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().replace(/\s+/g, ' ').toLowerCase();
    const status = source === 'pos' ? 'registered' : row.payment_status || row.status || 'unknown';
    const payment = row.payment_method || (source === 'pos' ? '__not_recorded__' : '__not_available__');
    const date = row.sale_date || String(row.created_at || '').slice(0, 10);
    const client = normalize([row.customer_name, row.customer_phone, row.customer_email, row.client_id].join(' '));
    const reference = normalize([row.reference, row.client_reference, row.id].join(' '));
    return (!args.p_source || args.p_source === source)
      && (!args.p_status || args.p_status === `${source}:${normalize(status)}`)
      && (!args.p_payment || args.p_payment === normalize(payment))
      && (!args.p_date || args.p_date === date)
      && (!args.p_from_date || date >= args.p_from_date)
      && (!args.p_to_date || date <= args.p_to_date)
      && (!args.p_client || client.includes(normalize(args.p_client)))
      && (!args.p_reference || reference.includes(normalize(args.p_reference)));
  });
}
function makePageResult(args) {
  const filtered = rowsFor(args);
  const cursorId = args.p_cursor?.source_id;
  const cursorIndex = cursorId ? filtered.findIndex(record => (record.row || record).id === cursorId) : -1;
  assert.ok(!cursorId || cursorIndex >= 0, `cursor ${cursorId} belongs to the current result set`);
  const start = cursorId ? cursorIndex + 1 : 0;
  const selected = filtered.slice(start, start + args.p_limit);
  const normalized = selected.map(record => record.source ? record : { source: 'pos', row: record });
  const last = normalized.at(-1);
  const hasMore = start + selected.length < filtered.length;
  downloadedRows += normalized.length;
  return { limit: args.p_limit, has_more: hasMore, next_cursor: hasMore ? {
    sort_at: last.row.created_at, source: last.source, source_id: String(last.row.id),
  } : null, rows: normalized };
}
function responseFor(name, args) {
  if (name === 'admin_list_sales_history_page') return { error: null, data: makePageResult(args) };
  if (name === 'admin_count_sales_history') return { error: null, data: { total_count: rowsFor(args).length } };
  throw new Error(`Unexpected RPC ${name}`);
}
const context = vm.createContext({
  ADMIN_HISTORY_PAGE_SIZE: 100,
  SALES_HISTORY_TIME_ZONE: 'America/Bogota',
  salesHistoryPage: 1, salesHistoryQuery: null, salesHistoryExpandedAll: false,
  salesHistoryExpandedByKey: new Map(), salesHistoryPosLoaded: true,
  salesHistoryPosLoadError: '', salesHistoryProductsLoadError: '',
  salesHistoryPageEntries: [], salesHistoryTotalRows: 0, salesHistoryLoaded: false, salesHistoryPageLoaded: false, salesHistoryMetadataLoaded: false,
  salesHistoryLoading: false, salesHistoryLoadError: '', salesHistoryPageHasMore: false,
  salesHistoryRequestToken: 0, salesHistoryInFlight: new Map(), salesHistorySearchTimer: null,
  salesHistoryPageCache: new Map(), salesHistoryCursorByPage: new Map([[1, null]]), salesHistoryCountCache: new Map(),
  adminSessionUserId: 'admin-1', adminAuthEpoch: 1, adminAuthOperationStillCurrent: () => true,
  assertCurrentAdminAuthorization: async () => true, lockAdminPanel: () => {},
  setTimeout: () => 1, clearTimeout: () => {}, console: { error: () => {}, warn: () => {} },
  sb: { rpc: async (name, args) => { salesRpcCalls.push({ name, args }); return responseFor(name, args); } },
  expensesHistoryPage: 1, inventoryMovementLogPage: 1, inventoryMovementLogFilterKey: null,
  ventas: saleRows, productos: [], clientes: [], pedidos: [], pedidosLoadError: '',
  wompiAdminOrders: [], wompiAdminOrdersLoadError: '', wompiAdminOrdersLoaded: true,
  adminDeferredModuleLoaded: { clients: false, suppliers: false, expenses: false, movements: false, orders: true },
  moduleLoadErrors: { clients: '', expenses: '', movements: '' },
  gastos: Array.from({ length: 205 }, (_, i) => ({ id: `expense-${i}`, concept: `Gasto fila ${i}`, amount: 1, expense_date: '2026-11-10', category: 'Prueba' })),
  movimientos: Array.from({ length: 205 }, (_, i) => ({
    type: 'entrada', created_at: '2026-11-01T12:00:00Z', product_code: `M-${String(i).padStart(3, '0')}`,
    product_name: `Movimiento fila ${i}`, quantity: 1, motive: 'Fixture local',
  })),
  INVENTORY_MOVEMENT_LOG_TIME_ZONE: 'America/Bogota',
  $: id => elements[id] ?? null,
  esc: value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;'),
  money: value => `$${Number(value) || 0}`,
  isValidAdminReportDate: value => {
    const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return false;
    const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
    return date.toISOString().slice(0, 10) === value;
  },
  orderDateKeyColombia: value => String(value || '').slice(0, 10),
  contraDeliveryOrders: () => [], isContraDeliveryOrder: () => true,
  getImageUrl: () => '', parseVariants: value => Array.isArray(value) ? value : [],
  variantKey: (color, size) => `${String(color || '').toLowerCase()}|${String(size || '').toLowerCase()}`,
  pedidoEstadoLabel: value => value || 'Estado no disponible',
});
const historyStart = html.indexOf('function adminHistoryPageInfo(');
const historyEnd = html.indexOf('\nasync function agregarCliente', historyStart);
assert.ok(historyStart >= 0 && historyEnd > historyStart, 'unified sales history block is present');
const names = [
  'setExpensesHistoryPage', 'renderGastos', 'inventoryMovementLogDateKey',
  'getInventoryMovementLogDateRange', 'normalizeMovementSearchValue', 'filterInventoryMovementLog',
  'setInventoryMovementLogPage', 'renderMovimientos',
];
vm.runInContext(html.slice(historyStart, historyEnd) + '\n' + names.map(extractFunction).join('\n'), context);
// Opening requests one bounded page and a separate count; expensive facets are absent from the UI path.
await context.loadSalesHistoryPage(1);
assert.equal(listItemCount(elements.listaVentas.innerHTML), 100);
assert.match(elements.listaVentas.innerHTML, /V-000/);
assert.doesNotMatch(elements.listaVentas.innerHTML, /V-100/);
assert.match(elements.ventasPagination.innerHTML, /Mostrando 1–100 de 205/);
assert.match(elements.ventasPagination.innerHTML, /Página 1 de 3/);
assert.deepEqual(salesRpcCalls.map(call => call.name).sort(), [
  'admin_count_sales_history', 'admin_list_sales_history_page',
].sort());
assert.equal(salesRpcCalls.some(call => call.name === 'admin_get_sales_history_filter_options'), false,
  'Opening the page does not run the full-history facet scan.');
assert.equal(elements.salesHistoryProduct.disabled, true, 'A partial current-page product list is not presented as a complete facet.');
assert.equal(elements.salesHistoryCategory.disabled, true);
assert.equal(elements.buscarVenta.disabled, true, 'The general search cannot trigger a JSONB scan.');
assert.match(elements.salesHistorySourceStatus.innerHTML, /no se cargan facetas completas/);
assert.doesNotMatch(html, /loadSalesHistoryOptionsBtn|loadSalesHistoryFilterOptions/);
const openingPageCall = salesRpcCalls.find(call => call.name === 'admin_list_sales_history_page');
assert.equal(openingPageCall.args.p_limit, 100);
assert.equal(openingPageCall.args.p_cursor, null);
assert.equal(openingPageCall.args.p_search, null);
assert.equal(openingPageCall.args.p_product, null);
assert.equal(openingPageCall.args.p_category, null);
assert.equal(downloadedRows, 100, 'Opening downloads only the 100 rows needed for the first page, not the 205-row history.');
const callsBeforeRerender = salesRpcCalls.length;
context.renderVentas();
assert.equal(salesRpcCalls.length, callsBeforeRerender, 'Rendering and local expansion do not make another request.');

// Advancing requests only the next keyset page; returning to a visited page uses its cache.
let before = salesRpcCalls.length;
await context.setSalesHistoryPage(2);
assert.match(elements.listaVentas.innerHTML, /V-100/);
assert.doesNotMatch(elements.listaVentas.innerHTML, /V-000/);
assert.equal(salesRpcCalls.length - before, 1);
assert.equal(salesRpcCalls.at(-1).name, 'admin_list_sales_history_page');
assert.ok(salesRpcCalls.at(-1).args.p_cursor?.source_id, 'The next request carries the previous page cursor.');
assert.equal(downloadedRows, 200);
before = salesRpcCalls.length;
await context.setSalesHistoryPage(3);
assert.match(elements.listaVentas.innerHTML, /V-200/);
assert.match(elements.ventasPagination.innerHTML, /Mostrando 201–205 de 205/);
assert.equal(salesRpcCalls.length - before, 1, 'Page three performs only its page RPC; the count is cached and no facets run.');
assert.equal(downloadedRows, 205);
before = salesRpcCalls.length;
await context.setSalesHistoryPage(2);
assert.equal(salesRpcCalls.length, before, 'Returning to a visited page is served from the local page cache.');

// A scalar client filter is sent to page and count RPCs without enabling product/item search.
elements.salesHistoryClient.value = 'venta fila 1';
before = salesRpcCalls.length;
await context.loadSalesHistoryPage(3);
const priorScalarSignature = context.getSalesHistoryFilterSignature();
assert.match(elements.ventasPagination.innerHTML, /Página 1 de 2/);
assert.match(elements.listaVentas.innerHTML, /V-001/);
assert.match(elements.listaVentas.innerHTML, /class="salesHistoryCard"/);
assert.equal(context.salesHistoryPage, 1);
assert.ok(salesRpcCalls.some(call => call.name === 'admin_list_sales_history_page' && call.args.p_client === 'venta fila 1'));
assert.ok(salesRpcCalls.some(call => call.name === 'admin_count_sales_history' && call.args.p_client === 'venta fila 1'));
assert.ok(salesRpcCalls.slice(before).every(call => call.args.p_search === null && call.args.p_product === null && call.args.p_category === null));
assert.ok(salesRpcCalls.length - before <= 2, 'Scalar filtering requests only a page and a count.');
assert.equal(downloadedRows, 305, 'Scalar filtering downloads at most its first page, not its full filtered history.');

// The page RPC keeps each origin explicit rather than merging equal IDs or relabeling orders.
activeRows = mixedRows;
elements.salesHistoryClient.value = '';
await context.loadSalesHistoryPage(3, { force: true });
assert.equal(context.salesHistoryCountCache.has(priorScalarSignature), false, 'A data refresh clears counts cached under other filter signatures.');
assert.deepEqual(Array.from(context.salesHistoryPageEntries, entry => entry.source), ['wompi', 'cod', 'pos']);
assert.deepEqual(Array.from(context.salesHistoryPageEntries, entry => entry.key), ['wompi:wompi-1', 'cod:cod-1', 'pos:pos-1']);
assert.match(elements.listaVentas.innerHTML, /data-sales-history-source="wompi"/);
assert.match(elements.listaVentas.innerHTML, /data-sales-history-source="cod"/);
assert.match(elements.listaVentas.innerHTML, /data-sales-history-source="pos"/);
elements.salesHistorySource.value = 'cod';
elements.salesHistoryStatus.value = 'pending';
elements.salesHistoryPayment.value = 'Contraentrega';
elements.salesHistoryClient.value = 'ana maria';
elements.salesHistoryReference.value = 'COD-1';
before = downloadedRows;
await context.loadSalesHistoryPage(3);
assert.equal(context.salesHistoryPageEntries.length, 1, 'Source, exact state/payment, client and reference combine correctly.');
assert.equal(context.salesHistoryPageEntries[0].key, 'cod:cod-1');
assert.equal(downloadedRows - before, 1);
const combinedArgs = salesRpcCalls.findLast(call => call.name === 'admin_list_sales_history_page').args;
assert.equal(combinedArgs.p_source, 'cod');
assert.equal(combinedArgs.p_status, 'cod:pending');
assert.equal(combinedArgs.p_payment, 'contraentrega');
assert.equal(combinedArgs.p_client, 'ana maria');
assert.equal(combinedArgs.p_reference, 'COD-1');
assert.equal(combinedArgs.p_search, null);
assert.equal(combinedArgs.p_product, null);
assert.equal(combinedArgs.p_category, null);
elements.salesHistorySource.value = '';
elements.salesHistoryStatus.value = '';
elements.salesHistoryPayment.value = '';
elements.salesHistoryClient.value = '';
elements.salesHistoryReference.value = '';
await context.loadSalesHistoryPage(1, { force: true });

// Superseded requests from an old filter cannot populate the current history.
activeRows = saleRows;
const deferredSalesCalls = [];
const originalSalesRpc = context.sb.rpc;
context.sb.rpc = (name, args) => new Promise(resolve => deferredSalesCalls.push({ name, args, resolve }));
function resolveDeferredBatch(batch) {
  for (const call of batch) {
    call.resolve({ error: null, data: responseFor(call.name, call.args).data });
  }
}
elements.salesHistoryClient.value = 'pending-old';
const obsoleteSearchLoad = context.loadSalesHistoryPage(1, { force: true });
assert.equal(deferredSalesCalls.length, 2, 'Only page and count requests start; facets remain deferred.');
elements.salesHistoryClient.value = 'intermediate';
context.changeSalesHistoryFilters();
elements.salesHistoryClient.value = 'pending-new';
context.changeSalesHistoryFilters();
const latestSearchLoad = context.setSalesHistoryPage(1);
assert.equal(deferredSalesCalls.length, 4, 'A new filter signature starts fresh page and count calls only.');
resolveDeferredBatch(deferredSalesCalls.slice(0, 2));
assert.equal(await obsoleteSearchLoad, false, 'A response from the old filter is ignored.');
assert.equal(context.salesHistoryLoaded, false, 'The obsolete response cannot mark the new filter as loaded.');
resolveDeferredBatch(deferredSalesCalls.slice(2, 4));
assert.equal(await latestSearchLoad, true);
assert.equal(context.salesHistoryLoaded, true, 'Only the response for the current filter populates the page.');
context.sb.rpc = originalSalesRpc;

// A signature change discovered by ensureSalesHistorySources also invalidates the old page cache.
elements.salesHistoryClient.value = 'venta fila 20';
before = salesRpcCalls.length;
assert.equal(await context.ensureSalesHistorySources(false), true);
assert.equal(salesRpcCalls.length - before, 2, 'A silent signature change reloads page and count instead of returning stale state.');
assert.ok(salesRpcCalls.slice(before).some(call => call.name === 'admin_list_sales_history_page' && call.args.p_client === 'venta fila 20' && call.args.p_cursor === null));
assert.match(elements.listaVentas.innerHTML, /Venta fila 20/);

// An invalid page request cannot move the visible page while a valid prior page is in flight.
elements.salesHistoryClient.value = '';
context.changeSalesHistoryFilters();
await context.loadSalesHistoryPage(1, { force: true });
const deferredNavigation = [];
context.sb.rpc = (name, args) => new Promise(resolve => deferredNavigation.push({ name, args, resolve }));
const pendingPageTwo = context.setSalesHistoryPage(2);
assert.equal(deferredNavigation.length, 1, 'The cached count leaves only the new page request in flight.');
assert.equal(await context.setSalesHistoryPage(3), false, 'A page without a cursor is rejected.');
assert.equal(context.salesHistoryPage, 2, 'The rejected destination does not relabel the pending page.');
resolveDeferredBatch(deferredNavigation.splice(0));
assert.equal(await pendingPageTwo, true);
assert.equal(context.salesHistoryPage, 2);
assert.match(elements.listaVentas.innerHTML, /Venta fila 100/);

// Returning to a cached page supersedes an in-flight later-page response.
const pendingPageThree = context.setSalesHistoryPage(3);
assert.equal(deferredNavigation.length, 1);
assert.equal(await context.setSalesHistoryPage(1), true, 'A cached page is restored immediately.');
assert.equal(context.salesHistoryPage, 1);
resolveDeferredBatch(deferredNavigation.splice(0));
assert.equal(await pendingPageThree, false, 'The superseded response cannot overwrite the cached destination.');
assert.equal(context.salesHistoryPage, 1);
assert.match(elements.listaVentas.innerHTML, /Venta fila 0/);
context.sb.rpc = originalSalesRpc;

// Failed page and failed count stay errors; neither is rendered as a successful empty history.
context.sb.rpc = async (name, args) => name === 'admin_list_sales_history_page'
  ? { error: { code: '42501', message: 'permission denied' }, data: null }
  : responseFor(name, args);
assert.equal(await context.loadSalesHistoryPage(1, { force: true }), false);
assert.match(elements.listaVentas.innerHTML, /No se pudo consultar el historial/);
assert.doesNotMatch(elements.listaVentas.innerHTML, /No hay ventas ni pedidos que coincidan/);
context.sb.rpc = async (name, args) => name === 'admin_count_sales_history'
  ? { error: { code: 'XX000', message: 'count failed' }, data: null }
  : name === 'admin_list_sales_history_page'
    ? { error: null, data: { limit: 100, has_more: false, next_cursor: null, rows: [] } }
    : { error: null, data: { total_count: 0 } };
assert.equal(await context.loadSalesHistoryPage(1, { force: true }), false);
assert.match(elements.listaVentas.innerHTML, /No se pudo consultar el historial/);
assert.doesNotMatch(elements.listaVentas.innerHTML, /No hay ventas ni pedidos que coincidan/);
context.sb.rpc = originalSalesRpc;

// An unqualified state query is rejected before any RPC rather than silently returning no matches.
elements.salesHistorySource.value = '';
elements.salesHistoryStatus.value = 'pending';
before = salesRpcCalls.length;
assert.equal(await context.loadSalesHistoryPage(1, { force: true }), false);
assert.equal(salesRpcCalls.length, before, 'Invalid state syntax is rejected without a backend request.');
assert.match(elements.listaVentas.innerHTML, /selecciona una fuente o escribe pos:/);
elements.salesHistoryStatus.value = '';
assert.equal(elements.salesHistoryProduct.disabled, true);
assert.equal(elements.salesHistoryCategory.disabled, true);
context.sb.rpc = originalSalesRpc;

// Expenses and stock-movement pagination remain offset-local and unchanged.
context.renderGastos();
assert.equal(elements.gastoTotal.textContent, '$205');
assert.match(elements.gastosPagination.innerHTML, /Mostrando 1–100 de 205/);
context.setExpensesHistoryPage(3);
assert.match(elements.listaGastos.innerHTML, /Gasto fila 200/);
context.gastos = context.gastos.slice(0, 50);
context.renderGastos();
assert.match(elements.gastosPagination.innerHTML, /Mostrando 1–50 de 50/);
assert.doesNotMatch(elements.gastosPagination.innerHTML, /Página 3/);
context.moduleLoadErrors.expenses = 'permission denied';
context.renderGastos();
assert.match(elements.listaGastos.innerHTML, /No se pudieron cargar/);
assert.equal(elements.gastosPagination.innerHTML, '', 'No pagination is presented as successful when the source query failed.');
context.moduleLoadErrors.expenses = '';
context.renderMovimientos();
assert.equal(listItemCount(elements.listaMovimientos.innerHTML), 100);
assert.match(elements.movimientosPagination.innerHTML, /Mostrando 1–100 de 205/);
context.setInventoryMovementLogPage(2);
assert.match(elements.listaMovimientos.innerHTML, /M-100/);
assert.doesNotMatch(elements.listaMovimientos.innerHTML, /M-000/);
elements.movementLogSearch.value = 'movimiento fila 1';
context.renderMovimientos();
assert.match(elements.movimientosPagination.innerHTML, /Página 1 de 2/);
assert.match(elements.listaMovimientos.innerHTML, /M-001/);
context.moduleLoadErrors.movements = 'permission denied';
context.renderMovimientos();
assert.match(elements.listaMovimientos.innerHTML, /No se pudieron cargar/);
assert.equal(elements.movimientosPagination.innerHTML, '');

context.salesHistoryPage = 3;
context.salesHistoryQuery = 'old';
context.salesHistoryExpandedAll = true;
context.salesHistoryExpandedByKey.set('pos:old', true);
context.expensesHistoryPage = 3;
context.inventoryMovementLogPage = 3;
context.inventoryMovementLogFilterKey = 'old';
context.resetAdminHistoryPagination();
assert.equal(context.salesHistoryPage, 1);
assert.equal(context.salesHistoryQuery, null);
assert.equal(context.salesHistoryExpandedAll, false);
assert.equal(context.salesHistoryExpandedByKey.size, 0);
assert.equal(context.salesHistoryPageCache.size, 0);
assert.equal(context.salesHistoryCursorByPage.get(1), null);
assert.equal(context.salesHistoryCountCache.size, 0);
assert.equal(context.expensesHistoryPage, 1);
assert.equal(context.inventoryMovementLogPage, 1);
assert.equal(context.inventoryMovementLogFilterKey, null);
for (const id of ['ventasPagination', 'gastosPagination', 'movimientosPagination']) {
  assert.match(html, new RegExp(`id="${id}"`), `${id} exists in admin markup`);
  assert.match(html, new RegExp(`'${id}'`), `${id} is cleared during admin-session reset`);
}
assert.doesNotMatch(extractFunction('renderVentas'), /\bsb\.(?:from|rpc)|\bfetch\s*\(/, 'Rendering and local filters make no backend request.');
console.log('PASS admin history pagination (bounded keyset pages, scalar filters, deferred JSONB/facets, source identity, errors, session reset, expenses and movements).');
