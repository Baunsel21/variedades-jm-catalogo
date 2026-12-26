import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = relative => readFileSync(path.join(root, relative), 'utf8');

function extractFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `missing function ${name}`);
  const open = source.indexOf('{', start);
  let depth = 0;
  let quote = '';
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (let i = open; i < source.length; i += 1) {
    const char = source[i];
    const next = source[i + 1];
    if (lineComment) { if (char === '\n') lineComment = false; continue; }
    if (blockComment) { if (char === '*' && next === '/') { blockComment = false; i += 1; } continue; }
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (char === '\\') { escaped = true; continue; }
      if (char === quote) quote = '';
      continue;
    }
    if (char === '/' && next === '/') { lineComment = true; i += 1; continue; }
    if (char === '/' && next === '*') { blockComment = true; i += 1; continue; }
    if (char === '"' || char === "'" || char === '`') { quote = char; continue; }
    if (char === '{') depth += 1;
    if (char === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  assert.fail(`unclosed function ${name}`);
}

const index = read('index.html');
const renderer = read('storefront-homepage.js');
const router = read('sirevya-category-view-router.js');
const styles = read('storefront-homepage.css');
const seed = read('supabase/migrations/20261210160000_production_editorial_homepage_defaults.sql');
const homepageAdmin = read('admin-homepage.html');
const modeladoraMigration = read('supabase/migrations/20261210170000_refine_homepage_modeladoras_label.sql');
const carouselMigration = read('supabase/migrations/20261210180000_enable_editorial_homepage_carousel.sql');

assert.match(index, /<meta name="sirevya-environment" content="production">/,
  'The official root storefront must explicitly identify itself as Production.');
assert.match(index, /storefront-homepage\.js\?v=20261224-collection-availability1/,
  'The official storefront must load the Manus editorial homepage renderer.');
assert.match(index, /storefront-homepage\.css\?v=[a-zA-Z0-9-]+/,
  'The official storefront must load a cache-versioned Manus editorial homepage stylesheet.');
assert.match(styles, /aspect-ratio:\s*var\(--home-desktop-ratio,\s*21\s*\/\s*9\)/,
  'The desktop hero must honor the per-banner aspect ratio so wide images retain the full model.');
for (const id of ['storefrontHomepage', 'homepageBannerRegion', 'homepageSlider', 'homepageFeaturedCategories', 'homepageCategoryTiles', 'homepageEditorialSections']) {
  assert.match(index, new RegExp('id="' + id + '"'), 'Missing Manus homepage mount point: ' + id);
}
assert.doesNotMatch(index, /sirevya-official-homepage\.js\?v=/,
  'The older compact hero-only renderer must no longer own the Production homepage.');
assert.doesNotMatch(index, /id="sirevyaLiveHomepageHero"|id="sirevyaCategoryShowcase"|id="sirevyaHomepageSections"/,
  'The old placeholder-only hero/category/product slots must be removed.');
assert.match(index, /<section id="legacyBenefits" class="benefits" hidden>/,
  'Legacy benefits must start hidden so they cannot flash before the editorial homepage loads.');
assert.match(renderer, /legacyBenefits\.hidden = !!root && !root\.hidden/,
  'Legacy benefits must remain hidden while the editorial homepage is active.');
assert.match(index, /catalogInitialLoadComplete=true;[\s\S]{0,120}window\.refreshStorefrontHomepage\?\.\(\);/,
  'The imported homepage must initialize after the real Production catalog is loaded.');

assert.match(renderer, /return \[.*sandbox.*production.*\]\.includes/,
  'The Manus renderer must allow only explicitly marked Sandbox or Production storefronts.');
assert.match(renderer, /sb\.rpc\('get_public_homepage_config'\)/,
  'Production must load the saved homepage configuration from the active public RPC.');
