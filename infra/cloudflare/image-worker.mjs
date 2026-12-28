// Sirevya — Worker de imágenes (candidato; no desplegar sin autorización).
//
// GET /<ruta R2>            -> bytes originales de R2, sin transformación.
// GET /<ruta R2>?w=<ancho>  -> variante AVIF/WebP/JPEG mediante Images binding,
//                              alimentado directamente con el stream de R2.
// No se hace fetch() a la propia URL del Worker: evita recursión y el error 9403.
//
// La tienda añade ?v=2&w=<ancho> solo a fotos de tarjetas. Sin el binding configurado,
// las variantes responden 503; las URLs originales siguen funcionando sin cambios.
//
// Requisitos: R2 binding IMAGE_BUCKET e Images binding IMAGES (Wrangler config).
// Images binding admite streams de hasta 20 MB. Los objetos mayores fallan de forma segura.

const ALLOWED_WIDTHS = new Set([160, 240, 320, 400, 480, 560, 640, 720, 800, 960, 1080, 1200, 1440]);
const ALLOWED_ORIGINS = new Set([
  'https://sirevya.com.co',
  'https://www.sirevya.com.co',
  'https://sirevya-images.variedadesjm99.workers.dev'
]);
const VARIANT_CACHE_SECONDS = 2592000;
const ROBOTS = 'User-agent: *\\nDisallow: /\\n';
const FORMAT_CONTENT_TYPES = { avif: 'image/avif', webp: 'image/webp', jpeg: 'image/jpeg' };

function negotiateFormat(accept) {
  const value = String(accept || '').toLowerCase();
  if (/(?:^|[\\s,])image\\/avif\\b/.test(value)) return 'avif';
  if (/(?:^|[\\s,])image\\/webp\\b/.test(value)) return 'webp';
  return 'jpeg';
}

function corsHeaders(origin) {
  if (!origin || !ALLOWED_ORIGINS.has(origin)) return {};
  return { 'access-control-allow-origin': origin };
}

function objectKey(pathname) {
  let key = pathname.replace(/^\\/+/, '');
  try { key = decodeURIComponent(key); } catch { return null; }
  if (!key || key.length > 512) return null;
  if (key.includes('..') || key.includes('\\\\') || key.includes('\\0')) return null;
  if (key.split('/').some((part) => part === '' || part === '.')) return null;
  if (key.startsWith('cdn-cgi/')) return null;
  return key;
}

function parseWidth(value) {
  if (value == null || value === '') return null;
  const width = Number.parseInt(String(value), 10);
  return Number.isInteger(width) && ALLOWED_WIDTHS.has(width) ? width : null;
}

export function createImageWorker({ cache = globalThis.caches?.default } = {}) {
  async function serveOriginal(request, env, key, extra) {
    if (!env.IMAGE_BUCKET?.get) return new Response('Bucket unavailable', { status: 503 });
    const head = await env.IMAGE_BUCKET.head?.(key);
    if (!head) return new Response('Not found', { status: 404 });
    const headers = {
      'content-type': head.httpMetadata?.contentType || 'application/octet-stream',
      'content-length': String(head.size),
      etag: head.httpEtag,
      'cache-control': 'public, max-age=86400',
      'x-content-type-options': 'nosniff',
      ...(extra['access-control-allow-origin'] ? { vary: 'Origin' } : {}),
      ...extra
    };
    if (request.method === 'HEAD') return new Response(null, { status: 200, headers });
    const object = await env.IMAGE_BUCKET.get(key);
    if (!object) return new Response('Not found', { status: 404 });
    return new Response(object.body, { status: 200, headers });
  }

  return {
    async fetch(request, env = {}) {
      const url = new URL(request.url);
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return new Response('Method Not Allowed', { status: 405, headers: { allow: 'GET, HEAD' } });
      }
      if (url.pathname === '/robots.txt') {
        return new Response(ROBOTS, { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=86400' } });
      }
      const key = objectKey(url.pathname);
      if (!key) return new Response('Not found', { status: 404 });
      const cors = corsHeaders(request.headers.get('origin'));
      const widthParam = url.searchParams.get('w');
      if (widthParam == null) return serveOriginal(request, env, key, cors);
      const width = parseWidth(widthParam);
      if (!width) return new Response('Invalid width', { status: 400 });
      if (!env.IMAGE_BUCKET?.get) return new Response('Bucket unavailable', { status: 503 });
      if (!env.IMAGES?.input) return new Response('Images binding unavailable', { status: 503 });

      const format = negotiateFormat(request.headers.get('accept'));
      // Esta URL solo identifica la entrada en Cache API; nunca se solicita vía fetch().
      const cacheUrl = new URL(url.origin + '/' + key.split('/').map(encodeURIComponent).join('/'));
      cacheUrl.searchParams.set('v', url.searchParams.get('v') || '2');
      cacheUrl.searchParams.set('w', String(width));
      cacheUrl.searchParams.set('f', format);
      if (cache) {
        const hit = await cache.match(cacheUrl.toString());
        if (hit) {
          const out = new Response(request.method === 'HEAD' ? null : hit.body, hit);
          out.headers.delete('access-control-allow-origin');
          for (const [name, value] of Object.entries(cors)) out.headers.set(name, value);
          out.headers.set('vary', 'Origin, Accept');
          out.headers.set('x-sirevya-variant-cache', 'hit');
          return out;
        }
      }

      const head = await env.IMAGE_BUCKET.head?.(key);
      if (!head) return new Response('Not found', { status: 404 });
      if (Number(head.size) > 20 * 1024 * 1024) return new Response('Image exceeds 20 MB binding limit', { status: 413 });
      const object = await env.IMAGE_BUCKET.get(key);
      if (!object?.body) return new Response('Not found', { status: 404 });

      try {
        const transformed = await env.IMAGES.input(object.body)
          .transform({ width, fit: 'scale-down' })
          .output({ format: FORMAT_CONTENT_TYPES[format], quality: 82 })
          .response({
            headers: {
              'cache-control': `public, max-age=${VARIANT_CACHE_SECONDS}`,
              'x-content-type-options': 'nosniff',
              vary: 'Origin, Accept'
            }
          });
        if (!transformed.ok) return new Response('Image resize failed', { status: 502 });
        const headers = new Headers(transformed.headers);
        headers.delete('content-length');
        headers.delete('access-control-allow-origin');
        headers.set('cache-control', `public, max-age=${VARIANT_CACHE_SECONDS}`);
        headers.set('x-content-type-options', 'nosniff');
        headers.set('vary', 'Origin, Accept');
        const stored = new Response(transformed.body, { status: 200, headers });
        if (cache) await cache.put(cacheUrl.toString(), stored.clone());
        const out = new Response(request.method === 'HEAD' ? null : stored.body, stored);
        for (const [name, value] of Object.entries(cors)) out.headers.set(name, value);
        out.headers.set('x-sirevya-variant-cache', 'miss');
        return out;
      } catch {
        return new Response('Image resize failed', { status: 502 });
      }
    }
  };
}

export default createImageWorker();
