'use strict';

// Bump this version whenever a cached shell asset (especially the PWA manifest) changes.
const CACHE_NAME = 'sirevya-shell-v3';
const CACHE_PREFIX = 'sirevya-shell-';
const SHELL_URLS = [
  '/offline.html',
  '/manifest.webmanifest',
  '/assets/pwa/icon-192.png',
  '/assets/pwa/icon-512.png',
  '/assets/sirevya-home-hero.webp',
];
const SHELL_PATHS = new Set(SHELL_URLS);
const STOREFRONT_NAVIGATION_PATHS = new Set(['/', '/index.html', '/storefront']);

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(SHELL_URLS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(names => Promise.all(names
        .filter(name => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
        .map(name => caches.delete(name))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('push', event => {
  if (!event.data) return;
  let payload;
  try { payload = event.data.json(); } catch (_) { return; }
  if (payload?.type === 'sirevya-admin-order') {
    event.waitUntil(self.registration.showNotification('Sirevya · Pedido nuevo', {
      body: 'Hay un pedido nuevo. Abre el administrador para revisarlo.',
      icon: '/assets/pwa/icon-192.png',
      badge: '/assets/pwa/icon-192.png',
      tag: 'sirevya-admin-new-order',
      renotify: false,
      data: { url: '/admin.html' },
    }));
    return;
  }
  if (payload?.type === 'sirevya-whatsapp-handoff') {
    event.waitUntil(self.registration.showNotification('Sirevya · Nueva solicitud de WhatsApp', {
      body: 'Hay una conversación que necesita atención humana. Abre el administrador para revisarla.',
      icon: '/assets/pwa/icon-192.png',
      badge: '/assets/pwa/icon-192.png',
      tag: 'sirevya-admin-whatsapp-handoff',
      renotify: true,
      data: { url: '/admin.html' },
    }));
  }
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const target = new URL('/admin.html', self.location.origin).href;
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const adminWindow = windows.find(client => {
      try {
        const url = new URL(client.url);
        return url.origin === self.location.origin && url.pathname === '/admin.html';
      } catch (_) { return false; }
    });
    if (adminWindow) return adminWindow.focus();
    return self.clients.openWindow(target);
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (SHELL_PATHS.has(url.pathname) && !url.search) {
    event.respondWith(
      caches.open(CACHE_NAME).then(cache => cache.match(request)).then(cached => cached || fetch(request)),
    );
    return;
  }

  if (request.mode !== 'navigate' || !STOREFRONT_NAVIGATION_PATHS.has(url.pathname)) return;

  event.respondWith(
    fetch(request).catch(async () => {
      const cache = await caches.open(CACHE_NAME);
      return (await cache.match('/offline.html')) || Response.error();
    }),
  );
});
