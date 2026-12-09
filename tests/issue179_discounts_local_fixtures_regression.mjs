import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const storefront = readFileSync(new URL('../sandbox/index.html', import.meta.url), 'utf8');
const commercialCatalogSource = readFileSync(new URL('../storefront-commercial-catalog.js', import.meta.url), 'utf8');

function extractFunction(name) {
  const marker = `function ${name}(`;
  const start = storefront.indexOf(marker);
  assert.notEqual(start, -1, `Falta la función ${name}`);
  const parameterOpen = storefront.indexOf('(', start);
  let parameterDepth = 0;
  let parameterQuote = null;
  let parameterEscaped = false;
  let open = -1;
  for (let index = parameterOpen; index < storefront.length; index += 1) {
    const character = storefront[index];
    if (parameterQuote) {
      if (parameterEscaped) parameterEscaped = false;
      else if (character === '\\') parameterEscaped = true;
      else if (character === parameterQuote) parameterQuote = null;
      continue;
    }
    if (character === "'" || character === '"' || character === '`') parameterQuote = character;
    else if (character === '(') parameterDepth += 1;
    else if (character === ')' && --parameterDepth === 0) {
      open = index + 1;
      while (/\s/.test(storefront[open] || '')) open += 1;
      break;
    }
  }
  assert.equal(storefront[open], '{', `Falta el cuerpo de ${name}`);
  let depth = 0;
  let quote = null;
  let escaped = false;
  for (let index = open; index < storefront.length; index += 1) {
    const character = storefront[index];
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
    else if (character === '}' && --depth === 0) return storefront.slice(start, index + 1);
  }
  assert.fail(`La función ${name} no cierra su cuerpo`);
}

function extractPresetDeclaration() {
  const start = storefront.indexOf('const SIREVYA_PROMO_PRESETS=');
  const end = storefront.indexOf('\n};', start);
  assert.ok(start >= 0 && end > start, 'Existe la tabla de presets de popup del storefront');
  return storefront.slice(start, end + 3);
}

const productA = {
  id: 'ISSUE179_FIXTURE_PRODUCT_A',
  code: 'ISSUE179-FIXTURE-A',
  name: 'Producto sintético A',
  category: 'Aretes',
  sale_price: 50000,
  quantity: 3,
};
const productB = {
  id: 'ISSUE179_FIXTURE_PRODUCT_B',
  code: 'ISSUE179-FIXTURE-B',
  name: 'Producto sintético B',
  category: 'Pulseras',
  sale_price: 30000,
  quantity: 3,
};
const fixtures = [productA, productB];
const commercialCatalog = Object.freeze([
  Object.freeze({ id: 'commercial-real-1', code: 'SKU-REAL-001', name: 'Producto comercial', category: 'Accesorios', sale_price: 90000 }),
]);
const commercialSnapshot = JSON.stringify(commercialCatalog);
assert.equal(new Set(fixtures.map(product => product.id)).size, fixtures.length);
assert.equal(fixtures.some(fixture => commercialCatalog.some(product => product.id === fixture.id || product.code === fixture.code)), false,
  'los productos de fixture tienen identidad separada de los productos comerciales');
assert.doesNotMatch(storefront, /ISSUE179_FIXTURE|ISSUE179-FIXTURE|tests\/fixtures\//,
  'el storefront de Sandbox no importa IDs ni archivos de fixtures locales');
assert.doesNotMatch(commercialCatalogSource, /ISSUE179_FIXTURE|ISSUE179-FIXTURE|tests\/fixtures\//,
  'el adaptador del catálogo comercial no carga fixtures locales');

const priceContext = vm.createContext({ productos: fixtures, storefrontProductCombos: [] });
vm.runInContext([
  extractFunction('productPromotionPrice'),
  extractFunction('normalizeComboCategory'),
  extractFunction('comboCategoryMatches'),
  extractFunction('comboPriceForItem'),
  extractFunction('calculateStorefrontComboPricing'),
].join('\n'), priceContext);

