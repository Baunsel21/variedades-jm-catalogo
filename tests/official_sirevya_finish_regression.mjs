import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const admin = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const homepageAdmin = readFileSync(new URL('../admin-homepage.html', import.meta.url), 'utf8');
const homepageAdminJs = readFileSync(new URL('../admin/_assets/_storefront-homepage-admin.js', import.meta.url), 'utf8');
const storefrontHomepage = readFileSync(new URL('../storefront-homepage.js', import.meta.url), 'utf8');
const homepageRendererCss = readFileSync(new URL('../storefront-homepage.css', import.meta.url), 'utf8');
const homepageMigration = readFileSync(new URL('../supabase/migrations/20261210120000_production_configurable_storefront_homepage.sql', import.meta.url), 'utf8');
const homepageMediaMigration = readFileSync(new URL('../supabase/migrations/20261210200000_homepage_video_and_promo_compare_prices.sql', import.meta.url), 'utf8');
const storefrontCss = readFileSync(new URL('../sirevya-official-finish.css', import.meta.url), 'utf8');
const catalogFilterCss = readFileSync(new URL('../sirevya-catalog-filter.css', import.meta.url), 'utf8');
const homepageJs = readFileSync(new URL('../sirevya-official-homepage.js', import.meta.url), 'utf8');
const router = readFileSync(new URL('../sirevya-category-view-router.js', import.meta.url), 'utf8');
const viewRouter = readFileSync(new URL('../sirevya-category-view-router.js', import.meta.url), 'utf8');
const adminCss = readFileSync(new URL('../admin-sirevya-official-finish.css', import.meta.url), 'utf8');
const adminDashboardCss = readFileSync(new URL('../admin-dashboard-overview.css', import.meta.url), 'utf8');
const manifest = JSON.parse(readFileSync(new URL('../manifest.webmanifest', import.meta.url), 'utf8'));
const usesEditorialHomepageRenderer = /src="\/storefront-homepage\.js\?v=20261229-homepage-price-pair1"/.test(index);

assert.equal(manifest.theme_color, '#7b1730', 'Installed PWA theme color must match the Sirevya ruby brand');
assert.equal(manifest.background_color, '#fbf7f8', 'Installed PWA background must match the light storefront theme');
assert.equal(manifest.description, 'Tienda en línea Sirevya.', 'Installed PWA metadata must not retain the legacy business name');
assert.match(index, /storefront-homepage\.css\?v=20261229-homepage-price-pair1/,
  'The desktop full-bleed hero override must load after the existing homepage styles.');
assert.match(homepageRendererCss, /@media\s*\(min-width:\s*761px\)[\s\S]*?#storefrontHomepage #homepageBannerRegion[\s\S]*?width:\s*100vw\s*!important[\s\S]*?margin-left:\s*calc\(50% - 50vw\)\s*!important/,
  'The desktop hero banner must extend edge-to-edge across the viewport.');
assert.match(homepageRendererCss, /#storefrontHomepage #homepageSlider[\s\S]*?border-radius:\s*0\s*!important/,
  'The desktop hero image must not remain clipped inside the old rounded 1196px card.');
assert.match(homepageRendererCss, /@media\s*\(min-width:\s*761px\)/,
  'The full-bleed override must remain desktop-only and preserve mobile framing.');
assert.match(index, /name="theme-color" content="#7b1730"/,
  'Mobile browser chrome must use the Sirevya ruby brand color');
assert.ok(index.includes("font-size='58'") && index.includes("fill='%237b1730'") && index.includes('%3ES%3C'),
  'The browser favicon must use the Sirevya ruby monogram rather than the legacy JM mark');
assert.match(index, /href="\/sirevya-official-finish\.css\?v=20261218-monochrome-product-detail2"/,
  'Official storefront must request the consistent product-photo framing stylesheet.');
assert.match(storefrontCss, /#grid \.card \.photo img \{ display:block!important; width:100%!important; height:100%!important; object-fit:cover!important; object-position:50% 28%!important;/,
  'Live category cards use the same stable full-frame crop.');
assert.match(storefrontCss, /#grid \.card\.is-visible \.photo img \{ animation:none!important; \}/,
  'Reloading a category must not animate the image into a different apparent framing.');
assert.match(admin, /href="\/admin-sirevya-official-finish\.css\?v=20261227-ruby-blush-admin1"/,
  'The main administrator must request the current visual theme and collapsible order filters.');
assert.match(homepageAdmin, /storefront-homepage-admin\.css\?v=20261229-category-toggle-switch1/,
  'The homepage administrator must request the Ruby/Blush editor theme.');
