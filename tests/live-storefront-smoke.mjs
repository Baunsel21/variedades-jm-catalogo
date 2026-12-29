import assert from 'node:assert/strict';

const SITE_URL = 'https://sirevya.com.co/';
const EXPECTED_PROJECT_REF = 'hnlbbtnfmbnbkcgegufa';
const TIMEOUT_MS = 15000;

async function fetchWithRetry(url, options = {}, label = 'request') {
  let lastError;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const response = await fetch(url, {
        ...options,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (response.status >= 500 && attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 800));
        continue;
      }
      return response;
    } catch (error) {
      lastError = error;
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 800));
    }
  }
  throw new Error(`${label}: ${lastError?.message || 'network request failed'}`);
}

function extractConstant(html, name) {
  const marker = `const ${name}=`;
  const start = html.indexOf(marker);
  assert.ok(start >= 0, `The published storefront HTML must expose ${name}`);
  const rest = html.slice(start + marker.length).trimStart();
  const quote = rest[0];
  assert.ok(quote === '"' || quote === "'", `${name} must be a quoted string`);
  const end = rest.indexOf(quote, 1);
  assert.ok(end > 1, `${name} must have a closing quote`);
  return rest.slice(1, end);
}

async function publicRpc(supabaseUrl, apiKey, name, args = {}) {
  const base = supabaseUrl.endsWith('/') ? supabaseUrl.slice(0, -1) : supabaseUrl;
  const response = await fetchWithRetry(`${base}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: {
      apikey: apiKey,
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify(args),
  }, `RPC ${name}`);
  assert.equal(response.status, 200, `RPC ${name} should return HTTP 200 (got ${response.status})`);
  const text = await response.text();
  assert.ok(text, `RPC ${name} must return a non-empty body`);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`RPC ${name} returned invalid JSON`);
  }
}

function firstRow(value) {
  return Array.isArray(value) ? value[0] : value;
}

function workerKeyFromProductImage(value, workerUrl) {
  let raw = String(value ?? '').trim();
  if (!raw) return '';
  if (raw.startsWith('https://') || raw.startsWith('http://')) {
    const parsed = new URL(raw);
    const workerHost = new URL(workerUrl).hostname;
    if (parsed.hostname === workerHost || parsed.hostname.endsWith('.r2.dev')) {
      raw = parsed.pathname;
    } else if (parsed.pathname.includes('/product-images/')) {
      raw = parsed.pathname.slice(parsed.pathname.indexOf('/product-images/') + '/product-images/'.length);
    } else {
      return '';
    }
  } else {
    const marker = '/product-images/';
    if (raw.includes(marker)) raw = raw.slice(raw.indexOf(marker) + marker.length);
    else if (raw.startsWith('product-images/')) raw = raw.slice('product-images/'.length);
  }
  raw = raw.split(/[?#]/)[0];
  while (raw.startsWith('/')) raw = raw.slice(1);
  if (!raw) return '';
  try {
    raw = raw.split('/').map((part) => decodeURIComponent(part)).join('/');
  } catch {
    // Keep the original path and encode each segment below.
  }
  return raw.split('/').map(encodeURIComponent).join('/');
}

async function verifyImage(url, label) {
  const response = await fetchWithRetry(url, {
    method: 'GET',
    headers: { accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8' },
  }, label);
  assert.equal(response.status, 200, `${label} should return HTTP 200 (got ${response.status})`);
  const contentType = response.headers.get('content-type') || '';
  assert.ok(contentType.toLowerCase().startsWith('image/'),
    `${label} should return an image content-type (got ${contentType || 'none'})`);
  const bytes = await response.arrayBuffer();
  assert.ok(bytes.byteLength > 100, `${label} returned an unexpectedly small body`);
  return { contentType, bytes: bytes.byteLength };
}

async function checkStaticPage(path, expectedPrefix = 'text/html') {
  const url = new URL(path, SITE_URL);
  const response = await fetchWithRetry(url, {}, `Page ${path}`);
  assert.equal(response.status, 200, `${path} should return HTTP 200 (got ${response.status})`);
  const contentType = response.headers.get('content-type') || '';
  assert.ok(contentType.toLowerCase().startsWith(expectedPrefix),
    `${path} should return ${expectedPrefix} (got ${contentType || 'none'})`);
  if (expectedPrefix === 'text/html') {
    const body = await response.text();
    assert.ok(body.toLowerCase().includes('<html'), `${path} should contain an HTML document`);
  } else {
    await response.body?.cancel();
  }
}

async function mapLimit(items, limit, callback) {
  const output = new Array(items.length);
  let next = 0;
  async function worker() {
    while (true) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      output[index] = await callback(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return output;
}

async function verifySitemapUrls() {
  const sitemapResponse = await fetchWithRetry(new URL('/sitemap.xml', SITE_URL), {}, 'Sitemap');
  assert.equal(sitemapResponse.status, 200, `sitemap.xml should return HTTP 200 (got ${sitemapResponse.status})`);
  const sitemap = await sitemapResponse.text();
  const urls = sitemap.split('<loc>').slice(1).map((part) => part.split('</loc>')[0].trim()).filter(Boolean);
  assert.ok(urls.length > 0, 'Sitemap should contain URLs');
  assert.ok(urls.length <= 2000, `Sitemap has an unexpected number of entries: ${urls.length}`);
  assert.equal(new Set(urls).size, urls.length, 'Sitemap must not contain duplicate URLs');
  for (const value of urls) {
    const parsed = new URL(value);
    assert.ok(parsed.hostname === 'sirevya.com.co' || parsed.hostname === 'www.sirevya.com.co',
      `Sitemap URL must stay on the official domain: ${parsed.hostname}`);
  }
  await mapLimit(urls, 8, async (value) => {
    const response = await fetchWithRetry(value, {
      method: 'GET',
      headers: { range: 'bytes=0-0' },
    }, `Sitemap URL ${new URL(value).pathname}`);
    assert.ok(response.status === 200 || response.status === 206,
      `Sitemap URL should resolve (got ${response.status}): ${new URL(value).pathname}`);
    await response.body?.cancel();
  });
  console.log(`PASS sitemap.xml (${urls.length} unique URLs, all resolve)`);
}

console.log('LIVE STOREFRONT SMOKE — read-only public checks');
const site = await fetchWithRetry(SITE_URL, {}, 'Storefront');
assert.equal(site.status, 200, `Storefront should return HTTP 200 (got ${site.status})`);
assert.ok((site.headers.get('content-type') || '').toLowerCase().startsWith('text/html'),
  'Storefront should return HTML');
const html = await site.text();

const supabaseUrl = extractConstant(html, 'SUPABASE_URL');
const apiKey = extractConstant(html, 'SUPABASE_KEY');
const imageWorkerUrl = extractConstant(html, 'IMAGE_WORKER_URL');
const supabaseHost = new URL(supabaseUrl).hostname;
assert.ok(supabaseHost.startsWith(`${EXPECTED_PROJECT_REF}.`),
  'Published storefront must point to the Production Supabase project');
assert.ok(apiKey.startsWith('sb_publishable_') || apiKey.startsWith('eyJ'),
  'Published storefront must use a browser-safe publishable/anonymous key');
assert.equal(new URL(imageWorkerUrl).protocol, 'https:', 'Image Worker must use HTTPS');
console.log('PASS storefront HTML, Production project URL and browser-safe API key');

const publicPages = [
  '/envios-entregas.html',
  '/informacion-pagos.html',
  '/condiciones-compra.html',
  '/politica-privacidad.html',
  '/preguntas-frecuentes.html',
  '/cambios-devoluciones.html',
  '/cuidado-prendas.html',
];
await mapLimit(publicPages, 4, async (path) => checkStaticPage(path));
console.log(`PASS public information pages (${publicPages.length})`);
await checkStaticPage('/robots.txt', 'text/plain');
await verifySitemapUrls();

const [catalog, multiPhotoCatalog, homepageValue, categoryOrder, descriptions] = await Promise.all([
  publicRpc(supabaseUrl, apiKey, 'get_public_catalog'),
  publicRpc(supabaseUrl, apiKey, 'get_public_catalog_multifotos'),
  publicRpc(supabaseUrl, apiKey, 'get_public_homepage_config'),
  publicRpc(supabaseUrl, apiKey, 'get_public_category_order'),
  publicRpc(supabaseUrl, apiKey, 'get_public_product_descriptions'),
]);
assert.ok(Array.isArray(catalog), 'Public catalog RPC should return an array');
assert.ok(catalog.length > 0, 'Public catalog should not be empty');
assert.ok(Array.isArray(multiPhotoCatalog), 'Multi-photo catalog RPC should return an array');
assert.equal(multiPhotoCatalog.length, catalog.length, 'Both public catalog RPCs should expose the same product count');
assert.ok(Array.isArray(categoryOrder) && categoryOrder.length > 0, 'Public category order RPC should return categories');
assert.ok(Array.isArray(descriptions), 'Public product descriptions RPC should return an array');
console.log(`PASS public catalog and details RPCs (${catalog.length} products, ${descriptions.length} descriptions)`);

const homepage = firstRow(homepageValue);
assert.ok(homepage && Array.isArray(homepage.categories), 'Homepage config must expose category tiles');
const activeCategories = homepage.categories.filter(
  (category) => category?.active === true && category?.is_featured === true,
);
assert.ok(activeCategories.length >= 3, 'Homepage should expose at least three active featured categories');
for (const category of activeCategories) {
  assert.match(String(category.image_url || '').trim(), /^https:\/\//i,
    'Every active featured homepage category must retain its HTTPS image when overlay labels are hidden.');
}
console.log('PASS homepage featured category images; overlay labels remain optional and administrator-controlled');

const [codRaw, shipping, paymentRaw, couponRaw, floatingPromotions, promotion, combos] = await Promise.all([
  publicRpc(supabaseUrl, apiKey, 'get_public_storefront_cod_settings'),
  publicRpc(supabaseUrl, apiKey, 'get_public_storefront_shipping_settings'),
  publicRpc(supabaseUrl, apiKey, 'get_online_payment_status'),
  publicRpc(supabaseUrl, apiKey, 'get_public_storefront_coupon_settings'),
  publicRpc(supabaseUrl, apiKey, 'get_public_storefront_floating_promotions'),
  publicRpc(supabaseUrl, apiKey, 'get_public_storefront_promotion'),
  publicRpc(supabaseUrl, apiKey, 'get_public_storefront_product_combos_v2'),
]);
const codRows = Array.isArray(codRaw) ? codRaw : [codRaw];
const cod = codRows.find((row) => row && typeof row.enabled === 'boolean') || firstRow(codRaw);
assert.ok(cod && typeof cod.enabled === 'boolean', 'Public COD settings should be readable');
assert.ok(Array.isArray(cod.allowed_cities) &&
  cod.allowed_cities.some((city) => String(city).trim().toLowerCase() === 'cali'),
  'COD settings should retain Cali as an allowed city');
assert.ok(firstRow(shipping), 'Public shipping settings should be readable');
const payment = firstRow(paymentRaw);
assert.ok(payment && typeof payment.online_payments_enabled === 'boolean',
  'Online-payment status should be readable');
assert.equal(payment.online_payments_enabled, false,
  'Production online payments must remain disabled during this smoke test');
assert.ok(firstRow(couponRaw), 'Public coupon settings should be readable');
assert.ok(firstRow(floatingPromotions), 'Floating promotion settings should be readable');
assert.ok(Array.isArray(promotion) || firstRow(promotion), 'Public promotion settings should be readable');
assert.ok(Array.isArray(combos), 'Public combo RPC should return an array');
console.log(`PASS COD, shipping, coupons, promotions, combos and payment safety (${combos.length} active combos)`);

const homepageImageUrls = [
  ...activeCategories.map((category) => category.image_url),
  ...(Array.isArray(homepage.banners) ? homepage.banners.filter((banner) => banner?.active === true)
    .flatMap((banner) => [banner.image_url, banner.mobile_image_url]) : []),
].filter((url) => typeof url === 'string' && url.startsWith('https://'));
const uniqueHomepageImages = [...new Set(homepageImageUrls)];
const homepageImages = await mapLimit(uniqueHomepageImages, 4, (url, index) =>
  verifyImage(url, `Homepage image ${index + 1}`));
console.log(`PASS homepage media (${homepageImages.length} images)`);

const sampledIndexes = [...new Set([
  0,
  Math.floor((multiPhotoCatalog.length - 1) * 0.2),
  Math.floor((multiPhotoCatalog.length - 1) * 0.4),
  Math.floor((multiPhotoCatalog.length - 1) * 0.6),
  Math.floor((multiPhotoCatalog.length - 1) * 0.8),
  multiPhotoCatalog.length - 1,
])];
const workerImageUrls = [];
for (const index of sampledIndexes) {
  const product = multiPhotoCatalog[index];
  const candidates = [product?.image_url, ...(Array.isArray(product?.image_paths) ? product.image_paths : [])];
  const paths = candidates.map((value) => workerKeyFromProductImage(value, imageWorkerUrl)).filter(Boolean);
  for (const path of paths.slice(0, 2)) {
    const workerBase = imageWorkerUrl.endsWith('/') ? imageWorkerUrl.slice(0, -1) : imageWorkerUrl;
    const url = `${workerBase}/${path}`;
    if (!workerImageUrls.includes(url)) workerImageUrls.push(url);
  }
}
assert.ok(workerImageUrls.length >= 1, 'Catalog should expose public image keys for the Worker');
const productImages = await mapLimit(workerImageUrls, 4, (url, index) =>
  verifyImage(url, `Product Worker image ${index + 1}`));
console.log(`PASS product image Worker (${productImages.length} images from across the catalog)`);

console.log('RESULT: all live read-only storefront smoke checks passed. No orders, reservations or payments were created.');