const now = Date.now();
const scheduledProduct = {
  ...productA,
  promo_price: 40000,
  promo_starts_at: new Date(now - 60_000).toISOString(),
  promo_ends_at: new Date(now + 60_000).toISOString(),
};
assert.equal(priceContext.productPromotionPrice(scheduledProduct, now), 40000,
  'el precio promocional del producto se activa dentro de la ventana programada');
assert.equal(priceContext.productPromotionPrice({
  ...scheduledProduct,
  promo_starts_at: new Date(now + 60_000).toISOString(),
}, now), null, 'la oferta futura todavía no cambia el precio');
assert.equal(priceContext.productPromotionPrice({
  ...scheduledProduct,
  promo_ends_at: new Date(now - 1).toISOString(),
}, now), null, 'la oferta vencida ya no cambia el precio');

priceContext.storefrontProductCombos = [{
  id: 'ISSUE179-FIXTURE-PRODUCT-COMBO',
  rule_type: 'product_pair',
  product_a_id: productA.id,
  product_b_id: productB.id,
  discount_type: 'fixed_amount',
  discount_value: 7000,
}];
let pricing = priceContext.calculateStorefrontComboPricing([
  { id: productA.id, qty: 1 },
  { id: productB.id, qty: 1 },
]);
assert.equal(pricing.originalSubtotal, 80000);
assert.equal(pricing.discountTotal, 7000, 'el combo por IDs de producto descuenta el valor fijo de la pareja');
assert.equal(pricing.subtotal, 73000);

priceContext.storefrontProductCombos = [{
  id: 'ISSUE179-FIXTURE-CATEGORY-COMBO',
  rule_type: 'category_pair',
  category_a: '  ARETES ',
  category_b: 'pulseras',
  discount_type: 'percent',
  discount_value: 10,
}];
pricing = priceContext.calculateStorefrontComboPricing([
  { id: productA.id, qty: 1 },
  { id: productB.id, qty: 1 },
]);
assert.equal(pricing.discountTotal, 8000, 'el combo por categorías normaliza espacios/case y aplica porcentaje');
assert.equal(pricing.subtotal, 72000);
assert.deepEqual(JSON.parse(JSON.stringify(pricing.applied.map(row => row.id))), ['ISSUE179-FIXTURE-CATEGORY-COMBO']);

