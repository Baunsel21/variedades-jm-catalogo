import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const adminHtml = fs.readFileSync(path.join(root, 'admin.html'), 'utf8');
const storefrontHtml = fs.readFileSync(path.join(root, 'sandbox', 'index.html'), 'utf8');

function extractFunction(source, name) {
  const marker = `function ${name}(`;
  let start = source.indexOf(marker);
  assert.notEqual(start, -1, `Falta la función ${name}`);
  if (source.slice(start - 6, start) === 'async ') start -= 6;
  const open = source.indexOf('{', start);
  assert.notEqual(open, -1, `Falta el cuerpo de ${name}`);
  let depth = 0;
  let quote = null;
  let escaped = false;
  for (let index = open; index < source.length; index += 1) {
    const character = source[index];
    if (quote) {
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === quote) quote = null;
      continue;
    }
    if (character === "'" || character === '"' || character === '`') {
      quote = character;
      continue;
    }
    if (character === '{') depth += 1;
    else if (character === '}' && --depth === 0) return source.slice(start, index + 1);
  }
  assert.fail(`La función ${name} no tiene cierre`);
}

function cop(value) {
  return '$' + String(Math.round(Number(value))).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

// El build privado de admin Sandbox parte de admin.html, pero estas pruebas sólo
// evalúan funciones y respuestas RPC sintéticas; no ejecutan el build ni escriben dist/.
assert.match(adminHtml, /<label class="codAllCitiesOption"><input type="checkbox" value="\*" disabled> Todas las ciudades<\/label>/);
assert.match(adminHtml, /function codCitiesCurrentValue\(\)\{[\s\S]*?return \[\.\.\.document\.querySelectorAll\('#codCitiesOptions input\[type="checkbox"\]:checked'\)\]\.?map\(x=>x\.value\)/);

const adminCityValues = ['Cali', 'Bogotá', 'Medellín', 'Barranquilla', 'Cartagena', 'Bucaramanga', 'Pereira', 'Armenia', 'Manizales', 'Cúcuta', 'Pasto', '__other__', '*'];
function makeCodAdminContext(initialCities) {
  const boxes = adminCityValues.map(value => ({ value, checked: false, disabled: true }));
  const box = value => boxes.find(item => item.value === value);
  const wrap = {
    querySelector(selector) { return selector === 'input[value="*"]' ? box('*') : null; },
    querySelectorAll(selector) { return selector === 'input[type="checkbox"]' ? boxes : []; },
  };
  const toggle = { checked: true, disabled: true };
  const save = { disabled: true, textContent: '💾 Guardar ciudades' };
  const status = { textContent: '', className: '' };
  const nodes = new Map([
    ['codPaymentsToggle', toggle],
    ['codCitiesOptions', wrap],
    ['saveCODCitiesBtn', save],
    ['codCitiesSettingsStatus', status],
  ]);
  const calls = [];
  let settings = { enabled: true, allowed_cities: [...initialCities] };
  const context = vm.createContext({
    adminSessionUserId: 'synthetic-admin',
    adminAuthEpoch: 9,
    adminAuthOperationStillCurrent(userId, epoch) { return userId === 'synthetic-admin' && epoch === 9; },
    codCitiesSettingsLoaded: false,
    codCitiesSettingsOriginal: { enabled: false, allowed_cities: [] },
    sb: { async rpc(name, args) {
      calls.push({ name, args });
      if (name === 'admin_get_storefront_cod_settings') return { data: [{ ...settings, allowed_cities: [...settings.allowed_cities] }], error: null };
      if (name === 'admin_save_storefront_cod_settings') {
        settings = { enabled: args.p_enabled, allowed_cities: [...args.p_allowed_cities] };
        return { data: [{ ...settings, allowed_cities: [...settings.allowed_cities] }], error: null };
      }
      assert.fail(`RPC sintética no prevista: ${name}`);
    } },
    document: {
      querySelectorAll(selector) {
        if (selector === '#codCitiesOptions input[type="checkbox"]') return boxes;
        if (selector === '#codCitiesOptions input[type="checkbox"]:checked') return boxes.filter(item => item.checked);
        return [];
      },
    },
    $(id) { return nodes.get(id) ?? null; },
    setCODCitiesStatus(message, kind = '') { status.textContent = message; status.className = kind; },
    toast() {},
    alert(message) { assert.fail(`No se esperaba alert en caso válido: ${message}`); },
  });
  vm.runInContext([
    extractFunction(adminHtml, 'codCitiesCurrentValue'),
    extractFunction(adminHtml, 'updateCODCitiesControls'),
    extractFunction(adminHtml, 'loadCODCitiesSettingsAdmin'),
    extractFunction(adminHtml, 'saveCODCitiesSettings'),
  ].join('\n'), context, { filename: 'admin.html#synthetic-cod-settings' });
  return { context, boxes, box, calls, toggle, save, status };
}

// Cargar ['*'] se representa con la casilla visible “Todas las ciudades”.
// Al elegirla desde una selección anterior, el admin envía exactamente ['*'] aunque
// alguna casilla anterior permanezca marcada mientras está deshabilitada.
const wildcardAdmin = makeCodAdminContext(['Cali']);
assert.equal(await wildcardAdmin.context.loadCODCitiesSettingsAdmin(), true);
assert.equal(wildcardAdmin.box('Cali').checked, true);
wildcardAdmin.box('*').checked = true;
wildcardAdmin.context.updateCODCitiesControls();
assert.deepEqual(Array.from(wildcardAdmin.context.codCitiesCurrentValue()), ['Cali', '*']);
await wildcardAdmin.context.saveCODCitiesSettings();
const wildcardSave = wildcardAdmin.calls.find(call => call.name === 'admin_save_storefront_cod_settings');
assert.deepEqual(Array.from(wildcardSave.args.p_allowed_cities), ['*'], 'Wildcard guarda la representación canónica, sin combinar ciudades individuales.');
assert.equal(wildcardAdmin.box('*').checked, true);
assert.equal(wildcardAdmin.box('Cali').checked, false);

const loadedWildcardAdmin = makeCodAdminContext(['*']);
assert.equal(await loadedWildcardAdmin.context.loadCODCitiesSettingsAdmin(), true);
assert.deepEqual(Array.from(loadedWildcardAdmin.context.codCitiesCurrentValue()), ['*']);
assert.equal(loadedWildcardAdmin.box('*').checked, true);
assert.ok(loadedWildcardAdmin.boxes.filter(item => item.value !== '*').every(item => !item.checked && item.disabled));

// Elegir Cali como ciudad individual persiste exactamente ['Cali'].
const caliAdmin = makeCodAdminContext(['Bogotá']);
assert.equal(await caliAdmin.context.loadCODCitiesSettingsAdmin(), true);
for (const item of caliAdmin.boxes) item.checked = false;
caliAdmin.box('Cali').checked = true;
caliAdmin.context.updateCODCitiesControls();
assert.deepEqual(Array.from(caliAdmin.context.codCitiesCurrentValue()), ['Cali']);
await caliAdmin.context.saveCODCitiesSettings();
const caliSave = caliAdmin.calls.find(call => call.name === 'admin_save_storefront_cod_settings');
assert.deepEqual(Array.from(caliSave.args.p_allowed_cities), ['Cali']);

// La función que usa el checkout Sandbox para habilitar el método COD debe coincidir
// con la tabla local SQL de tests/cod_city_normalization_scratch_regression.sql.
const knownCities = storefrontHtml.match(/^const COD_KNOWN_CITY_KEYS=.*;$/m)?.[0];
assert.ok(knownCities, 'El checkout Sandbox declara su lista de ciudades conocidas COD.');
assert.match(storefrontHtml, /const codAllowed=isLocalCODCity\(city\)/, 'La disponibilidad visible en checkout usa isLocalCODCity.');
const checkout = vm.createContext({ codPaymentEnabled: true, codAllowedCities: ['Cali'] });
vm.runInContext([
  extractFunction(storefrontHtml, 'normalizeDeliveryCity'),
  extractFunction(storefrontHtml, 'canonicalLocalDeliveryCity'),
  extractFunction(storefrontHtml, 'normalizeCODCityKey'),
  knownCities,
  extractFunction(storefrontHtml, 'isLocalCODCity'),
].join('\n'), checkout, { filename: 'sandbox/index.html#cod-city-policy' });
for (const alias of ['Cali', 'Santiago de Cali', 'Cali Valle del Cauca']) {
  assert.equal(checkout.isLocalCODCity(alias), true, `${alias}: Cali individual habilitada`);
}
assert.equal(checkout.isLocalCODCity('Bogotá'), false, 'Ciudad conocida no permitida permanece bloqueada.');
assert.equal(checkout.isLocalCODCity('Palmira'), false, 'Ciudad manual no permitida permanece bloqueada sin __other__.');
checkout.codAllowedCities = ['*'];
assert.equal(checkout.isLocalCODCity('Cali'), true, 'Wildcard habilita Cali.');
assert.equal(checkout.isLocalCODCity('Bogotá'), true, 'Wildcard habilita otra ciudad conocida.');
assert.equal(checkout.isLocalCODCity('Villa de Leyva'), true, 'Wildcard habilita ciudad escrita manualmente.');
assert.equal(checkout.isLocalCODCity('  '), false, 'Wildcard no acepta una ciudad vacía.');
checkout.codAllowedCities = ['__other__'];
assert.equal(checkout.isLocalCODCity('Villa de Leyva'), true, '__other__ habilita una ciudad desconocida escrita manualmente.');
assert.equal(checkout.isLocalCODCity('Bogotá'), false, '__other__ no abre las ciudades conocidas no seleccionadas.');
assert.equal(checkout.isLocalCODCity('Cali'), false, '__other__ no habilita la ciudad conocida Cali.');
checkout.codPaymentEnabled = false;
assert.equal(checkout.isLocalCODCity('Villa de Leyva'), false, 'COD desactivado falla cerrado.');

// El panel admin refleja valores devueltos por una RPC mockeada. No prueba persistencia
// en Supabase real ni inspecciona una configuración remota.
assert.match(adminHtml, /value="15000" required disabled/);
assert.match(adminHtml, /value="130000" required disabled/);
assert.match(adminHtml, /Cali conserva el envío gratis si no tiene una regla específica de ciudad activa/);
const shippingNodes = new Map([
  ['shippingNationalCost', { value: '0', required: false, disabled: true }],
  ['shippingFreeThresholdEnabled', { checked: false, disabled: true }],
  ['shippingFreeThreshold', { value: '', required: false, disabled: true }],
  ['saveStorefrontShippingSettingsBtn', { disabled: true }],
  ['refreshStorefrontShippingSettingsBtn', { disabled: false }],
  ['shippingSettingsStatus', { textContent: '', className: '' }],
]);
const shippingAdmin = vm.createContext({
  adminSessionUserId: 'synthetic-admin',
  adminAuthEpoch: 10,
  adminAuthOperationStillCurrent(userId, epoch) { return userId === 'synthetic-admin' && epoch === 10; },
  storefrontShippingAdminLoaded: false,
  storefrontShippingAdminSaving: false,
  storefrontShippingAdminOriginal: null,
  sb: { async rpc(name) {
    assert.equal(name, 'get_public_storefront_shipping_settings');
    return { data: [{ success: true, national_shipping_cost: 15000, free_shipping_threshold: 130000, free_shipping_in_cali: true }], error: null };
  } },
  $(id) { return shippingNodes.get(id) ?? null; },
  money: cop,
  setStorefrontShippingAdminStatus(message, kind = '') {
    shippingNodes.get('shippingSettingsStatus').textContent = message;
    shippingNodes.get('shippingSettingsStatus').className = kind;
  },
  console: { error() {} },
});
vm.runInContext([
  extractFunction(adminHtml, 'readStorefrontShippingAdminForm'),
  extractFunction(adminHtml, 'updateStorefrontShippingAdminForm'),
  extractFunction(adminHtml, 'loadStorefrontShippingSettingsAdmin'),
].join('\n'), shippingAdmin, { filename: 'admin.html#synthetic-shipping-settings' });
assert.equal(await shippingAdmin.loadStorefrontShippingSettingsAdmin(), true);
assert.equal(shippingNodes.get('shippingNationalCost').value, '15000');
assert.equal(shippingNodes.get('shippingFreeThreshold').value, '130000');
assert.equal(shippingNodes.get('shippingFreeThresholdEnabled').checked, true);
assert.match(shippingNodes.get('shippingSettingsStatus').textContent, /Tarifa nacional \$15\.000/);
assert.match(shippingNodes.get('shippingSettingsStatus').textContent, /envío gratis desde \$130\.000/);
assert.match(shippingNodes.get('shippingSettingsStatus').textContent, /Cali usa su regla de ciudad activa si existe; sin ella conserva el envío gratis/);

// Política y resumen del carrito Sandbox: los importes generales aparecen juntos cuando
// hay umbral, y Cali conserva su excepción gratuita si no existe una regla específica.
const ticker = { textContent: '' };
const tickerCopy = { textContent: '' };
const caliBenefit = { textContent: '' };
const otherBenefit = { textContent: '' };
const cartFoot = { textContent: '' };
const makeRule = () => {
  const heading = { textContent: '' };
  const copy = { textContent: '' };
  return { heading, copy, querySelector(selector) { return selector === 'b' ? heading : copy; } };
};
const caliRule = makeRule();
const otherRule = makeRule();
const track = {
  hidden: true,
  style: { display: 'none' },
  attributes: {},
  setAttribute(key, value) { this.attributes[key] = String(value); },
  removeAttribute(key) { delete this.attributes[key]; },
};
const elements = new Map([
  ['cartShippingMessage', { textContent: '', innerHTML: '' }],
  ['cartShippingFill', { style: {}, parentElement: track }],
  ['cartShippingTruck', { style: {} }],
  ['cartShippingPercent', { textContent: '' }],
  ['checkoutPaymentNote', { textContent: '' }],
]);
const localNote = { hidden: true, textContent: '' };
const selectors = new Map([
  ['.jmTickerTrack [data-shipping-policy]', ticker],
  ['.benefits .benefit:nth-child(1) small', caliBenefit],
  ['.benefits .benefit:nth-child(2) small', otherBenefit],
  ['.cartShippingFoot span:first-child', cartFoot],
  ['.cartShippingTrack', track],
  ['.cartShippingLocalNote', localNote],
]);
const shippingCopy = vm.createContext({
  DEFAULT_STOREFRONT_SHIPPING_SETTINGS: { national_shipping_cost: 15000, free_shipping_threshold: 130000, free_shipping_in_cali: true, destination_rules: [] },
  storefrontShippingSettings: { national_shipping_cost: 15000, free_shipping_threshold: 130000, free_shipping_in_cali: true, destination_rules: [] },
  storefrontShippingSettingsLoaded: true,
  storefrontShippingSettingsLoadError: false,
  money: cop,
  $: id => elements.get(id) ?? null,
  document: {
    querySelector(selector) { return selectors.get(selector) ?? null; },
    querySelectorAll(selector) { return selector === '.detailShippingBenefits .detailShippingRule' ? [caliRule, otherRule] : []; },
  },
});
vm.runInContext([
  extractFunction(storefrontHtml, 'normalizeDeliveryCity'),
  extractFunction(storefrontHtml, 'canonicalLocalDeliveryCity'),
  extractFunction(storefrontHtml, 'storefrontShippingDestinationKey'),
  extractFunction(storefrontHtml, 'resolveStorefrontShippingRule'),
  extractFunction(storefrontHtml, 'calculateStorefrontShipping'),
  extractFunction(storefrontHtml, 'storefrontShippingPolicyText'),
  extractFunction(storefrontHtml, 'updateStorefrontShippingCopy'),
  extractFunction(storefrontHtml, 'updateCartShippingProgress'),
].join('\n'), shippingCopy, { filename: 'sandbox/index.html#shipping-copy' });
shippingCopy.updateStorefrontShippingCopy();
shippingCopy.updateCartShippingProgress(100000);
assert.match(shippingCopy.storefrontShippingPolicyText(), /Envío gratis en Cali/);
assert.match(shippingCopy.storefrontShippingPolicyText(), /tarifa nacional es \$15\.000/);
assert.match(shippingCopy.storefrontShippingPolicyText(), /gratis desde \$130\.000/);
assert.match(ticker.textContent, /Tarifa nacional \$15\.000/);
assert.match(ticker.textContent, /gratis desde \$130\.000/);
assert.match(otherBenefit.textContent, /\$15\.000/);
assert.match(otherBenefit.textContent, /\$130\.000/);
assert.match(cartFoot.textContent, /\$15\.000/);
assert.match(cartFoot.textContent, /\$130\.000/);
assert.match(elements.get('cartShippingMessage').innerHTML, /tarifa nacional <strong>\$15\.000<\/strong>/);
assert.match(elements.get('cartShippingMessage').innerHTML, /envío gratis desde \$130\.000/);
assert.match(elements.get('checkoutPaymentNote').textContent, /\$15\.000/);
assert.match(elements.get('checkoutPaymentNote').textContent, /\$130\.000/);
assert.equal(caliBenefit.textContent, 'Envío gratis');
assert.equal(caliRule.heading.textContent, 'Envío gratis en Cali');
assert.equal(shippingCopy.resolveStorefrontShippingRule('Cali').kind, 'cali');
assert.equal(shippingCopy.calculateStorefrontShipping('Cali', 0), 0);
assert.equal(shippingCopy.calculateStorefrontShipping('Bogotá', 100000), 15000);
assert.equal(shippingCopy.calculateStorefrontShipping('Bogotá', 130000), 0);
shippingCopy.storefrontShippingSettings = {
  national_shipping_cost: 15000,
  free_shipping_threshold: 130000,
  free_shipping_in_cali: false,
  destination_rules: [{ id: 'synthetic-cali-rule', scope: 'city', name: 'Cali', priority: 1, shipping_cost: 12000, free_shipping_threshold: null, enabled: true, destinations: ['Cali'] }],
};
assert.equal(shippingCopy.resolveStorefrontShippingRule('Santiago de Cali').kind, 'city');
assert.equal(shippingCopy.calculateStorefrontShipping('Cali', 200000), 12000, 'Una regla explícita de Cali prevalece sobre el fallback gratuito.');

console.log("PASS issue179_sandbox_cod_shipping_regression: UI admin COD exacta ['*']/['Cali'], matriz de decisión checkout, resumen admin/tienda 15.000/130.000 y excepción Cali; RPC sólo mockeadas, sin auth/Supabase real ni pedidos.");
