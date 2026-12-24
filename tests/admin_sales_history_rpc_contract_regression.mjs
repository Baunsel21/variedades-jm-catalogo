import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const admin = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../supabase/migrations/20261224143300_admin_list_sales_history_paged.sql', import.meta.url), 'utf8');
const scratch = readFileSync(new URL('./admin_sales_history_rpc_scratch_regression.sql', import.meta.url), 'utf8');
const validate = readFileSync(new URL('../scripts/validate.mjs', import.meta.url), 'utf8');

assert.match(migration, /CREATE OR REPLACE FUNCTION public\.admin_list_sales_history\(/);
assert.match(migration, /RETURNS jsonb[\s\S]*?LANGUAGE plpgsql[\s\S]*?STABLE[\s\S]*?SECURITY DEFINER/);
assert.match(migration, /SET search_path = pg_catalog, public, pg_temp/);
assert.match(migration, /v_user_id uuid := auth\.uid\(\)/);
assert.match(migration, /v_user_id IS NULL OR public\.is_store_admin\(\) IS DISTINCT FROM true/);
assert.match(migration, /p_limit integer DEFAULT 100[\s\S]*?p_offset integer DEFAULT 0/);
assert.match(migration, /least\(greatest\(coalesce\(p_limit, 100\), 1\), 100\)/);
assert.match(migration, /LIMIT v_limit OFFSET v_offset/);
assert.match(migration, /ORDER BY r\.sort_at DESC NULLS LAST, r\.source ASC, r\.source_id ASC/);
for (const parameter of ['p_search','p_date','p_from_date','p_to_date','p_source','p_status','p_payment','p_product','p_category','p_client','p_reference']) {
  assert.ok(migration.includes(parameter), `Server-side filter ${parameter} exists.`);
}
for (const source of ['public.sales AS s','public.web_orders AS w','public.orders AS o']) assert.ok(migration.includes(source), `Origin source ${source} is included.`);
assert.match(migration, /s\.user_id = v_user_id[\s\S]*?s\.archived_at IS NULL/);
assert.match(migration, /e\.source = 'cod'[\s\S]*?e\.restored_at IS NULL/);
assert.match(migration, /public\._admin_order_archive_wompi_safe\(/);
assert.match(migration, /REVOKE ALL ON FUNCTION public\.admin_list_sales_history\([\s\S]*?FROM PUBLIC, anon, service_role/);
assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.admin_list_sales_history\([\s\S]*?TO authenticated/);
assert.doesNotMatch(migration, /\b(?:CREATE|ALTER|DROP) TABLE\b|\b(?:INSERT INTO|UPDATE public\.|DELETE FROM)\b/i, 'The migration only adds the authorized read-only RPC and grants.');

const ensureStart = admin.indexOf('async function ensureSalesHistorySources(');
const ensureEnd = admin.indexOf('\nfunction refreshSalesHistory', ensureStart);
assert.ok(ensureStart >= 0 && ensureEnd > ensureStart);
const ensure = admin.slice(ensureStart, ensureEnd);
assert.match(ensure, /loadSalesHistoryPage\(salesHistoryPage\)/);
assert.doesNotMatch(ensure, /cargarPedidos\(|fetchAllAdminOrderRows\(/, 'Opening history no longer downloads full COD/Wompi history.');
assert.match(admin, /sb\.rpc\('admin_list_sales_history',rpcArgs\)/);
assert.match(admin, /p_limit:ADMIN_HISTORY_PAGE_SIZE,p_offset:offset/);
const renderStart = admin.indexOf('function renderVentas(');
const renderEnd = admin.indexOf('\nasync function agregarCliente', renderStart);
assert.ok(renderStart >= 0 && renderEnd > renderStart);
assert.doesNotMatch(admin.slice(renderStart, renderEnd), /\bsb\.(?:from|rpc)|\bfetch\s*\(/, 'Rendering a page makes no backend call.');
assert.match(admin, /function cargarTodo\([\s\S]*?fetchAllTableRows\("sales","created_at",false\)/);
assert.match(admin, /ventas=nextSales/);
assert.match(admin, /summarizeClientPosHistory\(ventas,clientId\)/);
assert.match(admin, /reciboVenta\(this\.dataset\.salesHistoryReceipt\)/);
assert.match(admin, /America\/Bogota/);
assert.match(admin, /normalizeSalesHistoryRpcPayload/);
assert.match(admin, /La página recibida no coincide con el conteo total del historial/);
assert.match(admin, /No se pudo consultar el historial\. No se interpreta como una lista vacía/);
assert.ok(scratch.includes('pijamá') && scratch.includes('cod:pendiente') && scratch.includes('pijamas'));
assert.ok(scratch.includes('v_second:=public.admin_list_sales_history(2,2)'));
assert.ok(validate.includes('tests/admin_sales_history_rpc_contract_regression.mjs'));

console.log('PASS admin sales history RPC contract (bounded server page, filters, source identity, access, errors, and full POS consumers retained).');
