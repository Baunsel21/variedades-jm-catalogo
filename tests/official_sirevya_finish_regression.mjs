import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const storefrontCss = readFileSync(new URL('../sirevya-official-finish.css', import.meta.url), 'utf8');
const homepageJs = readFileSync(new URL('../sirevya-official-homepage.js', import.meta.url), 'utf8');
const manifest = JSON.parse(readFileSync(new URL('../manifest.webmanifest', import.meta.url), 'utf8'));

assert.equal(manifest.theme_color, '#7b1730', 'Installed PWA theme color must match the Sirevya ruby brand');
assert.equal(manifest.background_color, '#fbf7f8', 'Installed PWA background must match the light storefront theme');
assert.equal(manifest.description, 'Tienda en línea Sirevya.', 'Installed PWA metadata must not retain the legacy business name');
assert.match(index, /name="theme-color" content="#7b1730"/,
  'Mobile browser chrome must use the Sirevya ruby brand color');
assert.ok(index.includes("font-size='58'") && index.includes("fill='%237b1730'") && index.includes('%3ES%3C'),
  'The browser favicon must use the Sirevya ruby monogram rather than the legacy JM mark');
assert.match(index, /href="\/sirevya-official-finish\.css\?v=20261209"/,
  'Official storefront must load the finishing stylesheet');
assert.match(index, /src="\/sirevya-official-homepage\.js" defer/,
  'Official storefront must load the live homepage renderer');
assert.match(index, /id="sirevyaLiveHomepageHero"[^>]*hidden/,
  'Hero slot must start hidden until live catalog rows are available');
assert.match(index, /id="sirevyaCategoryShowcase"[^>]*hidden/,
  'Category showcase must start hidden until categories come from the catalog');
assert.match(index, /const liveHomepageProducts=productos\.map/,
  'The existing storefront renderer must adapt complete live catalog rows for the homepage layer');
assert.match(index, /window\.renderSirevyaOfficialHomepage\(liveHomepageProducts\)/,
  'The official homepage renderer must receive the adapted live catalog rows when already loaded');
assert.match(index, /window\.__sirevyaHomepagePendingProducts=liveHomepageProducts/,
  'Catalog results must be queued if the deferred homepage script has not loaded yet');
assert.match(index, /window\.__sirevyaHomepageCategoryOrder=clean\.slice\(\)/,
  'Configured category order must be exposed to the homepage renderer');
assert.match(index, /function render\(\)/,
  'Existing storefront render lifecycle must remain present');
assert.match(index, /function confirmCheckout\(/,
  'Existing checkout implementation must remain present');
assert.match(index, /function openProductDetail\(/,
  'Existing product detail implementation must remain present');

assert.match(homepageJs, /function renderHero\(products\)/,
  'Homepage hero must be rendered from the supplied live products');
assert.match(homepageJs, /item\.image/,
  'Hero/category imagery must come from actual catalog image fields');
assert.match(homepageJs, /new Map\(\)/,
  'Category tiles must be derived from unique live catalog categories');
assert.match(homepageJs, /window\.openProductDetail/,
  'Selecting a hero product must open the existing product-detail flow');
assert.match(homepageJs, /window\.selectCategory/,
  'Selecting a category tile must use the existing category filter');
assert.match(homepageJs, /categoryOrder: configuredOrder[\s\S]*?renderCategories\(normalized, configuredOrder\)/,
  'Homepage category tiles must honor the administrator-configured category order');
assert.match(homepageJs, /lastCatalogSignature[\s\S]*?if \(signature === lastCatalogSignature\) return/,
  'Homepage images and category tiles must not be rebuilt on every catalog filter render');
assert.match(homepageJs, /window\.__sirevyaHomepagePendingProducts[\s\S]*?window\.renderSirevyaOfficialHomepage\(window\.__sirevyaHomepagePendingProducts\)/,
  'The deferred homepage renderer must consume product data queued by a faster catalog response');
assert.doesNotMatch(homepageJs, /fixture|fake product|demo product|synthetic product/i,
  'The live homepage renderer must not introduce fixture or fake catalog data');

for (const token of ['--sirevya-ruby: #7b1730', '.sirevya-home-hero', '.sirevya-category-grid', '#grid .card .productReference', '.checkoutConfirm', '.detailComboButton', '.detailBuyNow']) {
  assert.ok(storefrontCss.includes(token), 'Storefront theme must include ' + token);
}
assert.match(storefrontCss, /#grid \.card \.productReference,\s*#grid \.card \.code,\s*#grid \.card \.cat\s*\{\s*display:\s*none/s,
  'Catalog cards must not display internal product references');
assert.match(storefrontCss, /@media \(max-width: 760px\)/,
  'Storefront finishing layer must include mobile layout');
assert.match(storefrontCss, /prefers-reduced-motion/,
  'Storefront finishing layer must respect reduced motion');
assert.match(storefrontCss, /--sirevya-control-border:/,
  'Storefront controls use the shared Ruby/blush control palette');
assert.match(storefrontCss, /:where\(button, a, input, select, textarea\):focus-visible/,
  'Keyboard focus remains visible across interactive storefront controls');
assert.match(storefrontCss, /\.catalogSearchRow input[\s\S]*?min-height: 42px/,
  'Search and filter controls keep a usable desktop hit area');
assert.match(storefrontCss, /\.buy:hover[\s\S]*?\.cartSend:hover/,
  'Existing purchase and checkout controls receive consistent hover states');
assert.match(storefrontCss, /#grid \.card \.catalogCardTitle \{ margin: 0 !important; padding: 0 !important; \}/,
  'Catalog product titles and prices remain visually grouped');

console.log('PASS official Sirevya finishing regression: live catalog hero/categories, existing storefront checkout/detail handlers preserved, and mobile Ruby/Blush theme.');
