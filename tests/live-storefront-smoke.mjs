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

const catalog = await publicRpc(supabaseUrl, apiKey, 'get_public_catalog');
assert.ok(Array.isArray(catalog), 'Public catalog RPC should return an array');
assert.ok(catalog.length > 0, 'Public catalog should not be empty');
console.log(`PASS public catalog RPC (${catalog.length} products)`);

const homepageValue = await publicRpc(supabaseUrl, apiKey, 'get_public_homepage_config');
const homepage = firstRow(homepageValue);
assert.ok(homepage && Array.isArray(homepage.categories), 'Homepage config must expose category tiles');
const activeCategories = homepage.categories.filter(
  (category) => category?.active === true && category?.is_featured === true,
);
assert.ok(activeCategories.length >= 3, 'Homepage should expose at least three active featured categories');
for (const label of ['CORSET', 'CADENA DE CUERPO', 'CINTURILLA']) {
  assert.ok(activeCategories.some((category) => String(category.display_name || '').trim() === label),
    `Homepage category label ${label} must be visible`);
}
console.log('PASS homepage category names and active featured tiles');

const codRaw = await publicRpc(supabaseUrl, apiKey, 'get_public_storefront_cod_settings');
const codRows = Array.isArray(codRaw) ? codRaw : [codRaw];
const cod = codRows.find((row) => row && typeof row.enabled === 'boolean') || firstRow(codRaw);
assert.ok(cod && typeof cod.enabled === 'boolean', 'Public COD settings should be readable');
assert.ok(Array.isArray(cod.allowed_cities) &&
  cod.allowed_cities.some((city) => String(city).trim().toLowerCase() === 'cali'),
  'COD settings should retain Cali as an allowed city');

const shipping = await publicRpc(supabaseUrl, apiKey, 'get_public_storefront_shipping_settings');
assert.ok(firstRow(shipping), 'Public shipping settings should be readable');
const paymentRaw = await publicRpc(supabaseUrl, apiKey, 'get_online_payment_status');
const payment = firstRow(paymentRaw);
assert.ok(payment && typeof payment.online_payments_enabled === 'boolean',
  'Online-payment status should be readable');
assert.equal(payment.online_payments_enabled, false,
  'Production online payments must remain disabled during this smoke test');
console.log('PASS COD, shipping and Production payment safety settings');

const categoryImage = activeCategories.find(
  (category) => String(category.image_url || '').startsWith('https://'),
)?.image_url;
assert.ok(categoryImage, 'At least one homepage category must have a public image URL');
const homepageImage = await verifyImage(categoryImage, 'Homepage category image');
console.log(`PASS homepage image (${homepageImage.contentType}, ${homepageImage.bytes} bytes)`);

const productWithImage = catalog.find((product) =>
  workerKeyFromProductImage(product?.image_url, imageWorkerUrl) ||
  (Array.isArray(product?.image_paths) &&
    product.image_paths.some((path) => workerKeyFromProductImage(path, imageWorkerUrl))),
);
assert.ok(productWithImage, 'Catalog must contain at least one product with an image key');
const candidates = [
  productWithImage.image_url,
  ...(Array.isArray(productWithImage.image_paths) ? productWithImage.image_paths : []),
];
const imageKey = candidates.map((value) => workerKeyFromProductImage(value, imageWorkerUrl)).find(Boolean);
assert.ok(imageKey, 'A Worker image key must be derivable from the public catalog');
const workerBase = imageWorkerUrl.endsWith('/') ? imageWorkerUrl.slice(0, -1) : imageWorkerUrl;
const workerImageUrl = `${workerBase}/${imageKey}`;
const workerImage = await verifyImage(workerImageUrl, 'Product image Worker');
console.log(`PASS product image Worker (${workerImage.contentType}, ${workerImage.bytes} bytes)`);

console.log('RESULT: all live read-only storefront smoke checks passed. No orders, reservations or payments were created.');
