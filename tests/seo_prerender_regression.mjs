import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import {
  buildSite,
  categoryPath,
  escapeHtml,
  fetchPublicCatalog,
  mergeSitemap,
  productPath,
  PUBLIC_CATALOG_RPC,
  readPublicSupabaseConfig,
  renderCategoryPage,
  renderProductPage,
} from '../scripts/generate_product_seo.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixture = JSON.parse(await fs.readFile(path.join(root, 'tests/fixtures/seo_public_catalog.json'), 'utf8'));
const firstId = fixture[0].id;
const secondId = fixture[1].id;
const zeroStockRpcProductId = fixture[2].id;
const aggregateZeroId = fixture[3].id;
const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'sirevya-seo-prerender-'));
const output = path.join(tempRoot, 'site');

const homepageHtml = await fs.readFile(path.join(root, 'index.html'), 'utf8');
const homepageTitle = homepageHtml.match(/<title>([^<]+)<\/title>/i)?.[1] || '';
const homepageDescription = homepageHtml.match(/<meta name="description" content="([^"]+)"/i)?.[1] || '';
const homepageKeywords = homepageHtml.match(/<meta name="keywords" content="([^"]+)"/i)?.[1] || '';
const homepageOgTitle = homepageHtml.match(/<meta property="og:title" content="([^"]+)"/i)?.[1] || '';
const homepageTwitterTitle = homepageHtml.match(/<meta name="twitter:title" content="([^"]+)"/i)?.[1] || '';
const homepageOgDescription = homepageHtml.match(/<meta property="og:description" content="([^"]+)"/i)?.[1] || '';
const homepageTwitterDescription = homepageHtml.match(/<meta name="twitter:description" content="([^"]+)"/i)?.[1] || '';
assert.ok(homepageTitle.length >= 30 && homepageTitle.length <= 60, 'La portada debe mantener un title SEO legible.');
assert.match(homepageTitle, /corsets, bodys y moda femenina/i, 'El title debe describir las categorías comerciales reales.');
assert.ok(homepageDescription.length >= 50 && homepageDescription.length <= 160, 'La descripción SEO debe respetar la longitud recomendada.');
for (const term of ['corsets', 'bodys', 'conjuntos', 'lencería']) {
  assert.ok(homepageDescription.toLocaleLowerCase('es-CO').includes(term), 'La descripción debe representar las categorías reales de Sirevya: ' + term);
}
assert.ok(homepageKeywords.split(',').filter(value => value.trim()).length <= 8, 'La lista de palabras clave no debe convertirse en una lista excesiva.');
assert.equal(homepageOgTitle, homepageTitle, 'Open Graph debe compartir el título canónico de la portada.');
assert.equal(homepageTwitterTitle, homepageTitle, 'Twitter debe compartir el título canónico de la portada.');
assert.equal(homepageOgDescription, homepageDescription, 'Open Graph debe compartir la descripción de la portada.');
assert.equal(homepageTwitterDescription, homepageDescription, 'Twitter debe compartir la descripción de la portada.');
const organizationSchemaText = homepageHtml.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/i)?.[1];
assert.ok(organizationSchemaText, 'La portada debe conservar sus datos estructurados.');
assert.equal(JSON.parse(organizationSchemaText).description, homepageDescription, 'Los datos estructurados deben reflejar la descripción SEO publicada.');

assert.equal(escapeHtml('<a & "b">'), '&lt;a &amp; &quot;b&quot;&gt;');
assert.equal(productPath(fixture[0]), `/productos/${firstId}/`);
assert.equal(PUBLIC_CATALOG_RPC, 'get_public_catalog_readonly',
  'SEO generation must only read from an explicitly read-only database RPC');
assert.throws(() => productPath({ id: '../admin.html' }), /ID de producto inválido/);

assert.equal(categoryPath('Prueba sintética'), '/categorias/prueba-sintetica/');
assert.equal(categoryPath('Body & sets'), '/categorias/body-y-sets/');
assert.throws(() => categoryPath('   '), /categoría vacía/);
assert.throws(() => categoryPath('🔥'), /slug público válido/);

