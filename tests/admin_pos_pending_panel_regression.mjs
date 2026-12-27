// Panel POS: una venta sin confirmar debe seguir siendo seleccionable y
// visible para el vendedor aunque el producto ya esté agotado.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const admin = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');

function sliceFunction(source, startMarker, name) {
  const start = source.indexOf(startMarker);
  assert.notEqual(start, -1, `missing ${name}`);
  const open = source.indexOf('{', start);
  let depth = 0;
  let quote = '';
  let escaped = false;
  for (let index = open; index < source.length; index += 1) {
    const char = source[index];
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (char === '\\') { escaped = true; continue; }
      if (char === quote) quote = '';
      continue;
    }
    if (char === '"' || char === "'" || char === '`') { quote = char; continue; }
    if (char === '{') depth += 1;
    if (char === '}') { depth -= 1; if (depth === 0) return source.slice(start, index + 1); }
  }
  assert.fail(`unclosed ${name}`);
}

assert.ok(admin.includes('id="posPendingNotice"'), 'el formulario de venta debe mostrar el estado de la venta pendiente');
assert.ok(admin.includes('function updateAdminPosPendingNotice('));

const constantLine = "const SIREVYA_ADMIN_POS_PENDING_KEY='sirevya_admin_pos_pending_sale_v1';";
const pieces = [
  constantLine,
  sliceFunction(admin, 'function readAdminPosPendingRequest(', 'readAdminPosPendingRequest'),
  sliceFunction(admin, 'function adminPosPendingMatchesRequest(', 'adminPosPendingMatchesRequest'),
  sliceFunction(admin, 'function getAdminPosPendingRequestSafe(', 'getAdminPosPendingRequestSafe'),
  sliceFunction(admin, 'function getAdminPosPendingProductId(', 'getAdminPosPendingProductId'),
  sliceFunction(admin, 'function describeAdminPosPending(', 'describeAdminPosPending'),
  sliceFunction(admin, 'function updateAdminPosPendingNotice(', 'updateAdminPosPendingNotice'),
  sliceFunction(admin, 'function saleAvailableQuantity(', 'saleAvailableQuantity'),
  sliceFunction(admin, 'function saleProductIsAvailable(', 'saleProductIsAvailable'),
  sliceFunction(admin, 'function availableVariants(', 'availableVariants'),
  sliceFunction(admin, 'function availableQuantity(', 'availableQuantity'),
  sliceFunction(admin, 'function refrescarSelects(', 'refrescarSelects'),
].join('\n');

class FakeSelect {
  constructor(value = '') { this.value = value; this.options = []; this.onchange = null; }
  set innerHTML(html) {
    this.options = [...String(html).matchAll(/<option value="([^"]*)"[^>]*>([^<]*)<\/option>/g)].map(m => ({ value: m[1].replace(/&amp;/g, '&'), text: m[2] }));
  }
  get innerHTML() { return ''; }
}

function makeContext({ storage, products, notice }) {
  const elements = {
    vProducto: new FakeSelect(),
    posPendingNotice: notice,
    saleVariantWrap: { style: {} },
    vVariant: new FakeSelect(),
  };
  const context = vm.createContext({
    localStorage: storage,
    console,
    productos: products,
    esc: value => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
    $: id => elements[id] || null,
    renderSaleVariantSelector: () => {},
    refreshSalePreview: () => {},
    refrescarMovimientoSelect: () => {},
    parseVariants: value => (typeof value === 'string' && value ? JSON.parse(value) : []),
  });
  vm.runInContext(pieces, context);
  return { context, elements };
}

class MemoryStorage {
  constructor() { this.map = new Map(); }
  getItem(key) { return this.map.has(key) ? this.map.get(key) : null; }
  setItem(key, value) { this.map.set(key, String(value)); }
  removeItem(key) { this.map.delete(key); }
}

const KEY = 'sirevya_admin_pos_pending_sale_v1';
const PENDING = {
  product_id: 'p-agotada', quantity: 1, color: 'Rojo', size: 'M', sale_date_input: '2026-12-27', sale_date: '2026-12-27',
  request_id: '11111111-1111-4111-8111-111111111111',
};
const products = [
  { id: 'p-otra', code: 'A-1', name: 'Blusa disponible', quantity: 4, availableQuantity: 4, variants: '' },
  { id: 'p-agotada', code: 'A-2', name: 'Vestido agotado', quantity: 0, availableQuantity: 0, variants: JSON.stringify([{ color: 'Rojo', size: 'M', stock: 0 }]) },
];

// 1. Sin venta pendiente: solo aparecen productos con stock y no hay aviso.
const storage1 = new MemoryStorage();
const notice1 = { style: {}, textContent: 'anterior' };
const first = makeContext({ storage: storage1, products, notice: notice1 });
first.context.refrescarSelects();
assert.deepEqual(first.elements.vProducto.options.map(o => o.value), ['p-otra']);
assert.equal(notice1.style.display, 'none', 'sin venta pendiente no se muestra el aviso');
assert.equal(notice1.textContent, '');

// 2. Con venta pendiente y producto agotado: se ofrece, se preselecciona y se avisa.
const storage2 = new MemoryStorage();
storage2.setItem(KEY, JSON.stringify(PENDING));
const notice2 = { style: {}, textContent: '' };
const reload = makeContext({ storage: storage2, products, notice: notice2 });
reload.context.refrescarSelects();
assert.deepEqual(reload.elements.vProducto.options.map(o => o.value).sort(), ['p-agotada', 'p-otra']);
assert.equal(reload.elements.vProducto.value, 'p-agotada', 'el producto de la venta pendiente queda preseleccionado');
assert.match(reload.elements.vProducto.options.find(o => o.value === 'p-agotada').text, /venta pendiente de confirmar/);
assert.equal(notice2.style.display, 'block');
assert.match(notice2.textContent, /Hay una venta POS sin confirmar: A-2 — Vestido agotado × 1 \(Rojo \/ M\) · 2026-12-27/);
assert.match(notice2.textContent, /no se descontará inventario dos veces/);

// 3. Tras confirmar (sin pendiente) el aviso se oculta de nuevo.
storage2.removeItem(KEY);
reload.context.refrescarSelects();
assert.equal(notice2.style.display, 'none');
assert.deepEqual(reload.elements.vProducto.options.map(o => o.value), ['p-otra']);

// 4. Estado local ilegible: no rompe el panel y no habilita nada.
const storage3 = new MemoryStorage();
storage3.setItem(KEY, '{no-json');
const notice3 = { style: {}, textContent: '' };
const corrupt = makeContext({ storage: storage3, products, notice: notice3 });
assert.equal(corrupt.context.getAdminPosPendingProductId(), '');
corrupt.context.refrescarSelects();
assert.deepEqual(corrupt.elements.vProducto.options.map(o => o.value), ['p-otra']);

// 5. Tarjetas del catálogo: la tarjeta pendiente se puede tocar aunque esté agotada.
const render = sliceFunction(admin, 'async function renderVentaCatalogo(', 'renderVentaCatalogo');
assert.match(render, /disabled=stock<=0&&!isPendingSale/);
assert.match(render, /Venta pendiente de confirmar/);
const selectProduct = admin.slice(admin.indexOf('function seleccionarProductoVenta('));
assert.match(selectProduct.slice(0, 1200), /getAdminPosPendingProductId\(\)/,
  'seleccionarProductoVenta debe aceptar el producto de la venta pendiente sin stock');

console.log('PASS admin_pos_pending_panel_regression: aviso visible, producto pendiente seleccionable con stock 0 y panel intacto sin pendiente.');
