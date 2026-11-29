// SPDX-License-Identifier: AGPL-3.0-or-later
import { t, tt, lang } from './i18n.js';

/** Escape for HTML text and attributes. Every dynamic value goes through this. */
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export async function api(path, { method = 'GET', body, headers = {}, raw } = {}) {
  const opts = { method, headers: { ...headers }, credentials: 'same-origin', cache: 'no-store', referrerPolicy: 'no-referrer' };
  if (raw) { opts.body = raw; }
  else if (body !== undefined) { opts.body = JSON.stringify(body); opts.headers['Content-Type'] = 'application/json'; }
  const res = await fetch(path, opts);
  const isJson = (res.headers.get('content-type') || '').includes('json');
  const data = isJson ? await res.json() : await res.blob();
  if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
  return data;
}

export function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 3500);
}

const CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2 4 5v6c0 5 3.4 9.7 8 11 4.6-1.3 8-6 8-11V5l-8-3Zm-1.2 14.2-3.9-3.9 1.4-1.4 2.5 2.5 5.3-5.3 1.4 1.4-6.7 6.7Z"/></svg>';

/** The one verified marker used everywhere a fact has been verified. */
export const verifiedIcon = (on) => on
  ? `<span class="v yes" title="${tt('v.title.yes')}" aria-label="${tt('v.verified')}">${CHECK}${t('v.verified')}</span>`
  : `<span class="v no" title="${tt('v.title.no')}" aria-label="${tt('v.reported')}">${t('v.reported')}</span>`;

export const alertStatus = (a) => a.status === 'retracted'
  ? `<span class="status retracted">${t('st.retracted')}</span>`
  : a.status === 'verified'
    ? `<span class="status verified">✓ ${t('st.verified')}</span>`
    : `<span class="status unconfirmed">${t('st.unconfirmed')}</span>`;

export function ago(isoTime) {
  const m = Math.round((Date.now() - Date.parse(isoTime)) / 60e3);
  if (m < 1) return tt('ago.now');
  if (m < 60) return tt('ago.min', { n: m });
  const h = Math.round(m / 60);
  if (h < 48) return tt('ago.h', { n: h });
  return new Date(isoTime).toLocaleDateString(lang());
}
export const clock = (isoTime) => new Date(isoTime).toLocaleTimeString(lang(), { hour: 'numeric', minute: '2-digit' });

export function solvePow() {
  return api('/api/pow').then(({ challenge, difficulty }) => new Promise((resolve, reject) => {
    const w = new Worker('/js/pow-worker.js');
    w.onmessage = ({ data }) => { w.terminate(); resolve({ challenge, nonce: data.nonce }); };
    w.onerror = (e) => { w.terminate(); reject(e); };
    w.postMessage({ challenge, difficulty });
  }));
}

/** Tiny IndexedDB key-value store, shared shape with the service worker. */
const DB = 'common-front', OS = 'kv';
function db() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(OS);
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
export async function kvGet(k) {
  const d = await db();
  return new Promise((res) => { const r = d.transaction(OS).objectStore(OS).get(k); r.onsuccess = () => res(r.result); r.onerror = () => res(undefined); });
}
export async function kvSet(k, v) {
  const d = await db();
  return new Promise((res) => { const t = d.transaction(OS, 'readwrite'); t.objectStore(OS).put(v, k); t.oncomplete = res; });
}
export async function wipeLocal() {
  try { localStorage.clear(); sessionStorage.clear(); } catch {}
  try { await new Promise((r) => { const q = indexedDB.deleteDatabase(DB); q.onsuccess = q.onerror = q.onblocked = r; }); } catch {}
  try { for (const k of await caches.keys()) await caches.delete(k); } catch {}
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    const sub = await reg?.pushManager?.getSubscription();
    if (sub) { fetch('/api/push/unsubscribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: sub.endpoint }), keepalive: true }); await sub.unsubscribe(); }
  } catch {}
}

// ---- Units ------------------------------------------------------------------------
// Distances are stored in km; people choose how they see them. The default follows the
// device's region (miles in the US, Liberia and Myanmar), and the choice stays on this device.
export function units() {
  try { const u = localStorage.getItem('cf-units'); if (u === 'mi' || u === 'km' || u === 'both') return u; } catch {}
  // Our users span metric and imperial, so show both by default rather than guess
  // from the device's locale (which is often US/miles even for metric-native people).
  return 'both';
}
export function setUnits(u) { try { localStorage.setItem('cf-units', u); } catch {} }
const nice = (x) => (x >= 10 ? Math.round(x) : Math.round(x * 2) / 2).toLocaleString(lang());
/** "3 miles (5 km)", or just "5 km" / "3 miles" if the reader picked one unit. */
export const dist = (km) => {
  const u = units(), mi = `${nice(km * 0.621371)} ${tt('u.mi')}`, k = `${nice(km)} ${tt('u.km')}`;
  return u === 'mi' ? mi : u === 'km' ? k : `${mi} (${k})`;
};
/** "6 × 12 miles (10 × 20 km)", or a single unit if the reader picked one. */
export const size = (w, h) => {
  const u = units(), mi = `${nice(w * 0.621371)} × ${nice(h * 0.621371)} ${tt('u.mi')}`, k = `${nice(w)} × ${nice(h)} ${tt('u.km')}`;
  return u === 'mi' ? mi : u === 'km' ? k : `${mi} (${k})`;
};