const invalidCategoryProductPage = renderProductPage({ ...fixture[0], category: '🔥' });
assert.match(invalidCategoryProductPage, /<p class="category">🔥<\/p>/,
  'A product with a non-URL category label must still get a valid product page');
assert.doesNotMatch(invalidCategoryProductPage, /href="\/categorias\//,
  'An invalid category label must not create a broken category link');

assert.equal(fixture[2].quantity, 0, 'The fixture mirrors COR-038 public aggregate stock confirmed at zero.');
assert.deepEqual(fixture[2].variants, [], 'The fixture mirrors the empty variants array returned by the current read-only RPC.');
const categoryPage = renderCategoryPage('Prueba sintética', fixture);
assert.match(categoryPage, /<title>Prueba sintética \| Moda femenina en Sirevya<\/title>/);
assert.match(categoryPage, /<link rel="prefetch" href="\/">/,
  'Standalone category pages should prefetch the storefront root for a faster one-tap return to Sirevya.');
assert.match(categoryPage, /rel="canonical" href="https:\/\/sirevya\.com\.co\/categorias\/prueba-sintetica\/"/);
assert.match(categoryPage, /<span class="count">2 productos<\/span>/);
assert.match(categoryPage, /class="site-header"/, 'Reloaded category pages must use the same storefront-style header as the in-app category view.');
assert.match(categoryPage, /class="site-brand"/, 'The centered Sirevya wordmark remains visible on category pages.');
assert.match(categoryPage, /class="site-toolbar"[\s\S]*?class="filter-link"/, 'Category pages show only the product count and compact Filter action above the grid.');
assert.match(categoryPage, /abrirFiltro=1/, 'Filter on the SEO landing opens the real storefront category filter.');
assert.match(categoryPage, /sirevya-category-route-handoff/,
  'Refreshing a generated category landing hands off to the real storefront shell instead of leaving a static duplicate catalog.');
assert.match(categoryPage, /__sirevya_category_path/,
  'The category handoff carries the exact category slug into the live storefront router.');
assert.match(categoryPage, /abrirMenu=1[\s\S]*?abrirBusqueda=1[\s\S]*?abrirCarrito=1/, 'Header actions continue into the real storefront controls.');
assert.match(categoryPage, /object-fit:cover;object-position:50% 28%/,
  'SEO category product photos use the same full-card crop as the in-app category view.');
assert.match(categoryPage, /\.card\.is-visible \.visual img\{animation:none!important;transform:none!important\}/,
  'Reloading a category landing must keep images in the same position without a zoom entrance.');
assert.doesNotMatch(categoryPage, /SIREVYA · MODA FEMENINA|Volver a la tienda/, 'Category pages do not show the redundant eyebrow or standalone back header.');
assert.doesNotMatch(categoryPage, /<h1>Prueba sintética<\/h1>/, 'The category name remains semantic but is not displayed as a large title.');
assert.match(categoryPage, /\.card a:focus-visible/,
  'Category landing links must expose a visible keyboard focus indicator');
assert.match(categoryPage, /href="\/\?producto=11111111-1111-4111-8111-111111111111&amp;__sirevya_category_path=prueba-sintetica"/,
  'Selecting a category product must open the store purchase panel directly while preserving its category context.');
assert.match(categoryPage, /href="\/\?producto=22222222-2222-4222-8222-222222222222&amp;__sirevya_category_path=prueba-sintetica"/);
assert.match(categoryPage, /Producto sin imagen/);
assert.doesNotMatch(categoryPage, /NO_PUBLICAR_CAMPOS_AJENOS|javascript:alert/);
const productPage = renderProductPage(fixture[0]);
const directPurchaseUrl = `/?producto=${encodeURIComponent(firstId)}&categoria=${encodeURIComponent(fixture[0].category)}`;
const directPurchaseAttributeUrl = directPurchaseUrl.replaceAll('&', '&amp;');
assert.ok(productPage.includes(`http-equiv="refresh" content="0;url=${directPurchaseAttributeUrl}"`),
  'Legacy indexed product pages must immediately redirect to the existing product purchase panel.');
