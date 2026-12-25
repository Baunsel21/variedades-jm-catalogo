import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const manifest = JSON.parse(await readFile(new URL('../manifest.webmanifest', import.meta.url), 'utf8'));
const workerSource = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
const offlineHtml = await readFile(new URL('../offline.html', import.meta.url), 'utf8');
const homepageHero = await readFile(new URL('../assets/sirevya-home-hero.webp', import.meta.url));
const storefrontHtml = await readFile(new URL('../index.html', import.meta.url), 'utf8');

assert.equal(manifest.id, '/');
assert.equal(manifest.start_url, '/');
assert.equal(manifest.scope, '/');
assert.equal(manifest.display, 'standalone');
assert.equal(manifest.lang, 'es-CO');
assert.deepEqual(manifest.icons.map(icon => icon.sizes), ['192x192', '512x512']);
assert.ok(manifest.icons.every(icon => icon.type === 'image/png' && icon.purpose === 'any'));

for (const icon of manifest.icons) {
  const size = Number(icon.sizes.split('x')[0]);
  const image = await readFile(new URL(`..${icon.src}`, import.meta.url));
  assert.equal(image.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(image.readUInt32BE(16), size);
  assert.equal(image.readUInt32BE(20), size);
}

assert.equal(homepageHero.subarray(0, 4).toString('ascii'), 'RIFF');
assert.equal(homepageHero.subarray(8, 12).toString('ascii'), 'WEBP');
assert.match(storefrontHtml, /<meta name="theme-color" content="#7b1730">/);
assert.match(storefrontHtml, /<link rel="manifest" href="\/manifest\.webmanifest">/);
assert.match(storefrontHtml, /navigator\.serviceWorker\.register\('\/sw\.js', \{ scope: '\/' \}\)/);
assert.match(offlineHtml, /Estás sin conexión/);
assert.match(offlineHtml, /No mostramos inventario, precios ni tarifas guardados como si fueran actuales/);
assert.doesNotMatch(offlineHtml, /(?:\$\s?\d|COP\s?\d|DEMO-\d{3})/);
assert.doesNotMatch(workerSource, /(?:cache|caches)\.put\s*\(/i);

const handlers = {};
const openedCaches = [];
const deletedCaches = [];
const matchedRequests = [];
const globalMatchedRequests = [];
let precached = [];
let networkFailures = false;
let networkFetches = 0;
let skippedWaiting = false;
let claimedClients = false;
const shownPushNotifications = [];
const openedWindowUrls = [];
let focusedAdminWindow = false;
let matchedWindowClients = [];
const existingAdminWindow = { url: 'https://sirevya.test/admin.html', async focus() { focusedAdminWindow = true; } };

const cache = {
  async addAll(urls) { precached = [...urls]; },
  async match(request) {
    matchedRequests.push(request);
    if (request === '/offline.html') return 'offline-shell';
    if (typeof request === 'object' && request.url.endsWith('/assets/pwa/icon-192.png')) return 'cached-icon';
    if (typeof request === 'object' && request.url.endsWith('/assets/sirevya-home-hero.webp')) return 'cached-home-hero';
    return null;
  },
};

const sandbox = {
  URL,
  Promise,
  Set,
  Response: { error: () => 'network-error' },
  fetch: async request => {
    networkFetches += 1;
    if (networkFailures) throw new Error('offline');
    return { status: 200, url: typeof request === 'string' ? request : request.url };
  },
  caches: {
    async open(name) { openedCaches.push(name); return cache; },
    async keys() { return ['unrelated-cache', 'sirevya-shell-v1', 'sirevya-shell-v2']; },
    async delete(name) { deletedCaches.push(name); return true; },
    async match(request) {
      globalMatchedRequests.push(request);
      return 'stale-unrelated-cache';
    },
  },
  self: {
    location: { origin: 'https://sirevya.test' },
    addEventListener(name, callback) { handlers[name] = callback; },
    async skipWaiting() { skippedWaiting = true; },
    registration: { async showNotification(title, options) { shownPushNotifications.push({ title, options }); } },
    clients: {
      async claim() { claimedClients = true; },
      async matchAll(options) { assert.equal(options.type, 'window'); assert.equal(options.includeUncontrolled, true); return matchedWindowClients; },
      async openWindow(url) { openedWindowUrls.push(url); return {}; },
    },
  },
};

vm.runInNewContext(workerSource, sandbox, { filename: 'sw.js' });
assert.equal(typeof handlers.install, 'function');
assert.equal(typeof handlers.activate, 'function');
assert.equal(typeof handlers.fetch, 'function');
assert.equal(typeof handlers.push, 'function');
assert.equal(typeof handlers.notificationclick, 'function');
assert.doesNotMatch(workerSource, /pushManager\.subscribe|Notification\.requestPermission|vapidPrivateKey/i,
  'Push remains inactive: no subscription, permission prompt, or private VAPID key');

let pushWork;
handlers.push({
  data: { json() { return { type: 'sirevya-admin-order', customer_email: 'private@example.test', customer_phone: '5551234567' }; } },
  waitUntil(promise) { pushWork = promise; },
});
await pushWork;
assert.equal(shownPushNotifications.length, 1);
assert.equal(shownPushNotifications[0].title, 'Sirevya · Pedido nuevo');
assert.equal(shownPushNotifications[0].options.body, 'Hay un pedido nuevo. Abre el administrador para revisarlo.');
assert.equal(shownPushNotifications[0].options.data.url, '/admin.html');
assert.doesNotMatch(JSON.stringify(shownPushNotifications), /private@example|5551234567/);
let clickWork, closedNotification = false;
handlers.notificationclick({ notification: { close() { closedNotification = true; } }, waitUntil(promise) { clickWork = promise; } });
await clickWork;
assert.equal(closedNotification, true);
assert.equal(openedWindowUrls[0], 'https://sirevya.test/admin.html');
matchedWindowClients = [existingAdminWindow];
handlers.notificationclick({ notification: { close() {} }, waitUntil(promise) { clickWork = promise; } });
await clickWork;
assert.equal(focusedAdminWindow, true, 'un clic reutiliza/focaliza una pestaña administrativa del mismo origen');

let installWork;
handlers.install({ waitUntil(promise) { installWork = promise; } });
await installWork;
assert.deepEqual(precached, ['/offline.html', '/manifest.webmanifest', '/assets/pwa/icon-192.png', '/assets/pwa/icon-512.png', '/assets/sirevya-home-hero.webp']);
assert.deepEqual(openedCaches, ['sirevya-shell-v3']);
assert.equal(skippedWaiting, true);

let activateWork;
handlers.activate({ waitUntil(promise) { activateWork = promise; } });
await activateWork;
assert.deepEqual(deletedCaches, ['sirevya-shell-v1', 'sirevya-shell-v2']);
assert.equal(claimedClients, true);

async function dispatchFetch(request) {
  let responsePromise;
  handlers.fetch({ request, respondWith(promise) { responsePromise = promise; } });
  return responsePromise;
}

const cachedIcon = await dispatchFetch({
  method: 'GET', mode: 'cors', url: 'https://sirevya.test/assets/pwa/icon-192.png',
});
assert.equal(cachedIcon, 'cached-icon');
const cachedHomeHero = await dispatchFetch({ method: 'GET', mode: 'cors', url: 'https://sirevya.test/assets/sirevya-home-hero.webp' });
assert.equal(cachedHomeHero, 'cached-home-hero');
assert.equal(networkFetches, 0);
assert.deepEqual(globalMatchedRequests, [], 'shell assets must be read from the versioned cache, not unrelated caches');

for (const url of [
  'https://sirevya.test/rest/v1/products',
  'https://sirevya.test/__preview_api/rest/v1/rpc/get_public_catalog',
  'https://supabase.invalid/rest/v1/products',
]) {
  assert.equal(await dispatchFetch({ method: 'GET', mode: 'cors', url }), undefined, `${url} must not be intercepted.`);
}
for (const method of ['HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']) {
  assert.equal(await dispatchFetch({ method, mode: 'cors', url: 'https://sirevya.test/' }), undefined, `${method} must not be intercepted or cached.`);
}
assert.equal(networkFetches, 0, 'Los métodos distintos de GET no deben llegar al fetch del service worker.');

const freshPage = await dispatchFetch({
  method: 'GET', mode: 'navigate', url: 'https://sirevya.test/storefront?availability=available',
});
assert.equal(freshPage.status, 200);
assert.equal(networkFetches, 1);
assert.ok(!matchedRequests.some(request => typeof request === 'object' && request.url.includes('/storefront')));

networkFailures = true;
const offlinePage = await dispatchFetch({
  method: 'GET', mode: 'navigate', url: 'https://sirevya.test/index.html',
});
assert.equal(offlinePage, 'offline-shell');
assert.ok(matchedRequests.includes('/offline.html'));
assert.deepEqual(globalMatchedRequests, [], 'offline fallback must not search unrelated caches');


assert.match(storefrontHtml, /hasSeenInitialController = Boolean\(navigator\.serviceWorker\.controller\)/);
assert.match(storefrontHtml, /addEventListener\('controllerchange'/);
assert.match(storefrontHtml, /window\.location\.reload\(\)/);
assert.match(storefrontHtml, /if \(reloadingForWorkerUpdate \|\| pendingWorkerUpdateReload\) return/);


// Runtime contract: first controller takeover on a fresh install must not reload;
// later worker replacement must reload exactly once. Existing controlled tabs reload
// once on update and ignore duplicate controllerchange notifications.
const pwaRegistrationStart = storefrontHtml.indexOf("if ('serviceWorker' in navigator) {");
const pwaRegistrationEnd = storefrontHtml.indexOf("\n</script>", pwaRegistrationStart);
assert.ok(pwaRegistrationStart >= 0 && pwaRegistrationEnd > pwaRegistrationStart,
  'service worker registration block boundaries must exist');
const pwaRegistrationBlock = storefrontHtml.slice(pwaRegistrationStart, pwaRegistrationEnd);
const instrumentedPwaRegistrationBlock = pwaRegistrationBlock.replace(
  'window.location.reload();',
  'window.__pwaReloadState = { pendingWorkerUpdateReload, reloadingForWorkerUpdate }; window.location.reload();',
);
assert.notEqual(instrumentedPwaRegistrationBlock, pwaRegistrationBlock,
  'reload instrumentation point must exist in the service worker block');

async function simulateControllerChanges({ initiallyControlled, checkoutOpen = false, orderSuccessOpen = false, initiallyHidden = false }) {
  const handlers = {};
  const documentHandlers = {};
  const windowHandlers = {};
  let reloadCount = 0;
  let checkoutIsOpen = checkoutOpen;
  let orderSuccessIsOpen = orderSuccessOpen;
  const mutationCallbacks = new Map();
  const registrations = [];
  const serviceWorker = {
    controller: initiallyControlled ? { scriptURL: 'https://sirevya.test/sw.js' } : null,
    addEventListener(name, callback) { handlers[name] = callback; },
    register(...args) { registrations.push(args); return Promise.resolve({}); },
  };
  const checkoutModal = { classList: { contains(name) { return name === 'open' && checkoutIsOpen; } } };
  const orderSuccessModal = { classList: { contains(name) { return name === 'open' && orderSuccessIsOpen; } } };
  class FakeMutationObserver {
    constructor(callback) { this.callback = callback; this.disconnected = false; this.target = null; }
    observe(target, options) {
      assert.ok([checkoutModal, orderSuccessModal].includes(target), 'safe reload observer must watch purchase-flow screens');
      assert.equal(options.attributeFilter[0], 'class');
      this.target = target;
      mutationCallbacks.set(target, this.callback);
    }
    disconnect() { this.disconnected = true; }
  }
  const document = {
    visibilityState: initiallyHidden ? 'hidden' : 'visible',
    getElementById(id) {
      if (id === 'checkoutModal') return checkoutModal;
      if (id === 'orderSuccess') return orderSuccessModal;
      return null;
    },
    addEventListener(name, callback) { documentHandlers[name] = callback; },
  };
  const window = {
    location: { reload() { reloadCount += 1; } },
    addEventListener(name, callback) { windowHandlers[name] = callback; },
  };
  const context = vm.createContext({ navigator: { serviceWorker }, window, document, console: { warn() {} } });
  context.MutationObserver = FakeMutationObserver;
  vm.runInContext(instrumentedPwaRegistrationBlock, context, { filename: 'pwa-registration.js' });
  await Promise.resolve();
  assert.equal(typeof handlers.controllerchange, 'function');
  assert.equal(registrations.length, 1, 'worker must register exactly once');
  assert.equal(registrations[0][0], '/sw.js', 'worker script must remain at the storefront root');
  assert.equal(registrations[0][1].scope, '/', 'worker scope must remain the storefront root');

  handlers.controllerchange();
  if (!initiallyControlled) {
    assert.equal(reloadCount, 0, 'first-ever controller takeover must not cause an unnecessary reload');
  }
  handlers.controllerchange();
  handlers.controllerchange();

  if (checkoutOpen || orderSuccessOpen || initiallyHidden) {
    assert.equal(reloadCount, 0, 'worker update must not reload during checkout, order confirmation, or a hidden tab');
    if (checkoutOpen) {
      checkoutIsOpen = false;
      assert.equal(typeof mutationCallbacks.get(checkoutModal), 'function', 'checkout close must be observed');
      mutationCallbacks.get(checkoutModal)();
    }
    if (orderSuccessOpen) {
      orderSuccessIsOpen = false;
      assert.equal(typeof mutationCallbacks.get(orderSuccessModal), 'function', 'order confirmation close must be observed');
      mutationCallbacks.get(orderSuccessModal)();
    }
    if (initiallyHidden) {
      document.visibilityState = 'visible';
      assert.equal(typeof documentHandlers.visibilitychange, 'function');
      documentHandlers.visibilitychange();
    }
  }
  assert.equal(reloadCount, 1, 'an update must reload once after the page reaches a safe point');
  assert.equal(window.__pwaReloadState.pendingWorkerUpdateReload, false,
    'the deferred update marker must clear before reload');
  assert.equal(window.__pwaReloadState.reloadingForWorkerUpdate, true,
    'the reload guard must be set before reload');
  return reloadCount;
}

assert.equal(await simulateControllerChanges({ initiallyControlled: false }), 1);
assert.equal(await simulateControllerChanges({ initiallyControlled: true }), 1);
assert.equal(await simulateControllerChanges({ initiallyControlled: true, checkoutOpen: true }), 1);
assert.equal(await simulateControllerChanges({ initiallyControlled: true, orderSuccessOpen: true }), 1);
assert.equal(await simulateControllerChanges({ initiallyControlled: true, initiallyHidden: true }), 1);

console.log('pwa_shell_regression: OK (iconos cuadrados; solo shell estático en caché; navegación viva network-first; catálogo, APIs y mutaciones sin caché)');
