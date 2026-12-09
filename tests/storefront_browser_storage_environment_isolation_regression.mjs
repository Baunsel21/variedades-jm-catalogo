import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const production = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const sandbox = readFileSync(new URL('../sandbox/index.html', import.meta.url), 'utf8');
const names = [
  ['COD_ORDER_DRAFT_KEY', 'jm_cod_order_draft_v1'],
  ['SIREVYA_PROMO_SESSION_KEY', 'sirevya_seasonal_promo_shown_v2'],
  ['FLOATING_PROMO_DISMISSAL_KEY', 'sirevya_floating_promo_dismissed_v1'],
  ['SIREVYA_MARKETING_SESSION_KEY', 'sirevya_marketing_session_key'],
  ['SIREVYA_CATALOG_FAVORITES_KEY', 'sirevya_catalog_favorites_v1']
];
function extractNamespace(source) {
  const start = source.indexOf('const SIREVYA_BROWSER_STORAGE_NAMESPACE =');
  assert.notEqual(start, -1);
  const end = source.indexOf('})();', start);
  assert.notEqual(end, -1);
  return source.slice(start, end + 5);
}
function evaluate(source, pathname, marker) {
  const context = vm.createContext({
    window: { location: { pathname } },
    document: { querySelector: selector => selector === 'meta[name="sirevya-environment"]' ? { content: marker } : null }
  });
  vm.runInContext(extractNamespace(source) + ';globalThis.result=SIREVYA_BROWSER_STORAGE_NAMESPACE;', context);
  return context.result;
}
assert.equal(evaluate(production, '/', null), '');
assert.equal(evaluate(sandbox, '/sandbox/', 'sandbox'), 'sandbox:');
assert.equal(evaluate(sandbox, '/sandbox/index.html', 'sandbox'), 'sandbox:');
assert.equal(evaluate(sandbox, '/sandbox/', null), 'sandbox:', 'Sandbox path must fail into its own namespace even if marker is missing');
for (const [constant, legacy] of names) {
  const tick = String.fromCharCode(96);
  const declaration = 'const ' + constant + '=' + tick + '${SIREVYA_BROWSER_STORAGE_NAMESPACE}' + legacy + tick;
  if (constant === 'COD_ORDER_DRAFT_KEY') {
    assert.ok(production.includes("const COD_ORDER_DRAFT_KEY='jm_cod_order_draft_v1';"), 'Production keeps the exact COD legacy declaration for recovery compatibility');
  } else if (constant === 'FLOATING_PROMO_DISMISSAL_KEY') {
    assert.ok(production.includes("const FLOATING_PROMO_DISMISSAL_KEY='sirevya_floating_promo_dismissed_v1';"), 'Production keeps the exact floating-promotion dismissal key');
  } else if (constant === 'SIREVYA_CATALOG_FAVORITES_KEY') {
    assert.doesNotMatch(production, /SIREVYA_CATALOG_FAVORITES_KEY|sirevya_catalog_favorites_v1/, 'Production does not read or write the Sandbox favorite preference');
  } else {
    assert.ok(production.includes(declaration), 'Production keeps exact legacy key for ' + constant);
  }
  assert.ok(sandbox.includes(declaration), 'Sandbox namespaces ' + constant);
}
assert.doesNotMatch(production, /SIREVYA_CATALOG_FAVORITES_KEY|sirevya_catalog_favorites_v1|favoritesOnlyToggle|productFavoriteButton/,
  'Production storefront no longer reads or writes the legacy personal-favorites preference.');
assert.doesNotMatch(production, /localStorage\.clear\s*\(/,
  'Removing the feature does not clear unrelated customer browser data.');
assert.doesNotMatch(production, /localStorage\.removeItem\(\s*['"]sirevya_catalog_favorites_v1['"]\s*\)/,
  'Removing the feature does not delete existing personal-favorites data from browsers.');
assert.match(production, /const WOMPI_STORAGE_PREFIX='sirevya:wompi:production:v2:'/);
assert.match(sandbox, /const WOMPI_STORAGE_PREFIX='sirevya:wompi:sandbox:v2:'/);
assert.match(production, /const WOMPI_RESERVATION_TTL=10\*60\*1000/);
assert.match(sandbox, /const WOMPI_RESERVATION_TTL=10\*60\*1000/);
console.log('PASS storefront_browser_storage_environment_isolation_regression: COD, promotions, marketing and favorites are namespaced; Production favorites and Wompi keys remain isolated.');