const homepageAdminCss = readFileSync(new URL('../admin/_assets/_storefront-homepage-admin.css', import.meta.url), 'utf8');
assert.match(homepageAdminCss, /--ruby: #7b1730/);
assert.match(homepageAdminCss, /--ruby-dark: #5b1024/);
assert.match(homepageAdminCss, /--accent: #c88d9e/);
if (usesEditorialHomepageRenderer) {
  assert.match(index, /storefront-homepage\.js\?v=20261229-homepage-price-pair1/,
    'Official storefront must load Manus’s original editorial homepage renderer');
  for (const id of ['storefrontHomepage', 'homepageBannerRegion', 'homepageSlider', 'homepageFeaturedCategories', 'homepageCategoryTiles', 'homepageEditorialSections']) {
    assert.match(index, new RegExp('id="' + id + '"'), 'Editorial homepage mount must exist: ' + id);
  }
  assert.match(index, /catalogInitialLoadComplete=true;[\s\S]{0,120}window\.refreshStorefrontHomepage\?\.\(\);/,
    'The editorial renderer must refresh after the real catalog load completes');
} else {
  assert.match(index, /src="\/sirevya-official-homepage\.js\?v=20261210-02" defer/,
    'The legacy storefront must load its live homepage renderer when the editorial renderer is not enabled');
  assert.match(index, /id="sirevyaLiveHomepageHero"[^>]*hidden/,
    'The legacy hero slot must start hidden until live catalog rows are available');
  assert.match(index, /id="sirevyaCategoryShowcase"[^>]*hidden/,
    'The legacy category showcase must start hidden until categories come from the catalog');
  assert.match(index, /const liveHomepageProducts=productos\.map/,
    'The legacy storefront renderer must adapt complete live catalog rows for the homepage layer');
  assert.match(index, /window\.renderSirevyaOfficialHomepage\(liveHomepageProducts\)/,
    'The legacy homepage renderer must receive adapted live catalog rows when already loaded');
  assert.match(index, /window\.__sirevyaHomepagePendingProducts=liveHomepageProducts/,
    'Legacy catalog results must be queued if the deferred homepage script has not loaded yet');
  assert.match(index, /window\.__sirevyaHomepageCategoryOrder=clean\.slice\(\)/,
    'Legacy configured category order must be exposed to its homepage renderer');
}
assert.match(index, /function render\(\)/,
  'Existing storefront render lifecycle must remain present');
assert.match(index, /function confirmCheckout\(/,
  'Existing checkout implementation must remain present');
assert.match(index, /function openProductDetail\(/,
  'Existing product detail implementation must remain present');
assert.match(index, /id="sirevya-monochrome-cart-checkout-gallery-20261218"/,
  'The final storefront refinement must be loaded after the old visual layers.');
assert.match(index, /#productDetailModal \.detailImageWrap\s*\{[\s\S]*?aspect-ratio:4 \/ 5!important;/,
  'Every product detail photo uses the same portrait 4:5 frame.');
assert.match(index, /#productDetailModal \.detailImageWrap > \.detailImage\s*\{[\s\S]*?object-fit:cover!important;[\s\S]*?object-position:50% 28%!important;/,
  'All product detail photos fill the same portrait frame like the colorful corset reference.');
assert.match(index, /#galleryModal \.galleryMain\s*\{[\s\S]*?max-height:94dvh!important;/,
  'The enlarged product gallery uses a larger image while keeping it fully visible.');
assert.match(index, /#cartBar \.cartShippingFill\s*\{[\s\S]*?linear-gradient\(90deg,#111 0%,#292929 72%,#505050 100%\)!important;/,
  'The free-shipping progress fill is monochrome black and graphite.');
assert.match(index, /#cartBar #cartSend,[\s\S]*?#checkoutModal #checkoutConfirmBtn[\s\S]*?linear-gradient\(145deg,#292929 0%,#111 52%,#050505 100%\)!important;/,
  'Cart and checkout primary actions share the elegant graphite-black finish.');
assert.match(index, /#checkoutConfirmBtn:not\(:disabled\)::before[\s\S]*?content:"✓"[\s\S]*?color:#fff;/,
  'The checkout confirmation mark is monochrome rather than green.');
assert.doesNotMatch(index, /✅ Confirmar pedido/,
  'The old green check emoji must not reappear in checkout labels.');
assert.match(index, /checkoutHeadingMark/,
  'The checkout title uses a monochrome line icon.');
assert.match(index, /detailShippingHeadline[\s\S]*?<svg viewBox="0 0 24 24"/,
  'The product shipping plane uses a monochrome SVG icon.');
assert.match(index, /function animateProductDetailImageEntrance[\s\S]*?image\.animate\(\[\{opacity:\.94\},\{opacity:1\}\]/,
  'Opening a product must not zoom or shift the image after it loads.');
assert.match(index, /function animateGalleryImage[\s\S]*?image\.style\.transform='none'/,
  'Changing product thumbnails must preserve the same image framing.');

assert.match(index, /sirevya-category-view-router\.js\?v=20261218-category-spa-handoff1/, 'Official storefront must load the category action router');
assert.match(index, /<section class="categoryPanel" id="catalogo" tabindex="-1" hidden>/,
  'The legacy category panel must start hidden in HTML to prevent a flash beneath the editorial homepage.');
assert.match(viewRouter, /function navigateCategory\(category\)/, 'Category cards must navigate to an independent category view');
assert.match(viewRouter, /function categoryPagePath\(category\)/, 'Each category must have a standalone /categorias/<slug>/ URL');
assert.match(viewRouter, /history\.pushState\(\{ sirevyaView: 'category', category: clean \}, '', next\)/, 'Storefront category tiles must open the canonical category URL without a full page reload');
assert.doesNotMatch(viewRouter, /window\.location\.assign\(categoryPath\)/, 'In-store category navigation must not reload the whole storefront');
assert.match(viewRouter, /window\.__SIREVYA_SYNTHETIC_QA === true/, 'Only the isolated synthetic QA route may retain the old in-page category filter');
assert.match(viewRouter, /!isolatedPreview && categoryPath/, 'The official storefront must use independent static category URLs');
assert.match(viewRouter, /history\.pushState/, 'Category and catalog views must participate in browser history');
assert.match(viewRouter, /window\.addEventListener\('popstate', syncFromLocation\)/, 'Back/forward navigation must restore the current view');
assert.match(viewRouter, /function goHome\(\)/, 'Category view must provide a route back to Home');
assert.match(viewRouter, /window\.returnSirevyaHome = goHome/,
  'The storefront logo must return to the Home view, not the full catalog');
assert.match(router, /window\.navigateSirevyaCategory = navigateCategory/,
  'Homepage category navigation must use the dedicated URL-backed route');
assert.match(storefrontHomepage, /function navigateToCategory\(category\)/,
  'The active homepage renderer must use the category router');
assert.match(storefrontHomepage, /navigateToCategory\(button\.dataset\.homeCategory\)/,
  'Category tiles must not call the old scroll-to-grid selector directly');
assert.match(viewRouter, /sirevya-category-view/, 'The router must toggle the dedicated category view');
assert.match(storefrontCss, /body:not\(\.sirevya-category-view\) #grid\.grid/, 'Home must not append the complete product catalog below its category tiles');
assert.match(storefrontCss, /body\.sirevya-category-view #catalogo/, 'The legacy duplicate category list must be hidden in category view');
assert.match(storefrontCss, /body\.sirevya-category-view #sirevyaLiveHomepageHero/, 'Category view must hide the homepage hero');
assert.match(storefrontCss, /body\.sirevya-category-view #sirevyaCategoryShowcase/, 'Category view must hide repeated homepage categories');

assert.match(homepageJs, /coverImage\.src = configuredBanner\?\.image_url \|\| '\/assets\/editorial\/sirevya-hero-editorial\.webp'/,
  'Homepage must load the original panoramic Sirevya hero image');
assert.match(homepageJs, /function renderHero\(\)/,
  'Homepage hero must be rendered from the supplied live products');
assert.match(homepageJs, /definition\.image/,
  'Hero/category imagery must come from actual catalog image fields');
assert.match(homepageJs, /new Map\(\)/,
  'Category tiles must be derived from unique live catalog categories');
assert.match(router, /setSirevyaHomePromotion/,
  'The active configured campaign must appear below homepage categories');
assert.match(index, /window\.setSirevyaHomePromotion/,
  'The active campaign must be sourced from the existing public promotion RPC');
assert.match(index, /window\.openSirevyaCurrentPromotion/,
  'The Home promotion action must open the existing campaign flow');
assert.match(index, /function openProductDetail\(/,
  'Selecting a hero product must open the existing product-detail flow');
assert.match(homepageJs, /window\.selectCategory\(entry\.categoryName\)/,
  'Selecting a category tile must use the existing category filter');
assert.match(homepageJs, /categoryOrder: configuredOrder[\s\S]*?renderCategories\(normalized, configuredOrder\)/,
  'Homepage category tiles must honor the administrator-configured category order');
assert.match(homepageJs, /lastCatalogSignature[\s\S]*?if \(signature === lastCatalogSignature\) \{ if \(!homepageConfigLoaded\) void loadPublicHomepageConfig\(normalized\); return; \}/,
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
assert.match(storefrontCss, /html body #productDetailModal \.detailPurchaseActions #detailAdd[\s\S]*?background:#fff!important;[\s\S]*?color:#111!important;/,
  'Product detail Add to Cart action must match the white button with black outline in the supplied reference');
assert.match(storefrontCss, /html body #productDetailModal \.detailPurchaseActions #detailBuyNow[\s\S]*?background:#111!important;[\s\S]*?color:#fff!important;/,
  'Product detail Buy Now action must match the solid black button in the supplied reference');
assert.match(storefrontCss, /FINAL BLACK\/WHITE PRODUCT DETAIL OVERRIDES[\s\S]*?width:106px!important;[\s\S]*?height:73px!important;/,
  'Product size selector must match the compact dimensions in the supplied reference');
assert.match(storefrontCss, /html body #checkoutModal\.checkoutModal[\s\S]*?width: 100vw[\s\S]*?height: 100dvh/,
  'Mobile checkout must fill the viewport edge to edge');

assert.match(admin, /href="\/admin-sirevya-official-finish\.css\?v=20261227-ruby-blush-admin1"/,
  'Official administrator must load the Sirevya theme');
assert.match(admin, /--primary:#7b1730/,
  'Admin fallback colors must stay on Sirevya ruby rather than purple');
assert.match(admin, /linear-gradient\(120deg,#5b1024,#7b1730 62%,#9b3954\)/,
  'Admin dashboard welcome panel must use the Ruby/Blush brand identity');
assert.doesNotMatch(admin, /#7c3aed|#d946ef|#2563eb|#3b82f6/,
  'Admin must not retain violet or blue default accents');
assert.match(admin, /let brandName="Sirevya"/,
  'Administrator default brand must be Sirevya');
assert.match(admin, /normalizeAdminBrandName[\s\S]*?normalized==='Variedades JM'[\s\S]*?'Sirevya'/,
  'An old saved default brand is normalized while custom administrator brand names remain intact');
assert.match(admin, /async function saveBrand\(/,
  'Existing brand-saving behavior must remain present');
assert.match(adminCss, /\.floatingCampaignAdminBox[\s\S]*?background:linear-gradient\(145deg,#fff8fa,#fff\)!important/,
  'Floating campaign settings in Admin must use blush/ruby rather than gold');
assert.match(admin, /<option value="solid" selected>Rubí<\/option>/,
  'Floating promotion style defaults must be ruby, not gold');
assert.match(admin, /legacyDefaults\[raw\]\|\|raw/,
  'Legacy gold promotion colours are normalized in the Admin editor without changing product variant colours');
assert.match(storefrontCss, /\.floatingPromoClose[\s\S]*?background:#7b1730!important/,
  'Public floating promotion close button must use ruby, not gold');
assert.match(storefrontCss, /\.floatingPromoAction[\s\S]*?background:linear-gradient\(135deg,#7b1730,#9b3954\)!important/,
  'Public floating promotion actions must use the ruby brand');
assert.match(storefrontCss, /\.floatingPromoAction--outline[\s\S]*?background:#fff!important/,
  'Outline promotion actions must use a clean white/ruby treatment');

for (const token of ['--primary: #7b1730', '.navbtn.active', '.primary {', '.loginScreen', '.adminColorSwatch[aria-pressed="true"]', '#productModal .photoPreview .photoItem', '.variantPhotoPreview img']) {
  assert.ok(adminCss.includes(token), 'Admin theme must include ' + token);
}

assert.match(storefrontCss, /--gold:\s*var\(--sirevya-ruby\)\s*!important/, 'Legacy gold token must stay locked to ruby despite older inline theme declarations');

for (const token of [
  '.productDetailModal {',
  'background:rgba(35,12,21,.54)!important',
  '.detailAccordion summary',
  '.checkoutModal {',
  '.checkoutBox {',
  '.paymentOption:has(input:checked)',
  'background:#fff5f7!important',
  'border-color:#a33d59!important'
]) {
  assert.ok(storefrontCss.includes(token), 'Product detail and checkout must use the consistent ruby/blush theme: ' + token);
}
assert.doesNotMatch(storefrontCss.slice(storefrontCss.lastIndexOf('/* SIREVYA PRODUCT + CHECKOUT SURFACES')),
  /#fffaf3|#eadfd3|#f2eee9|#665a51|#94645f/,
  'The final product-detail/checkout presentation must not reintroduce the legacy cream/brown palette.');

assert.match(storefrontCss, /@media\(max-width:700px\)\s*\{[\s\S]*?\.checkoutBox\s*\{[\s\S]*?width:100%!important;[\s\S]*?min-height:100dvh!important;[\s\S]*?max-height:100dvh!important;[\s\S]*?border-radius:0!important;/,
  'On phones, checkout must occupy the full viewport rather than appear as a centered partial card.');
assert.match(storefrontCss, /html body #productDetailModal \.detailPurchaseActions \.detailAdd\s*\{[\s\S]*?background:linear-gradient\(135deg,#7b1730,#9b3954\)!important;/,
  'The product Add to cart button must retain the ruby gradient, not the legacy dark style.');
assert.match(storefrontCss, /html body #productDetailModal \.detailPurchaseActions \.detailBuyNow\s*\{[\s\S]*?background:#fff1f4!important;[\s\S]*?color:#7b1730!important;/,
  'The Buy now button must retain the soft ruby/blush treatment.');


assert.ok(
  storefrontCss.includes('body:not(.sirevya-category-view) .jmTicker,') &&
  storefrontCss.includes('body:not(.sirevya-category-view) .benefits') &&
  storefrontCss.includes('display:none!important') &&
  homepageRendererCss.includes('body.sirevya-editorial-home:not(.sirevya-category-view) .jmTicker') &&
  homepageRendererCss.includes('body.sirevya-category-view .jmTicker'),
  'The live shipping ticker is restored on the editorial Home only and remains hidden in category views; the legacy benefits strip stays hidden'
);
assert.ok(
  index.includes('id="sirevyaTopChrome"') &&
  index.includes('id="sirevyaScrollChromeBehavior"') &&
  homepageRendererCss.includes('.sirevya-top-chrome.is-scroll-hidden') &&
  homepageRendererCss.includes('transform:translate3d(0,calc(-1 * var(--sirevya-chrome-hidden, 0px)),0)') &&
  !homepageRendererCss.includes('margin-bottom:calc(-1 * var(--sirevya-chrome-hidden, 0px))') &&
  index.includes("chrome.style.setProperty('--sirevya-chrome-hidden',hiddenPixels+'px')") &&
  index.includes('else if(delta>0)hiddenPixels+=delta;') &&
  index.includes('else if(delta<0)hiddenPixels+=delta;') &&
  index.includes('if(y<=0)hiddenPixels=0;'),
  'The header and ticker scroll out progressively at the same rate as page movement, without a reserved white gap, and return progressively on reverse scroll'
);
assert.ok(homepageRendererCss.includes('body:not(.sirevya-category-view) #sirevyaTopChrome > .jmTicker:not([hidden]){display:block!important;visibility:visible!important;}'),
  'The enabled Home ticker remains visible despite legacy CSS hide rules');
assert.ok(homepageRendererCss.includes('#sirevyaTopChrome > .jmTicker .jmTickerTrack{display:flex!important;}'),
  'The ticker track remains a flex strip so its CSS animation can move continuously');
assert.ok(homepageRendererCss.includes('body:not(.sirevya-category-view) #sirevyaTopChrome > .jmTicker[hidden]{display:none!important;}'),
  'An explicitly disabled ticker remains hidden and category routes do not show it');
assert.ok(
  index.includes('data-shipping-cali') &&
  index.includes('data-shipping-policy') &&
  index.includes('data-cod-policy') &&
  index.includes('Pago contra entrega en '),
  'The Home ticker shows live Cali shipping, national free-shipping threshold, and only enabled COD destinations'
);
assert.ok(
  index.includes('mobileMenuQuickLink mobileMenuHomeLink') &&
  index.includes('mobileMenuQuickLink mobileMenuContactLink') &&
  index.includes('closeMobileMenu();openContact(event)') &&
  index.includes('https://www.facebook.com/share/1FDRRXzGTb/') &&
  index.includes('mailto:sirevya99@gmail.com'),
  'The side drawer includes Inicio first and Contáctanos opening the Facebook/email/WhatsApp contact details'
);
assert.ok(
  storefrontCss.includes('.sirevya-home-hero,\n.sirevya-category-showcase,\n.sirevya-home-promotion') &&
  storefrontCss.includes('width:min(1240px,calc(100% - 44px))'),
  'Home cover, category grid and promotion card must share one centered content width'
);
assert.ok(
  storefrontCss.includes('@media(max-width:760px)') &&
  storefrontCss.includes('.sirevya-home-hero,\n  .sirevya-category-showcase,\n  .sirevya-home-promotion { width:calc(100% - 22px); }'),
  'Home cover, categories and promotion must share the same mobile gutters'
);
assert.doesNotMatch(storefrontCss, /#f4f0ed/i,
  'The storefront must not reintroduce beige/brown tones into category cards; use the Sirevya blush palette');




const detailFinish = storefrontCss.slice(storefrontCss.lastIndexOf('/* SIREVYA DETAIL SUPPORTING SURFACES'));
for (const token of [
  'detailShippingBenefits', 'detailPersonalizedCard', 'detailAccordion',
  'detailComboBlock', 'detailComboChoice', 'detailComboButton',
  'storefrontComboCatalogCard', 'storefrontComboCatalogAction',
  '#cartBar .cartSend', 'background:linear-gradient(135deg,#7b1730,#9b3954)!important'
]) {
  assert.ok(detailFinish.includes(token), 'Product supporting surfaces must share the ruby/blush finish: ' + token);
}
assert.doesNotMatch(detailFinish, /#403b4a|#74658f|#9180b0|#8e6bb2|#d846a8|#302d35|#62536f|#59496a|#f3eff7|#cbbbdc|#b6a6d2/i,
  'Final product, combo and cart actions must not reintroduce purple/lavender styling.');
assert.doesNotMatch(detailFinish, /#fffaf3|#eadfd3|#f2eee9|#665a51|#94645f|#fffdf8|#f9f0e8/i,
  'Final product detail and combo surfaces must not reintroduce cream/beige/brown styling.');


assert.match(
  storefrontCss,
  /html body:not\(\.sirevya-category-view\) main#inicio>\.benefits \{\s*display:none!important;\s*\}/,
  'The Home benefits strip must stay hidden even against the legacy high-specificity main#inicio rule'
);



assert.match(index, /id="cartBar" class="cartBar"/,
  'The official cart dialog must remain attached to the live storefront');
assert.match(index, /function toggleCart\(\)/,
  'The existing cart open/close handler must remain intact');
assert.match(index, /function sendCart\(\)/,
  'The existing cart-to-checkout handler must remain intact');
assert.match(storefrontCss, /html body #cartBar \.cartPanel \{[\s\S]*?width: 100vw!important;[\s\S]*?height: 100dvh!important;[\s\S]*?transform: translateY\(104%\)!important;/,
  'The public cart must occupy the complete viewport and animate as a full-screen surface');
assert.match(storefrontCss, /html body #cartBar\.cartOpen \.cartPanel \{\s*transform: translateY\(0\)!important;/,
  'Opening the existing cart state must bring the full-screen cart into view');
assert.match(storefrontCss, /html body #cartBar \.cartItems \{[\s\S]*?overflow-y: auto!important;/,
  'Cart items must scroll independently while the summary and payment action remain visible');
assert.match(storefrontCss, /env\(safe-area-inset-top, 0px\)/,
  'The full-screen cart header must respect mobile safe areas');
assert.match(storefrontCss, /env\(safe-area-inset-bottom, 0px\)/,
  'The full-screen cart footer must respect mobile safe areas');



assert.match(viewRouter, /function runRequestedCategoryAction\(route\)/,
  'Category landing actions open the existing live storefront controls');
assert.match(viewRouter, /window\.toggleFilterPanel\?\.\(true\)/,
  'A filter action from a refreshed SEO category landing opens the existing filter panel');
assert.match(viewRouter, /window\.openMobileMenu\?\.\(\)/,
  'The category landing menu action opens the existing category drawer');
assert.match(viewRouter, /window\.toggleCart\?\.\(\)/,
  'The category landing cart action opens the existing cart');
assert.match(catalogFilterCss, /body\.sirevya-category-view #sirevyaCategoryRouteHeader,[\s\S]*?body\.sirevya-category-view #catalogSearchRow \{\s*display: none !important;/,
  'The independent category view suppresses the redundant title banner');
assert.match(catalogFilterCss, /body\.sirevya-category-view #catalogSearchRow\.mobileSearchOpen \{ display: block !important; \}/,
  'The header search remains available when explicitly requested from the category view');
assert.doesNotMatch(viewRouter, /originalSelectCategory\(category\)/,
  'The legacy automatic scroll-to-products handler must not run during category navigation');
assert.match(catalogFilterCss, /catalogFilterToggle\.catalogFilterTrigger > svg/,
  'The oversized filter graphic must be suppressed in the official storefront');
assert.match(storefrontCss, /html body \.checkoutConfirm \{ min-height:48px!important; \}/,
  'The existing Manus checkout confirmation button sizing must be integrated into the official storefront');
assert.match(viewRouter, /window\.returnSirevyaHome = goHome/,
  'The primary Sirevya home navigation must remain available after removing the category banner');


assert.match(index, /id="detailBuyNow" class="detailBuyNow" type="button" onclick="detailBuyNow\(event\)">Comprar ahora<\/button>/,
  'Buy now must use the elegant text-only label without the lightning emoji');
assert.doesNotMatch(index, /⚡|class="checkoutPrivacyNote"/,
  'The lightning icon and duplicated red checkout privacy paragraph must stay removed');
assert.match(index, /class="footerContactLink" href="https:\/\/www\.facebook\.com\/share\/1FDRRXzGTb\/" target="_blank" rel="noopener noreferrer"/,
  'The Facebook contact destination is visibly styled as an external link and opens safely in a new tab');
assert.match(index, /class="footerContactLink" href="mailto:sirevya99@gmail\.com"/,
  'The contact email remains a working mailto link with explicit link styling');
assert.match(index, /class="footerLinkGroup" aria-labelledby="footerHelpTitle"/,
  'FAQ, purchase conditions and shipping are grouped under one compact help section');
assert.match(index, /class="footerLinkGroup" aria-labelledby="footerPoliciesTitle"/,
  'Privacy, payments, garment care and returns remain grouped and accessible');
assert.match(index, /sirevya-footer-contact-links-and-compact-help-20261228/,
  'The footer contact and compact navigation styling is present');
const footerPresentation = index.match(/<style id="sirevyaCampaignFooterPresentation">([\s\S]*?)<\/style>/)?.[1] ?? '';
assert.match(footerPresentation, /\.footerFeatures\{[^}]*gap:12px!important;[^}]*margin:0 auto 20px/);
assert.match(footerPresentation, /\.footerFeature\{[^}]*min-height:100px;padding:14px/,
  'Desktop footer feature cards are slightly shorter and more compact.');
assert.match(footerPresentation, /\.footerFeature b\{[^}]*font-size:14px/);
assert.match(footerPresentation, /\.footerFeatureIcon\{[^}]*width:32px;height:32px/);
assert.match(footerPresentation, /@media\(max-width:760px\)[\s\S]*?\.footerFeature\{min-height:90px;padding:11px;border-radius:14px\}/,
  'Mobile footer feature cards keep the two-column layout with a more compact height.');
assert.match(footerPresentation, /@media\(max-width:760px\)[\s\S]*?\.footerFeatures\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)!important/,
  'Phones retain two benefit columns across the normal mobile width range.');
assert.match(footerPresentation, /@media\(max-width:340px\)\{\.footerFeatures\{grid-template-columns:1fr!important;width:calc\(100% - 24px\)\}\.footerFeature\{min-height:80px\}\}/,
  'Only exceptionally narrow viewports switch footer benefits to a single column.');
const narrowPromoRule = footerPresentation.match(/@media\(max-width:390px\)\{([^}]*\}[^}]*)\}/)?.[0] ?? '';
assert.doesNotMatch(narrowPromoRule, /footerFeatures/,
  'The compact floating WhatsApp/promo control must not change the footer column layout.');
assert.match(footerPresentation, /@media\(max-width:390px\)\{\.floatingPromoWidget/,
  'The compact floating control keeps its narrow-screen sizing rule.');
assert.doesNotMatch(footerPresentation, /\\n@media\(max-width:390px\)/,
  'CSS media rules must be separated by real whitespace, not a literal escape sequence.');
assert.match(index, /class="footerPolicyLinks"/,
  'Privacy, returns and FAQ links must remain available in the site footer');
assert.match(index, /<button type="button" class="footerPolicyLink" onclick="openPrivacy\(event\)">/,
  'The privacy policy remains reachable from the footer through the existing modal action');
assert.match(index, /href="\/politica-privacidad\.html"/,
  'The footer privacy action retains a route to the standalone privacy policy');

const adminPromoDefaults = admin.slice(admin.indexOf('const SIREVYA_PROMO_PRESETS='), admin.indexOf('const SIREVYA_PROMO_LEGACY_PALETTES='));
const publicPromoDefaults = index.slice(index.indexOf('const SIREVYA_PROMO_PRESETS='), index.indexOf('const SIREVYA_PROMO_LEGACY_PALETTES='));
assert.match(adminPromoDefaults, /elegant:\{background_color:'#fff1f4',accent_color:'#7b1730',text_color:'#5b1024'/,
  'The admin elegant popup preset must use blush, ruby and wine rather than black/gold');
assert.match(publicPromoDefaults, /halloween:\{background_color:'#5b1024',accent_color:'#c88d9e',text_color:'#ffffff'/,
  'The public seasonal popup defaults must use the Sirevya wine/blush palette');
assert.doesNotMatch(adminPromoDefaults + publicPromoDefaults, /#21132f|#ff914d|#d7b779|#17131d|#381426|#101f36|#83dcff/,
  'New popup preset defaults must not reintroduce legacy dark, gold or unrelated seasonal colors');
assert.match(admin, /function seasonalPromoBrandColor\(row,field,preset\)/,
  'The admin must normalize known legacy popup colors without changing the saved database row');
assert.match(index, /function seasonalPromoBrandColor\(row,field,preset\)/,
  'The public popup must normalize known legacy saved colors at render time');
assert.match(admin, /seasonalPromoBackgroundColor'\)\.value=seasonalPromoBrandColor\(row,'background_color',defaults\)/,
  'The admin color picker must display the normalized palette for known legacy presets');
assert.match(index, /background_color:seasonalPromoBrandColor\(row,'background_color',preset\)/,
  'The public popup must display the normalized palette for known legacy presets');
assert.match(index, /--promo-bg:#5b1024;--promo-accent:#c88d9e;--promo-text:#ffffff;--promo-button-text:#5b1024/,
  'The popup stylesheet fallback must use the Sirevya palette');
assert.doesNotMatch(admin, /Elegante · negro y dorado|TEMPORADA DE HALLOWEEN|🎃 Promoción emergente/,
  'The admin popup editor must not show the old Halloween/gold labels and defaults');

const adminPopupStyles = [
  admin.slice(admin.indexOf('<style id="sirevyaSeasonalPromoAdminSharedStyles">'), admin.indexOf('</style>', admin.indexOf('<style id="sirevyaSeasonalPromoAdminSharedStyles">')) + 8),
  admin.slice(admin.indexOf('<style id="sirevyaSeasonalPromoAdminStyles">'), admin.indexOf('</style>', admin.indexOf('<style id="sirevyaSeasonalPromoAdminStyles">')) + 8),
].join('\\n');
assert.doesNotMatch(adminPopupStyles, /#352343|#121019|#d7b779|#21132f|#ff914d|class="sirevyaPromoWeb"|🕸️|🎃/,
  'The admin seasonal popup and preview styles must not render old dark/gold or cobweb/Halloween styling');
assert.match(admin, /promoAdminPreviewFrame\{[\s\S]*?linear-gradient\(145deg,#fff1f4,#f8e9ee 75%\)/,
  'The admin popup preview surface must use blush rather than purple/black');
assert.match(admin, /--promo-bg:#5b1024;--promo-accent:#c88d9e;--promo-text:#ffffff;--promo-button-text:#5b1024;/,
  'The popup styles embedded in Admin must use the same ruby/blush fallback as the storefront');

assert.doesNotMatch(index, /🕸️|🎃|🦇/,
  'The public popup must not retain the old seasonal emoji decoration');

assert.doesNotMatch(index, /class="sirevyaPromoWeb"|repeating-conic-gradient/,
  'The public and cloned admin popup previews must not render the legacy cobweb ornament');
assert.match(index, /--promo-bg:#5b1024;--promo-accent:#c88d9e;--promo-text:#ffffff;--promo-button-text:#5b1024/,
  'Popup cards must have a wine/blush default even before remote settings load');
assert.match(admin, /Temporada · vino y blush/);
assert.match(admin, /Elegante · vino y blanco/);



assert.match(storefrontCss, /html body \.privacyModal \{[\s\S]*?background:rgba\(43,40,48,\.64\)!important;/,
  'The privacy consent modal backdrop must use neutral charcoal, not the inherited brown overlay');
assert.match(storefrontCss, /html body \.privacyBox \{[\s\S]*?background:#fff!important;[\s\S]*?border:1px solid var\(--sirevya-line\)!important;/,
  'The privacy modal card must use the shared white/blush surface');
assert.match(storefrontCss, /html body \.privacyClose \{[\s\S]*?background:var\(--sirevya-ruby\)!important;[\s\S]*?color:#fff!important;/,
  'The privacy modal close control must use the Sirevya ruby button treatment');
assert.match(storefrontCss, /html body \.privacyBox h3 \{[\s\S]*?color:var\(--sirevya-ruby\)!important;/,
  'Privacy modal section headings must use the same ruby brand color');
const privacyModalFinish = storefrontCss.slice(storefrontCss.lastIndexOf('/* PRIVACY MODAL'));
assert.doesNotMatch(privacyModalFinish, /#fffaf3|#332d28|#21171a|#8b7a6c|#8f1630/i,
  'The final privacy modal finish must not reintroduce cream, dark brown or the legacy red shade');

assert.doesNotMatch(storefrontHomepage, /homepageSliderToggle|data-slider-toggle|Pausar|homepage-slider-dot|data-slide-index/, 'Hero has no pause control or dot indicators.');
assert.match(storefrontHomepage, /const media = event\.target\.closest\('\.homepage-slide-image, \.homepage-slide-video, \.homepage-slide-image-fallback'\)/, 'Tapping hero media toggles autoplay.');
assert.match(homepageRendererCss, /Sirevya: flechas discretas del carrusel[\s\S]*?\.homepage-slider-controls \{[\s\S]*?pointer-events: none;/, 'Carousel has no enclosing pill.');
assert.match(homepageRendererCss, /Sirevya: flechas discretas del carrusel[\s\S]*?\.homepage-slider-arrow \{[\s\S]*?pointer-events: auto;/, 'Arrow controls remain interactive.');
console.log('PASS official Sirevya finishing regression: live catalog hero/categories, existing storefront checkout/detail handlers preserved, mobile Ruby/Blush theme, admin identity theme.');


assert.doesNotMatch(index, /id="detailShare"|Compartir producto|shareCurrentProductLink/,
  'The obsolete product-share action must not appear in the product detail or leave a dead handler behind');
assert.match(storefrontCss, /\.sirevya-category-card span \{[\s\S]*?background:transparent!important;[\s\S]*?text-shadow:0 2px 12px/,
  'Category image labels must use elegant transparent typography rather than opaque white rectangles');
assert.match(index, /sirevya-official-finish\.css\?v=20261218-monochrome-product-detail2/,
  'The revised category-label stylesheet must bypass stale browser cache');

assert.match(index, /sirevya-official-finish\.css\?v=20261218-monochrome-product-detail2/,
  'The selected variant ruby/blush styling must bypass stale browser cache');
assert.match(storefrontCss, /#grid \.card \.colorDot\.active,[\s\S]*?outline:2px solid var\(--sirevya-ruby\)!important;[\s\S]*?box-shadow:0 0 0 5px var\(--sirevya-blush\)!important;/,
  'Selected catalog color swatches must use ruby outlines and blush halos instead of inherited gold');
assert.match(storefrontCss, /html body #productDetailModal #detailVariants \.colorDot\.active[\s\S]*?outline:2px solid #111!important;/,
  'Selected product-detail color swatches must use the black reference outline');
assert.match(storefrontCss, /html body #productDetailModal #detailVariants \.sizeOption\.active[\s\S]*?background:#111!important;[\s\S]*?color:#fff!important;/,
  'Selected product size uses a black fill and white text as in the reference');
const selectedVariantFinish = storefrontCss.slice(storefrontCss.lastIndexOf('/* VARIANT SELECTION'));
assert.doesNotMatch(selectedVariantFinish, /#f2d18b|#e9dcc8|#c7aa61|#b88924|#2b2520/i,
  'The final variant selection treatment must not reintroduce gold or brown halos');

assert.match(index, /class="waHelpIcon" viewBox="0 0 32 32"/,
  'The WhatsApp assistance control must use a recognizable scalable green WhatsApp mark, not a placeholder dot');
assert.match(index, /<span class="waHelpLabel"><b>Asesoría<\/b><\/span>/,
  'The WhatsApp assistance label must remain visible beside its icon');
assert.match(storefrontCss, /\.waHelpFloat \.waHelpIcon:before \{ display:none!important;/,
  'The old solid pseudo-element placeholder must not cover the WhatsApp mark');


const editorialAssets = [
  'sirevya-hero-editorial.webp',
  'sirevya-collection-corsets.webp',
  'sirevya-collection-lingerie.webp',
  'sirevya-collection-bodys.webp'
].map(name => readFileSync(new URL('../assets/editorial/' + name, import.meta.url)));
assert.ok(editorialAssets.every(asset => asset.length > 10000),
  'The official editorial hero and three independent collection images must be versioned.');
assert.match(homepageJs, /CATEGORY_DEFINITIONS/);
assert.ok(homepageJs.includes('sirevya-collection-corsets.webp'));
assert.ok(homepageJs.includes('sirevya-collection-lingerie.webp'));
assert.ok(homepageJs.includes('sirevya-collection-bodys.webp'));
assert.ok(homepageJs.includes('findCatalogCategory(products, definition)'), 'Collection links must resolve against real catalog categories.');
assert.ok(homepageJs.includes('window.selectCategory(entry.categoryName)'), 'Collection clicks must use the existing category selector.');
assert.ok(storefrontCss.includes('grid-column: 1 / -1'), 'The first collection card must span both columns.');
assert.ok(storefrontCss.includes('aspect-ratio: .74 / 1'), 'The official mobile hero must retain the approved tall portrait ratio.');
assert.ok(storefrontCss.includes('grid-template-columns: repeat(2,minmax(0,1fr))'), 'The collection mosaic must use two columns below the full-width tile.');

assert.match(admin, /href="\/admin-homepage\.html"/,
  'The official admin navigation must expose the homepage editor.');
const homepageEditorLinkIndex = admin.indexOf('href="/admin-homepage.html"');
const analysisNavIndex = admin.indexOf('<div class="navtitle">Análisis</div>');
assert.ok(homepageEditorLinkIndex > 0 && homepageEditorLinkIndex < analysisNavIndex,
  'The homepage editor must be visible near the top of the main admin navigation, not buried in Tools.');
assert.match(admin, /class="navbtn homepageEditorNav"/,
  'The homepage editor navigation entry must have its distinct visible treatment.');
assert.match(homepageAdmin, /Administra el inicio completo de Sirevya[\s\S]*?Promociones[\s\S]*?Ofertas especiales/,
  'The homepage editor must explain how to configure the hero, collections and commercial product blocks.');
assert.ok(homepageAdminJs.includes('Configura en orden independiente Promociones, Descuentos')
  && homepageAdminJs.includes('precio vigente siempre viene del catálogo y es el que utiliza el checkout'),
  'The commercial block editor must explain the editable crossed-out price and current catalog price used by checkout.');
assert.doesNotMatch(homepageAdmin, /product-gallery-panel|product-gallery-refresh/, 'The Production homepage editor must not expose the separate product-gallery tool without its own Production integration.');
assert.match(homepageAdmin, /sirevya-environment" content="production"/,
  'The homepage editor must declare the Production environment explicitly.');
assert.match(homepageAdmin, /https:\/\/hnlbbtnfmbnbkcgegufa\.supabase\.co/,
  'The homepage editor must target the official Production Supabase project.');
assert.match(homepageAdmin, /sb_publishable_p2XJjsFd4Hp7LZ1IgfyVAg_hpXnFSSc/,
  'The editor may only use the public publishable key already used by the official storefront.');
assert.match(homepageAdminJs, /const PROJECT_REF = 'hnlbbtnfmbnbkcgegufa'/);
assert.match(homepageAdminJs, /const STORAGE_BUCKET = 'product-images'/);
assert.match(homepageAdminJs, /storageKey: 'sb-hnlbbtnfmbnbkcgegufa-auth-token'/, 'The homepage editor must reuse the existing official administrator Supabase session instead of creating a second login.');
assert.match(homepageAdminJs, /function isProductionTarget\(\)/);
assert.match(homepageAdminJs, /admin_save_homepage_config/);
assert.doesNotMatch(homepageAdminJs, /xfrxvpzmderenmudegqt|sirevya-sandbox-admin|sandbox/i,
  'Production editor assets must not contain Sandbox project or bucket references.');
assert.match(homepageMigration, /CREATE OR REPLACE FUNCTION public\.get_public_homepage_config\(\)/);
assert.match(homepageMigration, /CREATE OR REPLACE FUNCTION public\.admin_get_homepage_config\(\)/);
assert.match(homepageMigration, /CREATE OR REPLACE FUNCTION public\.admin_save_homepage_config\(p_config jsonb\)/);
assert.match(homepageMigration, /CREATE OR REPLACE FUNCTION public\.admin_get_homepage_category_options\(\)/);
assert.match(homepageMigration, /SECURITY DEFINER/);
assert.match(homepageMigration, /SET search_path = pg_catalog/);
assert.match(homepageMigration, /GRANT EXECUTE ON FUNCTION public\.get_public_homepage_config\(\) TO anon,authenticated/);
assert.match(homepageMigration, /GRANT EXECUTE ON FUNCTION public\.admin_save_homepage_config\(jsonb\) TO authenticated/);
assert.doesNotMatch(homepageMigration, /xfrxvpzmderenmudegqt|sirevya-sandbox-admin|online_payments_enabled|wompi|UPDATE public\.orders|UPDATE public\.products/i,
  'Production homepage migration must remain isolated from Sandbox, payment settings, orders, and product inventory.');
assert.match(homepageJs, /get_public_homepage_config/,
  'The official storefront must load the saved homepage configuration through its public RPC.');
assert.match(homepageJs, /configuredBanner\?\.image_url/,
  'The configured hero banner must override the editorial fallback when active.');
assert.match(homepageJs, /configuredCategories/,
  'The configured category mosaic must use saved category cards.');

if (!usesEditorialHomepageRenderer) {
  assert.match(index, /id="sirevyaHomepageSections"[^>]*hidden/,
    'The legacy homepage must include a hidden slot for configured product collections.');
  assert.match(homepageJs, /function renderConfiguredSections\(products\)/,
    'The legacy homepage must render configured active product sections.');
  assert.match(homepageJs, /row\.key !== 'favorites'/,
    'The legacy public homepage must never turn Favorites into a commercial section.');
  assert.match(homepageJs, /openProductDetail\(String\(product\.id\), event\)/,
    'Legacy configured homepage product cards must open the existing product detail flow.');
}

assert.match(homepageJs, /SIREVYA_HOME_PREVIEW_CONFIG/,
  'The editor preview must accept draft updates only from its same-origin parent window.');

assert.match(homepageMigration, /CREATE OR REPLACE FUNCTION public\.is_store_admin\(\)[\s\S]*?SET search_path = pg_catalog/,
  'The shared store-admin predicate must use a fixed pg_catalog-only search path.');

assert.match(homepageMigration, /product-images/);
assert.match(homepageMigration, /product images upload/);
assert.match(homepageMigration, /PRODUCTION_HOMEPAGE_PREFLIGHT_ADMIN_PRODUCT_IMAGES_STORAGE_POLICY_REQUIRED/);

assert.match(homepageJs, /sirevya-home-cover-video/,
  'Configured MP4/WebM hero banners must render as muted inline video with a poster fallback.');
assert.match(homepageAdminJs, /makeVideoUpload\(index, 'video_url'/,
  'The Production homepage editor must upload MP4/WebM videos directly to authenticated Storage.');
assert.match(homepageAdminJs, /MAX_VIDEO_BYTES = 100 \* 1024 \* 1024/,
  'Hero video uploads must enforce a 100 MB client-side limit.');
assert.match(homepageMediaMigration, /file_size_limit, allowed_mime_types[\s\S]*?104857600[\s\S]*?video\/mp4[\s\S]*?video\/webm/,
  'Hero videos must use a dedicated Storage bucket with a server-enforced 100 MB limit and video MIME allowlist.');
assert.match(homepageMediaMigration, /homepage media upload[\s\S]*?public\.is_store_admin\(\)/,
  'Only authenticated store administrators may upload homepage videos.');
assert.match(homepageAdminJs, /\['promotions', 'discounts'\]\.includes\(row\.key\)/,
  'Both Promotions and Discounts must expose editable crossed-out previous prices.');
assert.match(storefrontHomepage, /\['promotions', 'discounts'\]\.includes\(section\?\.key\)/,
  'The storefront must render the crossed-out previous price in either promotional block.');
assert.match(homepageJs, /mobile_image_url/,
  'Configured hero banners must support a separate mobile image.');
assert.match(homepageJs, /presentation\.desktop/);
assert.match(homepageJs, /presentation\.mobile/);

assert.match(homepageAdmin, /sandbox="allow-scripts allow-same-origin"/,
  'The homepage preview iframe must remain sandboxed while accepting the same-origin draft message.');
assert.doesNotMatch(homepageAdmin, /proyecto de pruebas|Sandbox/,
  'The Production homepage editor must not show Sandbox copy.');

assert.match(homepageJs, /configuredBanners\.length > 1/,
  'Multiple active hero banners must render carousel controls.');
assert.match(homepageJs, /activeHomepageConfig\?\.slide_interval_ms/,
  'The carousel must honor the saved slide interval.');
assert.match(homepageJs, /prefers-reduced-motion: reduce/,
  'Automatic banner rotation must respect reduced-motion preferences.');
assert.match(homepageJs, /clearInterval\(heroSlideTimer\)/,
  'The banner carousel timer must stop when the hero is hidden.');


assert.match(storefrontCss, /#checkoutModal\.checkoutModal[\s\S]*?height: 100dvh/);
assert.match(storefrontCss, /#productDetailModal[\s\S]*?#detailAdd[\s\S]*?background: linear-gradient\(135deg, #5b1024/);
assert.match(viewRouter, /window\.navigateSirevyaCategory = navigateCategory/);
assert.match(viewRouter, /history\.pushState\(\{ sirevyaView: 'category', category: clean \}/);
assert.match(adminCss, /--primary: #7b1730/);
assert.match(adminCss, /linear-gradient\(120deg,#5b1024,#7b1730 62%,#9b3954\)/);
assert.doesNotMatch(adminCss, /#a64f2b|#c87545|#71351f|#fff3eb|#ecd8cc/,
  'The main administrator must not regress to the retired burnt-orange palette.');
assert.doesNotMatch(homepageAdminCss, /#a64f2b|#c87545|#71351f|#fff3eb|#ecd8cc/,
  'The homepage editor must use the same ruby/blush palette as the main administrator.');
assert.match(admin, /admin-sirevya-official-finish\.css\?v=20261227-ruby-blush-admin1/);
assert.match(admin, /admin-dashboard-overview\.css\?v=20261227-ruby-blush-admin1/);
assert.match(adminDashboardCss, /--sirevya-dashboard-ruby:#7b1730/);
assert.match(adminDashboardCss, /--sirevya-dashboard-blush:#fff1f4/);
assert.doesNotMatch(adminDashboardCss, /#a64f2b|#fff3eb|#ecd8cc|#71351f|#bd825d|#dcae96|rgba\(166,79,43/,
  'The overview stylesheet loaded last must not reintroduce the retired burnt-orange palette.');
assert.match(admin, /\.orderTrackingSummary\{[^}]*border:1px solid #ead8de;background:#fff1f4/,
  'Order tracking summaries must use the same blush surface as the administrator.');
assert.match(admin, /\.adminColorDisclosure\{[^}]*background:linear-gradient\(135deg,#fff8fa,#fff1f4\)/,
  'The color manager disclosure must match the Ruby/Blush theme.');
assert.match(admin, /\.floatingCampaignAdminBox\{[^}]*border:1px solid #ead8de/,
  'The promotion editor must not restore the old beige/brown surfaces.');
assert.match(index, /sirevya-official-finish\.css\?v=20261218-monochrome-product-detail2/);
assert.match(index, /storefront-homepage\.css\?v=20261229-homepage-price-pair1/,
  'The mobile hero spacing refinement must use a fresh stylesheet cache key.');
assert.match(index, /sirevya-mobile-home-spacing-20261211/);
assert.match(index, /height:78px!important;[\s\S]*?min-height:78px!important;/,
  'The mobile logo header is slightly shorter while keeping the centered wordmark and header controls.');
assert.match(index, /padding-top:6px!important;[\s\S]*?padding-bottom:6px!important;/,
  'The moving benefits ticker sits slightly higher without changing its animation.');
assert.match(homepageRendererCss, /#storefrontHomepage\s*\{\s*margin-top:6px!important;/,
  'The hero starts closer to the ticker with a smaller white gap.');
assert.match(homepageRendererCss, /min-height:clamp\(520px,148vw,672px\)!important;/,
  'The mobile hero gains a small amount of vertical prominence.');
