import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync(new URL('../404.html', import.meta.url), 'utf8');
const serviceWorker = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
const storefront = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
assert.match(storefront, /searchParams\.get\('__sirevya_category_path'\)/, 'the live storefront must consume the category fallback parameter');
assert.match(storefront, /new URLSearchParams\(window\.location\.search\)\.get\('producto'\)/, 'the live storefront must open a product from the product fallback parameter');
const navigationSet = serviceWorker.match(/const STOREFRONT_NAVIGATION_PATHS = new Set\(\[([^\]]*)\]\);/);
assert.ok(navigationSet, 'service worker must declare its explicit navigation allowlist');
assert.doesNotMatch(navigationSet[1], /categorias|productos/, 'deep SEO routes must reach GitHub Pages so its 404 fallback can restore them');
assert.match(serviceWorker, /if \(request\.mode !== 'navigate' \|\| !STOREFRONT_NAVIGATION_PATHS\.has\(url\.pathname\)\) return;/);

const match = html.match(/<script id="sirevya-pages-route-fallback">([\s\S]*?)<\/script>/);
assert.ok(match, '404 page must expose the isolated Sirevya deep-link fallback script');

function redirectFor(href) {
  let destination = '';
  const location = { href, replace(value) { destination = String(value); } };
  vm.runInNewContext(match[1], { URL, window: { location } });
  return destination;
}

assert.equal(redirectFor('https://sirevya.com.co/categorias/camisones/'), '/?__sirevya_category_path=camisones');
assert.equal(redirectFor('https://sirevya.com.co/categorias/corsets/'), '/categorias/corset/', 'the known legacy plural corsets URL resolves to the real published singular category page');
assert.equal(redirectFor('https://sirevya.com.co/categorias/corsets/?utm_source=instagram&abrirFiltro=1#catalogo'), '/categorias/corset/?utm_source=instagram&abrirFiltro=1#catalogo', 'the corsets alias preserves campaign parameters, requested action and fragment');
assert.equal(redirectFor('https://sirevya.com.co/categorias/corsets/?producto=70d6700d-b8cb-44fa-9b09-ad7713b8035f&__sirevya_category_path=obsolete'), '/categorias/corset/', 'stale route-bootstrap parameters do not leak into the canonical alias');
assert.equal(redirectFor('https://sirevya.com.co/categorias/body-y-sets?abrirFiltro=1&utm_source=qr#catalogo'), '/?abrirFiltro=1&utm_source=qr&__sirevya_category_path=body-y-sets#catalogo');
assert.equal(redirectFor('https://sirevya.com.co/productos/70d6700d-b8cb-44fa-9b09-ad7713b8035f/'), '/?producto=70d6700d-b8cb-44fa-9b09-ad7713b8035f');
assert.equal(redirectFor('https://sirevya.com.co/productos/70D6700D-B8CB-44FA-9B09-AD7713B8035F/?utm_source=qr'), '/?utm_source=qr&producto=70d6700d-b8cb-44fa-9b09-ad7713b8035f');
assert.equal(redirectFor('https://sirevya.com.co/politicas/'), '', 'unknown paths stay on the normal 404 page');
assert.equal(redirectFor('https://sirevya.com.co/categorias/camisones%2Fpromos/'), '', 'encoded separators are rejected');
assert.equal(redirectFor('https://sirevya.com.co/productos/not-a-uuid/'), '', 'non-UUID product paths are rejected');
assert.equal(redirectFor('https://sirevya.com.co/'), '', 'the root path never redirects');
console.log('PASS seo_404_route_fallback_regression: category/product deep links recover through the existing storefront router; unknown and invalid paths remain 404.');
