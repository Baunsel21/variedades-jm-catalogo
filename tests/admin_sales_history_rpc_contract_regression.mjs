import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const admin = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../supabase/migrations/20261224143300_admin_list_sales_history_paged.sql', import.meta.url), 'utf8');
const scratch = readFileSync(new URL('./admin_sales_history_rpc_scratch_regression.sql', import.meta.url), 'utf8');
const fixture = readFileSync(new URL('./fixtures/admin_sales_history_rpc_scratch_setup.sql', import.meta.url), 'utf8');
const validate = readFileSync(new URL('../scripts/validate-contracts.mjs', import.meta.url), 'utf8');

for (const name of ['admin_list_sales_history_page', 'admin_count_sales_history', 'admin_get_sales_history_filter_options']) {
  const start = migration.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
  const endMarker = migration.indexOf('$function$;', start);
  assert.ok(start >= 0 && endMarker > start, `${name} is defined`);
  const definition = migration.slice(start, endMarker + '$function$;'.length);
  assert.match(definition, /SECURITY DEFINER/);
  assert.match(definition, /SET search_path = pg_catalog, public, pg_temp/);
  assert.match(migration.slice(endMarker), new RegExp(`REVOKE ALL ON FUNCTION public\\.${name}\\([\\s\\S]*?FROM PUBLIC, anon, service_role`), `${name} is not executable by public, anon or service_role`);
  assert.match(migration.slice(endMarker), new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${name}\\([\\s\\S]*?TO authenticated`), `${name} is granted to authenticated`);
}
assert.match(migration, /v_user_id uuid := auth\.uid\(\)/);
assert.match(migration, /v_user_id IS NULL OR public\.is_store_admin\(\) IS DISTINCT FROM true/);
assert.match(migration, /p_limit integer DEFAULT 100[\s\S]*?p_cursor jsonb DEFAULT NULL/);
assert.match(migration, /least\(greatest\(coalesce\(p_limit, 100\), 1\), 100\)/);
assert.match(migration, /LIMIT v_limit\s*\+\s*1/);
assert.match(migration, /ORDER BY r\.sort_at DESC NULLS LAST\s*,\s*r\.source ASC\s*,\s*r\.source_id ASC/);
assert.match(migration, /CREATE OR REPLACE FUNCTION public\._admin_sales_history_page_candidates\(/);
assert.match(migration, /FROM public\._admin_sales_history_page_candidates\(/);
assert.match(migration, /ORDER BY coalesce\(s\.created_at,s\.sale_date::timestamp AT TIME ZONE 'America\/Bogota'\) DESC NULLS LAST,s\.id ASC[\s\S]*?LIMIT greatest\(coalesce\(p_limit,100\),1\)/);
assert.match(migration, /ORDER BY w\.created_at DESC NULLS LAST,w\.id ASC[\s\S]*?LIMIT greatest\(coalesce\(p_limit,100\),1\)/);
assert.match(migration, /ORDER BY o\.created_at DESC NULLS LAST,o\.id ASC[\s\S]*?LIMIT greatest\(coalesce\(p_limit,100\),1\)/);
assert.match(migration, /r\.sort_at=v_cursor_sort_at AND \(r\.source,r\.source_id\)>\(v_cursor_source,v_cursor_id\)/);
assert.match(migration, /'has_more'/);
assert.match(migration, /'next_cursor'/);
assert.doesNotMatch(migration, /p_offset|LIMIT v_limit OFFSET/);
for (const parameter of ['p_search','p_date','p_from_date','p_to_date','p_source','p_status','p_payment','p_product','p_category','p_client','p_reference']) {
  assert.ok(migration.includes(parameter), `Server-side filter ${parameter} exists.`);
}
for (const source of ['public.sales AS s','public.web_orders AS w','public.orders AS o']) assert.ok(migration.includes(source), `Origin source ${source} is included.`);
assert.match(migration, /s\.user_id = p_user_id AND s\.archived_at IS NULL/);
assert.doesNotMatch(migration, /\bs\.(?:operation_key|variant_key)\b/i, 'POS SQL does not reference columns absent from Production.');
assert.doesNotMatch(migration, /\b[wo]\.archived_at\b/i, 'COD/Wompi archive state is derived from the archive relation, not nonexistent order columns.');
const salesFixture = fixture.slice(fixture.indexOf('CREATE TABLE public.sales('), fixture.indexOf('\n);', fixture.indexOf('CREATE TABLE public.sales(')));
assert.ok(salesFixture.includes('archive_batch_id') && salesFixture.includes('archived_by'));
assert.doesNotMatch(salesFixture, /\b(?:operation_key|variant_key)\b/i, 'Scratch sales schema matches Production metadata.');
const webOrdersFixture = fixture.slice(fixture.indexOf('CREATE TABLE public.web_orders('), fixture.indexOf('\n);', fixture.indexOf('CREATE TABLE public.web_orders(')));
const ordersFixture = fixture.slice(fixture.indexOf('CREATE TABLE public.orders('), fixture.indexOf('\n);', fixture.indexOf('CREATE TABLE public.orders(')));
assert.doesNotMatch(webOrdersFixture, /\barchived_at\b/);
assert.doesNotMatch(ordersFixture, /\barchived_at\b/);
assert.match(fixture, /p_total numeric/);
assert.match(migration, /e\.source = 'cod'[\s\S]*?e\.restored_at IS NULL/);
assert.match(migration, /public\._admin_order_archive_wompi_safe\(/);
assert.match(migration, /WITH source_records AS NOT MATERIALIZED/);
assert.match(migration, /jsonb_array_elements[\s\S]*?FROM scalar_filtered AS r/);
assert.match(migration, /CREATE INDEX IF NOT EXISTS sales_active_history_cursor_idx/);
assert.match(migration, /CREATE INDEX IF NOT EXISTS web_orders_cod_history_cursor_idx/);
assert.match(migration, /CREATE INDEX IF NOT EXISTS orders_wompi_history_cursor_idx/);
assert.match(migration, /DROP FUNCTION IF EXISTS public\.admin_list_sales_history\(/, 'Only the previous read RPC is removed after replacing it.');
assert.doesNotMatch(migration, /\b(?:CREATE|ALTER|DROP) TABLE\b|\b(?:INSERT INTO|UPDATE public\.|DELETE FROM)\b/i, 'The migration does not modify rows or create tables.');

const ensureStart = admin.indexOf('async function ensureSalesHistorySources(');
const ensureEnd = admin.indexOf('\nfunction refreshSalesHistory', ensureStart);
assert.ok(ensureStart >= 0 && ensureEnd > ensureStart);
const ensure = admin.slice(ensureStart, ensureEnd);
assert.match(ensure, /loadSalesHistoryPage\(signature===salesHistoryQuery\?salesHistoryPage:1,\{force\}\)/);
assert.doesNotMatch(ensure, /cargarPedidos\(|fetchAllAdminOrderRows\(/, 'Opening history no longer downloads full COD/Wompi history.');
for (const name of ['admin_list_sales_history_page','admin_count_sales_history']) {
  assert.ok(admin.includes(`callSalesHistoryRpc('${name}'`), `Client separately requests ${name}.`);
}
assert.doesNotMatch(admin, /callSalesHistoryRpc\('admin_get_sales_history_filter_options'|loadSalesHistoryFilterOptions|loadSalesHistoryOptionsBtn/,
  'The interface no longer exposes or invokes the slow JSONB facet RPC.');
assert.match(admin, /p_limit:ADMIN_HISTORY_PAGE_SIZE,p_cursor:cursor/);
const pageLoaderStart = admin.indexOf('async function loadSalesHistoryPage(');
const pageLoaderEnd = admin.indexOf('\nfunction changeSalesHistoryFilters', pageLoaderStart);
assert.ok(pageLoaderStart >= 0 && pageLoaderEnd > pageLoaderStart);
assert.doesNotMatch(admin.slice(pageLoaderStart, pageLoaderEnd), /admin_get_sales_history_filter_options/, 'Opening or changing pages does not start the expensive facet scan.');
assert.match(admin, /p_search:null[\s\S]*?p_product:null,p_category:null/,
  'The UI always selects the scalar-only database path and never submits product/category JSONB scans.');
assert.match(admin, /id="salesHistoryProduct" disabled/);
assert.match(admin, /id="salesHistoryCategory" disabled/);
assert.match(admin, /id="buscarVenta" type="search"[^>]*disabled/);
assert.match(admin, /id="salesHistoryStatus" type="search"/);
assert.match(admin, /id="salesHistoryPayment" type="search"/);
assert.match(admin, /La búsqueda general y los filtros por producto\/categoría se posponen/);
const historyBlockStart = admin.indexOf('function adminHistoryPageInfo(');
const historyBlockEnd = admin.indexOf('\nasync function agregarCliente', historyBlockStart);
assert.ok(historyBlockStart >= 0 && historyBlockEnd > historyBlockStart);
const historyBlock = admin.slice(historyBlockStart, historyBlockEnd);
assert.doesNotMatch(historyBlock, /sb\.rpc\('admin_list_sales_history',rpcArgs\)|p_offset\s*:/, 'Client no longer sends offset requests for the sales history.');
assert.match(admin, /salesHistoryPageCache/);
assert.match(admin, /salesHistoryCursorByPage/);
assert.match(admin, /salesHistoryPageHasMore/);
assert.match(admin, /No se interpreta como una lista vacía/);
const renderStart = admin.indexOf('function renderVentas(');
const renderEnd = admin.indexOf('\nasync function agregarCliente', renderStart);
assert.ok(renderStart >= 0 && renderEnd > renderStart);
assert.doesNotMatch(admin.slice(renderStart, renderEnd), /\bsb\.(?:from|rpc)|\bfetch\s*\(/, 'Rendering a page makes no backend call.');
assert.match(admin, /function cargarTodo\([\s\S]*?fetchAllTableRows\("sales","created_at",false\)/);
assert.match(admin, /ventas=nextSales/);
assert.match(admin, /summarizeClientPosHistory\(ventas,clientId\)/);
assert.match(admin, /reciboVenta\(this\.dataset\.salesHistoryReceipt\)/);
assert.match(admin, /America\/Bogota/);
assert.match(admin, /normalizeSalesHistoryPagePayload/);
assert.match(admin, /La página recibida no coincide con el conteo del historial/);
assert.match(admin, /No se pudo consultar el historial\. No se interpreta como una lista vacía/);
assert.ok(scratch.includes('pijamá') && scratch.includes('cod:pendiente') && scratch.includes('pijamas'));
assert.ok(scratch.includes('admin_list_sales_history_page') && scratch.includes('admin_count_sales_history') && scratch.includes('admin_get_sales_history_filter_options'));
assert.ok(validate.includes('tests/admin_sales_history_rpc_contract_regression.mjs'));

console.log('PASS admin sales history RPC contract (separate page/count, scalar filters, JSONB facets deferred, keyset cursor, source identity, grants and POS consumers retained).');
