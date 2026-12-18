import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const homepage = await readFile(new URL('../storefront-homepage.js', import.meta.url), 'utf8');

function extractFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `missing function ${name}`);
  const signatureEnd = source.indexOf(')', start);
  assert.notEqual(signatureEnd, -1, `missing parameter list for ${name}`);
  const open = source.indexOf('{', signatureEnd);
  assert.notEqual(open, -1, `missing body for ${name}`);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  assert.fail(`unclosed function ${name}`);
}

const render = extractFunction(html, 'render');
assert.match(render, /const salePrice=Number\(p\?\.sale_price\);\s*if\(!Number\.isFinite\(salePrice\)\|\|salePrice<=0\)return false;/,
  'The public catalog must exclude missing, invalid, zero and negative prices.');

const detail = extractFunction(html, 'openProductDetail');
assert.match(detail, /const salePrice=Number\(p\.sale_price\);\s*if\(!Number\.isFinite\(salePrice\)\|\|salePrice<=0\)/,
  'Direct product links must not open products without a valid positive price.');

// A cached zero-stock catalog row is refreshed before the product is blocked.
const blockedCheck = extractFunction(html, 'productIsBlockedForThisDevice');
assert.match(blockedCheck, /!productHasPublicStock\(p\) && !hasOwnActiveReservationForProduct\(p\.id\)/,
  'A product is blocked only when the public stock is zero and it is not the shopper’s own active reservation.');
const refreshAvailability = extractFunction(html, 'refreshProductAvailabilityOnDemand');
assert.match(refreshAvailability, /fetchAllRpcRows\('get_public_catalog'\)/,
  'A stale zero-stock value must be checked against the current public catalog before blocking.');
assert.match(refreshAvailability, /quantity:Math\.max\(0,Number\(fresh\.quantity\)\|\|0\)/,
  'The refreshed public quantity replaces the stale in-memory value.');
const blockedMessage = extractFunction(html, 'showInventoryBlockedMessage');
assert.doesNotMatch(blockedMessage, /reservado por otro cliente|10 minutos/i,
  'The storefront must not claim another customer holds inventory without checking that reservation.');
const productBack = extractFunction(html, 'handleProductDetailBack');
assert.match(productBack, /productDetailHistoryActive[\s\S]*?closeProductDetail\(null\)/,
  'The header back control uses product history instead of routing to the homepage.');

const addToCart = extractFunction(html, 'addToCart');
assert.match(addToCart, /const salePrice=Number\(p\?\.sale_price\);\s*if\(!Number\.isFinite\(salePrice\)\|\|salePrice<=0\)/,
  'A product without a valid positive price must not be added to the cart.');

const sendCart = extractFunction(html, 'sendCart');
assert.match(sendCart, /!getActiveReservationReference\(\)&&cart\.some\([\s\S]*?!Number\.isFinite\(price\)\|\|price<=0/,
  'A restored cart without a valid reservation must not submit a zero-price line.');

const comboOptions = extractFunction(html, 'comboCatalogProductOptions');
assert.match(comboOptions, /Number\.isFinite\(Number\(p\.sale_price\)\)&&Number\(p\.sale_price\)>0/,
  'Product-pair combo selectors must exclude invalid prices.');

const fixedCombo = extractFunction(html, 'storefrontComboFlowStepProductOptions');
assert.match(fixedCombo, /Number\.isFinite\(Number\(p\.sale_price\)\)&&Number\(p\.sale_price\)>0/,
  'Fixed-product combo steps must exclude invalid prices.');

const eligibility = extractFunction(homepage, 'isCommercialHomepageProduct');
const context = {
  NON_COMMERCIAL_PRODUCT_CODES: new Set(),
  isSandboxStorefrontPage: () => false,
  isLocalHomepagePreview: () => false
};
vm.runInNewContext(eligibility + '\nglobalThis.check = isCommercialHomepageProduct;', context);
assert.equal(context.check({ id: 'valid', name: 'Corset', sale_price: 50000 }), true);
for (const sale_price of [0, -1, null, undefined, '', 'abc', 'Infinity']) {
  assert.equal(context.check({ id: 'invalid', name: 'Corset', sale_price }), false,
    `homepage must exclude invalid price: ${String(sale_price)}`);
}

assert.match(homepage, /if \(!Number\.isFinite\(salePrice\) \|\| salePrice <= 0\) return false;/);
console.log('PASS storefront zero-price guard: catalog, homepage, direct links, cart and combos.');
