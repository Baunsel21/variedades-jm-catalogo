import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const admin = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const storefrontCss = readFileSync(new URL('../sirevya-official-finish.css', import.meta.url), 'utf8');
const homepageJs = readFileSync(new URL('../sirevya-official-homepage.js', import.meta.url), 'utf8');
const navigationJs = readFileSync(new URL('../sirevya-official-navigation.js', import.meta.url), 'utf8');
const adminCss = readFileSync(new URL('../admin-sirevya-official-finish.css', import.meta.url), 'utf8');
const manifest = JSON.parse(readFileSync(new URL('../manifest.webmanifest', import.meta.url), 'utf8'));

assert.equal(manifest.theme_color, '#7b1730', 'Installed PWA theme color must match the Sirevya ruby brand');
assert.equal(manifest.background_color, '#fbf7f8', 'Installed PWA background must match the light storefront theme');
assert.equal(manifest.description, 'Tienda en línea Sirevya.', 'Installed PWA metadata must not retain the legacy business name');
assert.match(index, /name="theme-color" content="#7b1730"/,
  'Mobile browser chrome must use the Sirevya ruby brand color');
assert.ok(index.includes("font-size='58'") && index.includes("fill='%237b1730'") && index.includes('%3ES%3C'),
  'The browser favicon must use the Sirevya ruby monogram rather than the legacy JM mark');
assert.match(index, /href="\/sirevya-official-finish\.css\?v=20261209-3"/,
  'Official storefront must load the finishing stylesheet');
assert.match(index, /src="\/sirevya-official-homepage\.js\?v=20261209-2" defer/,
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

assert.match(homepageJs, /coverImage\.src = '\/assets\/sirevya-home-hero\.webp'/,
  'Homepage must load the original panoramic Sirevya hero asset');
assert.match(homepageJs, /coverImage\.src = '\/assets\/sirevya-home-hero\.webp'/,
  'Homepage must use the original panoramic Sirevya hero image rather than a product tile');
assert.match(homepageJs, /function renderHero\(products\)/,
  'Homepage hero must be rendered from the supplied live products');
assert.match(homepageJs, /item\.image/,
  'Hero/category imagery must come from actual catalog image fields');
assert.match(homepageJs, /new Map\(\)/,
  'Category tiles must be derived from unique live catalog categories');
assert.match(homepageJs, /window\.openProductDetail/,
  'Selecting a hero product must open the existing product-detail flow');
assert.match(homepageJs, /window\.openSirevyaCategoryView/,
  'Selecting a category tile must open a dedicated category view');
assert.doesNotMatch(homepageJs, /window\.selectCategory/,
  'Homepage category tiles must not scroll to the legacy catalog filter');
assert.match(navigationJs, /history\.pushState/,
  'Category navigation must create a separate browser-history entry');
assert.match(navigationJs, /popstate/,
  'Category navigation must restore Home/category on browser Back and Forward');
assert.match(navigationJs, /filterCategory/,
  'The category filter entry point must use the dedicated category route');
assert.match(navigationJs, /mobileMenu a\[href=\"#catalogo\"\]/,
  'The mobile Catalog navigation must lead back to the category showcase');
assert.match(navigationJs, /mainNav a\[href=\"#inicio\"\]/,
  'The desktop Home navigation must restore the Home view');
assert.match(index, /syncSirevyaNavigationFromUrl/,
  'The brand logo must restore the Home route after closing product detail');
assert.match(index, /delete homeState\.sirevyaProductDetailOpen/,
  'The brand Home action must clear the product-detail history marker');
assert.match(storefrontCss, /--gold: #7b1730/,
  'Legacy gold accents must resolve to the approved ruby brand color');
assert.doesNotMatch(adminCss, /#9a6b34|#785a20|#e6c985/i,
  'The official admin finish must not retain the disliked brown/gold accents');
assert.match(navigationJs, /sirevya-route-category/,
  'The category view must have an independent visibility state');
assert.match(navigationJs, /setSirevyaHomePromotion/,
  'The active configured promotion must be displayed below the homepage categories');
assert.match(index, /window\.setSirevyaHomePromotion/,
  'The public promotion RPC must supply the actual configured promotion to Home');
assert.match(index, /window\.openSirevyaCurrentPromotion/,
  'The homepage promotion button must open the existing configured promotion');
assert.match(storefrontCss, /sirevya-home-promotion-card/,
  'The active promotion block must follow the ruby and blush design');
assert.match(index, /sirevya-official-navigation\.js/,
  'The official storefront must load the navigation controller');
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

assert.match(admin, /href="\/admin-sirevya-official-finish\.css\?v=20261209-ruby1"/,
  'Official administrator must load the Sirevya theme');
assert.match(admin, /let brandName="Sirevya"/,
  'Administrator default brand must be Sirevya');
assert.match(admin, /normalizeAdminBrandName[\s\S]*?normalized==='Variedades JM'[\s\S]*?'Sirevya'/,
  'An old saved default brand is normalized while custom administrator brand names remain intact');
assert.match(admin, /async function saveBrand\(/,
  'Existing brand-saving behavior must remain present');
for (const token of ['--primary: #7b1730', '.navbtn.active', '.primary {', '.loginScreen', '.adminColorSwatch[aria-pressed="true"]', '#productModal .photoPreview .photoItem', '.variantPhotoPreview img']) {
  assert.ok(adminCss.includes(token), 'Admin theme must include ' + token);
}

console.log('PASS official Sirevya finishing regression: live catalog hero/categories, existing storefront checkout/detail handlers preserved, mobile Ruby/Blush theme, admin identity theme.');
