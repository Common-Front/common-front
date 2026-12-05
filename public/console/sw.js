// SPDX-License-Identifier: AGPL-3.0-or-later
// Console service worker. Scope: /console/ only. It makes the console installable and
// gives it an offline shell, but it NEVER caches anything under /api/ — so the
// authenticated reviewer workflow bundle (/api/review/app.js) and all reviewer data
// are always fetched live and never persisted to a cache on the device.

const VERSION = 'cf-console-v2';
const SHELL = [
  '/console/', '/console/index.html', '/console/shell.js', '/console/manifest.webmanifest',
  '/css/app.css', '/console/icons/console.svg', '/console/icons/console-192.png', '/console/icons/console-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin || e.request.method !== 'GET') return;
  if (url.pathname.startsWith('/api/')) return; // never cache the API or the gated workflow bundle
  // Network first so fixes ship immediately; the cached shell is only an offline fallback.
  e.respondWith(fetch(e.request).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
    return res;
  }).catch(() => caches.match(e.request).then((r) => r || caches.match('/console/index.html'))));
});

// On-duty reviewer buzz: a payload-less push (no content on the wire) -> a generic notification
// with a vibrate pattern, so an on-duty reviewer's phone buzzes even with the console closed.
self.addEventListener('push', (e) => {
  e.waitUntil(self.registration.showNotification('Common Front — review needed', {
    body: 'Something new needs review. Open the console.',
    tag: 'cf-review', renotify: true, vibrate: [300, 120, 300],
    icon: '/console/icons/console-192.png', badge: '/console/icons/console-192.png',
    data: { url: '/console/' },
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cl) => {
    for (const c of cl) if (c.url.includes('/console')) return c.focus();
    return self.clients.openWindow('/console/');
  }));
});
