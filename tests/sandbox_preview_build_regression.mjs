import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(process.cwd(), 'dist', 'sandbox-preview');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const exists = file => fs.existsSync(path.join(root, file));
const index = read('index.html');
const manifest = JSON.parse(read('manifest.webmanifest'));
const previewBuilder = fs.readFileSync('scripts/build_sandbox_preview.mjs', 'utf8');
const commerceBuilder = fs.readFileSync('scripts/build_sandbox_commerce.mjs', 'utf8');
const previewWorkflow = fs.readFileSync('.github/workflows/sandbox-preview-deploy.yml', 'utf8');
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
const healthPage = read('catalog-health-preview.html');
const healthInit = read('catalog-health-preview.js');
const healthModule = read('catalog-health-panel.js');
const previewToolsCss = read('preview-tools.css');
const homepageControlsPage = read('homepage-controls-preview.html');
const homepageControlsJs = read('homepage-controls-preview.js');
const homepageControlsCss = read('homepage-controls-preview.css');
const fixtureBlock = index.match(/<script\s+type=["']application\/json["']\s+id=["']sirevya-preview-demo-catalog["']>([\s\S]*?)<\/script>/i);
assert.ok(fixtureBlock, 'the offline Preview must embed the DEMO fixture as inert JSON');
const demoFixture = JSON.parse(fixtureBlock[1]);
assert.equal(demoFixture.label, 'DEMO');
assert.equal(demoFixture.currency, 'COP');
assert.equal(demoFixture.products.length, 4);
assert.deepEqual(demoFixture.products.map(product => product.category), ['corsets', 'lenceria', 'bodys', 'conjuntos']);
assert.ok(demoFixture.products.every(product => product.is_demo === true && product.id.startsWith('DEMO-')
  && Number.isInteger(product.price_cop) && product.price_cop > 0
  && product.image_asset === '/assets/reference-demo/category-product-atlas.webp'));
assert.match(index, /name=["']sirevya-build-target["'] content=["']preview-offline["']/i);
assert.doesNotMatch(index, /visual-demo=1/,
  'the offline fixture is selected by a compiled target, not by a URL query string');
assert.doesNotMatch(commerceBuilder, /sirevya_preview_demo_catalog|storefront-reference-demo/,
  'the connected Sandbox commerce builder must not copy or inject the offline demo fixture or enhancer');
assert.match(previewBuilder, /tests['"], ['"]fixtures['"], ['"]sirevya_preview_demo_catalog\.json/,
  'only the offline Preview builder reads the synthetic catalog fixture');
assert.match(previewWorkflow, /- sandbox\/chatgpt-admin-save-confirmation-20261209/,
  'the PR #187 base branch can build an isolated preview artifact');
assert.match(previewWorkflow, /- sandbox\/sirevya-issue179-closeout-20261209/,
  'the current PR #187 head can build an isolated preview artifact');
assert.match(previewWorkflow, /- assist\/sirevya-visible-completion-20261209-v2/,
  'the independent visible-completion branch can build an isolated preview artifact');
assert.match(previewWorkflow, /if: github\.event_name == 'workflow_dispatch' && \(github\.ref == 'refs\/heads\/assist\/sirevya-isolated-preview-build-20261208' \|\| github\.ref == 'refs\/heads\/sandbox\/sirevya-issue179-closeout-20261209' \|\| github\.ref == 'refs\/heads\/assist\/sirevya-visible-completion-20261209-v2'\)/,
  'deployment is manual and limited to explicitly approved isolated preview source branches');
assert.match(previewWorkflow, /environment: sandbox-preview/);
assert.match(previewWorkflow, /command: pages deploy dist\/sandbox-preview --project-name sirevya-sandbox-preview --branch sandbox-preview/,
  'manual deployment targets only the dedicated Sandbox Pages project and stable preview branch');
assert.match(previewWorkflow, /CLOUDFLARE_API_TOKEN[\s\S]*?CLOUDFLARE_ACCOUNT_ID/,
  'deployment fails closed when either scoped Cloudflare secret is missing');
assert.equal(exists('catalog-price-filter.js'), true);
assert.equal(exists('catalog-price-filter.css'), true);
assert.equal(exists('catalog-price-filter-integration.js'), true);
assert.equal(exists('storefront-unified-experience.css'), true,
  'the isolated preview must package the final footer and order-confirmation visual layer');
assert.equal(exists('assets/reference-demo/reference-hero-model.webp'), true,
  'the isolated preview must include the hero model image from the approved design reference');
assert.equal(exists('assets/reference-demo/category-product-atlas.webp'), true,
  'the isolated preview must include the category/product image atlas');
assert.equal(exists('catalog-health-preview.html'), true,
  'the isolated preview must include a standalone read-only catalog-health route');
assert.equal(exists('catalog-health-panel.js'), true,
  'only the reusable health module, not the admin page, is copied into the preview');
assert.equal(exists('homepage-controls-preview.html'), true,
  'the isolated Preview includes a separate local homepage-controls prototype');
const approvedHero = fs.readFileSync(path.join(root, 'assets/homepage-demo-hero.webp'));
assert.equal(createHash('sha256').update(approvedHero).digest('hex'), '38f0f2177d6fea6ed415fbd258f310215003007c19399de2eb8bbc476b76e1c1',
  'the root preview must preserve the final hero image from #168');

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
assert.match(index, /Content-Security-Policy["'] content=["'][^"]*connect-src 'none'/i,
  'the storefront Preview must block remote connections, external images and form submissions');
assert.match(index, /script-src 'self' 'unsafe-inline'/i,
  'the Preview must allow only its own scripts and inline app code, not CDN JavaScript');
assert.doesNotMatch(index, /cdn\.jsdelivr\.net|rel=["'][^"']*\b(?:preconnect|dns-prefetch)\b/i,
  'the standalone visual preview must not load or preconnect to remote libraries');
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
assert.match(index, /href=["']\/storefront-unified-experience\.css["']/,
  'the isolated preview must load the final unified storefront styles');
assert.ok(index.indexOf('storefront-unified-experience.css') > index.indexOf('storefront-commerce-unified.css'),
  'the unified visual layer must load after the existing commerce styles');
for (const selector of ['#contactanos.footer', '#contactanos .footerFeature', '#orderSuccess .orderSuccessBox', '#orderSuccess .orderSuccessBox button']) {
  assert.ok(unifiedCss.includes(selector), 'the final visual layer must cover ' + selector);
}
assert.match(unifiedCss, /--sirevya-ruby:\s*#7b1730/);
assert.match(unifiedCss, /@media\s*\(max-width:\s*760px\)/);
assert.match(unifiedCss, /prefers-reduced-motion:\s*reduce/);
assert.doesNotMatch(unifiedCss, /\bfetch\s*\(|\.rpc\s*\(|localStorage|sessionStorage/,
  'the stylesheet must not add behavior or browser storage');
assert.match(index, /src=["']\/storefront-reference-demo\.js["']/,
  'the isolated Sandbox visual preview must load the reference-only demo enhancer');
assert.match(index, /href=["']\/catalog-price-filter\.css["']/,
  'the isolated Sandbox catalog must load the COP price filter styles');
assert.match(index, /src=["']\/catalog-price-filter\.js["']/,
  'the isolated Sandbox catalog must load the reusable COP price filter module');
assert.match(index, /src=["']\/catalog-price-filter-integration\.js["']/,
  'the isolated Sandbox catalog must load the adapter for its existing product predicate');
assert.match(index, /href=["']\/catalog-health-preview\.html["']/,
  'the storefront preview must link to the isolated empty health panel');
assert.match(index, /href=["']\/preview-tools\.css["']/);
assert.match(healthPage, /name=["']sirevya-environment["'] content=["']sandbox["']/i);
assert.match(healthPage, /name=["']robots["'] content=["']noindex,nofollow["']/i);
assert.match(healthPage, /Content-Security-Policy["'] content=["']connect-src 'none'/i);
assert.match(healthPage, /sin conexión a tienda, pedidos o pagos/i);
assert.match(healthInit, /products:\s*\[\]/,
  'the health panel preview must mount an empty dataset rather than invented or remote product data');
assert.doesNotMatch(healthPage + healthInit, /https?:\/\/|\bfetch\s*\(|\.rpc\s*\(|localStorage|sessionStorage|wompi|checkout|<form\b/i,
  'the standalone health-panel preview has no remote data, payment, checkout or browser-storage behavior');
assert.match(healthModule, /invalid_image/,
  'the health module must expose the hardened image-reference classification');
assert.match(previewToolsCss, /sirevya-preview-tools-link/);
assert.match(previewToolsCss, /#inicio #error/,
  'the design-only Preview must not show the normal catalog-network error banner');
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
assert.match(referenceJs, /Siéntete/);
assert.match(referenceJs, /addTopNavigation/,
  'the reference demo must render the top category and editorial navigation');

assert.match(referenceJs, /addDemoHeader/,
  'the reference demo must render the brand, search and informational cart header');
assert.match(referenceJs, /readPreviewDemoCatalog/);
assert.match(referenceJs, /addPreviewDemoCatalog/);
assert.match(referenceJs, /homepage-demo-product-price/);
assert.match(referenceJs, /badge\.textContent = 'DEMO'/,
  'each synthetic card keeps its visible DEMO badge');
assert.match(referenceJs, /badge\.setAttribute\('aria-label', 'Producto de demostración, no disponible para compra'\)/,
  'the DEMO badge also identifies synthetic products to assistive technology');
assert.match(referenceJs, /price\.textContent = '\$' \+ amount \+ ' COP'/,
  'the sample price remains clean rather than duplicating the DEMO badge text');
assert.match(referenceJs, /Ficha sintética DEMO\. La imagen y el precio son de muestra; no hay inventario ni compra disponible\./,
  'the detail view explicitly warns that its displayed price is synthetic and cannot be purchased');
assert.match(referenceJs, /disablePreviewContactLinks/,
  'the visible WhatsApp icon must not open a real contact from the offline Preview');
assert.doesNotMatch(referenceJs, /visual-demo=1|query\.get\(['"]visual-demo['"]\)/,
  'the visual enhancer must not be activated through a query parameter');
assert.match(referenceJs, /homepageDemoSearch/);
assert.ok(referenceJs.includes('card.hidden = !visible'), 'demo search filters only the illustrative sample cards locally');
assert.ok(referenceJs.includes('tile.hidden = !visible'), 'demo search filters the illustrative category tiles locally');
for (const forbidden of ['fetch(', 'sessionStorage', 'sb.rpc', 'addToCart', 'checkoutConfirmBtn']) {
  assert.equal(referenceJs.includes(forbidden), false, 'the design-only demo must not invoke ' + forbidden);
}
assert.match(referenceJs, /sirevya\.homepage-config-preview\.v1/,
  'the storefront may read only the namespaced local settings from its separate Preview configurator');
assert.match(referenceJs, /SAFE_DEMO_IMAGES/,
  'local configuration image paths are restricted to bundled Sandbox assets');
assert.match(homepageControlsPage, /name=["']sirevya-environment["'] content=["']sandbox["']/i);
assert.match(homepageControlsPage, /connect-src 'none'/i);
assert.match(homepageControlsPage, /noindex,nofollow/i);
assert.match(homepageControlsPage, /Prototipo local · sin tienda real/);
assert.match(homepageControlsPage, /banner principal \(slider\)/i);
assert.match(homepageControlsPage, /Explora por categoría/i);
assert.match(homepageControlsPage, /Secciones de portada/i);
assert.match(homepageControlsPage, /Estilo general/i);
assert.match(homepageControlsJs, /localStorage\.setItem\(SETTINGS_KEY/);
assert.match(homepageControlsPage, /no se envían a Producción ni al administrador real/i);
assert.doesNotMatch(homepageControlsJs, /\bfetch\s*\(|\.rpc\s*\(|https?:\/\/|wompi|checkout|addToCart/i,
  'the separate configurator must remain local-only and unconnected to commerce or remote data');
assert.match(homepageControlsCss, /@media \(max-width:600px\)/);
assert.ok(referenceCss.includes('homepage-demo-product-card[hidden]'));
assert.ok(referenceCss.includes('homepage-demo-category-tile[hidden]'));
assert.ok(referenceJs.includes('homepage-demo-hero.webp'), 'the demo hero uses the final corrected image from #168');
assert.ok(referenceJs.includes("'/assets/homepage-demo-hero.webp'"), 'the corrected root hero path must resolve in the isolated Preview');
assert.ok(referenceCss.includes("url('/assets/reference-demo/category-product-atlas.webp')"), 'the reference category atlas must resolve at the isolated Preview root');
assert.equal(referenceCss.includes("url('/sandbox/assets/reference-demo/category-product-atlas.webp')"), false);

assert.ok(referenceJs.includes('sequence.replaceChildren(...lines.map'), 'the demo ticker is replaced with safe reference copy');
assert.match(referenceCss, /homepage-demo-header-search/);
assert.match(referenceCss, /homepage-demo-header-actions/);
assert.ok(referenceCss.includes('category-product-atlas.webp'), 'category and product cards use the reference image atlas');
assert.match(referenceCss, /background-position:100% 100%/);
assert.ok(referenceCss.includes('body.sirevya-homepage-demo-mode .top'), 'the original catalog header is hidden only in visual demo mode');
assert.match(referenceJs, /addTrustStrip/, 'the reference demo must render the four store-service benefits');
assert.doesNotMatch(referenceJs, /demoFavoritesOnly|data-demo-favorite|demo-header-favorites|addDemoFavorites/,
  'the offline Preview has no personal favorite state, control or action');
assert.match(referenceJs, /homepageDemoNoResults/);
assert.ok(referenceCss.includes('.homepage-demo-no-results'), 'empty filter results have a visible state');
assert.match(referenceJs, /applyDemoFilters/,
  'the visual demo must support category and search filtering together');
assert.ok(referenceJs.includes('dataset.demoProductCategory'), 'sample cards have stable demo category keys');
assert.ok(referenceJs.includes('data-demo-view-product'), 'sample product cards expose a quick detail view');
assert.ok(referenceJs.includes('homepageDemoProductDialog'), 'quick view uses an accessible dialog');
assert.ok(referenceJs.includes('showModal'), 'quick view opens as a native modal dialog when supported');
assert.match(referenceCss, /homepage-demo-product-dialog/);
assert.match(referenceCss, /homepage-demo-view-details/);
assert.match(referenceCss, /homepage-demo-search-clear/);
assert.match(referenceJs, /addDemoProductDetails/,
  'demo product cards retain the existing local quick-detail interaction');
assert.match(referenceJs, /addCatalogToolbar/,
  'the visual demo must retain the category, sort and clear controls recovered from #168');
assert.match(referenceJs, /data-demo-toolbar-category/);
assert.match(referenceJs, /data-demo-toolbar-sort/);
assert.match(referenceJs, /data-demo-clear-filters/);
assert.match(referenceJs, /addBackToTop/);
assert.match(referenceCss, /homepage-demo-catalog-toolbar/);
assert.match(referenceCss, /homepage-demo-back-to-top/);
assert.match(referenceJs, /aria-pressed/);
assert.doesNotMatch(referenceCss, /homepage-demo-favorite/,
  'the offline Preview contains no stale personal-heart styling');
for (const label of ['Envíos', 'Pagos', 'Compra segura', 'Atención']) {
  assert.ok(referenceJs.includes(label), 'trust strip must include ' + label);
}
assert.match(referenceCss, /homepage-demo-top-nav/);
assert.match(referenceCss, /homepage-demo-trust-strip/);
assert.doesNotMatch(referenceCss, /body\.sirevya-homepage-demo-mode \.jmTicker\s*\{\s*display\s*:\s*none/i,
  'the reference ticker must remain visible');
assert.doesNotMatch(referenceCss, /body\.sirevya-homepage-demo-mode \.waHelpFloat\s*,/i,
  'the WhatsApp visual must not be hidden with the other real-contact links');
assert.match(referenceCss, /homepage-demo-catalog-grid/);
assert.match(referenceCss, /homepage-demo-product-badge/);
assert.match(referenceCss, /homepage-demo-product-art--reference-3/,
  'product placeholders must have four distinct visual treatments');
for (const label of ['Corsets', 'Lencería', 'Bodys', 'Conjuntos', 'Novedades']) {
  assert.ok(referenceJs.includes(label), 'reference demo must include ' + label);
}
assert.match(referenceJs, /isSandboxDemo/);
assert.ok(referenceJs.includes("document.readyState === 'loading' || document.readyState === 'interactive'"),
  'the demo enhancer waits for the homepage renderer before applying its visual overrides');
assert.match(referenceJs, /marker === 'sandbox'/,
  'the demo enhancer must require the explicit Sandbox environment marker');
assert.match(referenceJs, /target === 'preview-offline'.*robots === 'noindex,nofollow'/,
  'the visual enhancer must require the compiled offline target and noindex marker');
assert.match(referenceCss, /body\.sirevya-reference-layout/);
assert.match(referenceCss, /#7b1730/);
assert.match(referenceCss, /@media \(max-width: 760px\)/,
  'reference styling must include a mobile layout');
assert.match(referenceCss, /body\.sirevya-reference-layout #homepageCategoryTiles/,
  'reference layout must override the source catalog grid with explicit desktop and mobile columns');
assert.match(referenceCss, /homepage-demo-category-copy \{ left:12px; right:42px; \}/,
  'mobile category labels must not collide with their action arrows');
assert.match(referenceCss, /prefers-reduced-motion: reduce/);
assert.doesNotMatch(referenceJs, /\$\s?\d|Pagar pedido|Comprar ahora|checkout/,
  'the reference preview must not invent prices or purchase actions');
assert.match(index, /storefront-homepage\.css/);
assert.match(homepageJs, /renderVisualDemoHomepage/);
assert.match(homepageJs, /buildTarget === 'preview-offline'/,
  'the isolated Sandbox bundle must open the visual demo only for its compiled Preview target');
assert.doesNotMatch(homepageJs, /visual-demo=1/);
assert.doesNotMatch(index, /supabase\.createClient\(/,
  'the isolated preview must not initialize the remote Supabase SDK');
assert.match(index, /const sb=\(\(\)=>\{/,
  'the storefront app must receive a local no-network client so its inline declarations can finish loading');
assert.match(index, /const SUPABASE_KEY="preview-disabled";/,
  'the preview bundle must not carry the Sandbox publishable key');
assert.doesNotMatch(index, /sb_publishable_[a-z0-9_-]+/i,
  'the preview bundle must not expose a Supabase publishable key');
assert.doesNotMatch(homepageJs, /hnlbbtnfmbnbkcgegufa/);
assert.doesNotMatch(homepageJs, /\/sandbox\//);
assert.match(homepageCss, /homepage-demo-category-grid/);
assert.match(homepageCss, /sirevya-homepage-demo-mode/);
assert.equal(manifest.id, '/');
assert.equal(manifest.start_url, '/');
assert.equal(manifest.scope, '/');
assert.equal(manifest.theme_color, '#7b1730',
  'the PWA browser chrome must use the approved Sirevya ruby');
assert.match(index, /<meta\s+name=["']theme-color["']\s+content=["']#7b1730["']/i,
  'the browser theme-color must match the ruby PWA manifest');
assert.match(index, /href="\/assets\/pwa\/icon-192\.png"[^>]*data-sirevya-preview-favicon/,
  'the browser favicon must point at a packaged local Sirevya icon');
assert.match(robots, /Disallow: \//);
assert.match(headers, /X-Robots-Tag: noindex, nofollow, noarchive/);
assert.match(headers, /Content-Security-Policy: default-src 'self';.*connect-src 'none'/,
  'the isolated Preview must block remote data connections and form submissions');
assert.match(headers, /Cache-Control: no-store/);
assert.ok(exists('assets/homepage-demo-hero.webp'), 'the final #168 editorial hero must be included');
assert.ok(exists('assets/pwa/icon-192.png') && exists('assets/pwa/icon-512.png'),
  'the manifest icons must resolve from safe local assets');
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
  assert.doesNotMatch(source, /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\bsb_secret_[a-z0-9_-]+|\bsk_live_[a-z0-9_-]+|\bwhsec_[a-z0-9_-]+|\bpub_prod_[a-z0-9_-]+|\bSUPABASE_SERVICE_ROLE_KEY\b/i,
    'no packaged text file may contain private keys or production credentials: ' + file);
}

console.log('PASS sandbox_preview_build_regression: isolated root paths, Sandbox-only Supabase, no Production origin, default visual demo, noindex headers, recursive private-file exclusion, no Production origin, and complete visual assets.');
