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
  sale_date: '2026-11-10', created_at: `2026-11-10T12:${String(i % 60).padStart(2, '0')}:00Z`, quantity: 1, sale_price: 100, cost_price: 40, client_id: null,
}));
const salesRpcCalls = [];
const context = vm.createContext({
  ADMIN_HISTORY_PAGE_SIZE: 100,
  SALES_HISTORY_TIME_ZONE: 'America/Bogota',
  salesHistoryPage: 1, salesHistoryQuery: null, salesHistoryExpandedAll: false,
  salesHistoryExpandedByKey: new Map(), salesHistoryPosLoaded: true,
  salesHistoryPosLoadError: '', salesHistoryProductsLoadError: '',
  salesHistoryPageEntries: [], salesHistoryTotalRows: 0, salesHistorySourceCounts: { pos: 0, cod: 0, wompi: 0 },
  salesHistoryFilterOptions: null, salesHistoryLoaded: false, salesHistoryLoading: false, salesHistoryLoadError: '',
  salesHistoryRequestToken: 0, salesHistoryInFlight: new Map(), salesHistorySearchTimer: null,
  adminSessionUserId: 'admin-1', adminAuthEpoch: 1, adminAuthOperationStillCurrent: () => true,
  assertCurrentAdminAuthorization: async () => true, lockAdminPanel: () => {},
  setTimeout: () => 1, clearTimeout: () => {}, console: { error: () => {}, warn: () => {} },
  sb: { rpc: async (name, args) => {
    salesRpcCalls.push({ name, args });
    const query = String(args.p_search || '').toLowerCase();
    const rows = saleRows.filter(row => !query || `${row.product_name} ${row.product_code}`.toLowerCase().includes(query));
    return { error: null, data: {
      total_count: rows.length, limit: 100, offset: args.p_offset,
      rows: rows.slice(args.p_offset, args.p_offset + 100).map(row => ({ source: 'pos', row })),
      source_counts: { pos: saleRows.length, cod: 0, wompi: 0 },
      filter_options: { sources: [{ value: 'pos', label: 'Venta POS' }], statuses: [], payments: [], products: [], categories: [] },
    } };
  } },
  expensesHistoryPage: 1, inventoryMovementLogPage: 1, inventoryMovementLogFilterKey: null,
  ventas: saleRows,
  productos: [], clientes: [], pedidos: [], pedidosLoadError: '',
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

// Ventas: cada página consulta solo su bloque remoto; renderizar no vuelve a consultar.
await context.loadSalesHistoryPage(1);
assert.equal(listItemCount(elements.listaVentas.innerHTML), 100);
assert.match(elements.listaVentas.innerHTML, /V-000/);
assert.doesNotMatch(elements.listaVentas.innerHTML, /V-100/);
assert.match(elements.ventasPagination.innerHTML, /Mostrando 1–100 de 205/);
assert.match(elements.ventasPagination.innerHTML, /Página 1 de 3/);
assert.match(elements.ventasPagination.innerHTML, /disabled/);
assert.equal(salesRpcCalls.length, 1, 'Opening the history requests only one page from the origin.');
assert.equal(salesRpcCalls[0].name, 'admin_list_sales_history');
assert.equal(salesRpcCalls[0].args.p_limit, 100);
assert.equal(salesRpcCalls[0].args.p_offset, 0);
const callsBeforeRerender = salesRpcCalls.length;
context.renderVentas();
assert.equal(salesRpcCalls.length, callsBeforeRerender, 'Rendering and local expansion do not make another request.');
await context.setSalesHistoryPage(2);
assert.match(elements.listaVentas.innerHTML, /V-100/);
assert.doesNotMatch(elements.listaVentas.innerHTML, /V-000/);
assert.equal(salesRpcCalls.at(-1).args.p_offset, 100, 'Page two requests offset 100 from the origin.');
await context.setSalesHistoryPage(3);
assert.match(elements.listaVentas.innerHTML, /V-200/);
assert.match(elements.ventasPagination.innerHTML, /Mostrando 201–205 de 205/);
assert.equal(salesRpcCalls.at(-1).args.p_offset, 200, 'Page three requests offset 200 from the origin.');
elements.buscarVenta.value = 'venta fila 1';
await context.loadSalesHistoryPage(3);
assert.match(elements.ventasPagination.innerHTML, /Página 1 de 2/, 'A changed search resets page to 1.');
assert.match(elements.listaVentas.innerHTML, /V-001/);
assert.match(elements.listaVentas.innerHTML, /class="salesHistoryCard"/, 'POS rows render with the new card layout.');
assert.equal(salesRpcCalls.at(-1).args.p_offset, 0, 'A changed search returns to origin offset zero.');
assert.equal(salesRpcCalls.at(-1).args.p_search, 'venta fila 1', 'Search is sent to the server, not applied after a full client download.');

// A prior response is discarded when the user changes filters, even if they quickly return to the original filter.
const stableSearch = elements.buscarVenta.value;
const deferredSalesCalls = [];
const originalSalesRpc = context.sb.rpc;
context.sb.rpc = (name, args) => new Promise(resolve => deferredSalesCalls.push({ name, args, resolve }));
const makeSalesResponse = offset => ({ error: null, data: {
  total_count: 1, limit: 100, offset, rows: [{ source: 'pos', row: saleRows[1] }],
  source_counts: { pos: saleRows.length, cod: 0, wompi: 0 },
  filter_options: { sources: [{ value: 'pos', label: 'Venta POS' }], statuses: [], payments: [], products: [], categories: [] },
} });
const obsoleteSearchLoad = context.loadSalesHistoryPage(1);
assert.equal(deferredSalesCalls.length, 1);
elements.buscarVenta.value = 'filtro intermedio';
context.changeSalesHistoryFilters();
elements.buscarVenta.value = stableSearch;
context.changeSalesHistoryFilters();
const latestSearchLoad = context.setSalesHistoryPage(1);
assert.equal(deferredSalesCalls.length, 2, 'Returning to an in-flight filter issues a fresh page query instead of reusing its invalidated promise.');
deferredSalesCalls[0].resolve(makeSalesResponse(0));
assert.equal(await obsoleteSearchLoad, false, 'A response from the old filter is ignored.');
assert.equal(context.salesHistoryLoaded, false, 'The obsolete response cannot mark the new filter as loaded.');
deferredSalesCalls[1].resolve(makeSalesResponse(0));
assert.equal(await latestSearchLoad, true);
assert.equal(context.salesHistoryLoaded, true, 'Only the response for the current filter populates the page.');
context.sb.rpc = originalSalesRpc;

// Gastos: el total es global y el cambio de tamaño del dataset limita la página vigente.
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

// Movimientos: pagina después del filtro y reinicia al cambiar búsqueda/filtros.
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
assert.equal(context.expensesHistoryPage, 1);
assert.equal(context.inventoryMovementLogPage, 1);
assert.equal(context.inventoryMovementLogFilterKey, null);
for (const id of ['ventasPagination', 'gastosPagination', 'movimientosPagination']) {
  assert.match(html, new RegExp(`id="${id}"`), `${id} exists in admin markup`);
  assert.match(html, new RegExp(`'${id}'`), `${id} is cleared during admin-session reset`);
}
assert.doesNotMatch(extractFunction('renderVentas'), /\bsb\.(?:from|rpc)|\bfetch\s*\(/, 'Rendering and local filters make no backend request.');
console.log('PASS admin history pagination (unified POS cards, expenses, movements, filters, errors, session reset).');
