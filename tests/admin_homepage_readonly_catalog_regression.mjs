import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../admin-homepage.html', import.meta.url), 'utf8');
const editor = readFileSync(new URL('../admin/_assets/_storefront-homepage-admin.js', import.meta.url), 'utf8');

assert.match(html, /_storefront-homepage-admin\\.js\\?v=20261214-readonly-catalog1/);
assert.match(editor, /callPublicCatalogRpc\\('get_public_catalog_readonly'\\)/);
assert.match(editor, /get_public_catalog_readonly/);
assert.doesNotMatch(editor, /callPublicCatalogRpc\\('get_public_catalog'\\)/,
  'The Production homepage editor must not call the legacy cleanup-on-read RPC.');
assert.match(editor, /\\['get_public_catalog_readonly', 'get_public_category_order'\\]/);

const start = editor.indexOf('async function loadRemoteConfig(');
const end = editor.indexOf('async function saveRemoteConfig(', start);
assert.ok(start >= 0 && end > start);
const load = editor.slice(start, end);
const adminRead = load.indexOf("state.client.rpc('admin_get_homepage_config')");
const authorized = load.indexOf('state.serverAuthorized = true');
const catalogLoad = load.indexOf('await loadRemoteCatalogOptions(generation, expectedUser)');
assert.ok(adminRead >= 0 && adminRead < authorized && authorized < catalogLoad,
  'The catalog query must stay behind the authenticated admin authorization check.');
console.log('PASS Production homepage editor uses the read-only catalog RPC after admin authorization.');
