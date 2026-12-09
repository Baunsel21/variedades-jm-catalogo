import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../sandbox/homepage-controls-preview.html', import.meta.url), 'utf8');
const js = fs.readFileSync(new URL('../sandbox/homepage-controls-preview.js', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../sandbox/homepage-controls-preview.css', import.meta.url), 'utf8');
const storefront = fs.readFileSync(new URL('../sandbox/storefront-reference-demo.js', import.meta.url), 'utf8');

assert.match(html, /name="sirevya-environment" content="sandbox"/i);
assert.match(html, /name="robots" content="noindex,nofollow"/i);
assert.match(html, /connect-src 'none'/i);
assert.match(html, /Editor de portada/i);
assert.match(html, /Banner principal \(slider\)/i);
assert.match(html, /Explora por categoría/i);
assert.match(html, /Secciones de portada/i);
assert.match(html, /Estilo general/i);
assert.match(html, /sólo en este navegador/i);
assert.match(html, /no se envían a Producción ni al administrador real/i);
assert.doesNotMatch(html, /class="store-preview"[^>]*aria-live=/i,
  'the entire mutable preview must not be a live region that repeats every replaced category and section');

for (const action of ['add-banner', 'remove-banner', 'move', 'save', 'reset', 'open-store']) {
  assert.ok(js.includes(`data-action="${action}"`) || js.includes(`action === '${action}'`),
    `configuration prototype must support ${action}`);
}
assert.match(js, /sirevya\.homepage-config-preview\.v1/);
assert.match(js, /window\.localStorage\.setItem/);
assert.match(js, /ALLOWED_IMAGES/);
assert.match(js, /textContent/);
assert.doesNotMatch(js, /\bfetch\s*\(|\.rpc\s*\(|https?:\/\/|wompi|checkout|addToCart|admin\.html/i);
assert.match(storefront, /applyLocalHomepageSettings/);
assert.match(storefront, /SAFE_DEMO_IMAGES\.has/);
assert.match(storefront, /section\.hidden = item\.enabled === false/);
assert.match(storefront, /tile\.dataset\.demoCategoryEnabled/);
assert.match(css, /@media \(max-width:600px\)/);

console.log('PASS homepage_controls_preview_regression: separate noindex configurator, local-only toggle/reorder/edit controls, bundled images only, and no Production or commerce integration.');
