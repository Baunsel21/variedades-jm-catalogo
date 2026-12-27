import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../storefront-homepage.css', import.meta.url), 'utf8');
const renderer = readFileSync(new URL('../storefront-homepage.js', import.meta.url), 'utf8');

assert.match(css, /object-fit:\s*var\(--home-desktop-fit,\s*contain\)\s*!important/,
  'Desktop debe respetar el ajuste elegido por el editor, con fallback visual previo.');
assert.match(css, /object-position:\s*var\(--home-desktop-position,\s*50% 50%\)\s*!important/,
  'Desktop debe respetar el encuadre elegido por el editor.');
assert.doesNotMatch(css, /object-fit:\s*contain\s*!important/,
  'No debe quedar una regla fija que anule object_fit.');
assert.doesNotMatch(css, /object-position:\s*center center\s*!important/,
  'No debe quedar una posición fija que anule object_position.');
assert.match(renderer, /setProperty\(`--home-\$\{device\}-fit`,\s*fit\)/,
  'El renderer ya guarda object_fit en las variables consumidas por CSS.');
assert.match(renderer, /setProperty\(`--home-\$\{device\}-position`,\s*position\)/,
  'El renderer ya guarda object_position en las variables consumidas por CSS.');
assert.match(css, /@media\(max-width:760px\)/,
  'La regla móvil independiente debe seguir presente.');
assert.match(css, /#homepageBannerRegion \.homepage-slide\[hidden\]\s*\{\s*display:\s*none\s*!important;/,
  'El estado hidden del renderer debe prevalecer sobre display:grid !important en escritorio.');

console.log('PASS homepage_banner_fit_regression: el hero desktop respeta fit/position, oculta slides inactivos y mantiene independiente la regla móvil.');
