// Sirevya — worker de imágenes (candidato, no desplegado desde este repositorio).
//
// Compatibilidad total con el worker actual:
//   GET /<ruta en R2>            -> bytes originales de R2, mismos encabezados (sin cambios).
//   GET /<ruta en R2>?w=<ancho>  -> variante redimensionada con Cloudflare Image Resizing
//                                   (AVIF/WebP/JPEG elegido por Accept, calidad alta) y caché de borde.
//                                   La representación negociada forma parte de la clave de caché, de modo
//                                   que un AVIF nunca se sirve a un cliente sin soporte AVIF.
//
// La tienda añade ?v=2&w=<ancho> solo a las fotos de las tarjetas del catálogo
// (index.html -> catalogImageVariant). Sin el despliegue de este worker esas URLs siguen
// devolviendo la imagen original, por lo que no rompe nada y no cambia URLs existentes.
//
// Requisitos: binding R2 (IMAGE_BUCKET) al bucket actual y Image Resizing habilitado en la
// zona (ver docs/deployment/sirevya-storefront-speed-runbook-20261227.md).

const ALLOWED_WIDTHS = new Set([160, 240, 320, 400, 480, 560, 640, 720, 800, 960, 1080, 1200, 1440]);
const ALLOWED_ORIGINS = new Set([
  'https://sirevya.com.co',
  'https://www.sirevya.com.co',
  'https://sirevya-images.variedadesjm99.workers.dev'
]);
const VARIANT_CACHE_SECONDS = 2592000; // 30 días: las rutas de R2 no se reutilizan con otra foto.
const ROBOTS = 'User-agent: *\nDisallow: /\n';
// Representaciones negociadas: formato fijo por clave de caché (sin `format: auto`).
const FORMAT_CONTENT_TYPES = { avif: 'image/avif', webp: 'image/webp', jpeg: 'image/jpeg' };

function negotiateFormat(accept) {
  const value = String(accept || '').toLowerCase();
  if (/(?:^|[\s,])image\/avif\b/.test(value)) return 'avif';
  if (/(?:^|[\s,])image\/webp\b/.test(value)) return 'webp';
  return 'jpeg'; // sin Accept o sin soporte explícito: JPEG, el más compatible.
}

function corsHeaders(origin) {
  if (!origin || !ALLOWED_ORIGINS.has(origin)) return {};
  return { 'access-control-allow-origin': origin };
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
      const format = negotiateFormat(request.headers.get('accept'));
      // Clave de caché estable: sin parámetros de seguimiento, cookies ni Origin; incluye ruta, versión,
      // ancho y formato negociado (las cabeceras CORS se aplican por petición, no se almacenan).
      const cacheUrl = new URL(url.origin + '/' + key.split('/').map(encodeURIComponent).join('/'));
      cacheUrl.searchParams.set('v', url.searchParams.get('v') || '2');
      cacheUrl.searchParams.set('w', String(width));
      cacheUrl.searchParams.set('f', format);
      if (cache) {
        const hit = await cache.match(cacheUrl.toString());
        if (hit) {
          const out = new Response(hit.body, hit);
          out.headers.delete('access-control-allow-origin');
          for (const [name, value] of Object.entries(cors)) out.headers.set(name, value);
          out.headers.set('vary', 'Origin, Accept');
          out.headers.set('x-sirevya-variant-cache', 'hit');
          return out;
        }
      }
      const originalUrl = new URL(url.origin + '/' + key.split('/').map(encodeURIComponent).join('/'));
      const resized = await fetcher(new Request(originalUrl.toString(), {
        method: 'GET',
        headers: {
          // Formato fijo (el mismo que hay en la clave de caché): la respuesta no depende del Accept original.
          accept: FORMAT_CONTENT_TYPES[format],
          'x-sirevya-internal': 'image-variant'
        }
      }), {
        cf: {
          image: { width, fit: 'scale-down', quality: 82, format, metadata: 'none' },
          cacheEverything: true,
          cacheTtl: VARIANT_CACHE_SECONDS
        }
      });
      if (!resized.ok) return new Response('Image resize failed', { status: 502 });
      const headers = new Headers(resized.headers);
      headers.delete('content-length');
      headers.set('cache-control', `public, max-age=${VARIANT_CACHE_SECONDS}`);
      headers.set('x-content-type-options', 'nosniff');
      headers.set('vary', 'Origin, Accept');
      // Se almacena sin CORS: la cabecera Access-Control-Allow-Origin se decide en cada petición.
      headers.delete('access-control-allow-origin');
      const stored = new Response(resized.body, { status: 200, headers });
      if (cache) await cache.put(cacheUrl.toString(), stored.clone());
      const out = new Response(stored.body, stored);
      for (const [name, value] of Object.entries(cors)) out.headers.set(name, value);
      out.headers.set('x-sirevya-variant-cache', 'miss');
      return out;
    }
  };
}

export default createImageWorker();