const directPurchaseScriptUrl = directPurchaseUrl.replaceAll('&', '\\u0026');
assert.ok(productPage.includes(`window.location.replace("${directPurchaseScriptUrl}")`),
  'Product SEO pages must not render a second purchase step before the store modal.');
assert.doesNotMatch(productPage, /Ver producto y comprar|Seguir comprando/,
  'The redundant two-button intermediate page must be removed.');
assert.ok(productPage.includes(`rel="canonical" href="https://sirevya.com.co/productos/${firstId}/"`),
  'Keep the SEO canonical product URL while redirecting shoppers to the live purchase panel.');
const categorySchemaText = categoryPage.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1];
assert.ok(categorySchemaText, 'category page must expose JSON-LD');
const categorySchema = JSON.parse(categorySchemaText);
assert.equal(categorySchema['@type'], 'CollectionPage');
assert.equal(categorySchema.mainEntity.numberOfItems, 2);
assert.equal(categorySchema.mainEntity.itemListElement[0].item.name, fixture[0].name);
assert.equal(categorySchema.mainEntity.itemListElement[0].item.sku, fixture[0].code);
assert.equal(categorySchema.mainEntity.itemListElement[0].item.offers.price, '69900');
assert.equal(categorySchema.mainEntity.itemListElement[0].item.offers.priceCurrency, 'COP');
assert.equal(categorySchema.mainEntity.itemListElement[0].item.offers.url, `https://sirevya.com.co/productos/${firstId}/`);
assert.equal(categorySchema.mainEntity.itemListElement[1].item.offers, undefined,
  'Products without a valid public price must not receive invented structured offers');
assert.equal(categorySchema.breadcrumb.itemListElement[1].name, 'Prueba sintética');
assert.throws(() => renderCategoryPage('Categoría vacía', fixture), /sin productos públicos/);
assert.throws(() => renderCategoryPage('Prueba sintética', null), /arreglo de productos/);

const largeCategoryProducts = Array.from({ length: 61 }, (_, index) => ({
  ...fixture[0],
  id: '30000000-0000-4000-8000-' + String(index + 1).padStart(12, '0'),
  name: 'Producto SEO ' + (index + 1),
}));
const largeCategoryPage = renderCategoryPage('Prueba sintética', largeCategoryProducts);
const largeCategorySchemaText = largeCategoryPage.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1];
const largeCategorySchema = JSON.parse(largeCategorySchemaText);
assert.equal(largeCategorySchema.mainEntity.numberOfItems, 60,
  'The category ItemList schema must match the 60 products shown on the page');
assert.equal((largeCategoryPage.match(/class="card"/g) || []).length, 60);
assert.match(largeCategoryPage, /Mostrando 60 de 61 productos/);
assert.match(largeCategoryPage, /href="\/\?__sirevya_category_path=prueba-sintetica"/);

const config = readPublicSupabaseConfig(`const SUPABASE_URL='https://project.example.supabase.co';\nconst SUPABASE_KEY='anon-public-test-key';`);
assert.deepEqual(config, { url: 'https://project.example.supabase.co', anonKey: 'anon-public-test-key' });
assert.throws(() => readPublicSupabaseConfig(`const SUPABASE_URL='http://project.example.supabase.co'; const SUPABASE_KEY='x';`), /HTTPS esperado/);

const pagedRows = [
  { id: '11111111-1111-4111-8111-111111111111' },
  { id: '22222222-2222-4222-8222-222222222222' },
  { id: '33333333-3333-4333-8333-333333333333' },
];
const requestedRanges = [];
const loadedRows = await fetchPublicCatalog({
  url: 'https://project.example.supabase.co',
  anonKey: 'public-test-key',
  pageSize: 2,
  maxRows: 10,
  fetchImpl: async (url, options) => {
    assert.equal(url, 'https://project.example.supabase.co/rest/v1/rpc/get_public_catalog_readonly');
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'error');
    assert.equal(options.body, '{}');
    assert.equal(options.headers.apikey, 'public-test-key');
    assert.equal(options.headers.authorization, 'Bearer public-test-key');
    const range = options.headers.range;
    requestedRanges.push(range);
    const [start, end] = range.split('-').map(Number);
    const batch = pagedRows.slice(start, end + 1);
    const last = start + batch.length - 1;
    return new Response(JSON.stringify(batch), {
      status: 200,
      headers: { 'content-range': batch.length ? `${start}-${last}/${pagedRows.length}` : `*/${pagedRows.length}` },
    });
  },
});
assert.deepEqual(loadedRows, pagedRows);
assert.deepEqual(requestedRanges, ['0-1', '2-3']);

