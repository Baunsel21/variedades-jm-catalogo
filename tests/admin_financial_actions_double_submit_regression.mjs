import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const admin = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');

function extractFunction(source, name) {
  const start = source.indexOf(`async function ${name}(`);
  assert.notEqual(start, -1, `Debe existir async function ${name}.`);
  const open = source.indexOf('{', start);
  let depth = 0;
  let quote = '';
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (let index = open; index < source.length; index += 1) {
    const char = source[index];
    const next = source[index + 1];
    if (lineComment) { if (char === '\n') lineComment = false; continue; }
    if (blockComment) { if (char === '*' && next === '/') { blockComment = false; index += 1; } continue; }
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (char === '\\') { escaped = true; continue; }
      if (char === quote) quote = '';
      continue;
    }
    if (char === '/' && next === '/') { lineComment = true; index += 1; continue; }
    if (char === '/' && next === '*') { blockComment = true; index += 1; continue; }
    if (char === '"' || char === "'" || char === '`') { quote = char; continue; }
    if (char === '{') depth += 1;
    if (char === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, index + 1);
    }
  }
  assert.fail(`La función ${name} no cerró correctamente.`);
}

const saleSource = extractFunction(admin, 'registrarVenta');
const expenseSource = extractFunction(admin, 'agregarGasto');
assert.match(saleSource, /if\(state\.inFlight\)/);
assert.match(saleSource, /controlStates\.forEach/);
assert.match(saleSource, /if\(salesHistoryLoaded\)void refreshSalesHistory\(\)\.catch/);
assert.match(expenseSource, /if\(state\.inFlight\)/);
assert.match(expenseSource, /controlStates\.forEach/);

let finishSale;
let saleRpcCalls = 0;
let historyRefreshCalls = 0;
const saleButton = { disabled: false };
const saleControls = {
  vProducto: { value: 'product-1', disabled: false },
  vCantidad: { value: '1', disabled: false },
  vFecha: { value: '2026-12-24', disabled: false },
  vVariant: { value: '', disabled: false },
};
const saleContext = {
  document: { querySelectorAll: selector => selector.includes('registrarVenta') ? [saleButton] : [] },
  $: id => saleControls[id] ?? null,
  productos: [{ id: 'product-1', variants: [] }],
  parseVariants: () => [],
  availableQuantity: () => 4,
  readAdminPosPendingRequest: () => null,
  adminPosPendingMatchesRequest: () => true,
  updateAdminPosPendingNotice: () => {},
  getOrCreateAdminPosPendingRequest: input => ({ request_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', sale_date: input.sale_date_input || '2026-12-24' }),
  clearAdminPosPendingRequest: () => true,
  sb: { rpc: async () => { saleRpcCalls += 1; return new Promise(resolve => { finishSale = resolve; }); } },
  notifyPublicCatalogChanged() {},
  toast() {},
  salesHistoryLoaded: true,
  refreshSalesHistory: async () => { historyRefreshCalls += 1; },
  alert: message => { throw new Error(message); },
  cargarTodo: async () => {},
  console: { error() {} },
};
vm.runInNewContext(`${saleSource}\nglobalThis.submitSale = registrarVenta;`, saleContext);
const saleFirst = saleContext.submitSale();
assert.equal(saleButton.disabled, true, 'El botón se bloquea mientras la primera venta está pendiente.');
assert.equal(saleControls.vCantidad.disabled, true, 'No se puede cambiar el formulario durante el envío.');
assert.equal(await saleContext.submitSale(), false, 'Un segundo envío simultáneo se rechaza en cliente.');
assert.equal(saleRpcCalls, 1, 'Solo se envía una RPC de venta.');
finishSale({ data: { success: true }, error: null });
assert.equal(await saleFirst, true);
assert.equal(historyRefreshCalls, 1, 'El historial ya cargado se actualiza una vez después de la venta exitosa.');
assert.equal(saleButton.disabled, false, 'El botón se restaura después de responder la RPC.');
assert.equal(saleControls.vCantidad.disabled, false);

let finishExpense;
let expenseInsertCalls = 0;
let expenseClearCalls = 0;
const expenseControls = {
  gConcepto: { value: 'Transporte', disabled: false },
  gValor: { value: '12000', disabled: false },
  gFecha: { value: '2026-12-24', disabled: false },
  gCategoria: { value: 'Operación', disabled: false },
  gProveedor: { value: '', disabled: false },
  guardarGastoBtn: { disabled: false },
  cancelarEdicionGastoBtn: { disabled: false },
};
const expenseContext = {
  document: { querySelectorAll: () => [] },
  $: id => expenseControls[id] ?? null,
  sb: {
    auth: { getUser: async () => ({ data: { user: { id: 'admin-fixture' } } }) },
    from: table => {
      assert.equal(table, 'expenses');
      return { insert: () => {
        expenseInsertCalls += 1;
        return { select: columns => {
          assert.equal(columns, 'id');
          return { single: () => new Promise(resolve => { finishExpense = resolve; }) };
        } };
      } };
    },
  },
  cancelarEdicionGasto: () => { expenseClearCalls += 1; },
  toast() {},
  alert: message => { throw new Error(message); },
  cargarTodo: async () => {},
  Date,
};
vm.runInNewContext(`let editingExpenseId = null;\n${expenseSource}\nglobalThis.submitExpense = agregarGasto;`, expenseContext);
const expenseFirst = expenseContext.submitExpense();
await new Promise(resolve => setImmediate(resolve));
assert.equal(typeof finishExpense, 'function', 'La primera petición de gasto llegó al insert sintético.');
assert.equal(expenseControls.guardarGastoBtn.disabled, true);
assert.equal(expenseControls.gConcepto.disabled, true, 'No se puede borrar o cambiar el formulario durante el envío.');
assert.equal(await expenseContext.submitExpense(), false, 'Un segundo envío simultáneo se rechaza en cliente.');
assert.equal(expenseInsertCalls, 1, 'Solo se ejecuta un insert de gasto.');
finishExpense({ data: { id: 'expense-fixture' }, error: null });
assert.equal(await expenseFirst, true);
assert.equal(expenseClearCalls, 1);
assert.equal(expenseControls.guardarGastoBtn.disabled, false);
assert.equal(expenseControls.gConcepto.disabled, false);

console.log('PASS: ventas y gastos bloquean doble envío y cambios del formulario mientras una escritura está pendiente.');
