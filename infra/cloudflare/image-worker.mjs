// Sirevya — worker de imágenes (candidato, no desplegado desde este repositorio).
//
// Compatibilidad total con el worker actual:
//   GET /<ruta en R2>            -> bytes originales de R2, mismos encabezados (sin cambios).
//   GET /<ruta en R2>?w=<ancho>  -> variante redimensionada con Cloudflare Image Resizing
//                                   (WebP/AVIF según Accept, calidad alta) y caché de borde.
//
// La tienda añade ?v=2&w=<ancho> solo a las fotos de las tarjetas del catálogo
// (index.html -> catalogImageVariant). Sin el despliegue de este worker esas URLs siguen
// devolviendo la imagen original, por lo que no rompe nada y no cambia URLs existentes.
//
// Requisitos: binding R2 (IMAGE_BUCKET) al bucket actual y Image Resizing habilitado en la
// zona (ver docs/deployment/sirevya-images-worker-optimization-runbook-20261227.md).

const ALLOWED_WIDTHS = new Set([160, 240, 320, 400, 480, 560, 640, 720, 800, 960, 1080, 1200, 1440]);
const ALLOWED_ORIGINS = new Set([
  'https://sirevya.com.co',
  'https://www.sirevya.com.co',
  'https://sirevya-images.variedadesjm99.workers.dev'
]);
const VARIANT_CACHE_SECONDS = 2592000; // 30 días: las rutas de R2 no se reutilizan con otra foto.
const ROBOTS = 'User-agent: *\nDisallow: /\n';

function corsHeaders(origin) {
  if (!origin || !ALLOWED_ORIGINS.has(origin)) return {};
  return { 'access-control-allow-origin': origin, vary: 'Origin' };
}

function objectKey(pathname) {
  let key = pathname.replace(/^\/+/, '');
  try { key = decodeURIComponent(key); } catch { return null; }
  if (!key || key.length > 512) return null;
  if (key.includes('..') || key.includes('\\') || key.includes('\0')) return null;
  if (key.split('/').some((part) => part === '' || part === '.')) return null;
  if (key.startsWith('cdn-cgi/')) return null;
  return key;
}

function parseWidth(value) {
  if (value == null || value === '') return null;
  const width = Number.parseInt(String(value), 10);
  return Number.isInteger(width) && ALLOWED_WIDTHS.has(width) ? width : null;
}

export function createImageWorker({ fetcher = fetch, cache = globalThis.caches?.default } = {}) {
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

      // Clave de caché estable: sin parámetros de seguimiento ni cookies.
      const cacheUrl = new URL(url.origin + '/' + key.split('/').map(encodeURIComponent).join('/'));
      cacheUrl.searchParams.set('v', url.searchParams.get('v') || '2');
      cacheUrl.searchParams.set('w', String(width));
      if (cache) {
        const hit = await cache.match(cacheUrl.toString());
        if (hit) {
          const out = new Response(hit.body, hit);
          for (const [name, value] of Object.entries(cors)) out.headers.set(name, value);
          out.headers.set('x-sirevya-variant-cache', 'hit');
          return out;
        }
      }
      const originalUrl = new URL(url.origin + '/' + key.split('/').map(encodeURIComponent).join('/'));
      const resized = await fetcher(new Request(originalUrl.toString(), {
        method: 'GET',
        headers: {
          accept: request.headers.get('accept') || 'image/avif,image/webp,image/*',
          'x-sirevya-internal': 'image-variant'
        }
      }), {
        cf: {
          image: { width, fit: 'scale-down', quality: 82, format: 'auto', metadata: 'none' },
          cacheEverything: true,
          cacheTtl: VARIANT_CACHE_SECONDS
        }
      });
      if (!resized.ok) return new Response('Image resize failed', { status: 502 });
      const headers = new Headers(resized.headers);
      headers.delete('content-length');
      headers.set('cache-control', `public, max-age=${VARIANT_CACHE_SECONDS}`);
      headers.set('x-content-type-options', 'nosniff');
      headers.set('x-sirevya-variant-cache', 'miss');
      for (const [name, value] of Object.entries(cors)) headers.set(name, value);
      headers.set('vary', Object.keys(cors).length ? 'Origin, Accept' : 'Accept');
      const response = new Response(resized.body, { status: 200, headers });
      if (cache) await cache.put(cacheUrl.toString(), response.clone());
      return response;
    }
  };
}

export default createImageWorker();
