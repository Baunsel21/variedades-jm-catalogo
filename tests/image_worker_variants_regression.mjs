// Regresión del Worker de imágenes: R2 + Images binding simulados, sin red ni Cloudflare.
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
    async head(key) {
      calls.push(['head', key]);
      return key === KEY ? { size: original.length, httpEtag: '"e1"', httpMetadata: { contentType: 'image/jpeg' } } : null;
    },
    async get(key) {
      calls.push(['get', key]);
      return key === KEY ? { body: new ReadableStream({ start(c) { c.enqueue(original); c.close(); } }), size: original.length } : null;
    }
  };
}

function mockCache() {
  const store = new Map();
  return { store, async match(url) { return store.get(url)?.clone() ?? null; }, async put(url, res) { store.set(url, res); } };
}

function mockImages({ fail = false } = {}) {
  const calls = [];
  return {
    calls,
    input(stream) {
      const call = { stream, transforms: [], output: null };
      calls.push(call);
      return {
        transform(options) { call.transforms.push(options); return this; },
        output(options) {
          call.output = options;
          return {
            async response({ headers = {} } = {}) {
              if (fail) throw new Error('Images binding failure');
              return new Response(new Uint8Array(FORMAT_BYTES[options.format]), {
                status: 200,
                headers: { 'content-type': options.format, ...headers }
              });
            }
          };
        }
      };
    }
  };
}

const variant = (query, headers = {}) => new Request(`${ORIGIN}/${KEY}?${query}`, { headers });
const bytes = async (res) => Array.from(new Uint8Array(await res.arrayBuffer()));
const src = readFileSync(new URL('../infra/cloudflare/image-worker.mjs', import.meta.url), 'utf8');

assert.ok(src.includes('env.IMAGES.input(object.body)'), 'usa el stream original de R2');
assert.ok(!src.includes('fetcher') && !src.includes('new Request(originalUrl') && !src.includes('cf: {'), 'no hace self-fetch ni usa URL Image Resizing');

{
  const bucket = mockBucket(); const cache = mockCache(); const images = mockImages();
  const worker = createImageWorker({ cache });
  const res = await worker.fetch(new Request(`${ORIGIN}/${KEY}`), { IMAGE_BUCKET: bucket, IMAGES: images });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/jpeg');
  assert.equal(res.headers.get('cache-control'), 'public, max-age=86400');
  assert.equal(res.headers.get('etag'), '"e1"');
  assert.deepEqual(new Uint8Array(await res.arrayBuffer()), original);
  assert.equal(images.calls.length, 0, 'las URLs originales no se transforman');
  const own = await worker.fetch(new Request(`${ORIGIN}/${KEY}`, { headers: { origin: SITE } }), { IMAGE_BUCKET: bucket, IMAGES: images });
  assert.equal(own.headers.get('access-control-allow-origin'), SITE);
  assert.equal(own.headers.get('vary'), 'Origin');
  assert.deepEqual(new Uint8Array(await own.arrayBuffer()), original);
}

{
  const worker = createImageWorker({ cache: mockCache() });
  const res = await worker.fetch(new Request(`${ORIGIN}/${KEY}`, { method: 'HEAD' }), { IMAGE_BUCKET: mockBucket() });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-length'), '5');
}

{
  const bucket = mockBucket(); const cache = mockCache(); const images = mockImages();
  const worker = createImageWorker({ cache });
  const res = await worker.fetch(variant('v=2&w=480', { accept: 'image/avif,image/webp,*/*', origin: SITE }), { IMAGE_BUCKET: bucket, IMAGES: images });
  assert.equal(res.status, 200);
  assert.equal(images.calls.length, 1);
  assert.equal(images.calls[0].stream instanceof ReadableStream, true);
  assert.deepEqual(images.calls[0].transforms, [{ width: 480, fit: 'scale-down' }]);
  assert.deepEqual(images.calls[0].output, { format: 'image/avif', quality: 82 });
  assert.equal(res.headers.get('content-type'), 'image/avif');
  assert.equal(res.headers.get('access-control-allow-origin'), SITE);
  assert.equal(res.headers.get('vary'), 'Origin, Accept');
  assert.equal(res.headers.get('x-sirevya-variant-cache'), 'miss');
  assert.equal(res.headers.get('cache-control'), 'public, max-age=2592000');
  const again = await worker.fetch(variant('v=2&w=480', { accept: 'image/avif,image/webp,*/*' }), { IMAGE_BUCKET: bucket, IMAGES: images });
  assert.equal(images.calls.length, 1, 'la segunda petición se sirve desde caché');
  assert.equal(again.headers.get('x-sirevya-variant-cache'), 'hit');
}