const clampedRanges = [];
const clampedRows = await fetchPublicCatalog({
  url: 'https://project.example.supabase.co',
  anonKey: 'public-test-key',
  pageSize: 2,
  maxRows: 10,
  fetchImpl: async (_url, options) => {
    const range = options.headers.range;
    clampedRanges.push(range);
    const start = Number(range.split('-')[0]);
    const batch = pagedRows.slice(start, start + 1);
    return new Response(JSON.stringify(batch), {
      status: 200,
      headers: { 'content-range': `${start}-${start + batch.length - 1}/${pagedRows.length}` },
    });
  },
});
assert.deepEqual(clampedRows, pagedRows);
assert.deepEqual(clampedRanges, ['0-1', '1-2', '2-3']);

const missingReadOnlyRpc = await fetchPublicCatalog({
  url: 'https://project.example.supabase.co',
  anonKey: 'public-test-key',
  fetchImpl: async url => {
    assert.equal(url, 'https://project.example.supabase.co/rest/v1/rpc/get_public_catalog_readonly');
    return new Response('not found', { status: 404 });
  },
}).catch(error => error);
assert.match(missingReadOnlyRpc.message, /HTTP 404/,
  'If the explicitly read-only catalog RPC is not provisioned, SEO build must fail closed without falling back to the mutating RPC');

const missingRange = await fetchPublicCatalog({
  url: 'https://project.example.supabase.co',
  anonKey: 'public-test-key',
  pageSize: 2,
  maxRows: 10,
  fetchImpl: async () => new Response(JSON.stringify(pagedRows.slice(0, 1)), { status: 200 }),
}).catch(error => error);
assert.match(missingRange.message, /no confirmó el conteo exacto/);

const onePageOnly = await fetchPublicCatalog({
  url: 'https://project.example.supabase.co',
  anonKey: 'public-test-key',
  pageSize: 2,
  maxRows: 10,
  fetchImpl: async () => new Response(JSON.stringify(pagedRows), { status: 200 }),
}).catch(error => error);
assert.match(onePageOnly.message, /no paginada/);

const rendered = renderProductPage(fixture[0]);
assert.match(rendered, new RegExp(`<title>Cinturilla &lt; edición &amp; cómoda \\| Sirevya<\\/title>`));
const titleText = rendered.match(/<title>([^<]+)<\/title>/)?.[1];
const descriptionText = rendered.match(/<meta name="description" content="([^"]*)">/)?.[1];
assert.ok(titleText && titleText.length <= 60, 'título de ficha breve y no vacío');
assert.ok(descriptionText && descriptionText.length >= 50 && descriptionText.length <= 160, 'meta description dentro del rango comprobado');
assert.match(rendered, /<meta name="robots" content="index,follow,max-image-preview:large">/);
assert.match(rendered, new RegExp(`<link rel="canonical" href="https://sirevya\\.com\\.co/productos/${firstId}/">`));
assert.match(rendered, /<meta property="og:type" content="product">/);
assert.match(rendered, /--blush:#f8eef1/,
  'Product landing palette must follow Sirevya ruby and blush brand colors');
assert.match(rendered, /\.button:focus-visible/,
  'Product landing actions must expose a visible keyboard focus indicator');
assert.match(rendered, /<meta property="product:price:currency" content="COP">/);
assert.match(rendered, /<p class="category"><a href="\/categorias\/prueba-sintetica\/">Prueba sintética<\/a><\/p>/,
  'Product detail pages must link visitors and crawlers to the matching category landing page');
