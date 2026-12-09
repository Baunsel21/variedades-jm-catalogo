import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

// Product identifiers remain available to internal catalog logic but are not
// rendered as technical references in the customer-facing product cards.
assert.doesNotMatch(source, /function catalogProductReferenceMarkup\\s*\\(/,
  'The obsolete public reference formatter must be removed.');
assert.doesNotMatch(source, /\\$\\{catalogProductReferenceMarkup\\(p\\)\\}/,
  'Product cards must not render internal SKU/reference text.');
assert.match(source, /class="catalogCardTitle"><div class="name">/);
assert.match(source, /<div class="price">\\$\\{money\\(p\\.sale_price\\)\\}<\\/div>/);
assert.match(source, /renderVariantOptions\\(p\\)/);
assert.match(source, /renderStorefrontComboCatalog\\(\\);\\s*renderCart\\(\\);/);

console.log('catalog_product_reference_regression: PASS — technical product references are not rendered publicly.');
