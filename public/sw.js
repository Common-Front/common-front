// SPDX-License-Identifier: AGPL-3.0-or-later
// Common Front service worker: offline app shell + payload-less push alerts.

const VERSION = 'cf-v50';
const SHELL = [
  '/', '/index.html', '/css/app.css', '/js/app.js', '/js/util.js', '/js/i18n.js', '/i18n/en.js', '/i18n/es.json', '/i18n/zh.json', '/i18n/ko.json', '/i18n/vi.json', '/i18n/fr.json', '/i18n/ar.json', '/i18n/am.json', '/i18n/tl.json', '/i18n/ur.json', '/i18n/ru.json', '/js/map.js', '/js/media.js', '/js/pow-worker.js', '/js/federation.js',
  '/shared/scrub.js', '/shared/names.js', '/shared/geohash.js', '/data/jurisdictions.json', '/data/resources.json', '/data/kyr-resources.json', '/data/communities.json', '/data/registry.json', '/manifest.webmanifest',
  '/icons/icon.svg', '/icons/icon-192.png', '/icons/icon-512.png', '/press/logo.svg', '/fonts/anton.woff', '/fonts/inter-400.woff', '/fonts/inter-600.woff',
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
  if (url.pathname.startsWith('/api/')) return; // never cache API responses (they may be sensitive or stale)
  if (url.pathname.startsWith('/console/')) return; // the console is a separate app with its own worker; the public app never caches it
  // Network first so security fixes ship immediately; cache is the offline fallback.
  e.respondWith(fetch(e.request).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
    return res;
  }).catch(() => caches.match(e.request).then((r) => r || caches.match('/index.html'))));
});

// --- Watched areas live in IndexedDB on this device (same store the page uses).
function kvGet(key) {
  return new Promise((resolve) => {
    const r = indexedDB.open('common-front', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onerror = () => resolve(undefined);
    r.onsuccess = () => {
      const q = r.result.transaction('kv').objectStore('kv').get(key);
      q.onsuccess = () => resolve(q.result); q.onerror = () => resolve(undefined);
    };
  });
}

function kvSet(key, value) {
  return new Promise((resolve) => {
    const r = indexedDB.open('common-front', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onerror = () => resolve();
    r.onsuccess = () => { const t = r.result.transaction('kv', 'readwrite'); t.objectStore('kv').put(value, key); t.oncomplete = t.onerror = () => resolve(); };
  });
}

// The push carries no data. We fetch active alerts and decide here, on the device,
// whether any fall in a watched area. The server never learns the user's areas.
self.addEventListener('push', (e) => {
  e.waitUntil((async () => {
    const [watched, seen, alerts, assemblies] = await Promise.all([
      kvGet('watched'), kvGet('seen'),
      fetch('/api/alerts/active', { cache: 'no-store' }).then((r) => r.json()).catch(() => []),
      fetch('/api/assemblies/active', { cache: 'no-store' }).then((r) => r.json()).catch(() => []),
    ]);
    const areas = watched || [];
    const seenTags = Array.isArray(seen) ? seen : [];
    const shown = [];
    for (const a of alerts) {
      const w = areas.find((x) => (x.cells || [x.cell]).some((c) => a.cell.startsWith(c)));
      if (!w) continue;
      const tag = `${a.id}:${a.status}:${a.reportCount}`;
      if (seenTags.includes(tag)) continue;
      const label = a.status === 'retracted' ? 'Retracted' : a.status === 'verified' ? 'Verified' : 'Unconfirmed';
      const witness = a.witnessCall && a.witnessCall.active && a.status !== 'retracted';
      shown.push(self.registration.showNotification(witness ? `Witnesses needed: near ${w.name}` : `${label}: near ${w.name}`, {
        body: witness
          ? `${a.subject.label} (${a.status === 'verified' ? 'confirmed' : 'unconfirmed'}). Neighbors are asked to come observe, record, and support from a safe distance. Know your rights.`
          : `${a.subject.label} · ${a.size} people · ${a.reportCount} firsthand report(s). Do not go to the area.`,
        tag: a.id, renotify: true, icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', vibrate: a.status === 'retracted' ? [120] : [300, 120, 300], data: { url: '/#/map' },
      }));
      seenTags.push(tag);
    }
    for (const a of (Array.isArray(assemblies) ? assemblies : [])) {
      const w = areas.find((x) => (x.cells || [x.cell]).some((c) => a.cell.startsWith(c)));
      if (!w || a.status === 'retracted') continue;
      const tag = `asm:${a.id}:${a.status}:${a.count}`;
      if (seenTags.includes(tag)) continue;
      shown.push(self.registration.showNotification(`A lawful response is forming: near ${w.name}`, {
        body: `${a.count} neighbors in (${a.status === 'verified' ? 'confirmed' : 'unconfirmed'}). Come observe, record, and support from a safe distance. Keep it lawful \u2014 know your rights.`,
        tag: `asm-${a.id}`, renotify: true, icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', vibrate: [200, 80, 200], data: { url: '/#/live' },
      }));
      seenTags.push(tag);
    }
    // Browsers require a visible notification for every push. If nothing matched,
    // show a quiet, generic one that disappears right away.
    if (!shown.length) {
      await self.registration.showNotification('Common Front', { body: 'No new alerts in your areas.', tag: 'cf-quiet', silent: true });
      const n = await self.registration.getNotifications({ tag: 'cf-quiet' });
      setTimeout(() => n.forEach((x) => x.close()), 1500);
    }
    await kvSet('seen', seenTags.slice(-200));
    await Promise.all(shown);
  })());
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((cs) => {
    const c = cs.find((x) => x.url.startsWith(location.origin));
    return c ? c.navigate(e.notification.data?.url || '/').then((w) => w?.focus()) : self.clients.openWindow(e.notification.data?.url || '/');
  }));
});
