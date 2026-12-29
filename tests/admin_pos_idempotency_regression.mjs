import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
assert.match(source, /admin_register_inventory_sale_idempotent/,
  'El frontend POS debe invocar el wrapper idempotente propuesto.');
assert.doesNotMatch(source, /admin_register_inventory_sale_secure",\s*\{/,
  'El frontend no debe enviar ventas directamente al wrapper no idempotente.');
assert.match(source, /p_request_id:pendingRequest\.request_id/);
assert.match(source, /p_sale_date:pendingRequest\.sale_date/);
assert.match(source, /El intento se conserva para reintentar sin duplicar inventario/);
assert.match(source, /todavía no está instalada en Supabase/, 'Si la RPC idempotente falta, se explica qué migración instalar.');
assert.match(source, /result\?\.code!=='IDEMPOTENCY_KEY_REUSED'/,
  'Un request ID ligado a otro payload no debe borrarse automáticamente.');

function extractFunction(signature) {
  const start = source.indexOf(signature);
  assert.notEqual(start, -1, `missing ${signature}`);
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, index + 1);
    }
  }
  assert.fail(`unclosed ${signature}`);
}

const block = [
  extractFunction('function orderDateKeyColombia(value)'),
  extractFunction('function createAdminPosRequestId()'),
  extractFunction('function readAdminPosPendingRequest()'),
  extractFunction('function adminPosPendingMatchesRequest(pending,input)'),
  extractFunction('function getOrCreateAdminPosPendingRequest(input)'),
  extractFunction('function clearAdminPosPendingRequest(requestId)'),
].join('\n');
const values = new Map([['unrelated_cart_key', '[{"id":"cart-product","quantity":2}]']]);
const context = vm.createContext({
  localStorage: {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, String(value)); },
    removeItem(key) { values.delete(key); },
  },
  crypto: { randomUUID: () => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
  Date,
  Uint8Array,
});
vm.runInContext(`const SIREVYA_ADMIN_POS_PENDING_KEY='sirevya_admin_pos_pending_sale_v1';\n${block}`, context);
const input = { product_id: 'product-A', quantity: 2, sale_date_input: '', color: 'Rojo', size: 'M' };
const first = context.getOrCreateAdminPosPendingRequest(input);
assert.equal(first.request_id, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
assert.match(first.sale_date, /^\d{4}-\d{2}-\d{2}$/);
assert.equal(first.sale_date, context.orderDateKeyColombia(new Date()),
  'La fecha efectiva debe ser la de Colombia (America/Bogota), no la UTC.');
assert.equal(context.getOrCreateAdminPosPendingRequest(input).request_id, first.request_id,
  'Al recargar y reintentar la misma entrada se reutilizan ID y fecha efectiva.');
assert.throws(() => context.getOrCreateAdminPosPendingRequest({ ...input, quantity: 3 }), /venta POS anterior/,
  'Un resultado incierto bloquea un nuevo payload hasta confirmar la operación original.');
assert.equal(values.get('unrelated_cart_key'), '[{"id":"cart-product","quantity":2}]',
  'No se modifica el carrito ni otra clave del navegador.');
assert.equal(context.clearAdminPosPendingRequest(first.request_id), true);
assert.equal(values.has('sirevya_admin_pos_pending_sale_v1'), false);
assert.equal(values.has('unrelated_cart_key'), true);

const sql = readFileSync(new URL('../supabase/migrations/20261229221608_20261227010100_admin_product_compare_and_swap_pos_idempotency.sql', import.meta.url), 'utf8');
assert.match(sql, /admin_register_inventory_sale_secure\(\s*p_product_id,p_quantity,p_sale_date,coalesce\(p_color,''\),coalesce\(p_size,''\)\s*\)/,
  'La idempotencia delega a la RPC canónica de cinco parámetros.');
assert.match(sql, /ON CONFLICT \(request_id\) DO NOTHING/);
assert.match(sql, /FOR UPDATE/);
assert.match(sql, /IDEMPOTENCY_KEY_REUSED/);
assert.match(sql, /REVOKE ALL ON TABLE sirevya_private\.admin_pos_sale_requests FROM PUBLIC, anon, authenticated/);
assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.admin_register_inventory_sale_idempotent\([^;]+ TO authenticated/);
assert.match(sql, /admin_update_product_if_unchanged_secure/);

console.log('PASS admin_pos_idempotency_regression: mismo payload conserva request_id/fecha; payload distinto no se reenvía y solo se afecta la clave POS dedicada.');
