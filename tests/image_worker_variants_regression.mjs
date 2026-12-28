// Regresión estática del worker candidato de imágenes (infra/cloudflare/image-worker.mjs).
// Sin red ni Cloudflare: R2, fetch y Cache API se simulan en memoria.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createImageWorker } from '../infra/cloudflare/image-worker.mjs';

const KEY = 'products/abc/def.jpg';
const ORIGIN = 'https://sirevya-images.variedadesjm99.workers.dev';
const original = new Uint8Array([1, 2, 3, 4, 5]);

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

function recordingFetch({ ok = true } = {}) {
  const calls = [];
  const fn = async (request, init) => {
    calls.push({ url: request.url, cf: init?.cf, accept: request.headers.get('accept') });
    if (!ok) return new Response('boom', { status: 500 });
    return new Response(new Uint8Array([9, 9]), { status: 200, headers: { 'content-type': 'image/webp' } });
  };
  return { calls, fn };
}

const src = readFileSync(new URL('../infra/cloudflare/image-worker.mjs', import.meta.url), 'utf8');
assert.match(src, /ALLOWED_WIDTHS/, 'lista blanca de anchos');
assert.doesNotMatch(src, /Access-Control-Allow-Origin:\s*['"]\*['"]/i, 'sin CORS wildcard literal');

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
}

// 2) HEAD sin parámetro.
{
  const worker = createImageWorker({ fetcher: recordingFetch().fn, cache: mockCache() });
  const res = await worker.fetch(new Request(`${ORIGIN}/${KEY}`, { method: 'HEAD' }), { IMAGE_BUCKET: mockBucket() });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-length'), '5');
}

// 3) Variante ?v=2&w=480: Image Resizing con ancho validado, WebP/AVIF automático y caché.
{
  const bucket = mockBucket(); const cache = mockCache(); const net = recordingFetch();
  const worker = createImageWorker({ fetcher: net.fn, cache });
  const req = new Request(`${ORIGIN}/${KEY}?v=2&w=480`, { headers: { accept: 'image/avif,image/webp,*/*', origin: 'https://sirevya.com.co' } });
  const res = await worker.fetch(req, { IMAGE_BUCKET: bucket });
  assert.equal(res.status, 200);
  assert.equal(net.calls.length, 1);
  assert.equal(net.calls[0].url, `${ORIGIN}/${KEY}`, 'transforma la URL original');
  assert.equal(net.calls[0].cf.image.width, 480);
  assert.equal(net.calls[0].cf.image.format, 'auto');
  assert.equal(net.calls[0].cf.image.fit, 'scale-down');
  assert.equal(res.headers.get('access-control-allow-origin'), 'https://sirevya.com.co', 'CORS solo para el origen propio');
  assert.equal(res.headers.get('vary'), 'Origin, Accept', 'Vary combina CORS y negociación de formato');
  assert.equal(res.headers.get('x-sirevya-variant-cache'), 'miss');
  const again = await worker.fetch(new Request(`${ORIGIN}/${KEY}?v=2&w=480`), { IMAGE_BUCKET: bucket });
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
}

// 5) Fallo de transformación no envenena la caché.
{
  const cache = mockCache(); const net = recordingFetch({ ok: false });
  const worker = createImageWorker({ fetcher: net.fn, cache });
  const res = await worker.fetch(new Request(`${ORIGIN}/${KEY}?w=320`), { IMAGE_BUCKET: mockBucket() });
  assert.equal(res.status, 502);
  assert.equal(cache.store.size, 0);
}

console.log('PASS image worker variants regression: URLs actuales intactas, variantes validadas, caché y CORS propio');