assert.match(renderer, /function renderFeaturedCategories\(/);
assert.match(renderer, /function renderEditorialSections\(/);
assert.match(renderer, /function sectionProductIds\(section\)/,
  'Every homepage block has a validated list of all selected product IDs, independent from the Home display limit.');
assert.match(renderer, /return sectionProductIds\(section\)\.slice\(0, limit\)\.map\(productById\)/,
  'The number on Home limits only the preview cards, not the selected products available after opening the section.');
assert.match(renderer, /window\.navigateSirevyaCollection\(key, ids, title\)/,
  'Opening Ver más creates a dedicated collection route using the selected product IDs.');
assert.doesNotMatch(renderer, /Mostrando la selección editorial|homepageSectionFilterStatus|Ver catálogo completo/,
  'Opening a curated section must not create the old pink editorial filter notice.');
assert.match(index, /const editorialCollectionKey=new URLSearchParams\(window\.location\.search\)\.get\('coleccion'\)/,
  'The catalog recognizes a dedicated editorial collection URL.');
assert.match(index, /editorialProductIds&&!editorialProductIds\.has\(String\(p\.id\?\?''\)\)\)return false/,
  'The catalog displays only the selected product IDs on a curated collection route.');
assert.match(index, /if\(editorialCollectionKey&&!Array\.isArray\(selectedEditorialIds\)\)/,
  'The collection route waits for its saved ID list instead of flashing the full catalog.');
assert.match(router, /params\.get\('coleccion'\)/,
  'A direct link or refresh restores the correct editorial collection route.');
assert.match(router, /function navigateCollection\(key, productIds, title\)/,
  'All homepage sections share the same dedicated collection navigation.');
assert.match(router, /window\.navigateSirevyaCollection = navigateCollection/,
  'The homepage renderer is connected to the route controller.');
assert.match(router, /function navigateCollection\(key, productIds, title\)/,
  'The route controller has a separate URL-backed route for each selected section.');
assert.match(renderer, /Fail closed: a stale\/depleted editorial link must never fall back to all catalog products/);
assert.match(renderer, /window\.__SIREVYA_HOMEPAGE_PRODUCT_ID_FILTER = \[\]/,
  'A stale collection with no valid products shows an empty result instead of the full catalog.');
assert.match(index, /const hasCategoryCombos=rows\.some\(combo=>String\(combo\.rule_type\|\|'product_pair'\)==='category_pair'\)/,
  'Active category-pair promotions receive a dedicated Combos por categoría heading on Home.');
assert.match(extractFunction(renderer, 'sectionProductIds'), /isHomepageProductAvailableForPurchase\(product\)/,
  'Editorial collections must use the same public availability gate as the catalog and hide products without available stock.');

// Functional contract: all admin-selected products remain available behind "Ver más",
// even when the Home preview limit is smaller; unavailable rows and invalid discounts stay excluded.
const collectionProducts = [
  { id: 'selected-a', code: 'A', name: 'Producto A', sale_price: 100, stock: 4 },
  { id: 'selected-b', code: 'B', name: 'Producto B', sale_price: 200, stock: 3 },
  { id: 'selected-oos', code: 'C', name: 'Agotado', sale_price: 100, stock: 0 },
  { id: 'not-selected', code: 'D', name: 'No seleccionado', sale_price: 100, stock: 5 }
];
const collectionSelectors = vm.runInNewContext(`(() => {
  const NON_COMMERCIAL_PRODUCT_CODES = new Set(['SBX-WOMPI-001', 'SBX-WOMPI-002']);
  function homepageCatalogProducts() { return products; }
  ${extractFunction(renderer, 'isCommercialHomepageProduct')}
  ${extractFunction(renderer, 'isHomepageProductAvailableForPurchase')}
  ${extractFunction(renderer, 'productById')}
  ${extractFunction(renderer, 'sectionProductIds')}
  ${extractFunction(renderer, 'sectionProducts')}
  return { sectionProductIds, sectionProducts };
})()`, {
  products: collectionProducts,
  isSandboxStorefrontPage: () => false,
  isLocalHomepagePreview: () => false,
  productStockTotal: product => Number(product.stock)
});
const selectedSection = {
  key: 'best_sellers',
  product_ids: ['selected-a', 'selected-b', 'selected-oos', 'selected-a'],
  product_limit: 1
};
assert.deepEqual(Array.from(collectionSelectors.sectionProductIds(selectedSection)), ['selected-a', 'selected-b'],
  'The full section route retains every selected, in-stock product and removes duplicates.');
assert.deepEqual(Array.from(collectionSelectors.sectionProducts(selectedSection), row => row.id), ['selected-a'],
  'The Home display limit affects only the number of preview cards.');
const discountedSection = {
  key: 'discounts',
  product_ids: ['selected-a', 'selected-b'],
  product_limit: 4,
  compare_prices: { 'selected-a': 150, 'selected-b': 190 }
};
assert.deepEqual(Array.from(collectionSelectors.sectionProductIds(discountedSection)), ['selected-a'],
  'Discount collections include only selected products with a valid previous price higher than the live catalog price.');
assert.match(renderer, /data-home-product-id/,
  'Homepage cards must route to the existing product-detail interaction.');
assert.match(styles, /\.homepage-slide-copy p\s*\{[^}]*background:\s*rgba\(255, 255, 255, \.94\)[^}]*color:\s*#5b1024/,
  'The hero subtitle must remain legible over both the image and pale mobile background.');