assert.match(rendered, /<meta property="product:price:amount" content="69900">/);
assert.match(rendered, /<img class="product-image"[^>]+loading="eager"/);
const r2Page = renderProductPage({ ...fixture[0], image_url: 'https://public-assets.r2.dev/product-images/look/coat%20one.webp?cache=1' });
assert.match(r2Page, /src="https:\/\/sirevya-images\.variedadesjm99\.workers\.dev\/product-images\/look\/coat%20one\.webp"/);
assert.ok(rendered.includes(`href="/?producto=${firstId}&amp;categoria=Prueba%20sint%C3%A9tica"`),
  'la ficha SEO conserva un enlace de respaldo a la compra directa y mantiene la categoría');
assert.doesNotMatch(rendered, /NO_PUBLICAR_CAMPOS_AJENOS/);
assert.doesNotMatch(rendered, /<b>/);
const jsonLdText = rendered.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1];
assert.ok(jsonLdText, 'la ficha incluye datos estructurados JSON-LD');
const jsonLd = JSON.parse(jsonLdText);
assert.equal(jsonLd['@type'], 'Product');
assert.equal(jsonLd.name, fixture[0].name);
assert.equal(jsonLd.offers.price, '69900');
assert.equal(jsonLd.offers.priceCurrency, 'COP');
assert.equal(jsonLd.offers.url, `https://sirevya.com.co/productos/${firstId}/`);
assert.equal(jsonLd.image[0], fixture[0].image_url);
assert.ok(rendered.includes('\\u003c'), 'JSON-LD protege caracteres que podrían cerrar un elemento script');

const noImagePage = renderProductPage(fixture[1]);
assert.doesNotMatch(noImagePage, /javascript:alert/);
assert.doesNotMatch(noImagePage, /property="og:image"/);
assert.doesNotMatch(noImagePage, /"offers"/);
assert.match(noImagePage, /image-placeholder/);

const baseSitemap = await fs.readFile(path.join(root, 'sitemap.xml'), 'utf8');
const combinedSitemap = mergeSitemap(baseSitemap, [
  `https://sirevya.com.co/productos/${firstId}/`,
  `https://sirevya.com.co/productos/${secondId}/`,
]);
const sitemapUrls = [...combinedSitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1]);
assert.equal(sitemapUrls.length, [...baseSitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].length + 2);
assert.equal(new Set(sitemapUrls).size, sitemapUrls.length);
assert.ok(sitemapUrls.includes(`https://sirevya.com.co/productos/${firstId}/`));
assert.ok(sitemapUrls.includes('https://sirevya.com.co/'));
assert.ok(!sitemapUrls.some(url => /(?:admin|offline|404)\.html$/i.test(url)));
assert.throws(() => mergeSitemap(baseSitemap, ['https://outside.example.test/productos/x/']), /formato canónico/);
const categorySitemap = mergeSitemap(baseSitemap, [
  'https://sirevya.com.co/productos/' + firstId + '/',
], ['https://sirevya.com.co/categorias/prueba-sintetica/']);
assert.match(categorySitemap, /<loc>https:\/\/sirevya\.com\.co\/categorias\/prueba-sintetica\/<\/loc>/);
assert.throws(() => mergeSitemap(baseSitemap, [], ['https://sirevya.com.co/categorias/../admin/']), /ruta de categoría/);
assert.throws(() => mergeSitemap(baseSitemap, [], ['https://outside.example.test/categorias/prueba/']), /ruta de categoría/);

