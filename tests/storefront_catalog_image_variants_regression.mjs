// Regresión estática: las tarjetas del catálogo envían variantes de imagen (?v=2&w=) sin
// cambiar la URL original, y todas las asignaciones de foto pasan por setCatalogImageSource.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

function extract(startMarker, endMarker) {
  const start = html.indexOf(startMarker);
  assert.ok(start >= 0, `falta ${startMarker}`);
  const end = html.indexOf(endMarker, start);
  return html.slice(start, end);
}

const block = extract('const CATALOG_IMAGE_WIDTHS=', 'let catalogLazyImageObserver=null;');
const fn = new Function(block + '; return {catalogImageVariant, catalogImageSrcset, CATALOG_IMAGE_SIZES, CATALOG_IMAGE_WIDTHS};')();
assert.deepEqual(fn.CATALOG_IMAGE_WIDTHS, [320, 480, 560, 720]);
assert.equal(fn.CATALOG_IMAGE_SIZES, '(max-width:600px) 50vw, (max-width:1100px) 33vw, 300px');

const original = 'https://sirevya-images.variedadesjm99.workers.dev/products/abc/def.jpg';
assert.equal(fn.catalogImageVariant(original, 480), original + '?v=2&w=480');
assert.equal(fn.catalogImageVariant('', 480), '');
assert.equal(fn.catalogImageVariant('/relative.jpg', 480), '', 'no toca rutas relativas');
assert.equal(fn.catalogImageSrcset(original).split(', ').length, 4);
assert.match(fn.catalogImageSrcset(original), /products\/abc\/def\.jpg\?v=2&w=720 720w$/);
// La URL original (sin parámetros) se mantiene en src: sin el worker nuevo se sirve igual que hoy.
const src = extract('function setCatalogImageSource(img,src){', 'let catalogLazyImageObserver=null;');
assert.match(src, /img\.src=src;/);

// Todas las asignaciones de foto de tarjetas pasan por el helper.
assert.match(html, /setCatalogImageSource\(img,src\);img\.removeAttribute\('data-src'\);return true;/);
assert.equal((html.match(/img\.src=img\.dataset\.src/g) || []).length, 0, 'el loader diferido ya no asigna src a mano');
assert.match(html, /if\(src\)\{setCatalogImageSource\(img,src\);img\.removeAttribute\('data-src'\)\}/);
assert.match(html, /if\(typeof setCatalogImageSource==='function'&&img\.closest\('#grid \.card'\)\)setCatalogImageSource\(img,nextSrc\);else img.src=nextSrc;/);

// Portada: configuración temprana en paralelo (no espera al catálogo) y la llamada de respaldo sigue.
assert.match(html, /window\.__sirevyaEarlyHomepageConfigPromise=/);
assert.match(html, /catalogInitialLoadComplete=true;[\s\S]{0,120}window\.refreshStorefrontHomepage\?\.\(\);/);
const sh = readFileSync(new URL('../storefront-homepage.js', import.meta.url), 'utf8');
assert.match(sh, /document\.addEventListener\('DOMContentLoaded', \(\) => \{\n[\s\S]{0,400}?refreshStorefrontHomepage\(\);/);
assert.match(sh, /const early = window\.__sirevyaEarlyHomepageConfigPromise;/);
assert.equal((sh.match(/sb\.rpc\('get_public_homepage_config'\)/g) || []).length, 1, 'una sola llamada directa (respaldo)');

console.log('PASS catalog image variants: srcset ?v=2&w= sin cambiar URLs, helper único y arranque paralelo de la portada');
