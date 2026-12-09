import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const rootStorefront = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const sandboxStorefront = readFileSync(new URL('../sandbox/index.html', import.meta.url), 'utf8');

for (const [label, source] of [
  ['storefront raíz', rootStorefront],
  ['storefront Sandbox', sandboxStorefront],
]) {
  assert.match(source, /const SIREVYA_BROWSER_STORAGE_NAMESPACE = \(\(\) => \{/,
    `${label}: debe definir el namespace del entorno.`);
  assert.ok(source.includes("return marker === 'sandbox'") && source.includes("/^\\/sandbox(?:\\/|$)/i.test(pathname)"),
    `${label}: debe detectar la marca Sandbox o la ruta /sandbox/.`);
  assert.match(source, /SIREVYA_MARKETING_SESSION_KEY=`\$\{SIREVYA_BROWSER_STORAGE_NAMESPACE\}sirevya_marketing_session_key`/,
    `${label}: las métricas promocionales deben usar claves aisladas.`);
  assert.match(source, /SIREVYA_PROMO_SESSION_KEY=`\$\{SIREVYA_BROWSER_STORAGE_NAMESPACE\}sirevya_seasonal_promo_shown_v2`/,
    `${label}: el estado de la promoción debe usar claves aisladas.`);
}

assert.match(sandboxStorefront, /<meta name="sirevya-environment" content="sandbox">/);
assert.match(sandboxStorefront, /COD_ORDER_DRAFT_KEY=`\$\{SIREVYA_BROWSER_STORAGE_NAMESPACE\}jm_cod_order_draft_v1`/);
assert.match(sandboxStorefront, /FLOATING_PROMO_DISMISSAL_KEY=`\$\{SIREVYA_BROWSER_STORAGE_NAMESPACE\}sirevya_floating_promo_dismissed_v1`/);

console.log('sandbox_browser_storage_namespace_regression: PASS');