const presetDeclaration = extractPresetDeclaration();
const sessionValues = new Map();
const pendingTimers = [];
let popupImpressions = 0;
let mockSetting = {
  enabled: true,
  style: 'elegant',
  title: 'Popup global de prueba',
  message: 'Configuración local simulada',
  button_label: 'Ver catálogo',
  button_url: '#catalogo',
  visible_duration_ms: 0,
  display_frequency: 'once_per_session',
  updated_at: 'fixture-version-1',
};
const mockSb = {
  async rpc(name, args) {
    if (name === 'set_public_storefront_promotion') {
      mockSetting = structuredClone(args);
      return { data: structuredClone(mockSetting), error: null };
    }
    assert.equal(name, 'get_public_storefront_promotion');
    return { data: structuredClone(mockSetting), error: null };
  },
};
const promoOverlay = {
  hidden: true,
  classList: { toggle() {}, add() {}, remove() {} },
  setAttribute() {},
};
const promoCard = { querySelector: () => ({ focus() {} }) };
const popupContext = vm.createContext({
  SIREVYA_PROMO_SESSION_KEY: 'test:sirevya_seasonal_promo_shown_v2',
  sirevyaPromoTimer: null,
  sirevyaPromoAutoCloseTimer: null,
  sirevyaPromoPreviewMode: false,
  sirevyaPromoPreviousFocus: null,
  sirevyaPromoPreviousOverflow: '',
  location: { href: 'https://storefront.example.test/' },
  document: { visibilityState: 'visible', activeElement: {}, body: { style: { overflow: '' } } },
  catalogInitialLoadComplete: true,
  sessionStorage: {
    getItem(key) { return sessionValues.get(key) ?? null; },
    setItem(key, value) { sessionValues.set(key, String(value)); },
  },
  setTimeout(callback, delay) { const timer = { callback, delay }; pendingTimers.push(timer); return timer; },
  clearTimeout() {},
  requestAnimationFrame(callback) { callback(); },
  fillSeasonalPromoPopup() {},
  trackStorefrontMarketingEvent(type, campaign, event) {
    if (type === 'popup' && campaign === 'seasonal' && event === 'impression') popupImpressions += 1;
  },
  closeSeasonalPromo() {},
  $: id => {
    if (id === 'checkoutModal') return { classList: { contains: () => false } };
    if (id === 'seasonalPromoOverlay') return promoOverlay;
    if (id === 'seasonalPromoCard') return promoCard;
    return null;
  },
});
vm.runInContext([
  presetDeclaration,
  extractFunction('safeSeasonalPromoUrl'),
  extractFunction('normalizeSeasonalPromoRow'),
  extractFunction('isSeasonalPromoInDateRange'),
  extractFunction('seasonalPromoSessionKey'),
  extractFunction('openSeasonalPromo'),
  extractFunction('maybeShowSeasonalPromo'),
].join('\n'), popupContext);
const saveResponse = await mockSb.rpc('set_public_storefront_promotion', {
  ...mockSetting,
  title: 'Popup global de prueba',
});
assert.equal(saveResponse.data.title, 'Popup global de prueba', 'el mock conserva la configuración guardada');
const persistedResponse = await mockSb.rpc('get_public_storefront_promotion');
const popupConfig = popupContext.normalizeSeasonalPromoRow(persistedResponse.data);
assert.equal(popupConfig.enabled, true, 'el popup global normaliza configuración persistida de forma simulada');
assert.equal(popupConfig.display_frequency, 'once_per_session');
assert.equal(popupContext.isSeasonalPromoInDateRange(popupConfig), true);
popupContext.maybeShowSeasonalPromo(popupConfig);
assert.equal(pendingTimers.filter(timer => timer.delay === popupConfig.delay_ms).length, 1,
  'la primera visita programa el popup global');
const firstPopupTimer = pendingTimers.splice(pendingTimers.findIndex(timer => timer.delay === popupConfig.delay_ms), 1)[0];
firstPopupTimer.callback();
assert.equal(popupImpressions, 1);
assert.equal(sessionValues.get(popupContext.seasonalPromoSessionKey(popupConfig)), '1',
  'la función real de apertura marca sessionStorage al mostrar el popup');
popupContext.maybeShowSeasonalPromo(popupConfig);
assert.equal(pendingTimers.filter(timer => timer.delay === popupConfig.delay_ms).length, 0,
  'once_per_session no vuelve a programar el popup en la misma sesión');
assert.equal(popupImpressions, 1);

sessionValues.clear();
popupContext.maybeShowSeasonalPromo(popupConfig);
assert.equal(pendingTimers.filter(timer => timer.delay === popupConfig.delay_ms).length, 1,
  'una sesión nueva puede mostrar el popup otra vez');
const nextSessionPopupTimer = pendingTimers.splice(pendingTimers.findIndex(timer => timer.delay === popupConfig.delay_ms), 1)[0];
nextSessionPopupTimer.callback();
assert.equal(popupImpressions, 2);

assert.equal(JSON.stringify(commercialCatalog), commercialSnapshot,
  'el ciclo de fixtures locales no muta el catálogo comercial usado como control');
console.log('PASS issue179_discounts_local_fixtures_regression: promociones programadas, combos por producto/categoría y popup once_per_session con configuración mock; fixtures aislados del catálogo comercial.');
