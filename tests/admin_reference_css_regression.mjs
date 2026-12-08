import assert from 'node:assert/strict';
import fs from 'node:fs';

const css = fs.readFileSync(new URL('../admin/catalog-admin-reference.css', import.meta.url), 'utf8');
const doc = fs.readFileSync(new URL('../docs/SIREVYA_ADMIN_REFERENCE_KIT_20261208.md', import.meta.url), 'utf8');

for (const selector of [
  '.sirevya-admin-reference',
  '.sirevya-admin-sidebar',
  '.sirevya-admin-nav-link',
  '.sirevya-admin-content',
  '.sirevya-admin-page-header',
  '.sirevya-admin-card',
  '.sirevya-admin-hero-editor',
  '.sirevya-admin-image-preview',
  '.sirevya-admin-form-grid',
  '.sirevya-admin-section-list',
  '.sirevya-admin-switch',
  '.sirevya-admin-savebar'
]) assert.ok(css.includes(selector), 'missing admin reference selector: ' + selector);

assert.match(css, /--sar-ruby:\s*#7b1730/i);
assert.match(css, /--sar-blush:\s*#f5e4e9/i);
assert.match(css, /--sar-sidebar:\s*#19191e/i);
assert.match(css, /@media\s*\(max-width:\s*760px\)/);
assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
assert.match(css, /:focus-visible/);
assert.match(css, /aria-current="page"/);
assert.match(css, /aria-checked="true"/);

const selectors = [...css.matchAll(/(^|})\s*([^@}{][^{]+)\{/g)].map(match => match[2].trim());
for (const selector of selectors) {
  assert.ok(
    selector.startsWith('.sirevya-admin-reference') || selector.startsWith('.sirevya-admin-'),
    'admin visual styles must remain namespaced: ' + selector
  );
}
for (const unsafe of ['#adminLogin', 'body {', 'button {', 'input {', 'form {']) {
  assert.equal(css.includes(unsafe), false, 'global selector must not be introduced: ' + unsafe);
}
assert.match(doc, /No se ha modificado.*admin\.html/);
assert.match(doc, /autenticación/);
assert.match(doc, /no es control de acceso/);
console.log('PASS sirevya_admin_reference_css_regression: namespaced sidebar, hero editor, form controls, section toggles, savebar, responsive/mobile and accessibility contracts.');
