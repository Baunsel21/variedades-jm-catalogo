// Regresión estática del worker candidato de imágenes (infra/cloudflare/image-worker.mjs).
// Sin red ni Cloudflare: R2, fetch y Cache API se simulan en memoria.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createImageWorker } from '../infra/cloudflare/image-worker.mjs';

const KEY = 'products/abc/def.jpg';
const ORIGIN = 'https://sirevya-images.variedadesjm99.workers.dev';
const SITE = 'https://sirevya.com.co';
const WWW = 'https://www.sirevya.com.co';
const EVIL = 'https://evil.example';
const original = new Uint8Array([1, 2, 3, 4, 5]);
const FORMAT_BYTES = { 'image/avif': [7, 7, 7], 'image/webp': [8, 8], 'image/jpeg': [6, 6, 6, 6] };

function mockBucket() {
  const calls = [];
  return {
    calls,
    async head(key) { calls.push(['head', key]); return key === KEY ? { size: original.length, httpEtag: '"e1"', httpMetadata: { contentType: 'image/jpeg' } } : null; },
    async get(key) { calls.push(['get', key]); return key === KEY ? { body: new ReadableStream({ start(c) { c.enqueue(original); c.close(); } }), size: original.length } : null; }
  };
}

function mockCache() {
  const store = new Map();
  return { store, async match(url) { return store.get(url)?.clone() ?? null; }, async put(url, res) { store.set(url, res); } };
}

// Simula Image Resizing: el formato fijo pedido en cf.image determina el content-type y los bytes.
function recordingFetch({ ok = true } = {}) {
  const calls = [];
  const fn = async (request, init) => {
    const format = init?.cf?.image?.format;
    calls.push({ url: request.url, cf: init?.cf, accept: request.headers.get('accept') });
    if (!ok) return new Response('boom', { status: 500 });
    const type = { avif: 'image/avif', webp: 'image/webp', jpeg: 'image/jpeg' }[format] || 'image/webp';
    return new Response(new Uint8Array(FORMAT_BYTES[type]), { status: 200, headers: { 'content-type': type, vary: 'Accept-Encoding' } });
  };
  return { calls, fn };
}

const variant = (query, headers = {}) => new Request(`${ORIGIN}/${KEY}?${query}`, { headers });
const bytes = async (res) => Array.from(new Uint8Array(await res.arrayBuffer()));

