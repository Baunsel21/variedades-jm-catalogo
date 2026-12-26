import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const admin = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
function extractFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `Debe existir function ${name}.`);
  const open = source.indexOf('{', start);
  let depth = 0, quote = '', escaped = false, lineComment = false, blockComment = false;
  for (let index = open; index < source.length; index += 1) {
    const char = source[index], next = source[index + 1];
    if (lineComment) { if (char === '\n') lineComment = false; continue; }
    if (blockComment) { if (char === '*' && next === '/') { blockComment = false; index += 1; } continue; }
    if (quote) { if (escaped) { escaped = false; continue; } if (char === '\\') { escaped = true; continue; } if (char === quote) quote = ''; continue; }
    if (char === '/' && next === '/') { lineComment = true; index += 1; continue; }
    if (char === '/' && next === '*') { blockComment = true; index += 1; continue; }
    if (char === '"' || char === "'" || char === '`') { quote = char; continue; }
    if (char === '{') depth += 1;
    if (char === '}' && --depth === 0) return source.slice(start, index + 1);
  }
  assert.fail(`La función ${name} no cerró correctamente.`);
}

const receiptSource = extractFunction(admin, 'reciboVenta');
assert.doesNotMatch(receiptSource, /cost_price|ganancia|gain/i, 'La función del recibo no debe leer ni mostrar rentabilidad.');
let written = '';
const printWindow = { document: { write: html => { written = html; }, close() {} } };
const context = {
  ventas: [{ id: 'sale-1', product_id: 'p-1', product_name: 'Producto de prueba', product_code: 'P-001', quantity: 2,
    sale_price: 100, cost_price: 1, sale_date: '2026-12-25', image_url: '' }],
  salesHistoryNormalizeItem: () => ({ imagePaths: [] }),
  getImageUrl: () => '',
  esc: value => String(value ?? ''),
  money: value => `$${Number(value)}`,
  window: { open: () => printWindow },
};
const reciboVenta = vm.runInNewContext(`(() => { ${receiptSource}; return reciboVenta; })()`, context);
reciboVenta('sale-1');
assert.match(written, /Comprobante de venta/);
assert.match(written, /Producto de prueba/);
assert.match(written, /TOTAL/);
assert.match(written, /\$200/);
assert.doesNotMatch(written, /Ganancia estimada|cost_price|\$198/);
assert.match(admin, /cost_price/, 'Los campos de costo administrativos no fueron eliminados del archivo.');
console.log('PASS: window.open().document.write conserva el recibo de venta y no expone ganancia ni costo al cliente.');