assert.match(styles, /#catalogo\[hidden\][^}]*display:\s*none\s*!important/,
  'The legacy category panel hidden attribute must not be overridden by category styles.');
assert.match(styles, /#legacyBenefits\[hidden\][^}]*display:\s*none\s*!important/,
  'The legacy benefits strip hidden attribute must override its older display:grid styling.');
assert.match(styles, /body\.sirevya-category-view #storefrontHomepage[^}]*display:none!important/, 'The category router must hide the full editorial home while a category page is open.');
assert.match(renderer, /sirevya-editorial-home/,
  'The full editorial mode must control the old benefit strip only while the homepage is visible.');
assert.doesNotMatch(renderer, /xfrxvpzmderenmudegqt|fake product|sample product/i,
  'The Production renderer must not depend on Sandbox-only project IDs or fake catalog products.');

assert.match(styles, /min-height:\s*clamp\(510px,\s*145vw,\s*660px\)/,
  'The mobile hero must retain the tall Manus editorial proportions.');
assert.match(styles, /#homepageCategoryTiles > \.homepage-category-tile:first-child/,
  'The first collection image must span the full top row.');
assert.match(styles, /#homepageCategoryTiles > \.homepage-category-tile:not\(:first-child\)/,
  'The remaining collection images must form the two-card second row.');
assert.match(styles, /grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/,
  'Mobile editorial products must render in two columns.');
assert.match(styles, /body\.sirevya-editorial-home main#inicio > \.benefits\s*\{\s*display:\s*none\s*!important;\s*\}/,
  'The compact benefits strip must not interrupt the editorial home when active.');

for (const filename of [
  'sirevya-hero-editorial.webp',
  'sirevya-collection-corsets.webp',
  'sirevya-collection-lingerie.webp',
  'sirevya-collection-bodys.webp'
]) {
  const file = path.join(root, 'assets', 'editorial', filename);
  assert.ok(existsSync(file), 'Missing approved Manus editorial image: ' + filename);
  assert.ok(statSync(file).size > 10000, 'Editorial image is unexpectedly small: ' + filename);
}

assert.match(seed, /'title', 'Elegancia que se siente\.'/);
for (const filename of ['sirevya-hero-editorial.webp', 'sirevya-collection-corsets.webp', 'sirevya-collection-lingerie.webp', 'sirevya-collection-bodys.webp']) {
  assert.ok(seed.includes(filename), 'Homepage seed must reference the imported Manus asset: ' + filename);
}
assert.match(seed, /'title', 'Nuestra selección'/);
assert.match(seed, /'title', 'Lencería',[\s\S]{0,80}'active', true/);
assert.match(seed, /'title', 'Cinturillas',[\s\S]{0,80}'active', true/);
assert.match(seed, /PRODUCTION_EDITORIAL_HOMEPAGE_SEED_SKIPPED_EXISTING_ADMIN_CONFIGURATION/);
assert.match(seed, /NULLIF\(v_config->'presentation', 'null'::jsonb\)/,
  'A JSON null presentation must be treated as unconfigured so the approved editorial seed can initialize.');
assert.match(seed, /jsonb_typeof\(v_config->'sections'\) = 'array'/,
  'Null or malformed section configuration must not break the guarded seed check.');
assert.match(seed, /WHERE section\.value->'active' = 'true'::jsonb/,
  'Any active editorial section must protect the administrator configuration from the seed.');
assert.doesNotMatch(seed, /section\.value->>'key'\s*<>\s*'favorites'/,
  'Favorites must receive the same protection as every other active editorial section.');
assert.doesNotMatch(seed, /UPDATE public\.(orders|web_orders|products)|online_payments_enabled|wompi|telegram/i,
  'The homepage seed must not touch sales, stock, payments, or notifications.');

assert.match(homepageAdmin, /hnlbbtnfmbnbkcgegufa/,
  'The private homepage editor must identify the actual Production Supabase project.');
assert.match(homepageAdmin, /editor se conecta únicamente al proyecto de Producción/,
  'The editor isolation notice must describe its real Production target.');
assert.doesNotMatch(homepageAdmin, /xfrxvpzmderenmudegqt/,
  'The Production homepage editor must not advertise the Sandbox project.');

assert.match(modeladoraMigration, /category_id' = '40'/,
  'The collection refinement must target only the real CINTURILLA category id.');
assert.match(modeladoraMigration, /c\.id = 40 AND c\.name = 'CINTURILLA'/,
  'The collection refinement must verify the actual Production category before changing its label.');
assert.match(modeladoraMigration, /display_name' = 'Cinturillas'/,
  'The refinement must only update the exact original seeded display name.');
assert.match(modeladoraMigration, /sirevya-collection-bodys\.webp/,
  'The refinement must require the exact approved editorial artwork before changing the label.');
assert.match(modeladoraMigration, /'Modeladoras'/,
  'The third collection label must describe the modeladora artwork.');
assert.match(modeladoraMigration, /HOMEPAGE_MODELADORAS_LABEL_SKIPPED_ADMIN_CUSTOMIZATION/,
  'An administrator-customized collection must be preserved.');
assert.doesNotMatch(modeladoraMigration, /UPDATE public\.(products|categories|orders|web_orders)|online_payments_enabled|wompi|telegram/i,
  'The collection refinement must not alter products, stock, category records, orders, payments, or notifications.');

assert.match(carouselMigration, /jsonb_array_length\(v_config->'banners'\) <> 1/,
  'The carousel migration must leave any administrator-created multi-slide banner configuration untouched.');
assert.match(carouselMigration, /d3b1c2a4-6e8f-4a10-9c33-202612101800/,
  'The carousel must add a stable, distinct second banner id.');
assert.match(carouselMigration, /sirevya-collection-corsets\.webp/,
  'The second carousel slide must use the approved Corsets editorial asset.');
assert.match(carouselMigration, /'link_category_id', '7'/,
  'The second carousel slide must navigate to the real CORSET category.');
assert.match(carouselMigration, /HOMEPAGE_CAROUSEL_SKIPPED_ADMIN_CUSTOMIZED_HERO/,
  'A customized hero must never be overwritten by the default carousel migration.');
assert.doesNotMatch(carouselMigration, /UPDATE public\.(products|categories|orders|web_orders)|online_payments_enabled|wompi|telegram/i,
  'The carousel migration must not alter catalog records, inventory, orders, payments, or notifications.');

assert.match(styles, /#homepageBannerRegion \{\s*width: 100vw;/,
  'The mobile home banner expands to the full viewport width.');
assert.match(styles, /#homepageBannerRegion \.homepage-slider \{\s*border-left: 0;\s*border-right: 0;\s*border-radius: 0;/,
  'The full-width mobile banner removes side gutters and inset corners.');
assert.match(styles, /@keyframes sirevyaCatalogPhotoReveal/,
  'Catalog product photos have a refined reveal as the card enters the viewport.');
assert.match(styles, /#grid \.card\.catalog-reveal-visible \.photo img/,
  'The visible product card runs its photo reveal effect.');
assert.match(index, /function animateCatalogCardsOnScroll\(\)/,
  'The live catalog uses viewport-based product card reveal animations.');
assert.match(index, /animateCatalogCardsOnScroll\(\);/,
  'Every catalog render reattaches card reveal animations after category and filter changes.');
assert.match(index, /function animateProductDetailPanel\(modal\)/,
  'The product detail panel has an explicit entrance animation when a product is selected.');
assert.match(index, /animateProductDetailPanel\(modal\);/,
  'Selecting a product starts the detail panel entrance animation.');
assert.match(styles, /#grid \.card\.catalog-reveal-pending/,
  'Catalog cards begin hidden only until they enter the viewport.');
assert.match(styles, /#grid \.card\.catalog-reveal-visible \.photo img/,
  'Product photography receives a gentle reveal after its card enters the viewport.');
assert.doesNotMatch(styles, /#grid \.card \{\s*animation: sirevyaCatalogSelectionReveal/,
  'The previous load-time animation is not used.');
assert.ok(index.includes("opacity:.992,transform:'translateY(1px) scale(.999)'"),
  'Product detail entry uses an almost imperceptible fade and movement.');
assert.ok(index.includes("duration:2300,easing:'cubic-bezier(.4,0,.2,1)'"),
  'Product detail entry uses a slower, smooth easing curve.');
assert.ok(styles.includes("#grid .card.catalog-reveal-pending{opacity:.99;transform:translateY(1px) scale(1)}"),
  'Product cards enter almost fully visible and nearly stationary.');
assert.ok(styles.includes("sirevyaCatalogPhotoReveal 2.35s"),
  'The product image reveal takes longer and uses a near-zero zoom.');
assert.match(renderer, /const duration = 2400/,
  'Hero banners are a little quicker than the previous slow crossfade, without becoming abrupt.');
assert.match(styles, /height: clamp\(320px, 27vw, 410px\) !important/,
  'Desktop homepage hero has a restrained landscape height.');
assert.match(styles, /\.homepage-slider-arrow\s*\{[\s\S]*?border-radius:\s*0\s*!important;[\s\S]*?background:\s*transparent\s*!important;/,
  'Hero arrows are subtle chevrons without circular white backgrounds.');
assert.match(index, /class="cartDrawerBrand" type="button" onclick="returnToCatalogHome\(event\)"/,
  'The cart panel provides a centered return-to-home wordmark.');
assert.doesNotMatch(index, /class="checkoutBrand"/,
  'Checkout must not render the Sirevya wordmark or tagline beside its title.');
assert.match(index, /<div class="checkoutTitle"><span class="checkoutHeadingMark"[\s\S]*?<span>Finalizar pedido<\/span><\/div>/,
  'Checkout keeps its title with a compact monochrome line icon and no competing brand logo.');
assert.doesNotMatch(index, /📦 Finalizar pedido|✅ Confirmar pedido/,
  'Checkout headings and confirmation must not use colored emoji marks.');
assert.match(index, /function returnToCatalogHome\(event\)[\s\S]*?if\(fromCheckout\|\|fromCart\)\{window\.location\.assign\('\/'\);return false\}/,
  'The remaining cart wordmark navigates directly to the homepage on the first tap.');
assert.match(index, /function returnToCatalogHome\(event\)[\s\S]*?closeCheckout\(\)[\s\S]*?hideCart\(false\)/,
  'Returning home closes the cart and checkout overlays in the non-modal flow.');
assert.match(index, /function animateGalleryImage\(image\)[\s\S]*?opacity='\.94'[\s\S]*?image\.style\.transform='none'[\s\S]*?opacity='1'/,
  'Product gallery images use a subtle fade without changing their framing or scale.');
assert.match(read('admin/_assets/_storefront-homepage-admin.js'), /state\.data\.categories\.length >= 1000/,
  'The Production homepage editor supports many featured categories.');
assert.match(index, /function setPhotoImage\(el,src\)[\s\S]*?filter:'blur\(2px\)'[\s\S]*?transform:'scale\(1\.025\)'[\s\S]*?duration:720/,
  'Category product photos use a refined focus-and-settle entrance, not a crossfade between photos.');
assert.match(styles, /#homepageCategoryTiles \.homepage-category-tile > span:not\(\.homepage-category-image-fallback\)\s*\{[\s\S]*?color: #fff !important;/,
  'Featured homepage category labels are white again.');
assert.match(styles, /\.homepage-slider-controls \{\s*top: 56%;/,
  'The homepage arrows sit a little below the center of the cover.');
assert.match(styles, /\.homepage-slider-arrow \{[\s\S]*?opacity: \.92;[\s\S]*?text-shadow: 0 2px 11px/,
  'The homepage arrows are slightly clearer without circular button backgrounds.');
console.log('PASS: full Manus editorial homepage, legible hero subtitle, tall mobile hero, 1+2 collections, two-column product cards, real Production catalog references, active-section protection, and payment/order isolation.');
