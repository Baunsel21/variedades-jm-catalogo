import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const footerStart = source.indexOf('<div class="footerFeatures">');
const footerEnd = source.indexOf('</div><div class="footerBrand">', footerStart);
assert.ok(footerStart >= 0 && footerEnd > footerStart, 'Debe existir el bloque de beneficios del pie de página.');

const footer = source.slice(footerStart, footerEnd);
const icons = [...footer.matchAll(/<span class="footerFeatureIcon" aria-hidden="true">([\s\S]*?)<\/span>/g)];
assert.equal(icons.length, 4, 'Se conservan los cuatro beneficios del pie.');
for (const [index, icon] of icons.entries()) {
  assert.match(icon[1], /^<svg viewBox="0 0 24 24">[\s\S]*<\/svg>$/,
    `El beneficio ${index + 1} usa un icono SVG lineal, no un emoji.`);
}
for (const label of ['Envíos', 'Pagos', 'Compra segura', 'Atención']) {
  assert.ok(footer.includes(`<span>${label}</span>`), `Se conserva el texto del beneficio: ${label}.`);
}
assert.match(source, /\.footerFeatureIcon svg\{display:block;width:18px;height:18px;fill:none;stroke:currentColor/);
assert.match(source, /\.footerFeatureIcon\{[^}]*background:#fff7f9;color:#7b1730/);

console.log('storefront_footer_line_icons_regression: PASS — four benefits, accessible line SVGs, no emoji icons, ruby/blush palette.');
