import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(process.cwd(), 'dist', 'sandbox-preview');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const exists = file => fs.existsSync(path.join(root, file));
const index = read('index.html');
const manifest = JSON.parse(read('manifest.webmanifest'));
const homepageJs = read('storefront-homepage.js');
const homepageCss = read('storefront-homepage.css');
const unifiedCss = read('storefront-unified-experience.css');
const robots = read('robots.txt');
const headers = read('_headers');
const referenceJs = read('storefront-reference-demo.js');
const referenceCss = read('storefront-reference-demo.css');
const priceFilterJs = read('catalog-price-filter.js');
const priceFilterCss = read('catalog-price-filter.css');
const priceFilterIntegration = read('catalog-price-filter-integration.js');
assert.equal(exists('catalog-price-filter.js'), true);
assert.equal(exists('catalog-price-filter.css'), true);
assert.equal(exists('catalog-price-filter-integration.js'), true);
assert.equal(exists('storefront-unified-experience.css'), true, 'the isolated preview must include the shared footer and order-confirmation theme');
assert.equal(exists('assets/reference-demo/reference-hero-model.webp'), true,
  'the isolated preview must include the hero model image from the approved design reference');
assert.equal(exists('assets/reference-demo/category-product-atlas.webp'), true,
  'the isolated preview must include the category/product image atlas');

for (const imagePath of [
  'assets/reference-demo/reference-hero-model.webp',
  'assets/reference-demo/category-product-atlas.webp'
]) {
  const imageBytes = fs.readFileSync(path.join(root, imagePath));
  assert.ok(imageBytes.length > 1024, imagePath + ' must not be an empty/truncated file');
  assert.equal(imageBytes.toString('ascii', 0, 4), 'RIFF',
    imagePath + ' must have a valid WebP RIFF container');
  assert.equal(imageBytes.toString('ascii', 8, 12), 'WEBP',
    imagePath + ' must have the WebP file signature');
  const declaredRiffLength = imageBytes.readUInt32LE(4) + 8;
  assert.ok(declaredRiffLength >= 12,
    imagePath + ' must declare a minimally valid RIFF payload');
  assert.ok(declaredRiffLength <= imageBytes.length,
    imagePath + ' must contain the complete declared RIFF payload (not a truncated upload)');
}