const src = readFileSync(new URL('../infra/cloudflare/image-worker.mjs', import.meta.url), 'utf8');
assert.match(src, /ALLOWED_WIDTHS/, 'lista blanca de anchos');
assert.doesNotMatch(src, /Access-Control-Allow-Origin:\s*['"]\*['"]/i, 'sin CORS wildcard literal');
assert.doesNotMatch(src, /format:\s*['"]auto['"]/, 'sin format auto: la clave de caché incluye el formato negociado');

// 1) URL actual sin parámetro: bytes originales, mismos encabezados que el worker actual.
{
  const bucket = mockBucket(); const cache = mockCache(); const net = recordingFetch();
  const worker = createImageWorker({ fetcher: net.fn, cache });
  const res = await worker.fetch(new Request(`${ORIGIN}/${KEY}`), { IMAGE_BUCKET: bucket });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/jpeg');
  assert.equal(res.headers.get('cache-control'), 'public, max-age=86400');
  assert.equal(res.headers.get('etag'), '"e1"');
  assert.deepEqual(new Uint8Array(await res.arrayBuffer()), original, 'mismos bytes que hoy');
  assert.equal(net.calls.length, 0, 'sin transformación ni subpetición');
  assert.equal(res.headers.get('access-control-allow-origin'), null, 'sin CORS para terceros');
  assert.equal(res.headers.get('vary'), null);
  const own = await worker.fetch(new Request(`${ORIGIN}/${KEY}`, { headers: { origin: SITE } }), { IMAGE_BUCKET: bucket });
  assert.equal(own.headers.get('access-control-allow-origin'), SITE);
  assert.equal(own.headers.get('vary'), 'Origin', 'la respuesta original con CORS no se reutiliza para otros orígenes');
  assert.deepEqual(new Uint8Array(await own.arrayBuffer()), original, 'CORS no altera los bytes originales');
}

// 2) HEAD sin parámetro.
{
  const worker = createImageWorker({ fetcher: recordingFetch().fn, cache: mockCache() });
  const res = await worker.fetch(new Request(`${ORIGIN}/${KEY}`, { method: 'HEAD' }), { IMAGE_BUCKET: mockBucket() });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-length'), '5');
}

// 3) Variante ?v=2&w=480: Image Resizing con ancho y formato validados, caché y CORS propio.
{
  const bucket = mockBucket(); const cache = mockCache(); const net = recordingFetch();
  const worker = createImageWorker({ fetcher: net.fn, cache });
  const res = await worker.fetch(variant('v=2&w=480', { accept: 'image/avif,image/webp,*/*', origin: SITE }), { IMAGE_BUCKET: bucket });
  assert.equal(res.status, 200);
  assert.equal(net.calls.length, 1);
  assert.equal(net.calls[0].url, `${ORIGIN}/${KEY}`, 'transforma la URL original');
  assert.equal(net.calls[0].cf.image.width, 480);
  assert.equal(net.calls[0].cf.image.format, 'avif', 'formato fijo negociado desde Accept');
  assert.equal(net.calls[0].accept, 'image/avif');
  assert.equal(net.calls[0].cf.image.fit, 'scale-down');
  assert.equal(res.headers.get('content-type'), 'image/avif');
  assert.equal(res.headers.get('access-control-allow-origin'), SITE, 'CORS solo para el origen propio');
  assert.equal(res.headers.get('vary'), 'Origin, Accept', 'Vary combina CORS y negociación de formato');
  assert.equal(res.headers.get('x-sirevya-variant-cache'), 'miss');
  assert.equal(res.headers.get('cache-control'), 'public, max-age=2592000');
  const again = await worker.fetch(variant('v=2&w=480', { accept: 'image/avif,image/webp,*/*' }), { IMAGE_BUCKET: bucket });
  assert.equal(net.calls.length, 1, 'la segunda petición sale de caché');
  assert.equal(again.headers.get('x-sirevya-variant-cache'), 'hit');
}

// 4) Anchuras fuera de la lista blanca, rutas maliciosas y métodos no permitidos.
{
  const worker = createImageWorker({ fetcher: recordingFetch().fn, cache: mockCache() });
  const env = { IMAGE_BUCKET: mockBucket() };
  assert.equal((await worker.fetch(new Request(`${ORIGIN}/${KEY}?w=99999`), env)).status, 400);
  assert.equal((await worker.fetch(new Request(`${ORIGIN}/products/..%2F..%2Fsecret`), env)).status, 404);
  assert.equal((await worker.fetch(new Request(`${ORIGIN}/${KEY}`, { method: 'POST' }), env)).status, 405);
  assert.equal((await worker.fetch(new Request(`${ORIGIN}/missing.jpg`), env)).status, 404);
  assert.equal((await worker.fetch(new Request(`${ORIGIN}/robots.txt`), env)).status, 200);
  assert.equal((await worker.fetch(variant('w=320'), {})).status, 503, 'sin bucket: 503, no 200 vacío');
}

// 5) Fallo de transformación no envenena la caché.
{
  const cache = mockCache(); const net = recordingFetch({ ok: false });
  const worker = createImageWorker({ fetcher: net.fn, cache });
  const res = await worker.fetch(new Request(`${ORIGIN}/${KEY}?w=320`), { IMAGE_BUCKET: mockBucket() });
  assert.equal(res.status, 502);
  assert.equal(cache.store.size, 0);
}

// 6) Negociación consecutiva: un AVIF en caché nunca se sirve a quien no lo pidió (ni al revés).
{
  const bucket = mockBucket(); const cache = mockCache(); const net = recordingFetch();
  const worker = createImageWorker({ fetcher: net.fn, cache });
  const cases = [
    { accept: 'image/avif,image/webp,*/*', format: 'avif' },
    { accept: 'image/webp,image/apng,*/*', format: 'webp' },
    { accept: 'image/png,image/jpeg', format: 'jpeg' },
    { accept: undefined, format: 'jpeg' }
  ];
  for (const [index, { accept, format }] of cases.entries()) {
    const headers = accept ? { accept } : {};
    const res = await worker.fetch(variant('v=2&w=320', headers), { IMAGE_BUCKET: bucket });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), `image/${format}`);
    if (index < 3) {
      assert.equal(net.calls.at(-1).cf.image.format, format, `Accept ${accept} -> ${format}`);
      assert.equal(res.headers.get('x-sirevya-variant-cache'), 'miss', `${format} es una representación distinta`);
    } else {
      assert.equal(res.headers.get('x-sirevya-variant-cache'), 'hit', 'sin Accept reutiliza la representación JPEG');
    }
  }
  assert.equal(net.calls.length, 3, 'jpeg sin Accept comparte la representación jpeg');
  // Repetición en orden inverso: cada formato vuelve a su propia entrada de caché, compatible con su cliente.
  for (const { accept, format } of [...cases].reverse()) {
    const res = await worker.fetch(variant('v=2&w=320', accept ? { accept } : {}), { IMAGE_BUCKET: bucket });
    assert.equal(res.headers.get('x-sirevya-variant-cache'), 'hit', `${format} sale de caché`);
    assert.equal(res.headers.get('content-type'), `image/${format}`);
    assert.deepEqual(await bytes(res), FORMAT_BYTES[`image/${format}`], `${format} recibe sus propios bytes`);
  }
  assert.equal(net.calls.length, 3);
}

// 7) CORS por petición sobre respuestas cacheadas: sin contaminación entre orígenes.
{
  const bucket = mockBucket(); const cache = mockCache(); const net = recordingFetch();
  const worker = createImageWorker({ fetcher: net.fn, cache });
  await worker.fetch(variant('v=2&w=560', { accept: 'image/webp', origin: SITE }), { IMAGE_BUCKET: bucket });
  const stored = [...cache.store.values()][0];
  assert.equal(stored.headers.get('access-control-allow-origin'), null, 'la caché no guarda Access-Control-Allow-Origin');
  assert.equal(stored.headers.get('x-sirevya-variant-cache'), null, 'la caché no guarda marcas de respuesta');
  const other = await worker.fetch(variant('v=2&w=560', { accept: 'image/webp', origin: WWW }), { IMAGE_BUCKET: bucket });
  assert.equal(other.headers.get('x-sirevya-variant-cache'), 'hit');
  assert.equal(other.headers.get('access-control-allow-origin'), WWW, 'el hit usa el origen del solicitante');
  assert.notEqual(other.headers.get('access-control-allow-origin'), SITE, 'un hit no arrastra el CORS de otro origen');
  const evil = await worker.fetch(variant('v=2&w=560', { accept: 'image/webp', origin: EVIL }), { IMAGE_BUCKET: bucket });
  assert.equal(evil.status, 200);
  assert.equal(evil.headers.get('access-control-allow-origin'), null, 'origen no permitido no recibe CORS');
  const bare = await worker.fetch(variant('v=2&w=560', { accept: 'image/webp' }), { IMAGE_BUCKET: bucket });
  assert.equal(bare.headers.get('access-control-allow-origin'), null);
  assert.equal(bare.headers.get('vary'), 'Origin, Accept');
  const evilMiss = await worker.fetch(variant('v=2&w=720', { origin: EVIL }), { IMAGE_BUCKET: bucket });
  assert.equal(evilMiss.headers.get('x-sirevya-variant-cache'), 'miss');
  assert.equal(evilMiss.headers.get('access-control-allow-origin'), null, 'miss de origen no permitido sin CORS');
  assert.equal(net.calls.length, 2);
}

console.log('PASS image worker variants regression: URLs actuales intactas, negociación por formato en la clave de caché, CORS por petición y fallos sin caché');
