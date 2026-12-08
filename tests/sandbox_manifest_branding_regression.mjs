import assert from 'node:assert/strict';
import fs from 'node:fs';

const manifest = JSON.parse(fs.readFileSync('sandbox/manifest.webmanifest', 'utf8'));
const sandboxHtml = fs.readFileSync('sandbox/index.html', 'utf8');
assert.ok(sandboxHtml.includes('href="/sandbox/manifest.webmanifest"'),
  'Sandbox must load its own manifest, not the Production root manifest');

assert.equal(manifest.start_url, '/sandbox/', 'Sandbox PWA must open inside the Sandbox scope');
assert.equal(manifest.scope, '/sandbox/', 'Sandbox PWA must remain isolated from the Production root scope');
assert.equal(manifest.theme_color, '#7b1730', 'installed Sandbox app chrome must use the approved ruby brand color');
assert.match(sandboxHtml, /<meta name="theme-color" content="#7b1730">/, 'mobile browser chrome must use the same Ruby color as the Sandbox PWA manifest');
assert.equal(manifest.background_color, '#ffffff', 'installed Sandbox app launch surface must remain clean white');
assert.equal(manifest.display, 'standalone', 'installed app display mode must remain standalone');
assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 2, 'PWA icons must remain configured');
for (const icon of manifest.icons) {
  assert.ok(icon.src.startsWith('/assets/pwa/'), 'PWA icons must use the existing public asset paths');
  assert.match(icon.sizes, /^\d+x\d+$/, 'PWA icon sizes must remain valid');
  assert.ok(fs.existsSync(icon.src.slice(1)), 'PWA icon file must exist: ' + icon.src);
}

console.log('PASS: Sandbox PWA branding uses ruby/white and preserves the isolated /sandbox/ scope.');