assert.match(index, /name=["']sirevya-environment["'] content=["']sandbox["']/i);
assert.match(index, /name=["']robots["'] content=["']noindex,nofollow["']/i);
assert.match(index, /xfrxvpzmderenmudegqt\.supabase\.co/,
  'isolated preview must point to the Sandbox Supabase project');
assert.doesNotMatch(index, /hnlbbtnfmbnbkcgegufa/,
  'Production Supabase project must never be packaged');
assert.doesNotMatch(index, /sirevya\.com\.co/,
  'isolated preview metadata must not canonicalize to the Production storefront');
assert.doesNotMatch(index, /\/sandbox\//,
  'root-deployed preview must not retain stale /sandbox/ paths');
assert.match(index, /storefront-homepage\.js/);
assert.match(index, /href=["']\/storefront-reference-demo\.css["']/,
  'the isolated Sandbox visual preview must load the design-reference stylesheet');
assert.match(index, /href=["']\\/storefront-unified-experience\\.css["']/,
  'the isolated preview must load the same final visual layer as the full Sandbox storefront');
assert.ok(index.indexOf('storefront-unified-experience.css') > index.indexOf('storefront-ruby.css'),
  'the unified visual layer must load after the Ruby design tokens');
for (const selector of ['#contactanos.footer', '#contactanos .footerFeature', '#orderSuccess .orderSuccessBox', '#orderSuccess .orderSuccessBox button']) {
  assert.ok(unifiedCss.includes(selector), 'unified storefront CSS must cover ' + selector);
}
assert.match(unifiedCss, /--sirevya-ruby:\\s*#7b1730/);
assert.match(unifiedCss, /@media \\(max-width: 760px\\)/);

assert.match(index, /src=["']\/storefront-reference-demo\.js["']/,
  'the isolated Sandbox visual preview must load the reference-only demo enhancer');
assert.match(index, /href=["']\/catalog-price-filter\.css["']/,
  'the isolated Sandbox catalog must load the COP price filter styles');
assert.match(index, /src=["']\/catalog-price-filter\.js["']/,
  'the isolated Sandbox catalog must load the reusable COP price filter module');
assert.match(index, /src=["']\/catalog-price-filter-integration\.js["']/,
  'the isolated Sandbox catalog must load the adapter for its existing product predicate');
assert.match(priceFilterIntegration, /environment !== 'sandbox'/,
  'the catalog price filter adapter must refuse to mount outside the explicit Sandbox environment');
assert.match(priceFilterIntegration, /productPublicUnitPrice/,
  'the price filter must use the active public/promotion price from the real catalog');
assert.match(priceFilterIntegration, /productMatchesCommercialFilters/,
  'the price filter must compose with the existing catalog predicate instead of replacing it');
assert.match(priceFilterIntegration, /global\.render\(\)/,
  'a filter change must re-render the existing catalog');
assert.doesNotMatch(priceFilterIntegration, /\bfetch\s*\(|\.rpc\s*\(|localStorage|sessionStorage/,
  'the filter adapter must not make backend calls or store browser data');
assert.match(priceFilterCss, /sirevya-price-filter/);
assert.match(priceFilterJs, /SirevyaCatalogPriceFilter/);
assert.match(referenceJs, /Moda íntima/);
assert.match(referenceJs, /addTopNavigation/,
  'the reference demo must render the top category and editorial navigation');

assert.match(referenceJs, /addDemoHeader/,
  'the reference demo must render the brand, search, favorites and cart header');
assert.match(referenceJs, /homepageDemoSearch/);
assert.ok(referenceJs.includes('card.hidden = !visible'), 'demo search filters only the illustrative sample cards locally');
assert.ok(referenceJs.includes('tile.hidden = !visible'), 'demo search filters the illustrative category tiles locally');
for (const forbidden of ['fetch(', 'localStorage', 'sessionStorage', 'sb.rpc', 'addToCart', 'checkoutConfirmBtn']) {
  assert.equal(referenceJs.includes(forbidden), false, 'the design-only demo must not invoke ' + forbidden);
}
assert.ok(referenceCss.includes('homepage-demo-product-card[hidden]'));
assert.ok(referenceCss.includes('homepage-demo-category-tile[hidden]'));
assert.ok(referenceJs.includes('reference-hero-model.webp'), 'the demo hero uses the supplied reference model crop');
assert.ok(referenceJs.includes("'/assets/reference-demo/reference-hero-model.webp'"), 'the root Preview path must resolve after the builder removes the /sandbox/ prefix');
assert.ok(referenceCss.includes("url('/assets/reference-demo/category-product-atlas.webp')"), 'the reference category atlas must resolve at the isolated Preview root');
assert.equal(referenceCss.includes("url('/sandbox/assets/reference-demo/category-product-atlas.webp')"), false);

assert.ok(referenceJs.includes('sequence.replaceChildren(...lines.map'), 'the demo ticker is replaced with safe reference copy');
assert.match(referenceCss, /homepage-demo-header-search/);
assert.match(referenceCss, /homepage-demo-header-actions/);
assert.ok(referenceCss.includes('category-product-atlas.webp'), 'category and product cards use the reference image atlas');
assert.match(referenceCss, /background-position:100% 100%/);
assert.ok(referenceCss.includes('body.sirevya-homepage-demo-mode .top'), 'the original catalog header is hidden only in visual demo mode');
assert.match(referenceJs, /addTrustStrip/, 'the reference demo must render the four store-service benefits');
assert.ok(referenceJs.includes("root.dataset.demoFavoritesOnly === 'true'"), 'favorites-only mode is explicit demo state');
assert.match(referenceJs, /homepageDemoNoResults/);
assert.ok(referenceCss.includes('.homepage-demo-no-results'), 'empty filter results have a visible state');
assert.match(referenceJs, /applyDemoFilters/,
  'the visual demo must support category, query and favorites filtering together');
assert.ok(referenceJs.includes('dataset.demoProductCategory'), 'sample cards have stable demo category keys');
assert.ok(referenceJs.includes('data-demo-view-product'), 'sample product cards expose a quick detail view');
assert.ok(referenceJs.includes('homepageDemoProductDialog'), 'quick view uses an accessible dialog');
assert.ok(referenceJs.includes('showModal'), 'quick view opens as a native modal dialog when supported');
assert.match(referenceCss, /homepage-demo-product-dialog/);
assert.match(referenceCss, /homepage-demo-view-details/);
assert.match(referenceCss, /homepage-demo-search-clear/);
assert.match(referenceJs, /addDemoFavorites/,
  'demo product cards must provide working local wishlist controls');
assert.match(referenceJs, /aria-pressed/);
assert.match(referenceCss, /homepage-demo-favorite/);
for (const label of ['Envíos', 'Pagos', 'Compra segura', 'Atención']) {
  assert.ok(referenceJs.includes(label), 'trust strip must include ' + label);
}
assert.match(referenceCss, /homepage-demo-top-nav/);
assert.match(referenceCss, /homepage-demo-trust-strip/);
assert.match(referenceCss, /homepage-demo-product-art--reference-3/,
  'product placeholders must have four distinct visual treatments');
for (const label of ['Corsets', 'Lencería', 'Bodys', 'Conjuntos', 'Novedades']) {
  assert.ok(referenceJs.includes(label), 'reference demo must include ' + label);
}
assert.match(referenceJs, /isSandboxDemo/);
assert.ok(referenceJs.includes("document.readyState === 'loading' || document.readyState === 'interactive'"),
  'the demo enhancer waits for the homepage renderer before applying its visual overrides');
assert.match(referenceJs, /marker !== 'sandbox'/,
  'the demo enhancer must refuse to run outside the explicit Sandbox marker');
assert.match(referenceCss, /body\.sirevya-reference-layout/);
assert.match(referenceCss, /#7b1730/);
assert.match(referenceCss, /@media \(max-width: 760px\)/,
  'reference styling must include a mobile layout');
assert.match(referenceCss, /prefers-reduced-motion: reduce/);
assert.doesNotMatch(referenceJs, /\$\s?\d|Pagar pedido|Comprar ahora|checkout/,
  'the reference preview must not invent prices or purchase actions');
assert.match(index, /storefront-homepage\.css/);
assert.match(homepageJs, /visual-demo=1/, 'the visual demo remains explicitly query-addressable');
assert.match(homepageJs, /renderVisualDemoHomepage/);
assert.match(homepageJs, /hostname === 'sandbox-preview\.sirevya-sandbox-preview\.pages\.dev'/,
  'the isolated preview origin must open the full visual demo without a query parameter');
assert.doesNotMatch(homepageJs, /hnlbbtnfmbnbkcgegufa/);
assert.doesNotMatch(homepageJs, /\/sandbox\//);
assert.match(homepageCss, /homepage-demo-category-grid/);
assert.match(homepageCss, /sirevya-homepage-demo-mode/);
assert.equal(manifest.id, '/');
assert.equal(manifest.start_url, '/?visual-demo=1');
assert.equal(manifest.scope, '/');
assert.equal(manifest.theme_color, '#7b1730',
  'the PWA browser chrome must use the approved Sirevya ruby');
assert.match(index, /<meta\s+name=["']theme-color["']\s+content=["']#7b1730["']/i,
  'the browser theme-color must match the ruby PWA manifest');
assert.match(robots, /Disallow: \//);
assert.match(headers, /X-Robots-Tag: noindex, nofollow, noarchive/);
assert.match(headers, /Cache-Control: no-store/);
assert.ok(exists('assets/homepage-demo-hero.webp'), 'the generated editorial hero must be included');
assert.ok(exists('preguntas-frecuentes.html') || exists('preguntas-frecuentes/index.html'),
  'public help page should remain available in the isolated preview');
assert.ok(!exists('admin.html'), 'private admin HTML must never be packaged');
assert.ok(!exists('admin-wompi-recovery.html'), 'private Wompi recovery panel must never be packaged');
assert.ok(!fs.readdirSync(root, { withFileTypes: true }).some(entry => entry.name.startsWith('.env')),
  'environment files must never be packaged');

function listFiles(dir, prefix = '') {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const relative = path.posix.join(prefix, entry.name);
    return entry.isDirectory() ? listFiles(path.join(dir, entry.name), relative) : [relative];
  });
}
const packagedFiles = listFiles(root);
assert.ok(!packagedFiles.some(file => /(^|\/)[^/]*(admin|recovery|debug|secret|credential|private)/i.test(file)),
  'no private/admin/recovery/debug/secret file may enter the preview bundle');
assert.ok(!packagedFiles.some(file => /(^|\/)(functions|migrations|seeds|tests|scripts)\//i.test(file)),
  'server-side code, migration history and tests must stay out of the public static bundle');
for (const file of packagedFiles) {
  if (!/\.(html|js|css|json|webmanifest|txt|xml|svg|md)$/i.test(file)) continue;
  const source = read(file);
  assert.doesNotMatch(source, /hnlbbtnfmbnbkcgegufa|sirevya\.com\.co/,
    'no packaged text file may contain the Production project ID or public domain: ' + file);
}

console.log('PASS sandbox_preview_build_regression: isolated root paths, Sandbox-only Supabase, no Production origin, default visual demo, noindex headers, recursive private-file exclusion, no Production origin, and complete visual assets.');
