import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const index = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const admin = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const orderSource = index.match(/function orderCatalogProductsByCategory\([^\n]*\)\{[\s\S]*?\n\}/)?.[0];
assert.ok(orderSource, 'storefront must group products using the saved category order');
const context = vm.createContext({
  normalizeText(value) {
    return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  }
});
new vm.Script(orderSource).runInContext(context);
const rows = [
  { id: 'chain-1', category: 'CADENA DE CUERPO' },
  { id: 'corset-1', category: 'CORSET' },
  { id: 'corset-2', category: 'CORSET' },
  { id: 'dress-1', category: 'CAMISONES' },
  { id: 'belt-1', category: 'CINTURILLA' },
  { id: 'unknown-1', category: 'OTRA' }
];
const ordered = context.orderCatalogProductsByCategory(rows, ['CORSET', 'CINTURILLA', 'CAMISONES', 'CADENA DE CUERPO']);
assert.deepEqual(Array.from(ordered, row => row.id), [
  'corset-1', 'corset-2', 'belt-1', 'dress-1', 'chain-1', 'unknown-1'
], 'products must be grouped by category while preserving their order inside each category');
assert.deepEqual(Array.from(context.orderCatalogProductsByCategory(rows, []), row => row.id),
  rows.map(row => row.id), 'empty category order must preserve the incoming order');

for (const [label, source] of [['storefront', index], ['admin', admin]]) {
  assert.match(source, /priority\s*=\s*\[\s*["']corset["']\s*,\s*["']cinturilla["']\s*,\s*["']camisones["']\s*,\s*["']cadena de cuerpo["']/,
    label + ' must use Corsets, Cinturillas, Camisones, Body Chains as the fallback category order');
}
assert.match(admin, /data-cat-action="up"/);
assert.match(admin, /data-cat-action="down"/);
assert.match(admin, /admin_reorder_categories/);
console.log('PASS storefront_catalog_category_order_regression: saved category order, stable product order and admin controls.');
