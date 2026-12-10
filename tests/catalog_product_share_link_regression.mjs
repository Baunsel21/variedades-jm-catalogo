import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
assert.doesNotMatch(source, /id="detailShare"|shareCurrentProductLink|Copiar enlace de este producto/, 'La interfaz pública no ofrece compartir producto.');
assert.doesNotMatch(source, /navigator\.share|navigator\.clipboard\.writeText/, 'No quedan acciones de compartir nativas o por portapapeles en la ficha.');
assert.match(source, /function openDirectProductFromLocation\(\)/, 'La apertura directa por URL de producto se conserva para navegación y SEO.');
assert.match(source, /requestAnimationFrame\(\(\)=>openDirectProductFromLocation\(\)\)/, 'La ruta directa se procesa después de cargar el catálogo.');

console.log('OK catalog_product_share_link_regression: compartir retirado; deep-link público conservado.');
