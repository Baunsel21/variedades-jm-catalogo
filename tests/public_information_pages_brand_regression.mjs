import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = name => fs.readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const paths = [
  'cambios-devoluciones.html',
  'politica-privacidad.html',
  'preguntas-frecuentes.html',
];
const sharedTokens = [
  '--ruby:#7b1730',
  '--ruby-deep:#5b1024',
  '--blush:#fbf5f6',
  '--line:#eee3e7',
  'color-scheme:light',
  'prefers-reduced-motion:reduce',
  ':focus-visible',
];

for (const path of paths) {
  const html = read(path);
  assert.match(html, /<html lang="es-CO">/, path + ': language remains Spanish (Colombia)');
  assert.match(html, /<meta name="theme-color" content="#7b1730">/, path + ': browser chrome matches Sirevya ruby');
  assert.match(html, /<meta name="viewport"/, path + ': responsive viewport remains declared');
  for (const token of sharedTokens) {
    assert.ok(html.includes(token), path + ': missing shared design/accessibility token ' + token);
  }
  assert.doesNotMatch(html, /#381426|#8f1630|#c18a47|#b89449|#9c772d|#805f1b/i,
    path + ': legacy brown/gold styling must not return');
  assert.match(html, /footerLinks/, path + ': related store information pages are reachable from footer');
  assert.match(html, /href="\/index\.html"/, path + ': footer provides a route back to the catalog');
}

const returns = read('cambios-devoluciones.html');
assert.match(returns, /Cambios, devoluciones y reembolsos/);
assert.match(returns, /Ninguna condición de esta página reduce los derechos que reconoce la ley colombiana/);
assert.match(returns, /https:\/\/wa\.me\/573243683383/);
assert.match(returns, /mailto:sirevya99@gmail\.com/);

const privacy = read('politica-privacidad.html');
assert.match(privacy, /Política de Tratamiento de Datos Personales/);
assert.match(privacy, /La autorización para recibir comunicaciones comerciales es independiente y opcional/);
assert.match(privacy, /nombre legal, identificación tributaria, domicilio para notificaciones/);

const storefront = read('index.html');
const facebookLinks = storefront.match(/<a\b[^>]*href="https:\/\/www\.facebook\.com\/share\/1FDRRXzGTb\/?"[^>]*>/g) || [];
assert.equal(facebookLinks.length, 2, 'Storefront footer and contact modal both expose Facebook');
const footerFacebookLink = facebookLinks.find(link => /class="footerContactLink"/.test(link));
const modalFacebookLink = facebookLinks.find(link => /class="contactLink"/.test(link));
assert.ok(footerFacebookLink, 'Footer Facebook link remains present and visibly styled');
assert.match(footerFacebookLink, /target="_blank" rel="noopener noreferrer"/, 'Footer Facebook opens safely in a new tab');
assert.ok(modalFacebookLink, 'Contact modal Facebook link remains present');
assert.doesNotMatch(modalFacebookLink, /target="_blank"/, 'Contact modal Facebook keeps its existing in-tab navigation');

const faq = read('preguntas-frecuentes.html');
assert.match(faq, /Preguntas frecuentes/);
assert.match(faq, /Selecciona la ciudad de destino en el checkout/);
assert.match(faq, /ciudades que la tienda tenga configuradas/);

const notFound = read('404.html');
assert.match(notFound, /<meta name="theme-color" content="#7b1730">/);
assert.match(notFound, /--ruby:#7b1730/);
assert.match(notFound, /href="\/"/);
assert.doesNotMatch(notFound, /#805f1b|#9c772d|#b89449|#c18a47/i);

assert.match(privacy, /href="mailto:sirevya99@gmail\.com"/,
  'Privacy requests expose a direct email action');
assert.match(privacy, /href="tel:\+573243683383"/,
  'Privacy requests expose a direct phone action');
assert.match(faq, /href="https:\/\/www\.facebook\.com\/share\/1FDRRXzGTb\//,
  'FAQ Facebook contact opens the official page');
assert.match(faq, /href="mailto:sirevya99@gmail\.com"/,
  'FAQ email contact is tappable');
assert.match(faq, /href="https:\/\/wa\.me\/573243683383"/,
  'FAQ offers the official WhatsApp contact');

const sandboxStorefront = read('sandbox/index.html');
assert.ok((sandboxStorefront.match(/573243683383/g) || []).length >= 5);
assert.doesNotMatch(sandboxStorefront, /573025469983|302 546 9983/);

const sandboxFaq = read('sandbox/preguntas-frecuentes.html');
assert.match(sandboxFaq, /\+57 324 368 3383/);
assert.doesNotMatch(sandboxFaq, /302 546 9983|573025469983/);

const sandboxPrivacy = read('sandbox/politica-privacidad.html');
assert.match(sandboxPrivacy, /\+57 324 368 3383/);
assert.doesNotMatch(sandboxPrivacy, /302 546 9983|573025469983/);

const legalContactRegister = read('docs/legal/datos-del-responsable-pendientes.md');
assert.match(legalContactRegister, /\+57 324 368 3383/);
assert.doesNotMatch(legalContactRegister, /302 546 9983|573025469983/);

console.log('public_information_pages_brand_regression: PASS (ruby/blush palette, responsive metadata, focus and reduced-motion support, related navigation, and legal/FAQ copy preserved).');
