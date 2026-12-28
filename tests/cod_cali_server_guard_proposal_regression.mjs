import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const url = new URL('../docs/deployment/proposals/20261228_cod_cali_server_guard_proposal.sql', import.meta.url);
assert.ok(existsSync(url), 'La propuesta debe existir.');
const sql = readFileSync(url, 'utf8');

// Nunca dentro de directorios que el CLI aplicaría automáticamente.
const rel = decodeURIComponent(url.pathname);
assert.ok(!rel.includes('/supabase/migrations/') && !rel.includes('/supabase-sandbox/'), 'La propuesta no puede estar en directorios de migraciones.');
for (const manifest of readdirSync(new URL('../tests/fixtures/', import.meta.url)).filter(n => n.startsWith('sandbox_') && n.endsWith('.manifest'))) {
  const text = readFileSync(new URL(`../tests/fixtures/${manifest}`, import.meta.url), 'utf8');
  assert.ok(!text.includes('20261228_cod_cali_server_guard_proposal'), `${manifest} no debe incluir la propuesta.`);
}

assert.match(sql, /^-- PROPUESTA, NO APLICADA\./, 'Debe declararse como propuesta no aplicada.');
assert.match(sql, /md5\(prosrc\) = 09f385a8ccdd210353cbd142a5710505/);
assert.equal((sql.match(/CREATE OR REPLACE FUNCTION/g) || []).length, 1, 'Solo se reemplaza una función existente; no se elimina ninguna.');
assert.doesNotMatch(sql, /DROP FUNCTION/, 'No debe eliminar funciones.');
assert.equal((sql.match(/REVOKE ALL ON FUNCTION/g) || []).length, 1);
assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.create_contra_delivery_order_with_quote\([^)]*\) TO anon,authenticated;/,
  'Los permisos deben quedar como en Producción (anon y authenticated pueden ejecutar).');

// El cuerpo base (sin el guard) debe seguir siendo idéntico al de Producción.
const guard = `  -- Usa la misma política dinámica que el panel y el frontend:\n  -- enabled, ciudades concretas, '*', '__other__' y alias normalizados.\n  IF NOT public.storefront_cod_city_allowed(coalesce(p_customer_city,'')) THEN\n    RETURN jsonb_build_object('success',false,'message','El pago contra entrega no está habilitado para la ciudad seleccionada. Comunícate con la tienda para consultar otras alternativas.');\n  END IF;\n\n`;
assert.ok(sql.includes(guard), 'El guard de ciudad debe estar presente.');
const i = sql.indexOf('CREATE OR REPLACE FUNCTION');
const open = sql.indexOf('$function$', i) + '$function$'.length;
const close = sql.indexOf('$function$', open);
const body = sql.slice(open, close);
const base = body.replace(guard, '');
assert.notEqual(base, body, 'El guard debe quitarse exactamente una vez (incluido su salto de línea final).');
assert.equal(createHash('md5').update(base).digest('hex'), '09f385a8ccdd210353cbd142a5710505', 'El cuerpo base debe coincidir byte a byte con Producción.');
const lock = base.indexOf('FOR SHARE;');
const quote = base.indexOf('get_storefront_cart_quote(');
assert.ok(body.indexOf(guard) > body.indexOf('FOR SHARE;') && body.indexOf(guard) < body.indexOf('get_storefront_cart_quote('),
  'El guard va tras fijar la configuración y antes de cotizar; no consume inventario ni crea pedidos.');
assert.equal(body.indexOf(guard), body.lastIndexOf(guard), 'Un único guard.');
assert.match(sql, /public\.storefront_cod_city_allowed\(coalesce\(p_customer_city,''\)\)/,
  'El servidor debe usar el helper que consulta la configuración COD administrable.');
assert.doesNotMatch(sql, /normalize_storefront_delivery_city\(coalesce\(p_customer_city,''\)\) NOT IN/,
  'No debe existir una lista fija de ciudades que contradiga la configuración del administrador.');

// El frontend ya restringe COD por ciudad y falla cerrado.
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
assert.ok(html.includes("get_public_storefront_cod_settings"));
assert.ok(html.includes("codPaymentEnabled=false;codAllowedCities=[];codPaymentSettingsLoaded=false;"));
assert.ok(html.includes("const visible=codPaymentSettingsLoaded&&codPaymentEnabled===true&&allowed.length>0;"));
const fixture = readFileSync(new URL('./fixtures/wompi_sandbox_pr136_scratch_schema.sql', import.meta.url), 'utf8');
assert.ok(fixture.includes('CREATE OR REPLACE FUNCTION public.storefront_cod_city_allowed(p_city text)'),
  'El scratch debe incluir el helper de autorización dinámica usado por Producción.');


console.log('PASS cod_cali_server_guard_proposal_regression');
