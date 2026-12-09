import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = await fs.readFile(path.join(root, 'sw.js'), 'utf8');
const offlinePage = await fs.readFile(path.join(root, 'offline.html'), 'utf8');
const storefrontPage = await fs.readFile(path.join(root, 'index.html'), 'utf8');
const manifest = JSON.parse(await fs.readFile(path.join(root, 'manifest.webmanifest'), 'utf8'));

const storefrontThemeColor = storefrontPage.match(/<meta name="theme-color" content="([^"]+)">/)?.[1];
const offlineThemeColor = offlinePage.match(/<meta name="theme-color" content="([^"]+)">/)?.[1];
assert.equal(manifest.theme_color, '#7b1730', 'PWA manifest must retain the Sirevya ruby brand color');
assert.equal(storefrontThemeColor, manifest.theme_color, 'Storefront browser chrome color must match the installed PWA manifest');
assert.equal(offlineThemeColor, manifest.theme_color, 'Offline page browser chrome color must match the installed PWA manifest');

assert.match(offlinePage, /<html lang="es-CO">/);
assert.match(offlinePage, /<meta name="theme-color" content="#7b1730">/);
assert.match(offlinePage, /background: #fbf7f8/);
assert.match(offlinePage, /background: #fff;/);
assert.match(offlinePage, /id="retry"/);
assert.match(offlinePage, /window\.location\.reload\(\)/);
assert.match(offlinePage, /<meta name="robots" content="noindex,follow">/);
assert.doesNotMatch(offlinePage, /#e7193f|#050505|color-scheme: dark/,
  'The offline page must not retain the previous red/black visual theme');

assert.match(source, /const CACHE_NAME = 'sirevya-shell-v3';/,
  'The service worker must bump its shell cache after the Sirevya PWA manifest rebrand');
assert.match(source, /const CACHE_PREFIX = 'sirevya-shell-';/);
assert.match(source, /'\/manifest\.webmanifest'/,
  'The refreshed PWA manifest must be part of the versioned shell cache');
const shellBlock = source.match(/const SHELL_URLS = \[([\s\S]*?)\];/)?.[1] || '';
const shellUrls = [...shellBlock.matchAll(/'([^']+)'/g)].map(match => match[1]);
assert.ok(shellUrls.includes('/assets/sirevya-home-hero.webp'), 'The real homepage hero image must be pre-cached for offline visits');
assert.ok(!shellUrls.includes('/') && !shellUrls.includes('/index.html'),
  'Storefront HTML must not be pinned in the offline shell cache');

const listeners = new Map();
const calls = { opened: [], added: [], deleted: [], fetched: [], activeMatched: [], globalMatched: [], skipWaiting: 0, claimed: 0 };
const cache = {
  async addAll(urls) { calls.added.push([...urls]); },
  async match(request) {
    calls.activeMatched.push(typeof request === 'string' ? request : request.url);
    return new Response('cached shell v2');
  },
};
const cachesMock = {
  async open(name) { calls.opened.push(name); return cache; },
  async keys() { return ['sirevya-shell-v1', 'sirevya-shell-v2', 'unrelated-cache']; },
  async delete(name) { calls.deleted.push(name); return true; },
  async match(request) {
    calls.globalMatched.push(typeof request === 'string' ? request : request.url);
    return new Response('stale unrelated shell');
  },
};
const selfMock = {
  location: { origin: 'https://sirevya.com.co' },
  clients: { async claim() { calls.claimed += 1; } },
  async skipWaiting() { calls.skipWaiting += 1; },
  addEventListener(type, handler) { listeners.set(type, handler); },
};
let failNetwork = false;
const fetchMock = async request => {
  calls.fetched.push(request.url);
  if (failNetwork) throw new Error('simulated offline network');
  return new Response('fresh network page', { status: 200 });
};

vm.runInNewContext(source, {
  self: selfMock,
  caches: cachesMock,
  fetch: fetchMock,
  URL,
  Response,
  Promise,
});

const install = listeners.get('install');
assert.equal(typeof install, 'function', 'Service worker install handler must exist');
let installPromise;
install({ waitUntil(promise) { installPromise = promise; } });
await installPromise;
assert.deepEqual(calls.opened, ['sirevya-shell-v3']);
assert.ok(calls.added[0].includes('/manifest.webmanifest'));
assert.ok(calls.added[0].includes('/assets/sirevya-home-hero.webp'));
assert.equal(calls.skipWaiting, 1);

const activate = listeners.get('activate');
let activatePromise;
activate({ waitUntil(promise) { activatePromise = promise; } });
await activatePromise;
assert.deepEqual(calls.deleted, ['sirevya-shell-v1', 'sirevya-shell-v2']);
assert.equal(calls.claimed, 1);

const handleFetch = listeners.get('fetch');
let navigationResponse;
handleFetch({
  request: { method: 'GET', mode: 'navigate', url: 'https://sirevya.com.co/' },
  respondWith(promise) { navigationResponse = promise; },
});
assert.equal((await navigationResponse).status, 200);
assert.deepEqual(calls.fetched, ['https://sirevya.com.co/'],
  'Storefront navigation must use the network so published HTML is immediately visible');

let manifestResponse;
handleFetch({
  request: { method: 'GET', mode: 'cors', url: 'https://sirevya.com.co/manifest.webmanifest' },
  respondWith(promise) { manifestResponse = promise; },
});
assert.equal(await (await manifestResponse).text(), 'cached shell v2',
  'the active versioned cache must win over a stale duplicate URL in an unrelated cache');
assert.ok(calls.activeMatched.includes('https://sirevya.com.co/manifest.webmanifest'),
  'The manifest must be read from the newly versioned shell cache');
assert.deepEqual(calls.globalMatched, [], 'shell assets must never be looked up across unrelated caches');

let checkoutIntercepted = false;
handleFetch({
  request: { method: 'GET', mode: 'navigate', url: 'https://sirevya.com.co/checkout' },
  respondWith() { checkoutIntercepted = true; },
});
assert.equal(checkoutIntercepted, false,
  'Unknown or payment navigation routes must not be intercepted by the shell worker');

let externalIntercepted = false;
handleFetch({
  request: { method: 'GET', mode: 'navigate', url: 'https://payments.example.test/checkout' },
  respondWith() { externalIntercepted = true; },
});
assert.equal(externalIntercepted, false,
  'Cross-origin payment navigation must never be intercepted');

let postIntercepted = false;
handleFetch({
  request: { method: 'POST', mode: 'navigate', url: 'https://sirevya.com.co/checkout' },
  respondWith() { postIntercepted = true; },
});
assert.equal(postIntercepted, false,
  'Non-GET checkout submissions must never be intercepted');

let queryManifestIntercepted = false;
handleFetch({
  request: { method: 'GET', mode: 'cors', url: 'https://sirevya.com.co/manifest.webmanifest?v=2' },
  respondWith() { queryManifestIntercepted = true; },
});
assert.equal(queryManifestIntercepted, false,
  'Versioned manifest requests with query parameters must use the network rather than stale shell cache');

failNetwork = true;
let offlineFallback;
handleFetch({
  request: { method: 'GET', mode: 'navigate', url: 'https://sirevya.com.co/' },
  respondWith(promise) { offlineFallback = promise; },
});
assert.equal(await (await offlineFallback).text(), 'cached shell v2',
  'When the storefront network request fails, the worker must fall back to the cached offline page');
assert.ok(calls.activeMatched.includes('/offline.html'),
  'Offline navigation fallback must read the offline document from the active shell cache');
assert.deepEqual(calls.globalMatched, [], 'offline fallback must not use a stale unrelated cache');

console.log('pwa_shell_cache_regression: PASS (cache version refresh, new manifest shell, stale cache cleanup, network-first storefront navigation, no checkout interception).');