const built = await buildSite({ root, outDir: output, products: fixture });
for (const filename of [
  'admin-notifications.js',
  'admin-push.js',
  'admin-whatsapp-handoff.js',
  'scripts/admin_csv_preview.mjs',
  'scripts/fase7_csv_preview.mjs',
  'scripts/csv_zip_images.mjs',
]) {
  assert.equal(
    await fs.readFile(path.join(output, filename), 'utf8'),
    await fs.readFile(path.join(root, filename), 'utf8'),
    `The published administrator asset and its local dependencies must be included: ${filename}`,
  );
}
assert.equal(built.productCount, 2);
// Published artifact closure: every same-origin resource referenced by the public
// shell and admin.html, and every static ES import of its module scripts, must
// exist in _site (otherwise GitHub Pages serves 404s in the admin panel).
{
  const exists = async rel => { try { await fs.stat(path.join(output, rel)); return true; } catch { return false; } };
  const pending = new Set();
  for (const htmlFile of ['index.html', 'admin.html', 'admin-homepage.html']) {
    const html = await fs.readFile(path.join(output, htmlFile), 'utf8');
    for (const match of html.matchAll(/(?:src|href)=["']([^"']+)["']/g)) {
      const ref = match[1].split(/[?#]/)[0];
      if (!ref || /^(?:[a-z]+:|\/\/|#)/i.test(ref) || /\$\{/.test(ref)) continue;
      pending.add(path.posix.normalize(ref).replace(/^\/+/, ''));
    }
  }
  const visited = new Set();
  while (pending.size) {
    const rel = pending.values().next().value;
    pending.delete(rel);
    if (visited.has(rel) || !/\.(?:m?js)$/.test(rel)) continue;
    visited.add(rel);
    assert.ok(await exists(rel), `Published module ${rel} is referenced but missing from _site`);
    const source = await fs.readFile(path.join(output, rel), 'utf8');
    for (const match of source.matchAll(/(?:^|\n)\s*(?:import|export)\s[^;'"]*?from\s+["'](\.{1,2}\/[^"']+)["']/g)) {
      pending.add(path.posix.normalize(path.posix.join(path.posix.dirname(rel), match[1])));
    }
  }
  assert.ok(visited.has('scripts/admin_csv_preview.mjs'), 'admin CSV preview module must ship with its imports');
}
assert.equal(built.excludedOutOfStockCount, 2,
  'The SEO build excludes rows with zero aggregate stock or zero available variant stock.');
await assert.rejects(fs.stat(path.join(output, 'productos', zeroStockRpcProductId, 'index.html')), error => error.code === 'ENOENT');
await assert.rejects(fs.stat(path.join(output, 'productos', aggregateZeroId, 'index.html')), error => error.code === 'ENOENT');
assert.equal(built.categoryCount, 1);
assert.equal(built.skippedCategoryCount, 0);
assert.equal(built.sitemapUrlCount,
  [...baseSitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].length + built.productCount + built.categoryCount);
assert.equal(await fs.readFile(path.join(output, `productos/${firstId}/index.html`), 'utf8'), rendered);
const builtCategoryPath = path.join(output, 'categorias', 'prueba-sintetica', 'index.html');
const builtCategoryPage = await fs.readFile(builtCategoryPath, 'utf8');
assert.equal(builtCategoryPage, categoryPage);
assert.doesNotMatch(builtCategoryPage, /COR-038|SKU-SEO-EXHAUSTED/);
const builtSitemap = await fs.readFile(path.join(output, 'sitemap.xml'), 'utf8');
assert.doesNotMatch(builtSitemap, new RegExp(zeroStockRpcProductId));
assert.doesNotMatch(builtSitemap, new RegExp(aggregateZeroId));
const builtSitemapUrls = [...builtSitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1]);
for (const filename of [
  'condiciones-compra.html',
  'envios-entregas.html',
  'informacion-pagos.html',
  'cuidado-prendas.html',
]) {
  assert.ok(builtSitemapUrls.includes(`https://sirevya.com.co/${filename}`),
    `${filename} must have its public route in the generated sitemap.`);
  assert.equal(
    await fs.readFile(path.join(output, filename), 'utf8'),
    await fs.readFile(path.join(root, filename), 'utf8'),
    `${filename} must be present in the generated artifact at its public route.`,
  );
}

const emojiOutput = path.join(tempRoot, 'emoji-category-output');
const emojiBuilt = await buildSite({
  root,
  outDir: emojiOutput,
  products: [{ ...fixture[0], category: '🔥' }],
});
assert.equal(emojiBuilt.productCount, 1);
assert.equal(emojiBuilt.categoryCount, 0);
assert.equal(emojiBuilt.skippedCategoryCount, 1);
assert.ok(await fs.stat(path.join(emojiOutput, 'productos', firstId, 'index.html')));
const emojiSitemap = await fs.readFile(path.join(emojiOutput, 'sitemap.xml'), 'utf8');
assert.doesNotMatch(emojiSitemap, /\/categorias\//,
  'A category label without a safe slug must not create a broken category route');
assert.equal(await fs.readFile(path.join(output, 'robots.txt'), 'utf8'), await fs.readFile(path.join(root, 'robots.txt'), 'utf8'));
assert.equal(await fs.readFile(path.join(output, 'CNAME'), 'utf8'), await fs.readFile(path.join(root, 'CNAME'), 'utf8'));
for (const filename of [
  'admin-dashboard-overview.css',
  'scripts/admin_catalog_backup_archive.mjs',
  'scripts/admin_catalog_backup_restore.mjs',
  'admin-dashboard-overview.js',
  'admin-sirevya-official-finish.css',
  'sirevya-catalog-filter.css',
  'sirevya-category-view-router.js',
  'sirevya-official-finish.css',
]) {
  assert.equal(await fs.readFile(path.join(output, filename), 'utf8'), await fs.readFile(path.join(root, filename), 'utf8'),
    `The live storefront/admin asset must be included in the Pages artifact: ${filename}`);
}
assert.equal(await fs.readFile(path.join(output, 'admin-homepage.html'), 'utf8'), await fs.readFile(path.join(root, 'admin-homepage.html'), 'utf8'),
  'The private Production homepage editor must be included in the Pages artifact.');
for (const filename of ['_storefront-homepage-admin.css', '_storefront-homepage-admin.js']) {
  assert.equal(await fs.readFile(path.join(output, 'admin', '_assets', filename), 'utf8'), await fs.readFile(path.join(root, 'admin', '_assets', filename), 'utf8'),
    `The Production homepage editor asset must be included: ${filename}`);
}

{
  const publishedSandbox = await fs.readFile(path.join(output, 'sandbox/index.html'), 'utf8');
  const sourceSandboxHtml = await fs.readFile(path.join(root, 'sandbox/index.html'), 'utf8');
  assert.equal(publishedSandbox, sourceSandboxHtml.replace('</head>', '<meta name="robots" content="noindex,nofollow"><meta name="sirevya-public-copy" content="sandbox-noindex">\n</head>'),
    'The Sandbox storefront copy stays complete in the Pages artifact and is marked noindex');
}
for (const filename of ['cambios-devoluciones.html', 'politica-privacidad.html', 'preguntas-frecuentes.html', 'logo-sirevya-circular.webp', 'manifest.webmanifest']) {
  assert.equal(await fs.readFile(path.join(output, 'sandbox', filename), 'utf8'), await fs.readFile(path.join(root, 'sandbox', filename), 'utf8'));
}
await assert.rejects(
  fs.stat(path.join(output, 'sandbox', 'admin-wompi-recovery.html')),
  error => error.code === 'ENOENT',
  'the admin recovery panel must not be present in the generated public Pages artifact',
);
await assert.rejects(
  fs.stat(path.join(root, 'sandbox', 'admin-wompi-recovery.html')),
  error => error.code === 'ENOENT',
  'the admin recovery panel source must not be present in the main Pages publishing tree',
);
await assert.rejects(fs.stat(path.join(output, 'sandbox/functions/wompi-expiry-reconciler/index.ts')), error => error.code === 'ENOENT');
await assert.rejects(fs.stat(path.join(output, 'sandbox/migrations/20261128230000_ignore_expired_locks_in_wompi_manual_recovery.sql')), error => error.code === 'ENOENT');
await assert.rejects(fs.stat(path.join(output, 'supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261128192407_sandbox_ignore_expired_locks_in_wompi_manual_recovery.sql')), error => error.code === 'ENOENT');
assert.ok(await fs.stat(path.join(output, '.nojekyll')));
assert.match(await fs.readFile(path.join(output, 'sitemap.xml'), 'utf8'), new RegExp(`<loc>https://sirevya\\.com\\.co/productos/${firstId}/</loc>`));
await assert.rejects(buildSite({ root, outDir: root, products: fixture }), /no puede ser la raíz/);

const server = createServer(async (request, response) => {
  const url = new URL(request.url || '/', 'http://127.0.0.1');
  let relative = decodeURIComponent(url.pathname).replace(/^\/+/, '');
  if (!relative || relative.endsWith('/')) relative = `${relative}index.html`;
  const candidate = path.resolve(output, relative);
  if (!candidate.startsWith(`${output}${path.sep}`)) {
    response.writeHead(400).end('bad path');
    return;
  }
  try {
    const content = await fs.readFile(candidate);
    response.writeHead(200, { 'content-type': candidate.endsWith('.html') ? 'text/html; charset=utf-8' : 'application/octet-stream' });
    response.end(content);
  } catch {
    response.writeHead(404, { 'content-type': 'text/html; charset=utf-8' });
    response.end(await fs.readFile(path.join(output, '404.html')));
  }
});
await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', resolve);
});
try {
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const productResponse = await fetch(`${baseUrl}/productos/${firstId}/`);
  assert.equal(productResponse.status, 200);
  assert.match(await productResponse.text(), /<h1 class="title">Cinturilla/);
  const categoryResponse = await fetch(`${baseUrl}/categorias/prueba-sintetica/`);
  assert.equal(categoryResponse.status, 200);
  assert.match(await categoryResponse.text(), /<h1 class="sr-only">Prueba sintética<\/h1>/);
  const legacyResponse = await fetch(`${baseUrl}/?producto=${firstId}`);
  assert.equal(legacyResponse.status, 200);
  assert.match(await legacyResponse.text(), /function openDirectProductFromLocation/);
  const missingResponse = await fetch(`${baseUrl}/productos/99999999-9999-4999-8999-999999999999/`);
  assert.equal(missingResponse.status, 404);
} finally {
  await new Promise(resolve => server.close(resolve));
  await fs.rm(tempRoot, { recursive: true, force: true });
}

assert.doesNotMatch(categoryPage, /class="summary"|class="eyebrow"|SIREVYA · MODA FEMENINA/,
  'Category pages omit the duplicate editorial eyebrow and explanatory title block.');
assert.match(categoryPage, /\.site-toolbar\{display:flex;align-items:center;justify-content:flex-end/,
  'Category pages keep a clean, right-aligned count and Filter row.');
assert.match(categoryPage, /\.site-header\{position:sticky;top:0/,
  'The category header remains sticky and follows the same progressive hide behavior as the store.');
assert.match(categoryPage, /\.card\.is-pending\{opacity:\.975;transform:translateY\(2px\) scale\(1\)\}/,
  'Category cards start almost fully visible and nearly stationary.');
assert.match(categoryPage, /\.card\.is-visible\{opacity:1;transform:translateY\(0\) scale\(1\)/,
  'Category cards reveal smoothly after entering the viewport.');
assert.match(categoryPage, /new IntersectionObserver\(entries=>\{/,
  'Category products animate when they scroll into view, not before the shopper reaches them.');
assert.match(categoryPage, /\.card\.is-visible \.visual img\{animation:none!important;transform:none!important\}/,
  'Product images keep a fixed crop and do not zoom or shift after entering the viewport.');
assert.doesNotMatch(categoryPage, /translateY\(6px\)|scale\(1\.008\)|scale\(1\.035\)/,
  'Category animation does not use the old noticeable movement and zoom.');
assert.doesNotMatch(categoryPage, /blur\(2\.5px\)|scale\(1\.04\)|translateY\(21px\)/,
  'Category card entrance avoids strong blur, zoom, and travel.');
assert.match(categoryPage, /prefers-reduced-motion:reduce/,
  'Category animations respect reduced-motion preferences.');
console.log('seo_prerender_regression: PASS (HTML individual and category landing, malformed category fallback, category size caps, canonical/meta/JSON-LD/robots/sitemap, RPC pagination, sanitized fields, stable legacy query and local HTTP navigation).');
