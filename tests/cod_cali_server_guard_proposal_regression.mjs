import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const proposalUrl = new URL('../docs/deployment/proposals/20261228_cod_cali_server_guard_proposal.sql', import.meta.url);
const migrationUrl = new URL('../supabase/migrations/20261229181537_cod_cali_idempotent_city_guard_20261229.sql', import.meta.url);
const fixtureUrl = new URL('./fixtures/wompi_sandbox_pr136_scratch_schema.sql', import.meta.url);
assert.ok(existsSync(proposalUrl), 'La propuesta debe existir.');
const sql = readFileSync(proposalUrl, 'utf8');
const migration = readFileSync(migrationUrl, 'utf8');
const fixture = readFileSync(fixtureUrl, 'utf8');

function getFunctionBody(source, name) {
  const marker = `CREATE OR REPLACE FUNCTION public.${name}`;
  const start = source.indexOf(marker);
  assert.ok(start >= 0, `Falta la definición de ${name}.`);
  const open = source.indexOf('$function$', start) + '$function$'.length;
  const close = source.indexOf('$function$', open);
  assert.ok(open >= '$function$'.length && close > open, `Cuerpo incompleto de ${name}.`);
  return source.slice(open, close);
}

const functionName = 'create_contra_delivery_order_unpriced_20261015';
const body = getFunctionBody(sql, functionName);
const migrationBody = getFunctionBody(migration, functionName);
const fixtureBody = getFunctionBody(fixture, functionName);
assert.equal(migrationBody, body, 'La migración formal debe aplicar exactamente la función validada en la propuesta.');
assert.match(migration, /^-- Reubica el guard COD[\s\S]*BEGIN;[\s\S]*COMMIT;\s*$/, 'La migración formal debe conservar una transacción completa.');
const guardPattern = /  -- Contraentrega y envío gratis aplican únicamente a destinos en Cali\.\r?\n  IF NOT public\.storefront_cod_city_allowed\(v_city\) THEN\r?\n    RETURN jsonb_build_object\('success', false,\r?\n      'message', 'El pago contraentrega no está habilitado para esta ciudad\.'\);\r?\n  END IF;\r?\n/;
const guardMatches = body.match(new RegExp(guardPattern.source, 'g')) || [];
assert.equal(guardMatches.length, 1, 'Debe existir exactamente un guard dinámico COD.');
assert.equal((fixtureBody.match(new RegExp(guardPattern.source, 'g')) || []).length, 1,
  'El snapshot de Producción debe tener el mismo guard original.');

function withoutGuard(value) {
  return value.replace(guardPattern, '');
}
const proposalBase = withoutGuard(body).replace(/\r\n/g, '\n');
const productionBase = withoutGuard(fixtureBody).replace(/\r\n/g, '\n');
assert.equal(proposalBase, productionBase,
  'La propuesta solo puede reubicar el guard existente; no debe cambiar el resto del cuerpo de Producción.');
assert.equal(createHash('md5').update(proposalBase).digest('hex'), '4fd0d28ccd852bdcffe8c776fbb70556',
  'El cuerpo base de Producción, normalizado a LF y sin el guard, debe conservar su hash esperado.');

const duplicate = body.indexOf('IF v_existing_found THEN');
const guard = body.indexOf('IF NOT public.storefront_cod_city_allowed(v_city) THEN');
const reserve = body.indexOf('public.reserve_inventory');
const insert = body.indexOf('INSERT INTO public.web_orders');
assert.ok(duplicate >= 0 && duplicate < guard,
  'El replay exacto del pedido existente debe evaluarse antes de la política de ciudad.');
assert.ok(guard > duplicate && reserve > guard && insert > guard,
  'El guard COD debe bloquear pedidos nuevos antes de reservar inventario y antes del INSERT.');
assert.doesNotMatch(sql, /CREATE OR REPLACE FUNCTION public\.create_contra_delivery_order_with_quote/,
  'No debe duplicarse un guard temprano en el wrapper, que impediría el replay idempotente.');
assert.ok(sql.includes('SECURITY DEFINER') && sql.includes("SET search_path TO 'public', 'pg_temp'"), 'La función conserva SECURITY DEFINER y search_path.');
assert.match(sql, /public\.storefront_cod_city_allowed\(v_city\)/,
  'El servidor debe consultar la configuración COD dinámica del panel.');
assert.doesNotMatch(sql, /normalize_storefront_delivery_city\([^)]*\) NOT IN|v_city\s+NOT IN\s*\(/,
  'No debe existir una lista fija de ciudades que contradiga la configuración del administrador.');
assert.doesNotMatch(sql, /REVOKE ALL ON FUNCTION|GRANT EXECUTE ON FUNCTION|DROP FUNCTION/,
  'La propuesta no debe alterar permisos ni eliminar funciones; CREATE OR REPLACE conserva los grants existentes.');

const rel = decodeURIComponent(proposalUrl.pathname);
assert.ok(!rel.includes('/supabase/migrations/') && !rel.includes('/supabase-sandbox/'),
  'La propuesta sigue fuera de directorios de migraciones automáticas.');
for (const manifest of readdirSync(new URL('../tests/fixtures/', import.meta.url)).filter(n => n.startsWith('sandbox_') && n.endsWith('.manifest'))) {
  const text = readFileSync(new URL(`../tests/fixtures/${manifest}`, import.meta.url), 'utf8');
  assert.ok(!text.includes('20261228_cod_cali_server_guard_proposal'),
    `${manifest} no debe incluir la propuesta COD.`);
}

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
assert.ok(html.includes('get_public_storefront_cod_settings'));
assert.ok(html.includes('codPaymentEnabled=false;codAllowedCities=[];codPaymentSettingsLoaded=false;'));
assert.ok(html.includes('const visible=codPaymentSettingsLoaded&&codPaymentEnabled===true&&allowed.length>0;'));

console.log('PASS cod_cali_server_guard_proposal_regression: exact body preserved, dynamic guard runs after idempotent replay and before new inventory reservation.');