{
  const bucket = mockBucket(); const cache = mockCache(); const images = mockImages();
  const worker = createImageWorker({ cache });
  const cases = [
    { accept: 'image/avif,image/webp,*/*', format: 'avif' },
    { accept: 'image/webp,image/apng,*/*', format: 'webp' },
    { accept: 'image/png,image/jpeg', format: 'jpeg' },
    { accept: undefined, format: 'jpeg' }
  ];
  for (const [index, item] of cases.entries()) {
    const res = await worker.fetch(variant('v=2&w=320', item.accept ? { accept: item.accept } : {}), { IMAGE_BUCKET: bucket, IMAGES: images });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), `image/${item.format}`);
    assert.equal(res.headers.get('x-sirevya-variant-cache'), index === 3 ? 'hit' : 'miss');
  }
  assert.equal(images.calls.length, 3);
  for (const item of [...cases].reverse()) {
    const res = await worker.fetch(variant('v=2&w=320', item.accept ? { accept: item.accept } : {}), { IMAGE_BUCKET: bucket, IMAGES: images });
    assert.equal(res.headers.get('x-sirevya-variant-cache'), 'hit');
    assert.equal(res.headers.get('content-type'), `image/${item.format}`);
    assert.deepEqual(await bytes(res), FORMAT_BYTES[`image/${item.format}`]);
  }
  assert.equal(images.calls.length, 3);
}

{
  const bucket = mockBucket(); const cache = mockCache(); const images = mockImages();
  const worker = createImageWorker({ cache });
  await worker.fetch(variant('v=2&w=560', { accept: 'image/webp', origin: SITE }), { IMAGE_BUCKET: bucket, IMAGES: images });
  const stored = [...cache.store.values()][0];
  assert.equal(stored.headers.get('access-control-allow-origin'), null);
  assert.equal(stored.headers.get('x-sirevya-variant-cache'), null);
  const other = await worker.fetch(variant('v=2&w=560', { accept: 'image/webp', origin: WWW }), { IMAGE_BUCKET: bucket, IMAGES: images });
  assert.equal(other.headers.get('x-sirevya-variant-cache'), 'hit');
  assert.equal(other.headers.get('access-control-allow-origin'), WWW);
  assert.notEqual(other.headers.get('access-control-allow-origin'), SITE);
  const evil = await worker.fetch(variant('v=2&w=560', { accept: 'image/webp', origin: EVIL }), { IMAGE_BUCKET: bucket, IMAGES: images });
  assert.equal(evil.headers.get('access-control-allow-origin'), null);
  assert.equal(evil.headers.get('vary'), 'Origin, Accept');
}

{
  const bucket = mockBucket(); const cache = mockCache(); const images = mockImages({ fail: true });
  const worker = createImageWorker({ cache });
  const res = await worker.fetch(variant('w=320'), { IMAGE_BUCKET: bucket, IMAGES: images });
  assert.equal(res.status, 502);
  assert.equal(cache.store.size, 0, 'los errores no se guardan en caché');
}

{
  const worker = createImageWorker({ cache: mockCache() });
  const env = { IMAGE_BUCKET: mockBucket(), IMAGES: mockImages() };
  assert.equal((await worker.fetch(new Request(`${ORIGIN}/${KEY}?w=99999`), env)).status, 400);
  assert.equal((await worker.fetch(new Request(`${ORIGIN}/products/..%2F..%2Fsecret`), env)).status, 404);
  assert.equal((await worker.fetch(new Request(`${ORIGIN}/${KEY}`, { method: 'POST' }), env)).status, 405);
  assert.equal((await worker.fetch(new Request(`${ORIGIN}/missing.jpg`), env)).status, 404);
  assert.equal((await worker.fetch(new Request(`${ORIGIN}/robots.txt`), env)).status, 200);
  assert.equal((await worker.fetch(variant('w=320'), {})).status, 503);
  assert.equal((await worker.fetch(variant('w=320'), { IMAGE_BUCKET: mockBucket() })).status, 503, 'sin Images binding falla de forma segura');
  const oversizedBucket = { head: async () => ({ size: 20 * 1024 * 1024 + 1 }), get: async () => { throw new Error('no debe leer el objeto grande'); } };
  assert.equal((await worker.fetch(variant('w=320'), { IMAGE_BUCKET: oversizedBucket, IMAGES: mockImages() })).status, 413, 'rechaza el límite de 20 MB');
}

console.log('PASS image worker variants regression: R2 Images binding directo, sin self-fetch, caché por formato, CORS y fallos seguros');
