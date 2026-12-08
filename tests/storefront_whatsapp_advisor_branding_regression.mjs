import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync('sandbox/index.html', 'utf8');
const visualCss = readFileSync('sandbox/storefront-visual-polish.css', 'utf8');
const rubyCss = readFileSync('sandbox/storefront-ruby.css', 'utf8');

assert.match(html, /<a class="waHelpFloat"[^>]*aria-label="Contactar con asesoría por WhatsApp"/,
  'the floating WhatsApp control must remain a contextual advisor link');
assert.match(html, /<span class="waHelpLabel"><b>Asesoría<\/b><\/span><span class="waHelpIcon" aria-hidden="true">●<\/span>/,
  'the visible label must say Asesoría while the icon glyph remains decorative');
assert.match(html, /\.waHelpIcon:before\{content:"";display:block;[\s\S]*?-webkit-mask:url\("data:image\/svg\+xml,/,
  'the original WhatsApp SVG mask must remain available for the icon pseudo-element');
assert.match(visualCss, /\.waHelpIcon::before\s*\{[^}]*content:\s*""\s*!important;[^}]*display:\s*block\s*!important;[^}]*background:\s*#25d366\s*!important;/,
  'the final visual layer must restore the green WhatsApp mark instead of suppressing it');
assert.doesNotMatch(visualCss, /\.waHelpIcon::before\s*\{[^}]*content:\s*none\s*!important;[^}]*display:\s*none\s*!important;/,
  'the final visual layer must not hide the WhatsApp mark');
assert.match(visualCss, /\.waHelpFloat\s*\{[^}]*background:\s*transparent\s*!important;/,
  'the WhatsApp link wrapper must stay transparent, not a green circle/pill');
assert.match(rubyCss, /\.waHelpFloat\s*\{[^}]*background:\s*transparent\s*!important;/,
  'the final Ruby theme must preserve the transparent WhatsApp wrapper');
assert.match(visualCss, /\.waHelpIcon\s*,\s*\.waHelpIcon\s*>\s*\.waHelpSvg\s*\{[^}]*color:\s*#25d366\s*!important;/,
  'the WhatsApp icon color must remain official green');

console.log('PASS storefront_whatsapp_advisor_branding_regression: visible green WhatsApp glyph, Asesoría label, transparent wrapper.');
