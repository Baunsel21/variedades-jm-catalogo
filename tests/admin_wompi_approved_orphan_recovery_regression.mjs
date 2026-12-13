import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 6)) throw new Error('Node 22.6+ is required for --experimental-strip-types');
if (process.env.SIREVYA_WOMPI_ORPHAN_RECOVERY_CHILD !== '1') {
  const child = spawnSync(process.execPath, ['--no-warnings', '--experimental-strip-types', fileURLToPath(import.meta.url)], {
    encoding: 'utf8', env: { ...process.env, SIREVYA_WOMPI_ORPHAN_RECOVERY_CHILD: '1' },
  });
  if (child.error) throw child.error;
  if (child.status !== 0) throw new Error(child.stderr || child.stdout || `child exit ${child.status}`);
  process.stdout.write(child.stdout); process.stderr.write(child.stderr); process.exit(0);
}

const supabaseUrl = 'https://supabase.invalid';
const adminId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const env = {
  SUPABASE_URL: supabaseUrl,
  SUPABASE_PUBLISHABLE_KEY: 'synthetic-public-key',
  SUPABASE_SERVICE_ROLE_KEY: 'synthetic-service-role-key',
  WOMPI_PRIVATE_KEY: 'synthetic-wompi-private-key',
};
const calls = [];
let adminAllowed = true;
let wompiData = {
  id: '1538717-1794948766-44060',
  reference: 'SW-A5AE9363E6F14D4E946F1C4ED0F5A9EA',
  status: 'APPROVED',
  amount_in_cents: 200000,
  currency: 'COP',
  customer_email: 'test@example.com',
  customer_data: { full_name: 'Cliente de prueba', phone_number: '+573001234567', legal_id: '123', legal_id_type: 'CC' },
  shipping_address: { name: 'Persona que recibe', phone_number: '+573009876543', country: 'CO', city: 'Cali', address_line_1: 'Calle 1 # 2-3', address_line_2: 'Centro' },
};
let rpcResult = { success: true, already_processed: false, order_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  inventory_processed: false, reservation_converted: true, reconciliation_resolved: true };
let handler;
globalThis.Deno = { env: { get: key => env[key] ?? null }, serve: fn => { handler = fn; } };
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input));
  const method = String(init.method || 'GET').toUpperCase();
  let body = null;
  if (typeof init.body === 'string' && init.body) body = JSON.parse(init.body);
  calls.push({ url, method, headers: init.headers, body });
  if (url.pathname === '/auth/v1/user') return Response.json({ id: adminId });
  if (url.pathname === '/rest/v1/rpc/is_store_admin') return Response.json(adminAllowed);
  if (url.pathname === '/rest/v1/storefront_wompi_payment_attempts') return Response.json([{ customer_phone_hash: createHash('sha256').update('3009876543').digest('hex') }]);
  if (url.hostname === 'production.wompi.co') {
    assert.equal(method, 'GET', 'Wompi transaction verification must be read-only');
    return Response.json({ data: wompiData });
  }
  if (url.pathname === '/rest/v1/rpc/recover_storefront_wompi_orphan_approved_payment_once_v2') return Response.json(rpcResult);
  if (url.pathname === '/rest/v1/sirevya_telegram_outbox') return Response.json([{ dedupe_key: 'order:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb:created', event_type: 'order.created', status: 'sent', payload: { payment_status: 'APPROVED' }, attempt_count: 1, sent_at: '2026-12-13T23:00:00Z' }]);
  throw new Error(`Unexpected request: ${method} ${url.href}`);
};
await import('../supabase/functions/admin-wompi-approved-recovery/index.ts');
assert.equal(typeof handler, 'function');

const target = {
  order_reference: 'JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9',
  wompi_reference: 'SW-A5AE9363E6F14D4E946F1C4ED0F5A9EA',
  transaction_id: '1538717-1794948766-44060',
  checkout_request_id: '15f439d0-a737-4b0d-97db-43c3e20538c1',
  amount_in_cents: 200000,
};
const post = (body, origin = 'https://sirevya.com.co') => new Request('https://edge.invalid/admin-wompi-approved-recovery', {
  method: 'POST', headers: { origin, authorization: 'Bearer synthetic-admin-token-000000000000000000000000', 'content-type': 'application/json' },
  body: JSON.stringify(body),
});
let response = await handler(post(target, 'https://evil.invalid'));
assert.equal(response.status, 403);
assert.equal(calls.length, 0);

adminAllowed = false;
response = await handler(post(target));
assert.equal(response.status, 403);
assert.equal(calls.some(c => c.url.hostname === 'production.wompi.co'), false);
adminAllowed = true;

response = await handler(post({ ...target, amount_in_cents: 200001 }));
assert.equal(response.status, 400);
assert.equal(calls.some(c => c.url.hostname === 'production.wompi.co'), false);

wompiData = { ...wompiData, status: 'PENDING' };
response = await handler(post(target));
assert.equal(response.status, 409);
assert.equal(calls.some(c => c.url.pathname.endsWith('/recover_storefront_wompi_orphan_approved_payment_once_v2')), false);
wompiData.status = 'APPROVED';

const validWompiData = wompiData;
wompiData = { ...wompiData, shipping_address: undefined };
const rpcCallsBeforeMissingShipping = calls.filter(c => c.url.pathname.endsWith('/recover_storefront_wompi_orphan_approved_payment_once_v2')).length;
response = await handler(post(target));
assert.equal(response.status, 409);
const missingShipping = await response.json();
assert.equal(missingShipping.code, 'WOMPI_RECOVERY_CUSTOMER_SHIPPING_DATA_UNAVAILABLE');
assert.equal(calls.filter(c => c.url.pathname.endsWith('/recover_storefront_wompi_orphan_approved_payment_once_v2')).length, rpcCallsBeforeMissingShipping,
  'missing shipping details must not reach the database recovery RPC');
wompiData = validWompiData;

response = await handler(post(target));
assert.equal(response.status, 200);
const result = await response.json();
assert.equal(result.success, true);
assert.equal(result.inventoryProcessed, false);
assert.equal(result.reservationConverted, true);
assert.equal(result.telegramTriggerVerified, true);
assert.equal(result.telegramSent, true);
const recoveryCall = calls.find(c => c.url.pathname.endsWith('/recover_storefront_wompi_orphan_approved_payment_once_v2'));
assert.ok(recoveryCall);
assert.deepEqual(recoveryCall.body, {
  p_order_reference: target.order_reference,
  p_wompi_reference: target.wompi_reference,
  p_transaction_id: target.transaction_id,
  p_checkout_request_id: target.checkout_request_id,
  p_amount_in_cents: 200000,
  p_admin_user_id: adminId,
  p_customer_name: 'Cliente de prueba',
  p_customer_phone: '+573009876543',
  p_customer_city: 'Cali',
  p_customer_address: 'Calle 1 # 2-3',
  p_customer_neighborhood: 'Centro',
});
assert.ok(calls.some(c => c.url.hostname === 'production.wompi.co' && c.method === 'GET'));
assert.ok(calls.some(c => c.url.pathname === '/rest/v1/storefront_wompi_payment_attempts' && c.method === 'GET'), 'must bind Wompi phone candidates to the stored checkout hash');
assert.ok(!calls.some(c => c.url.hostname === 'production.wompi.co' && c.method !== 'GET'));
console.log('PASS Wompi approved orphan recovery: admin/origin enforced; exact target and provider status verified; Wompi customer/shipping fields bound into service-role recovery; reservation/inventory not decremented again; Telegram outbox checked; no second charge.');
