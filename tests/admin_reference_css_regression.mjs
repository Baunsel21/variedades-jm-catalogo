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
  '.sirevya-admin-savebar',
  '.sirevya-admin-dropzone',
  '.sirevya-admin-image-actions',
  '.sirevya-admin-image-remove',
  '.sirevya-admin-media-grid',
  '.sirevya-admin-settings-layout',
  '.sirevya-admin-settings-preview',
  '.sirevya-admin-preview-frame',
  'body.sirevya-admin-reference-legacy .sidebar',
  'body.sirevya-admin-reference-legacy .navbtn.active',
  'body.sirevya-admin-reference-legacy .main',
  'body.sirevya-admin-reference-legacy .topbar',
  'body.sirevya-admin-reference-legacy .content',
  'body.sirevya-admin-reference-legacy .hero'
]) assert.ok(css.includes(selector), 'missing admin reference selector: ' + selector);

assert.match(css, /--sar-ruby:\s*#7b1730/i);
assert.match(css, /--sar-blush:\s*#f5e4e9/i);
assert.match(css, /--sar-sidebar:\s*#19191e/i);
assert.match(css, /@media\s*\(max-width:\s*760px\)/);
assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
assert.match(css, /:focus-visible/);
assert.match(css, /aria-current="page"/);
assert.match(css, /aria-checked="true"/);

assert.doesNotMatch(css, /(^|\n)\s*(body|button|input|form|nav|aside)\s*[{,]/,
  'global selectors must not be introduced');
assert.match(doc, /integración se realizó en admin[.]html/i);
assert.match(doc, /autenticación/);
assert.match(doc, /no es control de acceso/);
assert.match(css, /body\.sirevya-admin-reference-legacy #storefrontHomepageAdmin \.homepage-admin-card/);
assert.match(css, /body\.sirevya-admin-reference-legacy #storefrontHomepageAdmin \.homepage-admin-preview/);
assert.match(css, /--primary:\s*#7b1730/);
console.log('PASS sirevya_admin_reference_css_regression: namespaced sidebar, hero editor, form controls, section toggles, savebar, responsive/mobile and accessibility contracts.');
