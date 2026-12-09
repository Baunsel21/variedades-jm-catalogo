import assert from 'node:assert/strict';
import fs from 'node:fs';
import { patchPrivateSandboxHomepageEmptyState } from '../scripts/private_sandbox_homepage_empty_state_patch.mjs';

const source = fs.readFileSync(new URL('../storefront-homepage-admin.js', import.meta.url), 'utf8');
const patched = patchPrivateSandboxHomepageEmptyState(source);
assert.ok(patched.includes("La portada aún no está configurada"), 'empty homepage must have an explicit unconfigured state');
assert.ok(patched.includes("Esta vista administrativa no crea productos ni imágenes de demostración"), 'empty state must explain that DEMO content is not commercial');
assert.ok(patched.includes("state.data.banners.some(row => row.active === true"), 'inactive banners must not count as configured content');
assert.ok(patched.includes("state.data.categories.some(row => row.active === true"), 'inactive category tiles must not count as configured content');
assert.ok(patched.includes("state.data.sections.some(row => row.active === true"), 'inactive or empty sections must not count as configured content');
assert.ok(patched.includes("shell.editors.append(emptyState)"), 'empty state must render in the private admin');
assert.ok(source.includes("shell.editors.append(settings, banners, categories, sections);"), 'root homepage editor source remains unchanged; private builder applies patch only');
console.log('PASS private_sandbox_homepage_empty_state_regression: explicit empty state; only active configured commercial content counts; DEMO isolation explained; root source unchanged.');
