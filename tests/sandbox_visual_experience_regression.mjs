import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../sandbox/index.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('../sandbox/storefront-experience.css', import.meta.url), 'utf8');

assert.match(html, /href="\/sandbox\/storefront-experience\.css(?:\?[^\"]*)?"/, 'Sandbox loads its isolated experience stylesheet');
assert.doesNotMatch(html, /id="favoritesOnlyToggle"|class="productFavoriteButton"|data-favorite-id|function toggleCatalogFavorite/, 'personal favorite UI/actions are absent from catalog');
assert.match(html, /return Number\.isSafeInteger\(stock\)&&stock>0;/, 'homepage bridge uses actual stocked products, not demo-name/code exclusions');
assert.doesNotMatch(html, /SBX-WOMPI-001|SBX-WOMPI-002|producto sandbox \[ab\]/, 'Sandbox catalog products are not excluded from homepage bridge');
assert.doesNotMatch(html, /catalogProductMatchesAvailability\(p,catalogAvailabilityFilter\)/, 'availability is no longer a catalog filter');
assert.match(html, /Catálogo Sandbox sin configurar/, 'zero-product catalog has an explicit not-configured state');
assert.match(html, /blocked\?'inventoryUnavailable'/, 'unavailable products retain their locked-card state');
assert.match(html, /Los agotados aparecen informativamente/, 'sold-out products remain visible in the catalog while checkout stays locked');
assert.match(css, /--sirevya-wine:#741b36/);
assert.match(css, /--sirevya-ruby:#a52d50/);
assert.match(css, /--sirevya-blush:#f8e9ed/);
assert.match(css, /object-fit:cover/);
assert.match(css, /height:100dvh/);
assert.match(css, /mobileMenuPanel/);
assert.match(css, /footer/);
assert.doesNotMatch(css, /brown|maroon|saddlebrown/i, 'theme avoids brown color declarations');
console.log('sandbox_visual_experience_regression: PASS');
