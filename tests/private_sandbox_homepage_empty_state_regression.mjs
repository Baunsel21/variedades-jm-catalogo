import assert from 'node:assert/strict';
import fs from 'node:fs';
import { patchPrivateSandboxHomepageEmptyState } from '../scripts/private_sandbox_homepage_empty_state_patch.mjs';

const source = fs.readFileSync(new URL('../storefront-homepage-admin.js', import.meta.url), 'utf8');
const patched = patchPrivateSandboxHomepageEmptyState(source);
const builder = fs.readFileSync(new URL('../scripts/build_private_sandbox_admin.mjs', import.meta.url), 'utf8');

assert.ok(patched.includes('La portada aún no está configurada'),
  'an empty private homepage must have an explicit administrative state');
assert.ok(patched.includes('homepage-admin-unconfigured'),
  'the empty state uses the existing Ruby/blush homepage admin card styling');
assert.ok(patched.includes("row?.active === true && Boolean("),
  'inactive content must never count as configured');
assert.ok(patched.includes('safeHttpsUrl(row.image_url)'),
  'banners and category tiles require a valid HTTPS image URL');
assert.ok(patched.includes('safeVideoUrl(row.video_url)'),
  'a valid HTTPS MP4/WebM banner may count as configured media');
assert.ok(patched.includes('safeHttpsUrl(row.mobile_image_url)'),
  'a valid mobile banner image may count as configured media');
assert.ok(patched.includes('availableProductIds.has(String(id))'),
  'a section counts only when it references a currently available commercial catalog product');
assert.ok(patched.includes('new Set(productOptions().map(row => String(row.id)))'),
  'the empty-state check uses the existing productOptions commercial-product exclusion');
assert.ok(patched.includes('El catálogo DEMO permanece exclusivo del Preview aislado'),
  'the message clearly preserves the separation between DEMO and commercial content');
assert.ok(patched.includes('shell.editors.append(emptyState)'),
  'the state is actually inserted into the private homepage editor');
assert.ok(source.includes('shell.editors.append(settings, banners, categories, sections);'),
  'the shared/root homepage editor source remains unchanged');
assert.ok(builder.includes("import { patchPrivateSandboxHomepageEmptyState } from './private_sandbox_homepage_empty_state_patch.mjs';"),
  'the private builder imports the new Sandbox-only patch');
assert.ok(builder.includes('patchPrivateSandboxHomepageEmptyState(homepageAdminSource)'),
  'the private builder applies the patch to its generated homepage editor copy');
assert.doesNotMatch(builder, /await copyFile\('storefront-homepage-admin\.js'\)/,
  'the builder must not overwrite its patched private output with the unmodified public source');

assert.throws(() => patchPrivateSandboxHomepageEmptyState(source.replace(
  'shell.editors.append(settings, banners, categories, sections);',
  ''
)), /anchor must exist exactly once/,
  'the transform fails closed if the expected homepage render anchor is absent');

console.log('PASS private_sandbox_homepage_empty_state_regression: active valid media, available commercial product references, DEMO isolation, private build wiring and root source preservation.');
