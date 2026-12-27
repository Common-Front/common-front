// SPDX-License-Identifier: AGPL-3.0-or-later
import { esc, api, toast, verifiedIcon, alertStatus, ago, clock, solvePow, kvGet, kvSet, wipeLocal, size, dist, persistStorage } from './util.js';
import { flushQueue, addEntry } from './report-queue.js';
import { t, tt, LANGS, setLang, setGlobals, pickInitial, lang } from './i18n.js';
import { encryptVault, decryptVault, isVaultBlob } from './vault-crypto.js';
import { FLAGS } from './flags.js';
import { createMap } from './map.js';
import { stripImage, kindOf, ACCEPTED } from './media.js';
import { loadRegistry, routeBase, nodeForCell, streamBases } from './federation.js';
import { scrub } from '/shared/scrub.js';
import { encode, coarsen, center, areaAround, WATCH_RADIUS_KM, bounds as geoBounds } from '/shared/geohash.js';

const app = document.getElementById('app');
// One-time cleanup: a short-lived "Remember my topics on this phone" option (Dec 5, 2026) could
// save the reader's Your safety topics here. Erase any saved copy on every start, whether or not
// the reader ever opens Help. Keep this line for good: phones that come back later still need it.
try { localStorage.removeItem('cf-sec-topics'); } catch {}
let META, JURIS, KYR;
const catLabel = (id) => tt(`cat.${id}`);
const eqLabel = (id) => tt(`eq.${id}`);
const dirLabel = (id) => tt(`dir.${id}`);
const sizeLabel = (s) => (s === 'unknown' ? tt('size.unknown') : s);
// A copy of Common Front for another city names its own area; the built-in translations name Greater Washington.
const areaName = () => (META.serviceArea.custom ? META.serviceArea.name : tt('area.name'));
const translationNote = () => (lang() === 'en' ? '' : `<p class="muted small">${t('translation.note')}</p>`);
// Join short inline links/labels with a middot that never strands at a line edge: each
// separator binds to the item that follows it, so a '\u00b7' never begins or ends a line.
// See docs/COPY_GUIDELINES.md → Formatting → Line wrapping.
const midrow = (parts) => parts.filter(Boolean).map((p, i) => (i ? `<span class="sep">\u00b7 ${p}</span>` : p)).join(' ');
async function renderOffline() {
  const el = document.getElementById('offline-note'); if (!el) return;
  const off = navigator.onLine === false;
  let queued = 0;
  try { queued = ((await kvGet('queue')) || []).length; } catch {}
  if (off) { el.hidden = false; el.textContent = tt('offline.note') + (queued ? ' ' + tt('queue.waiting', { n: queued }) : ''); }
  else if (queued) { el.hidden = false; el.textContent = tt('queue.waiting', { n: queued }); }
  else { el.hidden = true; }
}

// =====================================================================================
// Boot
// =====================================================================================
const brandMark = () => `<svg class="cf-mark" viewBox="0 0 120 100" aria-hidden="true"><path d="M10,86 L10,46.5 A6.5,6.5 0 0 1 23,46.5 L23,86 Z" fill="var(--ink)"/><path d="M32,86 L32,32.5 A6.5,6.5 0 0 1 45,32.5 L45,86 Z" fill="#e0115f"/><path d="M54,86 L54,22.5 A6.5,6.5 0 0 1 67,22.5 L67,86 Z" fill="#ffd84d"/><path d="M76,86 L76,32.5 A6.5,6.5 0 0 1 89,32.5 L89,86 Z" fill="#e0115f"/><path d="M98,86 L98,46.5 A6.5,6.5 0 0 1 111,46.5 L111,86 Z" fill="var(--ink)"/><rect x="4" y="84" width="113" height="11" rx="4" fill="var(--ink)"/></svg>`;
async function boot() {
  await setLang(pickInitial());
  try { META = await api('/api/meta'); kvSet('meta-cache', META); }
  catch (e) { META = await kvGet('meta-cache'); if (!META) throw e; }
  JURIS = await api('/data/jurisdictions.json');
  try { KYR = await api('/data/kyr-resources.json'); kvSet('kyr-cache', KYR); }
  catch (e) { KYR = await kvGet('kyr-cache') || { national: [], states: {} }; }
  await loadRegistry().catch(() => {});   // federation: cache the node registry for on-device routing
  await setLang(lang());
  document.querySelectorAll('[data-lang]').forEach((sel) => {
    sel.innerHTML = LANGS.map((l) => `<option value="${l.code}" lang="${l.code}" ${l.code === lang() ? 'selected' : ''}>${esc(l.name)}</option>`).join('');
    sel.onchange = async () => { await setLang(sel.value, true); document.querySelectorAll('[data-lang]').forEach((x) => { x.value = sel.value; }); live.update(); route(); };
  });
  // ---- Solidarity & national-origin themes --------------------------------------------------
  // Recolour the whole chrome (stripe, caution-tape banner, buttons, accents) to an identity flag
  // or a country of origin. Opt-in via the picker; "CF Theme" clears it. Ink colours are computed
  // for contrast so banner/button text stays legible on any flag colour.
  const IDENTITY = {
    progress: ['#e40303', '#ff8c00', '#ffed00', '#008026', '#004dff', '#750787', '#000000', '#613915', '#74d7ee', '#ffafc8', '#ffffff'],
    trans: ['#5bcefa', '#f5a9b8', '#ffffff', '#f5a9b8', '#5bcefa'],
    nonbinary: ['#fcf434', '#9c59d1', '#2c2c2c', '#ffffff'],
    bi: ['#d60270', '#9b4f96', '#0038a8'],
    lesbian: ['#d52d00', '#ff9a56', '#ffffff', '#d362a4', '#a30262'],
    pan: ['#ff218c', '#ffd800', '#21b1ff'],
    ace: ['#000000', '#a3a3a3', '#800080', '#ffffff'],
    intersex: ['#ffd800', '#7902aa'],
    panafrican: ['#e31b23', '#000000', '#007a3d'],
    disability: ['#595959', '#cf7280', '#eede77', '#e5e5e5', '#7bc2e0', '#3bab6f'],
  };
  const themeColors = (code) => IDENTITY[code] || FLAGS[code] || null;
  // The six-stripe 'rainbow' theme was retired: the 2018 Progress Pride flag is the one Pride theme.
  const curTheme = () => { try { const v = localStorage.getItem('cf-theme') || ''; return v === 'rainbow' ? 'progress' : v; } catch { return ''; } };
  const relLum = (hex) => {
    const n = parseInt(hex.slice(1), 16), f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f((n >> 16) & 255) + 0.7152 * f((n >> 8) & 255) + 0.0722 * f(n & 255);
  };
  const inkOn = (hex) => { const L = relLum(hex), dk = (L + 0.05) / (relLum('#15171c') + 0.05), lt = 1.05 / (L + 0.05); return dk >= lt ? '#15171c' : '#ffffff'; };
  const crOf = (a, b) => { const x = relLum(a), y = relLum(b), hi = Math.max(x, y), lo = Math.min(x, y); return (hi + 0.05) / (lo + 0.05); };
  const toHex = (r, g, b) => '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
  const mix = (a, b, f) => { const A = parseInt(a.slice(1), 16), B = parseInt(b.slice(1), 16); const ch = (s) => [(A >> s) & 255, (B >> s) & 255]; const [ar, br] = ch(16), [ag, bg] = ch(8), [ab, bb] = ch(0); return toHex(ar + (br - ar) * f, ag + (bg - ag) * f, ab + (bb - ab) * f); };
  const paperNow = () => { try { return matchMedia('(prefers-color-scheme: dark)').matches ? '#0e1430' : '#ffffff'; } catch { return '#ffffff'; } };
  const accentText = (hex) => { const paper = paperNow(), toward = inkOn(paper); let c = hex; for (let i = 0; i < 16 && crWorst(c, paper) < 4.5; i++) c = mix(c, toward, 0.10); return c; };
  // Colour-vision-deficiency-robust ink. Reds look dim to protanopes but bright to deuteranopes,
  // so no single ink on a pure red satisfies both; we size the FILL so text clears AA under the
  // worst of normal, protanope (M-cone) and deuteranope (L-cone) luminance — and keep the fill as
  // close to the true flag colour as that allows. White (max luminance for every observer) is the
  // safe default for saturated colours; genuine pastels keep dark ink.
  const linCh = (hex) => { const n = parseInt(hex.slice(1), 16), ch = (sh) => { const v = ((n >> sh) & 255) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return [ch(16), ch(8), ch(0)]; };
  const coneCr = (a, b, kr, kg, kb) => { const Y = (h) => { const c = linCh(h); return kr * c[0] + kg * c[1] + kb * c[2]; }; const x = Y(a), y = Y(b), hi = Math.max(x, y), lo = Math.min(x, y); return (hi + 0.05) / (lo + 0.05); };
  const crWorst = (a, b) => Math.min(crOf(a, b), coneCr(a, b, 0.15537, 0.75789, 0.08670), coneCr(a, b, 0.31399, 0.63951, 0.04650));
  const rgbDist = (a, b) => { const A = parseInt(a.slice(1), 16), B = parseInt(b.slice(1), 16); return Math.hypot(((A >> 16) & 255) - ((B >> 16) & 255), ((A >> 8) & 255) - ((B >> 8) & 255), (A & 255) - (B & 255)); };
  const robustInk = (c) => { const W = '#ffffff', D = '#15171c'; let fw = c; for (let i = 0; i < 24 && crWorst(fw, W) < 4.5; i++) fw = mix(fw, '#000000', 0.06); let fd = c; for (let i = 0; i < 24 && crWorst(fd, D) < 4.5; i++) fd = mix(fd, '#ffffff', 0.06); const okW = crWorst(fw, W) >= 4.5, okD = crWorst(fd, D) >= 4.5; if (okW && !okD) return { fill: fw, ink: W }; if (okD && !okW) return { fill: fd, ink: D }; return rgbDist(c, fw) <= rgbDist(c, fd) ? { fill: fw, ink: W } : { fill: fd, ink: D }; };
  const DEFAULT_CHROME = '#1b2a6b';
  const setChrome = (c) => { const m = document.querySelector('meta[name="theme-color"]'); if (m) m.setAttribute('content', c); };
  const THEME_VARS = ['--cf-stripe', '--action', '--action-ink', '--live', '--live-ink', '--misreg', '--accent-text'];
  const applyTheme = (code) => {
    const el = document.documentElement, s = el.style;
    el.classList.toggle('low-sensory', code === 'low');
    const cols = code && code !== 'low' && themeColors(code);
    if (!cols || !cols.length) { delete el.dataset.solidarity; THEME_VARS.forEach((p) => s.removeProperty(p)); setChrome(DEFAULT_CHROME); return; }
    el.dataset.solidarity = code;
    const step = 100 / cols.length;
    const stripe = 'linear-gradient(90deg,' + cols.map((c, i) => `${c} ${(i * step).toFixed(2)}% ${((i + 1) * step).toFixed(2)}%`).join(',') + ')';
    const strong = cols.filter((c) => relLum(c) < 0.8);
    const accent = strong[0] || cols[0], live = strong[1] || strong[0] || cols[0];
    const A = robustInk(accent), L = robustInk(live);
    s.setProperty('--cf-stripe', stripe);
    s.setProperty('--action', A.fill); s.setProperty('--action-ink', A.ink);
    s.setProperty('--live', L.fill); s.setProperty('--live-ink', L.ink);
    s.setProperty('--misreg', strong[1] || accent); s.setProperty('--accent-text', accentText(accent));
    setChrome(L.fill);
  };
  applyTheme(curTheme());
  try { matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme(curTheme())); } catch {}
  const regionNames = (() => { try { return new Intl.DisplayNames([lang()], { type: 'region' }); } catch { return null; } })();
  const countryName = (code) => { try { return (regionNames && regionNames.of(code)) || code; } catch { return code; } };
  const countryOpts = Object.keys(FLAGS).map((c) => [c, countryName(c)]).sort((a, b) => a[1].localeCompare(b[1], lang()));
  document.querySelectorAll('[data-theme-sel]').forEach((sel) => {
    const opt = ([v, lbl]) => `<option value="${esc(v)}" ${v === curTheme() ? 'selected' : ''}>${esc(lbl)}</option>`;
    const idOpts = [['progress', t('theme.progress')], ['trans', t('theme.trans')], ['nonbinary', t('theme.nonbinary')], ['bi', t('theme.bi')], ['lesbian', t('theme.lesbian')], ['pan', t('theme.pan')], ['ace', t('theme.ace')], ['intersex', t('theme.intersex')], ['panafrican', t('theme.panafrican')], ['disability', t('theme.disability')]];
    sel.setAttribute('aria-label', tt('theme.label'));
    sel.innerHTML = opt(['', t('theme.off')]) + opt(['low', t('theme.lowsensory')])
      + `<optgroup label="${esc(tt('theme.group.national'))}">${countryOpts.map(opt).join('')}</optgroup>`
      + `<optgroup label="${esc(tt('theme.group.solidarity'))}">${idOpts.map(opt).join('')}</optgroup>`;
    sel.onchange = () => { const v = sel.value; try { if (v) localStorage.setItem('cf-theme', v); else localStorage.removeItem('cf-theme'); } catch {} applyTheme(v); document.querySelectorAll('[data-theme-sel]').forEach((x) => { x.value = v; }); };
  });
  document.getElementById('source-link').href = META.sourceUrl;
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  setupQuickExit();
  live.connect();
  live.poll(); setInterval(() => { if (!document.hidden) live.poll(); }, 60e3);
  window.addEventListener('hashchange', route);
  window.addEventListener('online', renderOffline);
  window.addEventListener('offline', renderOffline);
  window.addEventListener('online', flushReports);
  renderOffline();
  flushReports();
  // Navigate in place (replaceState) so screens don't stack in Back-history — the
  // Quick Exit then can't be undone by pressing Back to an earlier in-app screen.
  document.addEventListener('click', (e) => {
    const a = e.target.closest?.('a[href^="#/"]'); if (!a || e.defaultPrevented) return;
    e.preventDefault(); go(a.getAttribute('href'));
  });
  // Installed PWAs (esp. iOS standalone) have no tab for target="_blank" to open into,
  // so tapping an external link errors. Route external links to the system browser.
  document.addEventListener('click', (e) => {
    const a = e.target.closest?.('a[target="_blank"]'); if (!a || e.defaultPrevented) return;
    const href = a.getAttribute('href') || ''; if (!/^https?:\/\//i.test(href)) return;
    if (!isInstalled()) return;
    e.preventDefault();
    const w = window.open(href, '_blank', 'noopener');
    if (!w) window.location.href = href;
  });
  route();
}

function setupQuickExit() {
  const exit = async () => { document.body.innerHTML = ''; await wipeLocal(); location.replace('https://www.weather.gov/'); };
  document.querySelectorAll('[data-exit]').forEach((b) => b.addEventListener('click', exit));
  let presses = [];
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    presses = [...presses.filter((t) => Date.now() - t < 1500), Date.now()];
    if (presses.length >= 3) exit();
  });
}

const ROUTES = {
  '': viewHome, alerts: quickAlerts, help: viewHelp, safety: viewSafety, stay: viewStay, resist: viewResist, map: viewMap, live: () => viewMap('now'), record: () => viewMap('record'), summary: viewSummary,
  report: viewReport, status: viewStatus, join: viewJoin, volunteer: () => viewJoin('volunteer'), support: () => viewJoin('donate'),
  about: viewAbout, terms: viewTerms, press: viewPress, install: viewInstall, how: viewHow, details: viewDetails, kyr: viewKyr, suggest: viewSuggest,
  'report-camera': viewReportCamera, transparency: viewTransparency, verify: viewVerify,
  vault: viewVault, cameras: () => viewMap('cameras'), run: viewRun,
};
// Which of the four main places each screen belongs to.
const SECTION = { help: 'help', stay: '-', resist: '-', safety: '-', kyr: 'help', how: 'help', suggest: 'help', alerts: 'map', live: 'map', record: 'map', summary: 'map', status: 'report', volunteer: 'join', support: 'join', about: '-', terms: '-', press: '-', install: 'join', 'report-camera': 'map', transparency: '-', verify: '-', vault: '-', cameras: 'map', run: '-' };
// Navigate without pushing a new history entry, so the app stays a single entry
// and Quick Exit (which replaces it with a decoy) can't be walked back into.
function go(hash) { if (hash && hash !== location.hash) history.replaceState(null, '', hash); route(); }
function route() {
  const [name, arg] = location.hash.replace(/^#\/?/, '').split('/');
  const section = ROUTES[name] ? (SECTION[name] ?? name) : '';
  document.querySelectorAll('[data-nav]').forEach((a) => { if (a.dataset.nav !== section) a.removeAttribute('aria-current'); else a.setAttribute('aria-current', 'page'); });
  live.onView = null;
  if (name !== 'vault') vaultLock();
  (ROUTES[name] || viewHome)(arg);
  app.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

// =====================================================================================
// Real-time alerts (live connection + watched areas live on this device only)
// =====================================================================================
const live = {
  alerts: new Map(),
  assemblies: new Map(),   // id -> forming/verified lawful-assembly signal (F3 Phase 2)
  watched: [],          // [{ name, cell(gh4) }]
  _conns: new Map(),    // base origin ('' = this node) -> { es, open, backoff, retry }
  get connected() { for (const c of this._conns.values()) if (c.open) return true; return false; },
  cachedAt: null,
  onView: null,
  RECONNECT_BASE_MS: 3000,
  RECONNECT_MAX_MS: 60000,
  async connect() {
    this.watched = ((await kvGet('watched')) || []).map((w) => ({
      ...w,
      custom: w.custom ?? !/^Area \d+$/.test(w.name || ''),
    }));
    if (!this.alerts.size) { const c = await kvGet('alerts-cache'); if (c && Array.isArray(c.alerts)) { this.alerts = new Map(c.alerts.map((a) => [a.id, { ...a, _base: a._base ?? '' }])); this.cachedAt = c.at; } }
    this._sync();
  },
  // Federation: one live connection per watched node, merged. With a single node this is exactly
  // one same-origin stream, as before. Each alert is tagged with the base it came from so a per-node
  // snapshot replaces only that node's alerts and closing a node's stream drops only its alerts.
  _sync() {
    const want = new Set(streamBases(this.watched.map(cellsOf)));
    for (const base of want) if (!this._conns.has(base)) this._open(base);
    for (const base of [...this._conns.keys()]) if (!want.has(base)) {
      const c = this._conns.get(base); try { c.es.close(); } catch {} clearTimeout(c.retry);
      this._conns.delete(base); this._dropBase(base);
    }
    this.update();
  },
  _dropBase(base) { for (const [id, a] of this.alerts) if ((a._base ?? '') === base) this.alerts.delete(id); for (const [id, a] of this.assemblies) if ((a._base ?? '') === base) this.assemblies.delete(id); this._save(); },
  _applySnapshot(base, arr) {
    for (const [id, a] of this.alerts) if ((a._base ?? '') === base) this.alerts.delete(id);
    for (const a of arr) { a._base = base; this.alerts.set(a.id, a); }
    this.cachedAt = Date.now(); this._save(); this.update();
  },
  _open(base = '') {
    const es = new EventSource((base || '') + '/api/alerts/stream');
    const c = { es, open: false, backoff: 0, retry: null };
    this._conns.set(base, c);
    es.addEventListener('snapshot', (e) => this._applySnapshot(base, JSON.parse(e.data)));
    es.addEventListener('alert', (e) => {
      const a = JSON.parse(e.data); a._base = base;
      const isNew = !this.alerts.has(a.id);
      this.alerts.set(a.id, a);
      this.cachedAt = Date.now(); this._save();
      const where = this.matchWatched(a);
      if (where) {
        const vibe = a.status === 'retracted' ? [120] : [300, 120, 300];
        try { if (navigator.vibrate) navigator.vibrate(vibe); } catch { /* vibration unsupported */ }
        const witnessing = a.witnessCall && a.witnessCall.active && a.status !== 'retracted';
        const msg = witnessing ? tt('notif.witness', { subject: a.subject.label, area: where.name })
          : tt('notif.body', { status: tt(`st.${a.status}`), subject: a.subject.label, category: catLabel(a.category), area: where.name });
        if (document.hidden && Notification?.permission === 'granted') {
          navigator.serviceWorker?.ready.then((r) => r.showNotification(tt('notif.title'), { body: msg, tag: a.id, renotify: isNew, vibrate: vibe, data: { url: '/#/live' } }));
        } else toast(msg);
      }
      this.update();
    });
    es.addEventListener('assembly', (e) => {
      const a = JSON.parse(e.data); a._base = base;
      this.assemblies.set(a.id, a);
      const where = this.matchWatched(a);
      if (where && a.status !== 'retracted') {
        try { if (navigator.vibrate) navigator.vibrate([200, 80, 200]); } catch { /* vibration unsupported */ }
        const msg = tt('asm.notif', { area: where.name, n: a.count });
        if (document.hidden && Notification?.permission === 'granted') navigator.serviceWorker?.ready.then((r) => r.showNotification(tt('notif.title'), { body: msg, tag: a.id, renotify: true, data: { url: '/#/live' } }));
        else toast(msg);
      }
      this.update();
    });
    es.onopen = () => { c.open = true; c.backoff = 0; this._fetchAssemblies(base); this.update(); };
    // Reconnect this connection with jittered exponential backoff (not the browser's fixed retry),
    // so a server restart or a 503 (load-shed) doesn't bring every client back at once.
    es.onerror = () => {
      c.open = false; this.update();
      if (this._conns.get(base) !== c) return;           // a newer connection took over
      try { es.close(); } catch {}
      const b = Math.min(this.RECONNECT_MAX_MS, this.RECONNECT_BASE_MS * 2 ** c.backoff);
      c.backoff += 1;
      const delay = b / 2 + Math.random() * b;           // 50%-150% of base
      clearTimeout(c.retry);
      c.retry = setTimeout(() => { if (this._conns.get(base) === c) this._open(base); }, delay);
    };
  },
  active() {
    const now = Date.now();
    return [...this.alerts.values()].filter((a) => Date.parse(a.expiresAt) > now).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  },
  async _fetchAssemblies(base = '') {
    try {
      const arr = await api((base || '') + '/api/assemblies/active');
      for (const [id, a] of this.assemblies) if ((a._base ?? '') === base) this.assemblies.delete(id);
      for (const a of arr) { a._base = base; this.assemblies.set(a.id, a); }
      this.update();
    } catch { /* keep what we have */ }
  },
  activeAssemblies() {
    const now = Date.now();
    return [...this.assemblies.values()].filter((a) => a.status !== 'retracted' && Date.parse(a.expiresAt) > now).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  },
  matchWatched(a) { return this.watched.find((w) => cellsOf(w).some((c) => a.cell.startsWith(c))); },
  async _save() { try { await kvSet('alerts-cache', { at: this.cachedAt || Date.now(), alerts: [...this.alerts.values()] }); } catch {} },
  pulse: { staffed: false, watching: null, verified: null },
  async poll() {
    try { this.pulse = await api('/api/pulse'); } catch { /* keep the last value */ }
    this.update();
  },
  update() {
    const mine = this.active().filter((a) => a.status !== 'retracted' && this.matchWatched(a));
    const b = document.getElementById('live-banner');
    b.hidden = !this.connected || /^#\/(map|live)/.test(location.hash);
    b.innerHTML = `<span class="dot${this.pulse.staffed ? '' : ' off'}"></span> ${t(this.pulse.staffed ? 'tape.staffed' : 'tape.unstaffed')}${mine.length ? ` · ${t('tape.alerts', { n: mine.length })}` : ''}`;
    this.onView?.();
  },
  async saveWatched() {
    await kvSet('watched', this.watched);
    persistStorage();
    this._sync();
    this.update();
    const reg = await navigator.serviceWorker?.getRegistration();
    const sub = await reg?.pushManager?.getSubscription();
    if (sub) await pushSubscribe(sub).catch(() => {});
  },
};

async function pushSubscribe(sub) {
  const regions = live.watched.flatMap(cellsOf);
  if (!regions.length) { await api('/api/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } }); return; }
  await api('/api/push/subscribe', { method: 'POST', body: { endpoint: sub.endpoint, regions } });
}

function inArea(cell) {
  const c = center(cell), [s, w, n, e] = META.serviceArea.bounds;
  return c.lat >= s && c.lat <= n && c.lon >= w && c.lon <= e;
}
// Federation: a cell is reportable if this node covers it, or any registered node does.
const covered = (cell) => inArea(cell) || !!nodeForCell(cell);

/** Older saved areas were a single cell; new ones are a block of ~5 km cells. */
const cellsOf = (w) => w.cells || [w.cell];
/** The outline of a block of cells, as [south, west, north, east]. */
function boxOf(cells) {
  const bs = cells.map(geoBounds);
  return [Math.min(...bs.map((b) => b.south)), Math.min(...bs.map((b) => b.west)), Math.max(...bs.map((b) => b.north)), Math.max(...bs.map((b) => b.east))];
}

/** About 10 × 20 km around where the phone is. Precise coordinates are used here, on the device, and discarded. */
function approxArea() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error(tt('loc.unavailable')));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve(areaAround(p.coords.latitude, p.coords.longitude)),
      () => reject(new Error(tt('loc.denied'))),
      { enableHighAccuracy: false, maximumAge: 300000, timeout: 15000 },
    );
  });
}

/** Save a watched area (an {cells, lat, lon, radiusKm} object, or a bare cells array). */
async function addWatched(area, name) {
  const cells = Array.isArray(area) ? area : area.cells;
  const circle = Array.isArray(area) ? {} : { lat: area.lat, lon: area.lon, radiusKm: area.radiusKm };
  const custom = !!name;
  if (live.watched.some((w) => cellsOf(w).join() === cells.join())) { toast(tt('live.area.dup')); return false; }
  if (live.watched.length >= 10) { toast(tt('live.area.max')); return false; }
  live.watched.push({ name: custom ? name : '', custom, cells, ...circle });
  await live.saveWatched();
  return true;
}

/** Display label for a watched area: a typed name, else a positional "Area N" that renumbers after deletions. */
function areaLabel(w, i) {
  if (w.custom && w.name) return w.name;
  let n = 0;
  for (let k = 0; k <= i; k += 1) if (!live.watched[k].custom) n += 1;
  return tt('live.area.default', { n });
}

/** Turn on push notifications for the watched areas. Resolves true if they're on. */
async function enablePush() {
  if (!('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window)) return false;
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    if (await Notification.requestPermission() !== 'granted') return false;
    const key = Uint8Array.from(atob(META.vapidPublicKey.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  }
  await pushSubscribe(sub);
  persistStorage();
  return true;
}

/** "Get alerts for my area": one tap. Falls back to the map's area picker if location is refused. */

async function quickAlerts() {
  app.innerHTML = `<h1>${t('qa.h1')}</h1><p class="lede">${t('qa.working')}</p>`;
  try {
    const area = await approxArea();
    if (!area.cells.some(covered)) { toast(tt('loc.outside', { area: areaName() })); go('#/map/areas'); return; }
    const name = tt('qa.name');
    if (!live.watched.some((w) => cellsOf(w).join() === area.cells.join())) await addWatched(area, name);
    const push = await enablePush().catch(() => false);
    go('#/map');
    toast(push ? tt('qa.done', { name }) : tt('qa.done.nopush', { name }));
  } catch (e) {
    toast(e.message);
    go('#/map/areas');
  }
}

function approxLocation(precision) {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error(tt('loc.unavailable')));
    navigator.geolocation.getCurrentPosition(
      // Precise coordinates are snapped to a coarse cell here, on the device, and discarded.
      (p) => resolve(encode(p.coords.latitude, p.coords.longitude, precision)),
      () => reject(new Error(tt('loc.denied'))),
      { enableHighAccuracy: false, maximumAge: 300000, timeout: 15000 },
    );
  });
}

/** Which US state the phone is in, for the Help directory's local tier. The coordinates are
 *  turned into a state here, on the device, and discarded — only the coarse state code is kept. */
function locateState() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error(tt('loc.unavailable')));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve(stateAt(p.coords.latitude, p.coords.longitude)),
      () => reject(new Error(tt('loc.denied'))),
      { enableHighAccuracy: false, maximumAge: 300000, timeout: 15000 },
    );
  });
}
// Remembered for this session only, so Help doesn't re-ask each visit. Never persisted or sent.
let helpState = null;

// =====================================================================================
// Views
// =====================================================================================
function viewHome() {
  live.onView = () => { if (!location.hash.replace(/^#\/?/, '')) renderHome(); };
  renderHome();
}
function renderHome() {
  const p = live.pulse;
  const lines = tt('home.h1').split(/(?<=[.!?。！？])\s*/).filter(Boolean);
  const nums = [p.watching != null && t('home.pulse.watching', { n: p.watching.toLocaleString(lang()) }), p.verified != null && t('home.pulse.verified', { n: p.verified.toLocaleString(lang()) })].filter(Boolean);
  app.innerHTML = `
    <section class="hero">
      <h1>${lines.map((l) => `<span>${esc(l)}</span>`).join('')}</h1>
      <p class="lede">${t('home.lede')}</p>
      <p class="doors-framing">${t('doors.framing')}</p>
      <div class="doors">
        <a class="door door-stay" href="#/stay">
          <strong>${t('door.stay.h')}</strong>
          <span>${t('door.stay.p')}</span>
        </a>
        <a class="door door-resist" href="#/resist">
          <strong>${t('door.resist.h')}</strong>
          <span>${t('door.resist.p')}</span>
        </a>
      </div>
      <p class="doors-privacy">${t('doors.privacy')}</p>
      <div class="cta">
        <a class="btn go" href="#/alerts">${t('home.cta.alerts')}</a>
        <a class="btn secondary" href="#/report">${t('home.cta.report')}</a>
      </div>
      <a class="hero-how" href="#/how"><strong>${t('how.link')}</strong><span>${t('how.lede')}</span></a>
      ${nums.length ? `<p class="pulse">${nums.join(' · ')}</p>` : ''}
    </section>
    ${installNudge('install.nudge')}
    ${translationNote()}`;
  fitHeadline(app.querySelector('.hero h1'));
}

/** Poster headline: as big as it can be while the first line (the name) stays on one line. */
function fitHeadline(h1) {
  const first = h1?.querySelector('span'); if (!first) return;
  h1.style.fontSize = '';
  const rest = first.nextElementSibling;
  if (rest && !rest.dataset.text) rest.dataset.text = rest.textContent;
  const run = () => {
    let size = parseFloat(getComputedStyle(h1).fontSize);
    while (first.getBoundingClientRect().height > size * 1.2 && size > 30) { size -= 1; h1.style.fontSize = `${size}px`; }
    if (!rest) return;
    // The line under the name is set as a solid block: split into two lines as evenly as
    // possible, then size each line to the full width (never bigger than the name).
    const words = rest.dataset.text.split(' ');
    if (words.length < 3) return;
    let best = 1, bestDiff = Infinity;
    for (let i = 1; i < words.length; i++) {
      const d = Math.abs(words.slice(0, i).join(' ').length - words.slice(i).join(' ').length);
      if (d < bestDiff) { bestDiff = d; best = i; }
    }
    rest.innerHTML = [words.slice(0, best), words.slice(best)].map((w) => `<b class="fit">${esc(w.join(' '))}</b>`).join('');
    const width = h1.getBoundingClientRect().width;
    rest.querySelectorAll('.fit').forEach((line) => {
      line.style.fontSize = '100px';
      const w = line.getBoundingClientRect().width;
      line.style.fontSize = `${Math.min(size * 0.9, (100 * width) / w) - 0.5}px`;
    });
  };
  (document.fonts?.ready || Promise.resolve()).then(run);
}
window.addEventListener('resize', () => fitHeadline(document.querySelector('.hero h1')));

// ------------------------------------------------------------------------------- Map (live + record)
// ---------------------------------------------------------------- Surveillance cameras
// A filterable overlay of already-public fixed-camera locations (OSM seed + community
// submissions). Reports are never points; these are fixed infrastructure, not people.
const CAM_TYPES = [['alpr', '--cam-alpr'], ['face', '--cam-face'], ['traffic', '--cam-traffic'], ['cctv', '--cam-cctv'], ['other', '--cam-other']];
const CAM_COLOR = Object.fromEntries(CAM_TYPES);

// Report a fixed camera. A mini-map picks a (rounded) point; a reviewer verifies before it shows.
function viewReportCamera() {
  let picked = null;
  app.innerHTML = `<p><a href="#/map">${t('cam.rep.back')}</a></p>
    <h1>${t('cam.rep.h1')}</h1>
    <p class="lede">${t('cam.rep.lede')}</p>
    <div class="notice">${t('cam.rep.how')}</div>
    <form id="crf" novalidate>
      <label for="crtype">${t('cam.rep.type')}</label>
      <select id="crtype">${CAM_TYPES.map(([k]) => `<option value="${k}">${t('cam.type.' + k)}</option>`).join('')}</select>
      <label>${t('cam.rep.loc')} <span class="hint">${t('cam.rep.loc.hint')}</span></label>
      <div id="map"></div>
      <div class="row">
        <button type="button" class="btn secondary" id="cr-here">${t('cam.rep.here')}</button>
        <span class="muted small">${t('cam.rep.tap')}</span>
        <span id="cr-loc" class="small muted">${t('cam.rep.unset')}</span>
      </div>
      <label for="crnote">${t('cam.rep.note')} <span class="hint">${t('cam.rep.note.hint')}</span></label>
      <textarea id="crnote" rows="2" maxlength="280"></textarea>
      <p class="error" id="cre" role="alert"></p>
      <button class="btn go big" id="crsub">${t('cam.rep.submit')}</button>
    </form>${translationNote()}`;
  const map = createMap(document.getElementById('map'), { tileUrl: META.tileUrl, home: (META.serviceArea.mapHome || META.serviceArea.bounds) });
  const draw = () => map.setLayers(picked ? [{ items: [{ point: picked, color: CAM_COLOR[document.getElementById('crtype').value] || '--cam-other' }] }] : []);
  const setLoc = (lat, lon) => { picked = { lat: Math.round(lat * 1e6) / 1e6, lon: Math.round(lon * 1e6) / 1e6 }; document.getElementById('cr-loc').textContent = t('cam.rep.set'); draw(); };
  map.onClick(({ lat, lon }) => setLoc(lat, lon));
  document.getElementById('crtype').onchange = draw;
  document.getElementById('cr-here').onclick = async () => { try { const a = await approxArea(); setLoc(a.lat, a.lon); } catch (e) { toast(e.message); } };
  document.getElementById('crf').onsubmit = async (e) => {
    e.preventDefault();
    const err = document.getElementById('cre');
    if (!picked) { err.textContent = tt('cam.rep.err.loc'); return; }
    const [s, w, n, ee] = (META.cameraArea || META.serviceArea).bounds;
    if (picked.lat < s || picked.lat > n || picked.lon < w || picked.lon > ee) { err.textContent = tt('cam.rep.err.area'); return; }
    const btn = document.getElementById('crsub'); btn.disabled = true; btn.textContent = tt('cam.rep.sending'); err.textContent = '';
    try {
      const pow = await solvePow();
      await api('/api/cameras/suggest', { method: 'POST', body: { lat: picked.lat, lon: picked.lon, type: document.getElementById('crtype').value, note: document.getElementById('crnote').value.trim() || undefined, pow } });
      app.innerHTML = `<h1>${t('cam.rep.done.h')}</h1><p class="lede">${t('cam.rep.done.p')}</p><p><a href="#/map">${t('cam.rep.back')}</a></p>`;
      app.focus();
    } catch (ex) { err.textContent = ex.message; btn.disabled = false; btn.textContent = tt('cam.rep.submit'); }
  };
}

// ---------------------------------------------------------------- Surveillance map (F2)
// A dedicated "where you're watched" surface: pan the map to load cameras for that area, filter by
// type, and export what's shown to your own maps app (GPX/KML/GeoJSON, built on-device). Same public
// camera layer as the Live map; this surface makes it a destination of its own and lets you take it
// with you. It never changes anyone's route.
function viewCameras(pane) {
  let cams = [], shown = [];
  const types = new Set(CAM_TYPES.map(([k]) => k));
  pane.innerHTML = `
    <h2 style="margin-top:0">${t('surv.h1')}</h2>
    <p class="lede">${t('surv.intro')}</p>
    <p class="muted small">${t('cam.layer.note')}</p>
    <details class="camctl" open>
      <summary>${t('surv.filter')}</summary>
      <div class="camtypes" id="cam-types"></div>
      <p class="muted small">${t('cam.hollow')}</p>
    </details>
    <div id="map"></div>
    <p id="surv-count" class="small muted" role="status"></p>
    <div class="card">
      <h3 style="margin-top:0">${t('surv.export.h')}</h3>
      <p>${t('surv.export.p')}</p>
      <div class="row">
        <button type="button" class="btn secondary" data-exp="gpx">GPX</button>
        <button type="button" class="btn secondary" data-exp="kml">KML</button>
        <button type="button" class="btn secondary" data-exp="geojson">GeoJSON</button>
      </div>
      <p class="muted small">${t('surv.export.note')}</p>
    </div>
    <p class="linkrow"><a href="#/report-camera">${t('cam.report.link')}&nbsp;&rarr;</a></p>${translationNote()}`;

  const map = createMap(document.getElementById('map'), { tileUrl: META.tileUrl, home: (META.cameraArea ? META.cameraArea.bounds : (META.serviceArea.mapHome || META.serviceArea.bounds)) });
  const render = () => {
    shown = cams.filter((c) => types.has(c.type));
    map.setLayers([{ items: shown.map((c) => ({ point: { lat: c.lat, lon: c.lon }, color: CAM_COLOR[c.type] || '--cam-other', hollow: !c.verified })) }]);
    document.getElementById('surv-count').textContent = tt('surv.count', { n: shown.length, alpr: shown.filter((c) => c.type === 'alpr').length });
  };
  let key = null;
  const fetchHere = async () => {
    const b = map.bounds();
    const k = b.map((x) => x.toFixed(2)).join(',');
    if (k === key) return; key = k;
    try { cams = await api(`/api/cameras?bbox=${b.map((x) => x.toFixed(5)).join(',')}`); } catch { cams = []; }
    render();
  };
  let mv = null;
  map.onMove(() => { clearTimeout(mv); mv = setTimeout(fetchHere, 400); });

  const box = document.getElementById('cam-types');
  box.innerHTML = CAM_TYPES.map(([k, v]) => `<label><input type="checkbox" data-camt="${k}" checked><span class="swatch" style="background:var(${v})"></span>${t('cam.type.' + k)}</label>`).join('');
  box.querySelectorAll('[data-camt]').forEach((c) => c.onchange = () => { c.checked ? types.add(c.dataset.camt) : types.delete(c.dataset.camt); render(); });
  pane.querySelectorAll('[data-exp]').forEach((b) => b.onclick = () => camExportFile(shown, b.dataset.exp));

  fetchHere();
}

// Build a GPX / KML / GeoJSON file from the cameras in view and download it, entirely on-device.
function camExportFile(cams, format) {
  if (!cams.length) return toast(tt('surv.export.empty'));
  const label = (c) => `${tt('cam.type.' + c.type)}${c.verified ? '' : ' (' + tt('cam.hollow.short') + ')'}`;
  let text, mime, ext;
  if (format === 'geojson') {
    text = JSON.stringify({ type: 'FeatureCollection', features: cams.map((c) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [c.lon, c.lat] }, properties: { camera: c.type, verified: !!c.verified } })) }, null, 1);
    mime = 'application/geo+json'; ext = 'geojson';
  } else if (format === 'kml') {
    text = `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Common Front \u2014 surveillance cameras</name>`
      + cams.map((c) => `<Placemark><name>${esc(label(c))}</name><Point><coordinates>${c.lon},${c.lat},0</coordinates></Point></Placemark>`).join('')
      + `</Document></kml>`;
    mime = 'application/vnd.google-earth.kml+xml'; ext = 'kml';
  } else {
    text = `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Common Front" xmlns="http://www.topografix.com/GPX/1/1">`
      + cams.map((c) => `<wpt lat="${c.lat}" lon="${c.lon}"><name>${esc(label(c))}</name><type>${esc(c.type)}</type></wpt>`).join('')
      + `</gpx>`;
    mime = 'application/gpx+xml'; ext = 'gpx';
  }
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement('a'); a.href = url; a.download = `common-front-cameras.${ext}`;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
  toast(tt('surv.exported', { n: cams.length }));
}

function viewMap(mode) {
  if (mode === 'communities') return viewCommunities();
  const toAreas = mode === 'areas';
  mode = mode === 'record' ? 'record' : mode === 'cameras' ? 'cameras' : 'now';
  app.innerHTML = `<h1 class="sr-only">${t('map.h1')}</h1>
    <div class="split" role="group" aria-label="${tt('map.mode')}">
      <button class="now" data-mode="now" aria-pressed="${mode === 'now'}">${t('map.now')}</button>
      <button data-mode="record" aria-pressed="${mode === 'record'}">${t('map.record')}</button>
      <button data-mode="cameras" aria-pressed="${mode === 'cameras'}">${t('map.cameras')}</button>
    </div>
    <nav class="sublinks" aria-label="${tt('map.communities')}">
      <a href="#/map/communities">${t('map.communities')}</a>
    </nav>
    <div id="pane"></div>`;
  app.querySelectorAll('[data-mode]').forEach((b) => b.onclick = () => { const m = b.dataset.mode; go(m === 'record' ? '#/map/record' : m === 'cameras' ? '#/cameras' : '#/map'); });
  const pane = document.getElementById('pane');
  if (mode === 'record') viewRecord(pane); else if (mode === 'cameras') viewCameras(pane); else viewLive(pane);
  if (toAreas) requestAnimationFrame(() => { const box = document.getElementById('areas'); box?.scrollIntoView({ block: 'start' }); document.getElementById('w-name')?.focus({ preventScroll: true }); });
}

// ------------------------------------------------------------- Commit-to-assemble (F3 Phase 2)
// Anonymous "I'll show up" for a coarse area + window. Nothing ties a commit to a person; it
// expires with the window. Below the threshold the count is private momentum; at the threshold a
// forming signal surfaces to everyone watching that area (a reviewer then confirms or kills it).
async function commitAssemble(cell, kind, areaName, fbEl) {
  if (fbEl) fbEl.textContent = tt('asm.sending');
  try {
    const pow = await solvePow();
    const r = await api('/api/assemblies/commit', { method: 'POST', body: { cell, kind, pow } });
    if (fbEl) fbEl.textContent = r.assembly
      ? tt('asm.in.surfaced', { n: r.count, area: areaName })
      : tt('asm.in.building', { n: r.count, threshold: r.threshold, area: areaName });
    live.update();
  } catch (e) { if (fbEl) fbEl.textContent = e.message; }
}

// ------------------------------------------------------------------------------- Live
function viewLive(pane) {
  let showAll = false, fitted = false;
  pane.innerHTML = `
    <div id="map"></div>
    <div id="alerts" class="rows"></div>
    <section id="respond"></section>
    ${sigKey('alert')}
    <p class="small muted">${t('live.cov.note')}</p>
    <label class="check small" style="margin-top:10px"><input type="checkbox" id="show-all"> ${t('live.showall')}</label>
    <p class="row small muted"><span class="dot ${live.connected ? '' : 'off'}" id="conn"></span><span id="conn-label"></span></p>
    <p id="staffing" class="small"></p>
    <div class="card" id="areas" style="scroll-margin-top:70px">
      <h3 style="margin-top:0">${t('live.watched.h')}</h3>
      <p class="muted small">${t('live.watched.note', { size: dist(WATCH_RADIUS_KM) })}</p>
      <div id="watched"></div>
      <div class="row">
        <input type="text" id="w-name" placeholder="${tt('live.name.ph')}" maxlength="24" style="max-width:220px">
        <button class="btn secondary" id="w-here">${t('live.add.here')}</button>
        <span class="muted small">${t('live.or.tap')}</span>
      </div>
      <p class="muted small" style="margin-top:6px">${t('live.here.note')}</p>
      <div id="push-card" class="pushbox"></div>
    </div>
    <p class="small muted">${t('live.safety')}</p>`;

  const map = createMap(document.getElementById('map'), { tileUrl: META.tileUrl, home: (META.serviceArea.mapHome || META.serviceArea.bounds) });
  const nameInput = document.getElementById('w-name');
  const addArea = async (area) => {
    if (await addWatched(area, nameInput.value.trim())) { nameInput.value = ''; render(true); }
  };
  map.onClick(({ lat, lon }) => addArea(areaAround(lat, lon)));
  document.getElementById('w-here').onclick = async () => {
    try { await addArea(await approxArea()); } catch (e) { toast(e.message); }
  };
  document.getElementById('show-all').onchange = (e) => { showAll = e.target.checked; render(); };

  function renderRespond() {
    const el = document.getElementById('respond'); if (!el) return;
    const forming = live.activeAssemblies().filter((a) => live.matchWatched(a));
    const areas = live.watched;
    const WINS = [['now', 'asm.win.now'], ['hours', 'asm.win.hours'], ['evening', 'asm.win.evening']];
    el.innerHTML = `<div class="card respond">
      <h3 style="margin-top:0">${t('asm.h')}</h3>
      <p class="muted small">${t('asm.lede')}</p>
      ${forming.map((a) => { const w = live.matchWatched(a); return `<div class="asm ${a.status}">
        <p class="asm-h"><strong>${t('asm.forming', { area: w ? esc(w.name) : '' })}</strong> ${a.status === 'verified' ? `<span class="status verified">${t('asm.confirmed')}</span>` : `<span class="status unconfirmed">${t('asm.unconfirmed')}</span>`}</p>
        <p class="asm-count">${t('asm.count', { n: a.count })} \u00b7 ${t('asm.win.' + a.kind)}</p>
        <p class="small muted">${t('asm.rights')}</p>
        <button type="button" class="btn go" data-join="${esc(a.cell)}" data-jkind="${esc(a.kind)}" data-jarea="${esc(w ? w.name : '')}">${t('asm.join')}</button>
      </div>`; }).join('')}
      ${areas.length ? `<div class="asm-commit">
        <p class="small">${t('asm.commit.h')}</p>
        <label class="small" for="asm-area">${t('asm.commit.area')}</label>
        <select id="asm-area">${areas.map((w, i) => `<option value="${i}">${esc(areaLabel(w, i))}</option>`).join('')}</select>
        <div class="row" id="asm-wins" style="margin-top:8px">${WINS.map(([k, lab]) => `<button type="button" class="btn secondary" data-win="${k}">${t(lab)}</button>`).join('')}</div>
        <p class="muted small" id="asm-fb" role="status" style="margin-top:8px">${t('asm.commit.note')}</p>
      </div>` : `<p class="muted small">${t('asm.commit.needarea')}</p>`}
    </div>`;
    el.querySelectorAll('[data-join]').forEach((b) => b.onclick = () => commitAssemble(b.dataset.join, b.dataset.jkind, b.dataset.jarea, document.getElementById('asm-fb')));
    el.querySelectorAll('[data-win]').forEach((b) => b.onclick = () => { const i = Number(document.getElementById('asm-area').value); const w = areas[i]; if (!w) return; commitAssemble(cellsOf(w)[0], b.dataset.win, areaLabel(w, i), document.getElementById('asm-fb')); });
  }

  async function renderPush() {
    const card = document.getElementById('push-card');
    const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
    if (!supported) { card.innerHTML = `<strong>${t('push.h')}</strong><p class="muted">${t('push.unsupported')}</p>`; return; }
    if (Notification.permission === 'denied') { card.innerHTML = `<strong>${t('push.h')}</strong><p class="muted">${t('push.blocked')}</p>`; return; }
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    card.innerHTML = `<strong>${t('push.h')}</strong>
      <p class="muted">${sub ? t('push.on') : t('push.off')}</p>
      <button class="btn ${sub ? 'secondary' : 'go'}" id="push-toggle">${sub ? t('push.turnoff') : t('push.turnon')}</button>`;
    document.getElementById('push-toggle').onclick = async () => {
      try {
        if (sub) { await api('/api/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } }); await sub.unsubscribe(); }
        else {
          if (!live.watched.length) return toast(tt('push.needarea'));
          if (Notification.permission === 'denied') return toast(tt('push.blocked'));
          if (await Notification.requestPermission() !== 'granted') return toast(tt('push.denied'));
          const key = Uint8Array.from(atob(META.vapidPublicKey.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
          const s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
          await pushSubscribe(s);
        }
        renderPush();
      } catch (e) { toast(e.message); }
    };
  }

  function render(refit) {
    document.getElementById('conn').className = `dot ${live.connected ? '' : 'off'}`;
    document.getElementById('conn-label').textContent = live.connected ? tt('live.connected') : (live.cachedAt ? tt('live.offline', { time: clock(new Date(live.cachedAt).toISOString()) }) : tt('live.reconnecting'));
    document.getElementById('watched').innerHTML = live.watched.length
      ? `<div class="chips">${live.watched.map((w, i) => `<span class="chip">${esc(areaLabel(w, i))} <button type="button" data-rm="${i}" aria-label="${tt('remove')} ${esc(areaLabel(w, i))}">×</button></span>`).join('')}</div>`
      : `<p class="muted">${t('live.area.none')}</p>`;
    document.querySelectorAll('[data-rm]').forEach((b) => b.onclick = async () => { live.watched.splice(Number(b.dataset.rm), 1); await live.saveWatched(); render(); });

    const all = live.active();
    const shown = showAll ? all : all.filter((a) => live.matchWatched(a));
    document.getElementById('alerts').innerHTML = shown.length ? shown.map(alertCard).join('')
      : `<p class="muted">${live.watched.length ? t('live.empty.watched') : t('live.empty.none')}</p>`;
    document.querySelectorAll('#alerts [data-wit]').forEach((b) => b.onclick = () => witnessRespond(b));
    renderRespond();
    map.setLayers([
      { legend: tt('legend.watched'), color: '--ink-2', fill: 0.06, dashed: true, items: live.watched.map((w, i) => (w.radiusKm ? { circle: { lat: w.lat, lon: w.lon, radiusKm: w.radiusKm }, label: areaLabel(w, i) } : { box: boxOf(cellsOf(w)), label: areaLabel(w, i) })) },
      { legend: tt('legend.unconfirmed'), color: '--live', stroke: '--ink', fill: 0.5, dashed: true, items: shown.filter((a) => a.status === 'unconfirmed').map((a) => ({ cell: a.cell })) },
      { legend: tt('legend.verified'), color: '--live', stroke: '--ink', fill: 0.9, items: shown.filter((a) => a.status === 'verified').map((a) => ({ cell: a.cell })) },
      { color: '--retracted', fill: 0.1, dashed: true, items: shown.filter((a) => a.status === 'retracted').map((a) => ({ cell: a.cell })) },
    ]);
    // Zoom to the person's areas and alerts once they've loaded (they arrive after the page draws).
    const cells = [...live.watched.flatMap(cellsOf), ...shown.map((a) => a.cell)];
    if (refit || (!fitted && cells.length)) { fitted = cells.length > 0; requestAnimationFrame(() => map.fitCells(cells)); }
  }
  const staffing = async () => {
    const el = document.getElementById('staffing'); if (!el) return clearInterval(st);
    try {
      const { staffed } = await api('/api/alerts/staffing');
      el.innerHTML = staffed
        ? `<span class="status verified">${t('live.staffed')}</span> ${t('live.staffed.sub')}`
        : `<span class="status unconfirmed">${t('live.unstaffed')}</span> ${t('live.unstaffed.sub')}`;
    } catch { el.textContent = ''; }
  };
  const st = setInterval(staffing, 60e3); staffing();
  live.onView = () => render();
  render(true);
  renderPush();
}

const shortSubject = (label) => (/\(([^)]+)\)\s*$/.exec(label)?.[1] || label);
const lowerFirst = (x) => x.charAt(0).toLocaleLowerCase(lang()) + x.slice(1);
const WIT_ROLES = ['record', 'legal', 'car', 'lang'];
function witnessRolesSummary(roles) {
  const parts = WIT_ROLES.filter((k) => roles[k] > 0).map((k) => t('wit.tally.' + k, { n: roles[k] }));
  return parts.length ? ' · ' + parts.join(' · ') : '';
}
function witnessBlock(a, wc) {
  return `<div class="witness">
    <p class="wit-h">${t('wit.h')}</p>
    <p class="wit-note small">${t(a.status === 'verified' ? 'wit.conf' : 'wit.unconf')} ${t('wit.what')}</p>
    <p class="wit-count">${wc.count ? t('wit.count', { n: wc.count }) : t('wit.count.zero')}${witnessRolesSummary(wc.roles)}</p>
    <div class="wit-roles chips">${WIT_ROLES.map((k) => `<button type="button" class="chip" data-wit="${esc(a.id)}" data-wrole="${k}">${t('wit.role.' + k)}</button>`).join('')}</div>
    <button type="button" class="btn go block" data-wit="${esc(a.id)}" data-wrole="">${t('wit.btn')}</button>
  </div>`;
}
async function witnessRespond(btn) {
  const id = btn.dataset.wit; const role = btn.dataset.wrole || undefined;
  const box = btn.closest('.witness');
  box?.querySelectorAll('[data-wit]').forEach((x) => { x.disabled = true; });
  try {
    const pow = await solvePow();
    await api(`/api/alerts/${encodeURIComponent(id)}/witness`, { method: 'POST', body: { pow, role } });
    toast(tt('wit.sent'));
  } catch (e) {
    toast(e.message);
    box?.querySelectorAll('[data-wit]').forEach((x) => { x.disabled = false; });
  }
}
function alertCard(a) {
  const w = live.matchWatched(a);
  const n = a.reportCount;
  const wc = a.witnessCall && a.witnessCall.active && a.status !== 'retracted' ? a.witnessCall : null;
  return `<article class="alert ${a.status}${wc ? ' witness-on' : ''}">
    <h3>${esc(shortSubject(a.subject.label))} · ${esc(lowerFirst(catLabel(a.category)))} ${alertStatus(a)}</h3>
    <p>${w ? t('a.row.area', { name: w.name }) : t('a.row.out')} · ${n === 1 ? t('a.row.one') : t('a.row.many', { n })} · ${ago(a.firstReportedAt)}</p>
    ${a.status === 'retracted' ? `<p>${t('a.retracted')}: ${esc(a.retractionReason)}</p>` : ''}
    ${wc ? witnessBlock(a, wc) : ''}
  </article>`;
}

// ------------------------------------------------------------------------------- Communities
async function viewCommunities() {
  const { communities = [] } = await api('/data/communities.json').catch(() => ({}));
  const here = location.origin;
  app.innerHTML = `<p><a href="#/map">${t('sum.back.map')}</a></p>
    <h1>${t('com.h1')}</h1>
    <p class="lede">${t('com.lede')}</p>
    <div id="map"></div>
    <div class="communities">${communities.map((c) => {
      const mine = c.url && new URL(c.url).origin === here;
      const since = c.since ? t('com.since', { date: new Date(c.since + '-15').toLocaleDateString(lang(), { month: 'short', year: 'numeric' }) }) : '';
      const meta = [esc(c.area), esc(c.country), since].filter(Boolean).join(' · ');
      return `<article class="community${mine ? ' mine' : ''}">
        <div class="community-head"><span class="community-swatch" aria-hidden="true"></span>
          <h3>${esc(c.name)}</h3>${mine ? `<span class="status verified">${t('com.here')}</span>` : ''}</div>
        <p class="community-meta">${meta}</p>
        ${!mine && /^https:\/\//.test(c.url || '') ? `<p class="community-visit"><a href="${esc(c.url)}" target="_blank" rel="noopener noreferrer">${t('com.visit')} ${esc(new URL(c.url).host)}&nbsp;→</a></p>` : ''}
      </article>`;
    }).join('')}</div>
    <h2>${t('com.add.h')}</h2>
    <p>${t('com.add.p')}</p>
    <p><a class="btn secondary" href="#/join/host">${t('com.add.btn')}</a></p>
    ${translationNote()}`;
  const map = createMap(document.getElementById('map'), { tileUrl: META.tileUrl, home: (META.serviceArea.mapHome || META.serviceArea.bounds) });
  // One gold star per running Common Front server, placed at its home base. The mesh grows —
  // and goes international — as more communities stand up their own node.
  const homeOf = (c) => (Array.isArray(c.at) && c.at.length === 2 && c.at.every(Number.isFinite)) ? c.at
    : (Array.isArray(c.bounds) && c.bounds.length === 4 && c.bounds.every(Number.isFinite)
      ? [(c.bounds[0] + c.bounds[2]) / 2, (c.bounds[1] + c.bounds[3]) / 2] : null);
  const stars = communities.map((c) => { const at = homeOf(c); return at ? { star: { lat: at[0], lon: at[1] }, label: c.name } : null; }).filter(Boolean);
  map.setLayers([{ color: '--live', stroke: '--ink', items: stars }]);
  // Frame the stars with padding (and a sensible minimum span) so a lone node isn't over-zoomed.
  const lats = stars.map((s) => s.star.lat), lons = stars.map((s) => s.star.lon);
  if (lats.length) {
    const s = Math.min(...lats), n = Math.max(...lats), w = Math.min(...lons), e = Math.max(...lons);
    const padLat = Math.max(2.5, (n - s) * 0.6), padLon = Math.max(3.5, (e - w) * 0.6);
    map.fitBoxes([[s - padLat, w - padLon, n + padLat, e + padLon]]);
  }
}

// ------------------------------------------------------------------------------- Get help
// The whole list is downloaded and sorted here, on the device, so the server never learns
// who looked for which kind of help, or from where.
// US state bounding boxes [minLat, minLon, maxLat, maxLon]. On-device only: turns a
// GPS point into a state (locate), and gates this node's local directory. Approximate —
// smallest containing box wins; a coordinate never leaves the phone.
const STATE_BOX = {
  'US-AL': [30.144, -88.473, 35.008, -84.889], 'US-AK': [51.214, -179.9, 71.365, -129.9], 'US-AZ': [31.332, -114.816, 37.004, -109.045],
  'US-AR': [33.004, -94.618, 36.5, -89.645], 'US-CA': [32.534, -124.482, 42.009, -114.131], 'US-CO': [36.993, -109.06, 41.003, -102.042],
  'US-CT': [40.98, -73.728, 42.05, -71.787], 'US-DE': [38.451, -75.789, 39.839, -75.049], 'US-DC': [38.791, -77.12, 38.996, -76.91],
  'US-FL': [24.396, -87.635, 31.001, -80.031], 'US-GA': [30.356, -85.605, 35.001, -80.84], 'US-HI': [18.91, -160.247, 22.235, -154.806],
  'US-ID': [41.988, -117.243, 49.001, -111.044], 'US-IL': [36.97, -91.513, 42.508, -87.019], 'US-IN': [37.772, -88.098, 41.761, -84.785],
  'US-IA': [40.375, -96.64, 43.501, -90.14], 'US-KS': [36.993, -102.052, 40.003, -94.588], 'US-KY': [36.497, -89.571, 39.147, -81.965],
  'US-LA': [28.925, -94.043, 33.02, -88.817], 'US-ME': [43.058, -71.084, 47.46, -66.95], 'US-MD': [37.886, -79.487, 39.723, -75.049],
  'US-MA': [41.187, -73.508, 42.887, -69.928], 'US-MI': [41.696, -90.418, 48.306, -82.413], 'US-MN': [43.499, -97.239, 49.384, -89.489],
  'US-MS': [30.174, -91.655, 34.996, -88.098], 'US-MO': [35.996, -95.774, 40.613, -89.099], 'US-MT': [44.358, -116.05, 49.001, -104.039],
  'US-NE': [39.999, -104.053, 43.002, -95.308], 'US-NV': [35.002, -120.006, 42.002, -114.04], 'US-NH': [42.697, -72.557, 45.305, -70.61],
  'US-NJ': [38.928, -75.56, 41.357, -73.894], 'US-NM': [31.332, -109.05, 37.0, -103.002], 'US-NY': [40.496, -79.763, 45.016, -71.856],
  'US-NC': [33.842, -84.322, 36.588, -75.46], 'US-ND': [45.935, -104.049, 49.001, -96.554], 'US-OH': [38.403, -84.82, 41.978, -80.519],
  'US-OK': [33.616, -103.002, 37.002, -94.431], 'US-OR': [41.992, -124.566, 46.292, -116.463], 'US-PA': [39.72, -80.519, 42.269, -74.69],
  'US-RI': [41.146, -71.862, 42.019, -71.12], 'US-SC': [32.034, -83.354, 35.216, -78.541], 'US-SD': [42.48, -104.058, 45.945, -96.436],
  'US-TN': [34.983, -90.31, 36.678, -81.647], 'US-TX': [25.837, -106.646, 36.501, -93.508], 'US-UT': [36.998, -114.052, 42.002, -109.041],
  'US-VT': [42.727, -73.438, 45.017, -71.465], 'US-VA': [36.541, -83.675, 39.466, -75.242], 'US-WA': [45.544, -124.848, 49.002, -116.916],
  'US-WV': [37.202, -82.644, 40.639, -77.719], 'US-WI': [42.492, -92.889, 47.08, -86.805], 'US-WY': [40.995, -111.056, 45.006, -104.052],
};
function stateAt(lat, lon) {
  let best = null, bestArea = Infinity;
  for (const k in STATE_BOX) {
    const b = STATE_BOX[k];
    if (lat >= b[0] && lat <= b[2] && lon >= b[1] && lon <= b[3]) {
      const a = (b[2] - b[0]) * (b[3] - b[1]);
      if (a < bestArea) { bestArea = a; best = k; }
    }
  }
  return best;
}

function safetyBody() {
  return `<p class="lede">${t('sec.lede')}</p>
    <div class="card"><h3>${t('sec.phone.h')}</h3>
      <ul><li>${t('sec.phone.1')}</li><li>${t('sec.phone.2')}</li><li>${t('sec.phone.3')}</li></ul></div>
    <div class="card"><h3>${t('sec.net.h')}</h3>
      <ul><li>${t('sec.net.1')}</li><li>${t('sec.net.2')}</li></ul></div>
    <div class="card"><h3>${t('sec.stop.h')}</h3>
      <ul><li>${t('sec.stop.1')}</li><li>${t('sec.stop.2')}</li></ul></div>
    <p class="muted">${t('sec.limits')}</p>
    ${safetyTopicsBody()}
    <p class="muted small">${t('sec.more', { _eff: `<a href="/go/eff" target="_blank" rel="noopener noreferrer">Surveillance Self-Defense</a>` })}</p>`;
}

// Opt-in topics on the "Your safety" tab. Nothing beyond the basics shows until the reader
// picks a topic. Picks live in memory only: never written to the device, never sent anywhere,
// gone when the app closes or Exit is tapped. A saved list of topics ("agents at the door",
// "crossing a border", "someone checking your phone") would be evidence about the person on a
// seized or searched phone, so there is no "remember" option, by design. See docs/SAFETY.md.
const SEC_TOPICS = ['protest', 'door', 'plan', 'record', 'online', 'phone', 'border', 'chats'];
const SEC_TOPIC_LINES = 4;
const secPicks = new Set(); // this visit only
const secLoad = () => secPicks;
function safetyTopicsBody() {
  const picks = secLoad();
  const chips = SEC_TOPICS.map((id) => `<button type="button" data-sec-topic="${id}" aria-pressed="${picks.has(id)}" aria-controls="sec-t-${id}">${t(`sec.t.${id}.h`)}</button>`).join('');
  const cards = SEC_TOPICS.map((id) => {
    const lines = Array.from({ length: SEC_TOPIC_LINES }, (_, i) => `<li>${t(`sec.t.${id}.${i + 1}`)}</li>`).join('');
    return `<details class="sectopic" id="sec-t-${id}"${picks.has(id) ? '' : ' hidden'}><summary>${t(`sec.t.${id}.h`)}</summary><ul>${lines}</ul></details>`;
  }).join('');
  return `<section class="secmore" aria-labelledby="sec-pick-h">
      <h2 id="sec-pick-h">${t('sec.pick.h')}</h2>
      <p>${t('sec.pick.p')}</p>
      <div class="topicpick" role="group" aria-labelledby="sec-pick-h">${chips}</div>
      <p class="muted small" id="sec-pick-none"${picks.size ? ' hidden' : ''}>${t('sec.pick.none')}</p>
      <div class="sectopics">${cards}</div>
      <p class="muted small">${t('sec.pick.privacy')}</p>
    </section>`;
}
function wireSafetyTopics() {
  const picks = secLoad();
  const none = document.getElementById('sec-pick-none');
  app.querySelectorAll('[data-sec-topic]').forEach((b) => b.onclick = () => {
    const id = b.dataset.secTopic;
    const card = document.getElementById(`sec-t-${id}`);
    if (picks.has(id)) { picks.delete(id); card.hidden = true; card.open = false; }
    else { picks.add(id); card.hidden = false; card.open = true; } // a fresh pick opens, so the tap shows its result
    b.setAttribute('aria-pressed', String(picks.has(id)));
    if (none) none.hidden = picks.size > 0;
  });
}
// #/safety is a shortcut; it lands on the Help page's "Your safety" tab.
// ------------------------------------------------------------------------------- Stay Safe / Resist
function viewStay() {
  app.innerHTML = `
    <h1>${t('stay.h1')}</h1>
    <p class="lede">${t('stay.intro')}</p>
    <div class="path-cards">
      <a class="path-card" href="#/kyr"><strong>${t('stay.kyr.h')}</strong><span>${t('stay.kyr.p')}</span></a>
      <a class="path-card" href="#/alerts"><strong>${t('stay.raids.h')}</strong><span>${t('stay.raids.p')}</span></a>
      <a class="path-card" href="#/vault"><strong>${t('vault.card.h')}</strong><span>${t('vault.card.p')}</span></a>
      <a class="path-card" href="#/safety"><strong>${t('stay.lock.h')}</strong><span>${t('stay.lock.p')}</span></a>
      <a class="path-card" href="#/help"><strong>${t('stay.help.h')}</strong><span>${t('stay.help.p')}</span></a>
    </div>`;
}
// =====================================================================================
// Detention-readiness vault (F1) — an on-device, passphrase-encrypted "if I'm taken" plan.
// Encrypted on this device; only ciphertext is stored (IndexedDB 'vault' key). Never sent anywhere:
// no account, no server copy, nothing to subpoena. The decrypted plan and passphrase live in memory
// only while unlocked and are wiped the moment you leave this screen (see route()). Automated release
// to chosen contacts is deliberately NOT built yet (see docs/VAULT_DESIGN.md).
// =====================================================================================
let vaultPass = null, vaultData = null;
function vaultLock() { vaultPass = null; vaultData = null; }
const VAULT_FIELDS = ['childcare', 'lawyer', 'documents', 'medical', 'message', 'other'];
const vaultBlankPlan = () => Object.fromEntries(VAULT_FIELDS.map((k) => [k, '']));
function vaultFieldsForm(d) {
  return VAULT_FIELDS.map((k) => `<label for="vf-${k}">${t('vault.f.' + k)} <span class="hint">${t('vault.f.' + k + '.hint')}</span></label>
    <textarea id="vf-${k}" rows="3">${esc(d[k] || '')}</textarea>`).join('');
}
function vaultReadFields() { const d = {}; for (const k of VAULT_FIELDS) d[k] = document.getElementById('vf-' + k).value.trim(); return d; }

async function viewVault() {
  const blob = await kvGet('vault');
  if (vaultData) return vaultEditor();
  if (isVaultBlob(blob)) return vaultLockScreen(blob);
  return vaultCreateScreen();
}

function vaultCreateScreen() {
  app.innerHTML = `<p><a href="#/stay">${t('vault.back')}</a></p>
    <h1>${t('vault.h1')}</h1><p class="lede">${t('vault.intro')}</p>
    <div class="notice">${t('vault.warn')}</div>
    <form id="vcf" novalidate>
      <h2>${t('vault.create.h')}</h2>
      <label for="vp1">${t('vault.pass.new')} <span class="hint">${t('vault.pass.hint')}</span></label>
      <input type="password" id="vp1" autocomplete="new-password">
      <label for="vp2">${t('vault.pass.confirm')}</label>
      <input type="password" id="vp2" autocomplete="new-password">
      <h2>${t('vault.plan.h')}</h2>
      ${vaultFieldsForm(vaultBlankPlan())}
      <p class="error" id="ve" role="alert"></p>
      <button class="btn go big" id="vsave">${t('vault.create.btn')}</button>
    </form>${translationNote()}`;
  document.getElementById('vcf').onsubmit = async (e) => {
    e.preventDefault();
    const err = document.getElementById('ve');
    const p1 = document.getElementById('vp1').value, p2 = document.getElementById('vp2').value;
    if (p1.length < 8) { err.textContent = tt('vault.pass.short'); return; }
    if (p1 !== p2) { err.textContent = tt('vault.pass.mismatch'); return; }
    const data = vaultReadFields(); data.updatedAt = new Date().toISOString();
    try { await kvSet('vault', await encryptVault(p1, data)); vaultPass = p1; vaultData = data; toast(tt('vault.saved')); vaultEditor(); }
    catch (ex) { err.textContent = ex.message; }
  };
}

function vaultLockScreen(blob) {
  app.innerHTML = `<p><a href="#/stay">${t('vault.back')}</a></p>
    <h1>${t('vault.h1')}</h1><p class="lede">${t('vault.unlock.p')}</p>
    <form id="vuf" novalidate>
      <label for="vup">${t('vault.pass')}</label>
      <input type="password" id="vup" autocomplete="current-password">
      <p class="error" id="ve" role="alert"></p>
      <button class="btn go big" id="vunlock">${t('vault.unlock.btn')}</button>
    </form>
    <p class="small muted">${t('vault.locked.note')}</p>
    <p class="small"><a href="#" id="vreset">${t('vault.reset')}</a></p>`;
  document.getElementById('vuf').onsubmit = async (e) => {
    e.preventDefault();
    const err = document.getElementById('ve');
    try { vaultData = await decryptVault(document.getElementById('vup').value, blob); vaultPass = document.getElementById('vup').value; vaultEditor(); }
    catch { err.textContent = tt('vault.unlock.err'); }
  };
  document.getElementById('vreset').onclick = async (e) => {
    e.preventDefault();
    if (!confirm(tt('vault.delete.confirm'))) return;
    await kvSet('vault', undefined); vaultLock(); toast(tt('vault.deleted')); go('#/vault');
  };
}

function vaultEditor() {
  app.innerHTML = `<p><a href="#/stay">${t('vault.back')}</a></p>
    <h1>${t('vault.h1')}</h1>
    <div class="notice">${t('vault.warn')}</div>
    <form id="vef" novalidate>
      ${vaultFieldsForm(vaultData || vaultBlankPlan())}
      <p class="error" id="ve" role="alert"></p>
      <div class="row">
        <button class="btn go" id="vsave">${t('vault.save.btn')}</button>
        <button type="button" class="btn secondary" id="vlock">${t('vault.lock.btn')}</button>
        <button type="button" class="btn danger" id="vdel">${t('vault.delete.btn')}</button>
      </div>
    </form>`;
  document.getElementById('vef').onsubmit = async (e) => {
    e.preventDefault();
    const err = document.getElementById('ve');
    const data = vaultReadFields(); data.updatedAt = new Date().toISOString();
    try { await kvSet('vault', await encryptVault(vaultPass, data)); vaultData = data; toast(tt('vault.saved')); }
    catch (ex) { err.textContent = ex.message; }
  };
  document.getElementById('vlock').onclick = () => { vaultLock(); go('#/vault'); };
  document.getElementById('vdel').onclick = async () => {
    if (!confirm(tt('vault.delete.confirm'))) return;
    await kvSet('vault', undefined); vaultLock(); toast(tt('vault.deleted')); go('#/stay');
  };
}

function viewResist() {
  const sec = (k) => `<section class="path-sec"><h2>${t('resist.' + k + '.h')}</h2><p>${t('resist.' + k + '.p')}</p></section>`;
  app.innerHTML = `
    <h1>${t('resist.h1')}</h1>
    <p class="lede">${t('resist.intro')}</p>
    ${['rights', 'observe', 'protest', 'rapid', 'arrest', 'organize'].map(sec).join('')}
    <section class="path-sec weigh"><h2>${t('resist.weigh.h')}</h2><p>${t('resist.weigh.p')}</p></section>
    <section class="path-sec resources"><h2>${t('resist.resources.h')}</h2><p>${t('resist.resources.p')}</p><a class="btn secondary" href="#/help">${t('resist.resources.btn')}</a></section>`;
}
function viewSafety() {
  app.innerHTML = `<h1>${t('sec.h1')}</h1>${safetyBody()}${translationNote()}`;
  wireSafetyTopics();
}

async function viewHelp(arg) {
  if (arg === 'safety') return go('#/safety'); // Safety moved to its own page; keep old links working
  const K = KYR || await api('/data/kyr-resources.json').catch(() => null);
  if (!K) { app.innerHTML = `<h1>${t('help.h1')}</h1><p class="error">${t('load.fail', { msg: '' })}</p>`; return; }
  // Three tiers: national (always, grouped by the three threats Common Front covers) and
  // local (driven by on-device location). We never pretend to coverage we can't staff \u2014
  // where a region has no vetted local resources, we say so plainly. See docs/FUTURE_WORK.md.
  const DEEP = ['US-DC', 'US-MD', 'US-VA']; // the region with deep, staffed coverage today
  const shape = (r) => ({ id: r.id, community: !!r.community, name: r.name, verified: r.verified !== false, note: r.note, url: r.url, social: r.social, email: r.email, phones: r.tel ? [{ number: '+' + r.tel, display: r.display || r.tel }] : [] });
  const entry = (r, loud) => {
    const ph = r.phones && r.phones.length ? r.phones : [];
    const links = [
      r.url ? `<a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">${t('help.web')}</a>` : '',
      r.social ? `<a href="${esc(r.social)}" target="_blank" rel="noopener noreferrer">${t('help.social')}</a>` : '',
      r.email ? `<a href="mailto:${esc(r.email)}">${t('help.email')}</a>` : '',
    ].filter(Boolean);
    const note = midrow([r.note ? esc(r.note) : '', ...links]);
    return `<div class="hentry">
      <p class="hname">${trustBadge(r.verified !== false)}${esc(r.name)}</p>
      ${ph.map((pp) => `<a class="callbtn${loud ? '' : ' alt'}" href="tel:${esc(pp.number)}">${pp.label ? `<span class="cb-lbl">${esc(pp.label)}</span>` : ''}<span class="cb-num">${esc(pp.display)}</span></a>`).join('')}
      ${note ? `<p class="hmeta small muted">${note}</p>` : ''}
      ${r.community && r.id ? `<p class="hmeta small"><a href="#/suggest/report-${esc(r.id)}">${t('help.report.link')}</a></p>` : ''}
    </div>`;
  };
  // Community-contributed resources (reviewer-verified) are merged on top of the seed set.
  // They're an enhancement: if the API is unreachable (e.g. offline), the seed still renders.
  const COMM = await api('/api/resources/community').catch(() => ({ national: [], states: {} }));
  const nat = [...(K.national || []), ...(COMM.national || [])];
  // Show the first few in each section; the rest fold into an "expand" so a long list
  // doesn't overwhelm someone who needs one number fast. Nothing is hidden — just collapsed.
  const CAP = 3;
  const capList = (list, loud) => {
    const head = list.slice(0, CAP).map((r) => entry(r, loud)).join('');
    const rest = list.slice(CAP);
    return head + (rest.length ? `<details class="morehelp"><summary>${t('help.more', { n: rest.length })}</summary>${rest.map((r) => entry(r, loud)).join('')}</details>` : '');
  };
  // National tier, grouped by threat. Immigration shown first (loud), then police, then hate.
  const THREATS = [['immigration', true], ['police', false], ['hate', false]];
  const natSection = ([key, loud]) => {
    const list = nat.filter((r) => (r.threat || 'immigration') === key).map(shape);
    return list.length ? `<section class="htriage${loud ? ' now' : ''}"><h2>${t('help.threat.' + key)}</h2>${capList(list, loud)}</section>` : '';
  };
  // Local tier. Location is resolved on the device (locateState); only the coarse state is kept.
  const code = helpState ? helpState.replace('US-', '') : '';
  let localHtml;
  if (!helpState) {
    localHtml = `<section class="htriage local"><h2>${t('help.local.find')}</h2>
      <p class="small muted">${t('help.local.find.p')}</p>
      <button class="btn secondary" id="locbtn">${t('help.local.btn')}</button>
      <p class="error" id="locerr"></p></section>`;
  } else {
    const seedLocal = K.states && K.states[helpState] ? K.states[helpState] : [];
    const commLocal = (COMM.states && COMM.states[helpState]) || [];
    const local = [...seedLocal, ...commLocal].map(shape);
    const cov = local.length ? (DEEP.includes(helpState) ? 'deep' : 'early') : 'none';
    localHtml = `<section class="htriage local"><h2>${t('help.local.h', { state: code })}</h2>
      <p class="small muted">${t('help.cov.' + cov, { state: code })}</p>
      ${capList(local, cov === 'deep')}</section>`;
  }
  app.innerHTML = `<h1>${t('help.h1')}</h1>
    <p class="dline">${t('help.danger')}</p>
    <section class="suggest-cta">
      <h2>${t('help.suggest.h')}</h2>
      <p class="small muted">${t('sug.lede')}</p>
      <a class="btn block" href="#/suggest">${t('sug.h1')}</a>
    </section>
    ${localHtml}
    ${THREATS.map(natSection).join('')}
    <a class="kyr-cta" href="#/kyr">
      <h2>${t('kyr.link')}&nbsp;→</h2>
      <p>${t('kyr.lede')}</p>
    </a>
    ${sigKey('trust')}
    ${installNudge('install.nudge.help')}
    <p class="small muted">${t('help.disclaimer', { _email: `<a href="mailto:${esc(META.contacts.admin)}">${esc(META.contacts.admin)}</a>` })}</p>
    ${translationNote()}`;
  const lb = document.getElementById('locbtn');
  if (lb) lb.onclick = async () => {
    lb.disabled = true; lb.textContent = tt('help.local.locating');
    try {
      helpState = await locateState();
      if (!helpState) { document.getElementById('locerr').textContent = tt('help.local.outside'); lb.disabled = false; lb.textContent = tt('help.local.btn'); return; }
      viewHelp(arg);
    } catch (e) { document.getElementById('locerr').textContent = e.message; lb.disabled = false; lb.textContent = tt('help.local.btn'); }
  };
}

// ------------------------------------------------------------------------------- Report
function viewReport() {
  const st = { step: 0, data: { salute: { equipment: [], unit: {}, activity: {} } }, files: [] };
  const STEPS = [0, 1, 2, 3, 4].map((i) => tt(`r.s${i}`));

  function shell(inner) {
    app.innerHTML = `<h1>${t('r.h1')}</h1>
      <div class="steps" aria-hidden="true">${STEPS.map((_, i) => `<span class="${i <= st.step ? 'on' : ''}"></span>`).join('')}</div>
      <p class="muted">${t('r.step', { n: st.step + 1, total: STEPS.length, name: STEPS[st.step] })}</p>
      ${st.step === 0 ? `<p class="small"><a href="#/how">${t('how.cta')}</a></p>
      <p class="small">${t('r.already')} <a href="#/status">${t('r.already.link')}</a></p>` : ''}
      <form id="f" novalidate>${inner}<p class="error" id="err" role="alert"></p>
        <div class="row" style="margin-top:12px">
          ${st.step > 0 ? `<button type="button" class="btn secondary" id="back">${t('r.back')}</button>` : ''}
          <button class="btn go ${st.step === STEPS.length - 1 ? 'big' : ''}" id="next">${st.step === STEPS.length - 1 ? t('r.submit') : t('r.next')}</button>
        </div></form>`;
    document.getElementById('back')?.addEventListener('click', () => { st.step--; render(); });
    document.getElementById('f').addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = document.getElementById('err');
      try { err.textContent = ''; await STEP_FNS[st.step].save(); if (st.step < STEPS.length - 1) { st.step++; render(); } }
      catch (ex) { err.textContent = ex.message; }
    });
  }
  const need = (c, m) => { if (!c) throw new Error(m); };
  const val = (id) => document.getElementById(id)?.value;

  const STEP_FNS = [
    { // 0 — safety
      render: () => shell(`
        <div class="notice safety">${t('r.safe')}</div>
        <fieldset><legend>${t('r.before')}</legend>
          <label class="check"><input type="checkbox" id="c1" ${st.data.firsthand ? 'checked' : ''}> ${t('r.c1')}</label>
          <label class="check"><input type="checkbox" id="c2" ${st.data.noPrivateIndividuals ? 'checked' : ''}> ${t('r.c2')}</label>
          <label class="check"><input type="checkbox" id="c3" ${st.data.accurate ? 'checked' : ''}> ${t('r.c3')}</label>
        </fieldset>`),
      save: () => {
        need(document.getElementById('c1').checked, tt('r.e.c1'));
        need(document.getElementById('c2').checked, tt('r.e.c2'));
        need(document.getElementById('c3').checked, tt('r.e.c3'));
        Object.assign(st.data, { firsthand: true, noPrivateIndividuals: true, accurate: true });
      },
    },
    { // 1 — when & where
      render: () => {
        const nowLocal = new Date(Date.now() - new Date().getTimezoneOffset() * 60e3).toISOString().slice(0, 16);
        shell(`
          <fieldset><legend>${t('r.when')}</legend>
            <label for="t">${t('r.time')} <span class="hint">${t('r.time.hint', { n: META.policy.timeRoundingMinutes })}</span></label>
            <input type="datetime-local" id="t" value="${esc(st.data.occurredLocal || nowLocal)}" max="${nowLocal}">
          </fieldset>
          <fieldset><legend>${t('r.where')}</legend>
            <label for="j">${t('r.state')}</label>
            <select id="j"><option value="">${t('r.choose')}</option>${META.serviceArea.jurisdictions.map((k) => [k, JURIS[k] || k]).sort((a, b) => a[1].localeCompare(b[1])).map(([k, v]) => `<option value="${k}" ${st.data.jurisdiction === k || META.serviceArea.jurisdictions.length === 1 ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>
            <label>${t('r.area')} <span class="hint">${t('r.area.hint', { size: dist(1) })}</span></label>
            <div class="row"><button type="button" class="btn secondary" id="here">${t('r.here')}</button><span id="cell-label" class="muted">${st.data.cell ? t('r.area.set') : t('r.area.unset')}</span></div>
            <div id="map" style="margin-top:10px"></div>
            <label for="lm">${t('r.landmark')} <span class="hint">${t('r.landmark.hint')}</span></label>
            <input type="text" id="lm" maxlength="120" value="${esc(st.data.landmark || '')}">
          </fieldset>`);
        const map = createMap(document.getElementById('map'), { tileUrl: META.tileUrl, home: (META.serviceArea.mapHome || META.serviceArea.bounds) });
        const show = () => { map.setLayers([{ legend: tt('legend.reported'), color: '--ink', items: st.data.cell ? [{ cell: st.data.cell }] : [] }]); if (st.data.cell) map.fitCells([coarsen(st.data.cell, 4)]); document.getElementById('cell-label').textContent = st.data.cell ? tt('r.area.set') : tt('r.area.unset'); };
        map.onClick(({ cellAt }) => { if (!covered(cellAt(6))) return toast(tt('loc.outside.tap', { area: areaName() })); st.data.cell = cellAt(6); map.setLayers([{ legend: tt('legend.reported'), color: '--ink', items: [{ cell: st.data.cell }] }]); document.getElementById('cell-label').textContent = tt('r.area.set'); });
        document.getElementById('here').onclick = async () => {
          try {
            const cell = await approxLocation(6);
            if (!covered(cell)) return toast(tt('loc.outside', { area: areaName() }));
            st.data.cell = cell; show();
          } catch (e) { toast(e.message); }
        };
        show();
      },
      save: () => {
        const tv = val('t'); need(tv, tt('r.e.time'));
        const when = new Date(tv); need(when.getTime() <= Date.now() + 60e3, tt('r.e.future'));
        need(val('j'), tt('r.e.state'));
        need(st.data.cell, tt('r.e.area'));
        Object.assign(st.data, { occurredLocal: tv, occurredAt: when.toISOString(), jurisdiction: val('j'), landmark: val('lm') });
      },
    },
    { // 2 — SALUTE
      render: () => {
        const s = st.data.salute;
        const radios = (name, opts, cur, lab = (x) => x) => `<div class="choices">${opts.map((o) => `<label><input type="radio" name="${name}" value="${esc(o)}" ${cur === o ? 'checked' : ''}> ${esc(lab(o))}</label>`).join('')}</div>`;
        shell(`
          <fieldset><legend>${t('r.who')}</legend>
            ${radios('kind', ['agency', 'group', 'unknown'], s.unit.kind, (k) => tt(`r.kind.${k}`))}
            <div id="agency-box" hidden><label for="ag">${t('r.agency')}</label><select id="ag">${[...new Set(META.subjects.agencies.map((a) => a.group || 'Agencies'))].map((g) => `<optgroup label="${esc(g)}">${META.subjects.agencies.filter((a) => (a.group || 'Agencies') === g).map((a) => `<option value="${a.id}" ${s.unit.subjectId === a.id ? 'selected' : ''}>${esc(a.label)}</option>`).join('')}</optgroup>`).join('')}</select></div>
            <div id="group-box" hidden><label for="gr">${t('r.group')} <span class="hint">${t('r.group.hint')}</span></label><select id="gr"><option value="unlisted">${t('r.group.unlisted')}</option>${META.subjects.groups.map((g) => `<option value="${g.id}" ${s.unit.subjectId === g.id ? 'selected' : ''}>${esc(g.label)}</option>`).join('')}</select></div>
            <label for="mk">${t('r.markings')} <span class="hint">${t('r.markings.hint')}</span></label>
            <input type="text" id="mk" maxlength="300" value="${esc(s.unit.markings || '')}">
          </fieldset>
          <fieldset><legend>${t('r.size')}</legend>${radios('size', META.sizes, s.size, sizeLabel)}</fieldset>
          <fieldset><legend>${t('r.what')}</legend>
            <select id="cat"><option value="">${t('r.choose')}</option>${META.categories.map((c) => `<option value="${c.id}" ${s.activity.category === c.id ? 'selected' : ''}>${esc(catLabel(c.id))}</option>`).join('')}</select>
            <label for="desc">${t('r.desc')} <span class="hint">${t('r.desc.hint')}</span></label>
            <textarea id="desc" maxlength="2000">${esc(s.activity.description || '')}</textarea>
            <div id="preview"></div>
          </fieldset>
          <details class="more" ${s.equipment.length || (s.direction && s.direction !== 'unknown') || (s.vehicles && s.vehicles !== 'unknown') ? 'open' : ''}><summary>${t('r.more')}</summary>
          <p class="muted small">${t('r.more.hint')}</p>
          <fieldset><legend>${t('r.equip')}</legend>
            <div class="choices">${META.equipment.map((e) => `<label><input type="checkbox" name="eq" value="${e}" ${s.equipment.includes(e) ? 'checked' : ''}> ${esc(eqLabel(e))}</label>`).join('')}</div>
            <label>${t('r.vehicles')} <span class="hint">${t('r.vehicles.hint')}</span></label>${radios('veh', META.vehicles, s.vehicles || 'unknown', sizeLabel)}
          </fieldset>
          <fieldset><legend>${t('r.dir')}</legend>
            <p class="muted small">${t('r.dir.note')}</p>
            ${radios('dir', META.directions, s.direction || 'unknown', dirLabel)}
          </fieldset></details>`);
        const sync = () => {
          const k = document.querySelector('input[name=kind]:checked')?.value;
          document.getElementById('agency-box').hidden = k !== 'agency';
          document.getElementById('group-box').hidden = k !== 'group';
        };
        document.querySelectorAll('input[name=kind]').forEach((r) => r.onchange = sync); sync();
        const desc = document.getElementById('desc');
        const prev = () => { document.getElementById('preview').innerHTML = redactionPreview(desc.value); };
        desc.oninput = prev; prev();
      },
      save: () => {
        const s = st.data.salute;
        const kind = document.querySelector('input[name=kind]:checked')?.value;
        need(kind, tt('r.e.who'));
        s.unit = { kind, subjectId: kind === 'agency' ? val('ag') : kind === 'group' ? val('gr') : null, markings: val('mk') };
        s.size = document.querySelector('input[name=size]:checked')?.value; need(s.size, tt('r.e.size'));
        s.activity = { category: val('cat'), description: val('desc') };
        need(s.activity.category, tt('r.e.what'));
        need(s.activity.description.trim().length >= 20, tt('r.e.desc'));
        s.equipment = [...document.querySelectorAll('input[name=eq]:checked')].map((i) => i.value);
        s.vehicles = document.querySelector('input[name=veh]:checked')?.value || 'unknown';
        s.direction = document.querySelector('input[name=dir]:checked')?.value || 'unknown';
      },
    },
    { // 3 — evidence
      render: () => {
        shell(`
          <div class="card"><strong>${t('r.rule.h')}</strong>
            <p>${t('r.rule.1')}</p>
            <ul><li>${t('r.rule.2')}</li><li>${t('r.rule.3')}</li></ul>
            <p class="muted small">${t('r.rule.4', { _url: esc(META.recordingGuideUrl) })}</p>
          </div>
          <fieldset><legend>${t('r.ev.h')}</legend>
            <p>${t('r.ev.1', { days: META.policy.retention.rawEvidenceDays })}</p>
            <p class="muted small">${t('r.ev.limits', { n: META.policy.maxEvidenceFiles, mb: Math.round(META.policy.maxEvidenceBytes / 1048576) })} ${META.policy.publishImages ? t('r.ev.pubyes') : t('r.ev.pubno')}</p>
            <input type="file" id="files" accept="${ACCEPTED}" multiple>
            <div id="file-list"></div>
          </fieldset>`);
        const list = document.getElementById('file-list');
        const drawList = () => {
          list.innerHTML = st.files.map((f, i) => `<div class="card"><strong>${t(`r.ev.kind.${f.kind}`)}</strong> · ${Math.round(f.blob.size / 1024)} KB ${f.kind === 'image' ? `· ${t('r.ev.stripped')}` : ''}
            ${f.kind !== 'image' ? `
              <label>${f.kind === 'video' ? t('r.ev.sound') : t('r.ev.audio')}</label>
              ${f.kind === 'video' ? `<div class="choices"><label><input type="radio" name="snd${i}" value="yes" ${f.hasAudio !== false ? 'checked' : ''}> ${t('r.yes')}</label><label><input type="radio" name="snd${i}" value="no" ${f.hasAudio === false ? 'checked' : ''}> ${t('r.nosound')}</label></div>` : ''}
              <label>${t('r.ev.how')}</label>
              <div class="choices">
                <label><input type="radio" name="cb${i}" value="open-in-public" ${f.consentBasis === 'open-in-public' ? 'checked' : ''}> ${t('r.ev.open')}</label>
                <label><input type="radio" name="cb${i}" value="all-consented" ${f.consentBasis === 'all-consented' ? 'checked' : ''}> ${t('r.ev.all')}</label>
                <label><input type="radio" name="cb${i}" value="neither" ${f.consentBasis === 'neither' ? 'checked' : ''}> ${t('r.ev.neither')}</label>
              </div>
              ${f.consentBasis === 'neither' ? `<p class="error small">${t('r.ev.reject')}</p>` : ''}` : ''}
            <button type="button" class="btn secondary" data-rmf="${i}" style="margin-top:8px">${t('remove')}</button></div>`).join('');
          list.querySelectorAll('[data-rmf]').forEach((b) => b.onclick = () => { st.files.splice(Number(b.dataset.rmf), 1); drawList(); });
          st.files.forEach((f, i) => {
            list.querySelectorAll(`input[name=snd${i}]`).forEach((r) => r.onchange = () => { f.hasAudio = r.value === 'yes'; });
            list.querySelectorAll(`input[name=cb${i}]`).forEach((r) => r.onchange = () => { f.consentBasis = r.value; drawList(); });
          });
        };
        document.getElementById('files').onchange = async (e) => {
          for (const file of e.target.files) {
            if (st.files.length >= META.policy.maxEvidenceFiles) { toast(tt('r.ev.limit')); break; }
            const kind = kindOf(file);
            if (!kind) { toast(tt('r.ev.type')); continue; }
            if (file.size > META.policy.maxEvidenceBytes) { toast(tt('r.ev.big')); continue; }
            try {
              const blob = kind === 'image' ? await stripImage(file) : file;
              st.files.push({ kind, blob, mime: kind === 'image' ? 'image/jpeg' : file.type, hasAudio: kind === 'video' ? true : undefined, consentBasis: null });
            } catch { toast(tt('r.ev.read')); }
          }
          e.target.value = ''; drawList();
        };
        drawList();
      },
      save: () => {
        for (const f of st.files) {
          const audio = f.kind === 'audio' || (f.kind === 'video' && f.hasAudio !== false);
          if (audio) {
            need(f.consentBasis, tt('r.e.basis'));
            need(f.consentBasis !== 'neither', tt('r.e.neither'));
          }
        }
      },
    },
    { // 4 — review & submit
      render: () => {
        const s = st.data.salute;
        const unit = s.unit.kind === 'agency' ? META.subjects.agencies.find((a) => a.id === s.unit.subjectId)?.label : s.unit.kind === 'group' ? (META.subjects.groups.find((g) => g.id === s.unit.subjectId)?.label || tt('r.unit.unlisted')) : tt('r.unit.unknown');
        shell(`
          <div class="card"><dl class="facts">
            <dt>${t('f.when')}</dt><dd>${t('r.rv.when.v', { time: new Date(st.data.occurredAt).toLocaleString(lang()), n: META.policy.timeRoundingMinutes })}</dd>
            <dt>${t('f.where')}</dt><dd>${t('r.rv.where.v', { state: JURIS[st.data.jurisdiction] || st.data.jurisdiction, size: dist(1) })}${st.data.landmark ? ` · ${esc(scrub(st.data.landmark).text)}` : ''}</dd>
            <dt>${t('f.who')}</dt><dd>${esc(unit)}${s.unit.markings ? ` · ${esc(scrub(s.unit.markings).text)}` : ''}</dd>
            <dt>${t('f.people')}</dt><dd>${esc(sizeLabel(s.size))}</dd>
            <dt>${t('f.what')}</dt><dd>${esc(catLabel(s.activity.category))}</dd>
            <dt>${t('f.equip')}</dt><dd>${esc(s.equipment.map(eqLabel).join(', ') || tt('r.rv.equip.none'))} · ${t('r.rv.vehicles', { n: sizeLabel(s.vehicles) })}</dd>
            <dt>${t('f.dir')}</dt><dd>${esc(dirLabel(s.direction))}</dd>
            <dt>${t('r.rv.evidence')}</dt><dd>${t('r.rv.files', { n: st.files.length })}</dd>
          </dl>
          <strong>${t('r.rv.desc')}</strong>${redactionPreview(s.activity.description)}</div>
          <div class="notice ok">${t('r.rv.notsent')}</div>
          <p class="muted small">${t('r.rv.alertnote')}</p>`);
      },
      save: async () => {
        const btn = document.getElementById('next'); btn.disabled = true;
        const base = routeBase(st.data.cell);
        const { occurredLocal, accurate, ...payload } = st.data;
        const entry = {
          id: (crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(16).slice(2)),
          base, payload,
          files: st.files.map((f) => ({ blob: f.blob, mime: f.mime, consentBasis: f.consentBasis, hasAudio: f.hasAudio, kind: f.kind })),
          createdAt: Date.now(), tries: 0,
        };
        // Offline up front: hold the finished (already scrubbed + coarsened) report on the device.
        if (navigator.onLine === false) { const { droppedEvidence } = await enqueueReport(entry); showQueued(droppedEvidence); btn.disabled = false; return; }
        btn.textContent = tt('r.busy.pow');
        try {
          const pow = await solvePow(base);
          btn.textContent = tt('r.busy.send');
          const res = await api(base + '/api/reports', { method: 'POST', body: { ...entry.payload, pow }, headers: { 'X-Idempotency-Key': entry.id } });
          entry.receipt = res.receipt;
          const failed = [];
          for (const [i, f] of entry.files.entries()) {
            btn.textContent = tt('r.busy.upload', { n: i + 1, total: entry.files.length });
            try { await uploadEvidence(base, res.receipt, f); } catch (e) { failed.push(f); }
          }
          if (failed.length) { entry.files = failed; await enqueueReport(entry); showReceipt(res, [tt('queue.evretry', { n: failed.length })]); }
          else showReceipt(res, []);
        } catch (e) {
          if (e && e.fromServer) { toast(e.message); }        // a real 4xx/5xx: replaying would fail the same way
          else { const { droppedEvidence } = await enqueueReport(entry); showQueued(droppedEvidence); } // connectivity failure: queue it
        } finally { btn.disabled = false; }
      },
    },
  ];
  const render = () => STEP_FNS[st.step].render();
  render();
}

function redactionPreview(text) {
  const r = scrub(text || '');
  const html = esc(r.text).replace(/\[([a-zA-Z ]+ removed)\]/g, '<mark>[$1]</mark>');
  return `<div class="redaction-preview" aria-live="polite">${html || `<span class="muted">${t('preview.empty')}</span>`}</div>
    ${r.redactions.length ? `<p class="small muted">${t('preview.removed', { list: r.redactions.map((x) => `${tt(`red.${x.type}`)} ×${x.count}`).join(', ') })}</p>` : ''}`;
}

function showReceipt(res, failed) {
  app.innerHTML = `<h1>${t('rc.h1')}</h1>
    <p>${t('rc.p')}</p>
    <div class="receipt" id="rc">${esc(res.receipt)}</div>
    <div class="row" style="margin-top:12px"><button class="btn" id="copy">${t('rc.copy')}</button>
      <label class="check small" style="margin:0"><input type="checkbox" id="keep"> ${t('rc.keep')}</label></div>
    <p class="muted small">${t('rc.keep.note')}</p>
    ${failed.length ? `<div class="notice">${t('rc.failed', { list: failed.join('; ') })}</div>` : ''}
    <h2>${t('rc.next')}</h2>
    <ol><li>${t('rc.n1')}</li><li>${t('rc.n2', { _icon: verifiedIcon(true) })}</li><li>${t('rc.n3', { h: META.policy.publishDelayHours })}</li></ol>
    <div class="card"><strong>${t('help.after')}</strong><p>${t('help.after.p')}</p><a class="btn secondary" href="#/help">${t('help.after.btn')}</a></div>
    <div class="card"><strong>${t('rc.share.h')}</strong><p>${t('rc.share.p')}</p>
      <div class="row"><button class="btn go" id="share">${t('share.btn')}</button><a class="btn secondary" href="#/map">${t('home.cta.alerts')}</a></div></div>
    ${installNudge('install.nudge')}`;
  document.getElementById('share').onclick = share;
  document.getElementById('copy').onclick = () => navigator.clipboard.writeText(res.receipt).then(() => toast(tt('rc.copied')));
  document.getElementById('keep').onchange = async (e) => {
    const list = (await kvGet('receipts')) || [];
    await kvSet('receipts', e.target.checked ? [...new Set([...list, res.receipt])] : list.filter((x) => x !== res.receipt));
  };
}

// ---- Offline report queue ----------------------------------------------------------------------
// Replays the exact live submit sequence (fresh PoW solved at send time, never stored). See
// docs/OFFLINE_REPORT_QUEUE.md. The queue lives in IndexedDB and is destroyed by Exit/wipeLocal().
async function uploadEvidence(base, receipt, f) {
  await api((base || '') + '/api/status/evidence', { method: 'POST', raw: f.blob, headers: {
    'Content-Type': f.mime, 'X-Receipt': receipt, 'X-Consent-Basis': f.consentBasis || 'no-audio',
    'X-Has-Audio': String(f.hasAudio !== false), 'X-Metadata-Stripped': String(f.kind === 'image'),
  } });
}
// Send one queued entry to completion: report first (idempotency key dedupes a lost-response
// replay), then each remaining evidence blob; progress is persisted after each step so a retry
// never re-sends what already landed.
async function sendEntry(entry, saveProgress) {
  const base = entry.base || '';
  if (!entry.receipt) {
    const pow = await solvePow(base);
    const res = await api(base + '/api/reports', { method: 'POST', body: { ...entry.payload, pow }, headers: { 'X-Idempotency-Key': entry.id } });
    entry.receipt = res.receipt;
    if (saveProgress) await saveProgress();
  }
  while (entry.files && entry.files.length) {
    await uploadEvidence(base, entry.receipt, entry.files[0]);
    entry.files = entry.files.slice(1);
    if (saveProgress) await saveProgress();
  }
}
async function enqueueReport(entry) {
  const q = (await kvGet('queue')) || [];
  const { queue, droppedEvidence } = addEntry(q, entry);
  await kvSet('queue', queue);
  renderOffline();
  return { droppedEvidence };
}
let _flushing = false;
async function flushReports() {
  if (_flushing || navigator.onLine === false) return;
  _flushing = true;
  try {
    const res = await flushQueue({
      getQueue: () => kvGet('queue'),
      setQueue: (q) => kvSet('queue', q),
      sendEntry,
      onSent: async (entry) => {
        // Remember the receipt so the person can correct/appeal/delete the report they couldn't
        // get a receipt for while offline. (Lives in the same place as other saved receipts; Exit wipes it.)
        const list = (await kvGet('receipts')) || [];
        await kvSet('receipts', [...new Set([...list, entry.receipt])]);
        toast(tt('queue.sent'));
      },
    });
    if (res.droppedAge || res.droppedTries) toast(tt('queue.dropped', { n: res.droppedAge + res.droppedTries }));
  } catch {} finally { _flushing = false; renderOffline(); }
}
function showQueued(droppedEvidence) {
  app.innerHTML = `<h1>${t('queue.h1')}</h1>
    <div class="notice ok">${t('queue.saved')}</div>
    <p>${t('queue.norcpt')}</p>
    ${droppedEvidence ? `<div class="notice">${t('queue.evdropped')}</div>` : ''}
    <p class="muted small">${t('queue.wipewarn')}</p>
    <div class="row" style="margin-top:12px"><a class="btn go" href="#/">${t('queue.home')}</a></div>`;
}

// ------------------------------------------------------------------------------- Public record
async function viewRecord(pane) {
  pane.innerHTML = `
    <p>${t('rec.lede', { h: META.policy.publishDelayHours, size: dist(5) })}</p>
    <section class="card recwhy">
      <h2>${t('rec.why.h')}</h2>
      <ul>
        <li>${t('rec.why.1')}</li>
        <li>${t('rec.why.2', { h: META.policy.publishDelayHours })}</li>
        <li>${t('rec.why.3')}</li>
      </ul>
    </section>
    <div id="map"></div>
    <div class="filters">
      <select id="fk"><option value="">${t('rec.all.subjects')}</option><option value="agency">${t('rec.agencies')}</option><option value="group">${t('rec.groups')}</option></select>
      <select id="fc"><option value="">${t('rec.all.cats')}</option>${META.categories.map((c) => `<option value="${c.id}">${esc(catLabel(c.id))}</option>`).join('')}</select>
    </div>
    <div id="list" class="rows"><p class="muted">${t('loading')}</p></div>
    ${sigKey('record')}
    <h2>${t('rec.patterns')}</h2>
    <p class="muted small">${t('rec.patterns.note')}</p>
    <div id="stats"></div>`;
  const [items, stats] = await Promise.all([api('/api/summaries'), api('/api/stats')]);
  const map = createMap(document.getElementById('map'), { tileUrl: META.tileUrl, home: (META.serviceArea.mapHome || META.serviceArea.bounds) });
  let cellFilter = null;
  map.onClick(({ cellAt }) => { cellFilter = cellFilter === cellAt(5) ? null : cellAt(5); draw(); });
  const draw = (refit) => {
    const k = val('fk'), c = val('fc');
    const shown = items.filter((s) => (!k || s.subject.kind === k) && (!c || s.category === c) && (!cellFilter || s.cell === cellFilter));
    document.getElementById('list').innerHTML = (cellFilter ? `<p class="muted small">${t('rec.filtered')}</p>` : '')
      + (shown.length ? shown.map(summaryCard).join('') : `<p class="muted">${t('rec.none')}</p>`);
    // Historical density: shade each coarse cell by how many verified incidents fall in it
    // (never points, never finer than the public ~4.9 km cell). Darker = more reports.
    const pub = shown.filter((s) => s.status === 'published');
    const counts = new Map();
    for (const s of pub) counts.set(s.cell, (counts.get(s.cell) || 0) + 1);
    const maxN = Math.max(1, ...counts.values());
    const cellLabel = new Map(pub.map((s) => [s.cell, s.areaLabel]));
    const heat = [...counts.entries()].map(([cell, n]) => ({
      cell, fill: 0.25 + 0.6 * ((n - 1) / Math.max(1, maxN - 1)),
      label: n > 1 ? `${cellLabel.get(cell)} · ${n}` : cellLabel.get(cell),
    }));
    map.setLayers([{ legend: tt('legend.density'), color: '--live', stroke: '--ink', items: heat }]);
    if (refit) map.fitCells(shown.map((s) => s.cell));
  };
  const val = (id) => document.getElementById(id).value;
  document.getElementById('fk').onchange = document.getElementById('fc').onchange = () => draw(true);
  draw(true);
  const max = Math.max(1, ...stats.map((r) => r.incidents));
  document.getElementById('stats').innerHTML = stats.length ? `<div class="bars">${stats.map((r) => `<div class="barrow">
      <span><strong>${esc(shortSubject(r.subject))}</strong> <span class="muted small">${esc(new Date(r.month + '-15').toLocaleDateString(lang(), { month: 'short', year: 'numeric' }))}</span></span>
      <span class="barnum">${r.incidents}</span><div class="bar" style="width:${(r.incidents / max) * 100}%"></div></div>`).join('')}</div>` : `<p class="muted">${t('rec.nodata')}</p>`;
}

function summaryCard(s) {
  const n = s.corroboration.firsthandReports;
  const tag = s.status === 'withdrawn' ? `<span class="status retracted">${t('st.withdrawn')}</span>` : s.disputed ? `<span class="status disputed">${t('st.disputed')}</span>` : `<span class="status verified">✓ ${t('st.verified')}</span>`;
  return `<article class="alert">
    <h3><a href="#/summary/${esc(s.id)}">${esc(shortSubject(s.subject.label))} · ${esc(lowerFirst(catLabel(s.category)))}</a> ${tag}</h3>
    <p>${t('rec.meta', { area: s.areaLabel, date: new Date(s.date + 'T12:00').toLocaleDateString(lang(), { month: 'short', day: 'numeric' }), pod: tt(`pod.${s.partOfDay}`) })} · ${n === 1 ? t('rec.n.one') : t('rec.n.many', { n })}${s.corroboration.evidenceReviewed ? ` · ${t('rec.evidence')}` : ''}</p>
    <p class="sum" lang="en">${esc(s.summaryText)}</p>
  </article>`;
}

async function viewSummary(id) {
  let s;
  try { s = await api(`/api/summaries/${encodeURIComponent(id)}`); } catch { app.innerHTML = `<h1>${t('sum.nf.h')}</h1><p>${t('sum.nf')}</p>`; return; }
  const v = s.verifiedFields;
  app.innerHTML = `<p><a href="#/map/record">${t('sum.back')}</a></p>
    <h1>${esc(s.subject.label)} — ${esc(catLabel(s.category))}</h1>
    ${s.status === 'withdrawn' ? `<div class="notice">${t('sum.withdrawn')}</div>` : ''}
    ${s.disputed ? `<div class="notice">${t('sum.disputed')}</div>` : ''}
    <div class="card"><p lang="en">${esc(s.summaryText)}</p>
      <dl class="facts">
        <dt>${t('f.when')}</dt><dd>${esc(s.date)}, ${esc(tt(`pod.${s.partOfDay}`))} ${verifiedIcon(v.time)}</dd>
        <dt>${t('f.area')}</dt><dd>${esc(s.areaLabel)} ${verifiedIcon(v.area)}</dd>
        <dt>${t('f.who')}</dt><dd>${esc(s.subject.label)} ${verifiedIcon(v.unit)}</dd>
        <dt>${t('f.what')}</dt><dd>${esc(catLabel(s.category))} ${verifiedIcon(v.activity)}</dd>
        <dt>${t('f.people')}</dt><dd>${esc(sizeLabel(s.size))} ${verifiedIcon(v.size)}</dd>
        <dt>${t('f.equip')}</dt><dd>${esc(s.equipment.map(eqLabel).join(', ') || '—')} ${verifiedIcon(v.equipment)}</dd>
        <dt>${t('f.dir')}</dt><dd>${esc(dirLabel(s.direction))} ${verifiedIcon(v.direction)}</dd>
        <dt>${t('f.basis')}</dt><dd>${t('sum.basis.v', { n: s.corroboration.firsthandReports })}${s.corroboration.evidenceReviewed ? `; ${t('sum.basis.ev')}` : ''}</dd>
      </dl>
      <p class="muted small">${t('sum.legend', { _icon: verifiedIcon(true) })}</p>
      ${Array.from({ length: s.images }, (_, i) => `<img src="/api/summaries/${esc(s.id)}/image/${i}" alt="${tt('sum.img.alt')}" style="max-width:100%;border-radius:8px;margin-top:8px">`).join('')}
    </div>
    <h2>${t('sum.log')}</h2>
    ${s.corrections.length ? `<ul>${s.corrections.map((c) => `<li><strong>${esc(c.at.slice(0, 10))}</strong> <span lang="en">${esc(c.text)}</span></li>`).join('')}</ul>` : `<p class="muted">${t('sum.log.none')}</p>`}
    <h2>${t('sum.wrong')}</h2>
    <p>${t('sum.wrong.p')}</p>
    <form id="df"><label for="dr">${t('sum.r.label')}</label>
      <select id="dr">
        <option value="inaccurate">${t('sum.r.inaccurate')}</option>
        <option value="identifies">${t('sum.r.identifies')}</option>
        ${s.aiFlagOpen ? `<option value="ai">${t('sum.r.ai')}</option>` : ''}
        <option value="other" selected>${t('sum.r.other')}</option>
      </select>
      <label for="dt">${t('sum.wrong.q')}</label><textarea id="dt" maxlength="2000"></textarea>
      <label for="dc">${t('sum.contact')} <span class="hint">${t('sum.contact.hint')}</span></label><input type="text" id="dc" maxlength="200">
      <p class="error" id="derr"></p><button class="btn">${t('sum.send')}</button></form>`;
  document.getElementById('df').onsubmit = async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button'); btn.disabled = true;
    try {
      const pow = await solvePow();
      await api(`/api/summaries/${encodeURIComponent(s.id)}/dispute`, { method: 'POST', body: { text: document.getElementById('dt').value, contact: document.getElementById('dc').value || undefined, reason: document.getElementById('dr').value, pow } });
      toast(tt('sum.thanks')); viewSummary(id);
    } catch (ex) { document.getElementById('derr').textContent = ex.message; btn.disabled = false; }
  };
}

// ------------------------------------------------------------------------------- My report
async function viewStatus() {
  const saved = (await kvGet('receipts')) || [];
  app.innerHTML = `<h1>${t('my.h1')}</h1>
    <form id="rf" class="row"><input type="text" id="rcpt" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX" autocomplete="off" autocapitalize="characters" spellcheck="false" style="max-width:340px;font-family:var(--mono)">
      <button class="btn">${t('my.lookup')}</button></form>
    ${saved.length ? `<p class="muted small">${t('my.remembered')} ${saved.map((r) => `<a href="#" data-r="${esc(r)}" class="mono">${esc(r.slice(0, 9))}…</a>`).join(' ')}</p>` : ''}
    <div id="out"></div>`;
  const out = document.getElementById('out');
  const load = async (receipt) => {
    try { renderStatus(receipt, await api('/api/status', { headers: { 'X-Receipt': receipt } })); }
    catch (e) { out.innerHTML = `<p class="error">${esc(e.message)}</p>`; }
  };
  document.getElementById('rf').onsubmit = (e) => { e.preventDefault(); load(document.getElementById('rcpt').value.trim()); };
  document.querySelectorAll('[data-r]').forEach((a) => a.onclick = (e) => { e.preventDefault(); load(a.dataset.r); });

  function renderStatus(receipt, r) {
    const fv = r.fieldVerification || {};
    const kind = r.salute.unit.kind === 'unknown' ? tt('r.kind.unknown') : tt(`r.kind.${r.salute.unit.kind}`);
    out.innerHTML = `<div class="card">
      <p><strong>${t('my.status')}</strong> ${t(`my.s.${r.status}`)}</p>
      ${r.reason ? `<p><strong>${t('my.reason')}</strong> <span lang="en">${esc(r.reason)}</span></p>` : ''}
      ${r.summaryId ? `<p><a href="#/summary/${esc(r.summaryId)}">${t('my.view')}</a> ${t('my.view.note')}</p>` : ''}
      <dl class="facts">
        <dt>${t('f.when')}</dt><dd>${esc(new Date(r.occurredAt).toLocaleString(lang()))} ${verifiedIcon(fv.time)}</dd>
        <dt>${t('f.who')}</dt><dd>${esc(kind)} ${verifiedIcon(fv.unit)}</dd>
        <dt>${t('f.what')}</dt><dd>${esc(catLabel(r.salute.activity.category))} ${verifiedIcon(fv.activity)}</dd>
        <dt>${t('f.people')}</dt><dd>${esc(sizeLabel(r.salute.size))} ${verifiedIcon(fv.size)}</dd>
        <dt>${t('f.dir')}</dt><dd>${esc(dirLabel(r.salute.direction))} ${verifiedIcon(fv.direction)}</dd>
        <dt>${t('r.rv.evidence')}</dt><dd>${t('my.files', { n: r.evidenceCount })}</dd>
      </dl>
      <strong>${t('my.desc')}</strong><div class="redaction-preview">${esc(r.salute.activity.description)}</div>
      ${r.corrections.length ? `<h3>${t('my.corrections')}</h3><ul>${r.corrections.map((c) => `<li>${esc(c.at.slice(0, 16).replace('T', ' '))}: ${esc(c.text)}</li>`).join('')}</ul>` : ''}
    </div>
    <h2>${t('my.correct.h')}</h2>
    <form id="cf"><textarea id="ct" maxlength="1000" placeholder="${tt('my.correct.ph')}"></textarea><button class="btn">${t('my.correct.btn')}</button></form>
    ${['rejected', 'not_verified'].includes(r.status) ? `<h2>${t('my.appeal.h')}</h2><p class="muted">${t('my.appeal.p')}</p>
      <form id="af"><textarea id="at" maxlength="2000"></textarea><button class="btn">${t('my.appeal.btn')}</button></form>` : ''}
    <h2>${t('my.delete.h')}</h2>
    <p class="muted">${t('my.delete.p')}</p>
    <button class="btn danger" id="wd">${t('my.delete.btn')}</button>`;
    document.getElementById('cf').onsubmit = async (e) => { e.preventDefault(); try { await api('/api/status/correction', { method: 'POST', headers: { 'X-Receipt': receipt }, body: { text: document.getElementById('ct').value } }); toast(tt('my.correct.ok')); load(receipt); } catch (ex) { toast(ex.message); } };
    document.getElementById('af')?.addEventListener('submit', async (e) => { e.preventDefault(); try { await api('/api/status/appeal', { method: 'POST', headers: { 'X-Receipt': receipt }, body: { text: document.getElementById('at').value } }); toast(tt('my.appeal.ok')); load(receipt); } catch (ex) { toast(ex.message); } });
    document.getElementById('wd').onclick = async () => {
      if (!confirm(tt('my.delete.confirm'))) return;
      try {
        await api('/api/status/withdraw', { method: 'POST', headers: { 'X-Receipt': receipt } });
        await kvSet('receipts', ((await kvGet('receipts')) || []).filter((x) => x !== receipt));
        out.innerHTML = `<div class="notice ok">${t('my.deleted')}</div>`;
      } catch (ex) { toast(ex.message); }
    };
  }
}

// ------------------------------------------------------------------------------- How it works
function viewHow() {
  app.innerHTML = `<div class="page-mark">${brandMark()}</div><h1>${t('how.h1')}</h1>
    <p class="lede">${t('how.lede')}</p>
    <div class="card"><h2>${t('how.what.h')}</h2><p>${t('how.what.p')}</p></div>
    <h2>${t('how.steps.h')}</h2>
    <ol class="how">
      <li><strong>${t('how.s1.h')}</strong> ${t('how.s1.p')}</li>
      <li><strong>${t('how.s2.h')}</strong> ${t('how.s2.p')}</li>
      <li><strong>${t('how.s3.h')}</strong> ${t('how.s3.p')}</li>
      <li><strong>${t('how.s4.h')}</strong> ${t('how.s4.p')}</li>
      <li><strong>${t('how.s5.h')}</strong> ${t('how.s5.p', { h: META.policy.publishDelayHours })}</li>
    </ol>
    <div class="card"><h2>${t('how.respond.h')}</h2><p>${t('how.respond.p')}</p></div>
    <div class="card"><h2>${t('how.five.h')}</h2><p>${t('how.five.p')}</p></div>
    <div class="card"><h2>${t('how.safe.h')}</h2><p>${t('how.safe.p')}</p>
      <ul>
        <li><strong>${t('how.safe.a.h')}</strong> ${t('how.safe.a.p')}</li>
        <li><strong>${t('how.safe.b.h')}</strong> ${t('how.safe.b.p')}</li>
        <li><strong>${t('how.safe.c.h')}</strong> ${t('how.safe.c.p')}</li>
        <li><strong>${t('how.safe.d.h')}</strong> ${t('how.safe.d.p')}</li>
        <li><strong>${t('how.safe.e.h')}</strong> ${t('how.safe.e.p')}</li>
        <li><strong>${t('how.safe.f.h')}</strong> ${t('how.safe.f.p')}</li>
      </ul>
    </div>
    <div class="card"><h2>${t('how.fed.h')}</h2><p>${t('how.fed.p')}</p></div>
    <a class="detail-link" href="#/details"><strong>${t('how.details')}&nbsp;→</strong><span>${t('how.details.p')}</span></a>
    <div class="cta">
      <a class="btn go" href="#/alerts">${t('home.cta.alerts')}</a>
      <a class="btn secondary" href="#/report">${t('home.cta.report')}</a>
    </div>
    ${lang() === 'en' ? '' : translationNote()}`;
}

function viewDetails() {
  const R = META.policy.retention;
  const area = esc(dist(5));
  let level = 'plain';
  try { level = localStorage.getItem('cf-priv') === 'tech' ? 'tech' : 'plain'; } catch {}
  const privVars = { days: R.rawEvidenceDays };
  const techDetail = `<ul>
      <li><strong>No identity, by construction.</strong> Reporting takes no account — a proof-of-work check, not a login or CAPTCHA, throttles spam, so there's no credential to leak, phish or subpoena.</li>
      <li><strong>Location is coarsened on your device.</strong> Your phone truncates coordinates to a coarse geohash cell (about ${area} across) before anything is sent; the precise point never leaves it.</li>
      <li><strong>Identifiers scrubbed before storage.</strong> Your device previews what will be removed as you type, and the server strips names, plates and other identifiers before storing the report.</li>
      <li><strong>Connection addresses are never stored.</strong> Your IP becomes a daily-rotating salted hash, kept in memory for rate limits, then gone.</li>
      <li><strong>Evidence is encrypted per file (AES-256-GCM)</strong> under its own key; scheduled deletion destroys the key — crypto-shredding — so the file is unrecoverable.</li>
      <li><strong>Nothing phones home.</strong> Map tiles are self-hosted and push is payload-less (VAPID) — no Google, Mapbox or push service learns who is looking where, or what an alert said.</li>
      <li><strong>Open and verifiable.</strong> Zero npm dependencies under AGPL-3.0, so the code is auditable in one sitting; every publish, correction and retraction goes to an append-only, Ed25519-signed record anyone can re-check with a <a href="${esc(META.sourceUrl)}/blob/main/scripts/verify-record.mjs" rel="noreferrer noopener">standalone verifier</a> (or <a href="#/verify">in your browser</a>).</li>
    </ul>`;
  app.innerHTML = `<p><a href="#/how">${t('how.link')}</a></p>
    <h1>${t('details.h1')}</h1>
    <p class="lede">${t('details.lede')}</p>
    <h2>${t('how.priv.h')}</h2>
    <div class="seg" role="group" aria-label="${tt('how.priv.h')}">
      <button data-level="plain">${t('about.priv.plain')}</button>
      <button data-level="tech">${t('about.priv.tech')}</button>
    </div>
    <div id="priv" aria-live="polite"></div>
    ${lang() === 'en' ? '' : translationNote()}
    ${sigKeyFull()}
    <div lang="en" dir="ltr">
    <h2>Two channels, on purpose</h2>
    <p><strong>Live alerts</strong> tell people something is reported in a broad area right now, so they can stay away. An alert names the agency or group, the kind of activity, roughly how many people, and an area about ${esc(dist(5))} across — never direction of travel, vehicles, descriptions, photos or anyone's identity. It goes out when enough independent firsthand reports agree, or when an on-duty reviewer screens one; a reviewer can then verify or retract it, and both are pushed. Alerts vanish after ${META.alerts.ttlMinutes / 60} hours and are deleted a day later.</p>
    <p><strong>The public record</strong> is slower: verified summaries written by one reviewer, approved by a second, published at least ${META.policy.publishDelayHours} hours after the incident.</p>
    <h2>Review, corrections and appeals</h2>
    <ul><li>Reviewers declare no personal connection before taking a report.</li>
      <li>The reviewer who approves a public summary can't be the one who wrote it or verified its sources.</li>
      <li>With your receipt you can correct, appeal or delete your report any time.</li>
      <li>A reported photo or video is treated as a claim to check, never proof on its own: reviewers weigh it against independent firsthand reports, and anyone can flag a report as fabricated or AI-generated.</li>
      <li>Anyone — including people or groups described — can dispute a summary; an uninvolved reviewer decides, and corrections are logged publicly.</li></ul>
    <h2>Guarding against false reports</h2>
    <p>Firsthand attestation, a per-device anti-spam check, daily limits per connection, the agencies-or-organized-groups-only rule, independent-source checks before alerts, human review before publication, and a public dispute process. None is perfect — if you think a report is false, dispute it.</p>
    <h2>Retention</h2>
    <table><tbody>
      <tr><td>Raw photos, video, audio</td><td>Deleted after ${R.rawEvidenceDays} days, or ${R.evidenceAfterCloseDays} days after review closes, whichever is first — by destroying the file's key.</td></tr>
      <tr><td>Reports not published</td><td>${R.unpublishedReportDays} days after closing</td></tr>
      <tr><td>Source reports behind a published summary</td><td>${R.sourceTextAfterPublishDays} days after publication; the summary remains</td></tr>
      <tr><td>Live alerts</td><td>Expire after ${META.alerts.ttlMinutes / 60} h; deleted 24 h later</td></tr>
      <tr><td>Corrections and appeals</td><td>${R.appealsDays} days after resolution</td></tr>
      <tr><td>Audit log (no content)</td><td>${R.auditDays} days</td></tr>
      <tr><td>Legal holds</td><td>Two admins, a documented reason, expire within ${R.legalHoldMaxDays} days</td></tr>
      <tr><td>Your connection address</td><td>Never stored. A daily-rotating scrambled form sits in memory for spam limits.</td></tr>
    </tbody></table>
    <h2>Recording rules</h2>
    <p>One rule everywhere. Photos and silent video of agencies or groups in public are fine. Recordings with sound are accepted only if made <strong>openly in a public place</strong> or <strong>everyone recorded knew</strong>. Hidden recordings of conversations are never accepted — stricter than most local law, so the app needn't track every rule. For the law where you live, see this <a href="${esc(META.recordingGuideUrl)}" rel="noreferrer noopener">recording law guide</a>.</p>
    <h2>Limits</h2>
    <ul><li>Not an emergency service — it can't send help.</li>
      <li>Alerts can be wrong, late, or deliberately false. Don't act on one by going there.</li>
      <li>Redaction misses things and sometimes removes too much; reviewers check, but mistakes happen.</li>
      <li>Video and audio are cleaned on the server, so the original travels (encrypted in transit) before cleaning. Only reviewers see them, and they're deleted on schedule.</li>
      <li>Whoever runs a copy controls their server. Look for an operator who publishes their configuration and transparency numbers.</li></ul>
    <h2>Independent, and able to federate</h2>
    <p>Common Front is AGPL-licensed, so anyone can run it. Separate nodes connect through a signed, verifiable registry: each keeps its own reports, and mirrors and checks its peers' signed records, while your app routes each report and alert to the node covering that place — all computed on your device. Today a single node covers the United States; as other communities stand up their own, the map and alerts extend across them with no central server.</p>
    <h2>On this device</h2>
    <p>Watched areas and any receipts you choose to remember live only here. <strong>Exit</strong> (or Esc three times) erases them, turns off notifications, and leaves.</p>
    </div>`;
  const draw = () => {
    const el = document.getElementById('priv');
    if (level === 'tech') { el.className = 'priv tech'; el.lang = 'en'; el.dir = 'ltr'; el.innerHTML = techDetail; }
    else { el.className = 'priv lede'; el.removeAttribute('lang'); el.removeAttribute('dir'); el.innerHTML = t('priv.plain', privVars); }
    app.querySelectorAll('[data-level]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.level === level)));
  };
  app.querySelectorAll('[data-level]').forEach((b) => b.onclick = () => { level = b.dataset.level; try { localStorage.setItem('cf-priv', level); } catch {} draw(); });
  draw();
}


// ------------------------------------------------------------------------------- Know your rights
const TRUST_ICON = {
  v: `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3.3 20.5 6.6V12c0 5-3.4 8.3-8.5 8.9C6.9 20.3 3.5 17 3.5 12V6.6Z" fill="currentColor"/><path d="M8.2 12 11 14.7 15.8 9.3" fill="none" stroke="var(--paper)" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  u: `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="8.5" fill="var(--live)" stroke="currentColor" stroke-width="2"/><path d="M9.4 9.5a2.7 2.7 0 1 1 3.3 3c-.75.4-1.2 1-1.2 1.9" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/><circle cx="11.5" cy="17" r="1.1" fill="currentColor"/></svg>`,
};
function trustBadge(verified) {
  const k = verified ? 'v' : 'u', lbl = t(verified ? 'kyr.trust.verified' : 'kyr.trust.unverified');
  return `<span class="trust ${k}" role="img" title="${esc(lbl)}" aria-label="${esc(lbl)}">${TRUST_ICON[k]}</span>`;
}

// --- Unified trust/status key: one source of truth for every signifier --------
// Each mark reuses the exact component rendered elsewhere, so the key can never
// drift from what people actually see on the page.
function sigMark(kind) {
  return ({
    'trust-v': trustBadge(true),
    'trust-u': trustBadge(false),
    'alert-unconfirmed': `<span class="status unconfirmed">${t('st.unconfirmed')}</span>`,
    'alert-verified': `<span class="status verified">\u2713 ${t('st.verified')}</span>`,
    'alert-retracted': `<span class="status retracted">${t('st.retracted')}</span>`,
    'rec-verified': verifiedIcon(true),
    'rec-reported': verifiedIcon(false),
    'rec-disputed': `<span class="status disputed">${t('st.disputed')}</span>`,
  })[kind] || '';
}
const SIG_FAMILIES = {
  trust: { h: 'key.trust.h', rows: [['trust-v', 'kyr.trust.verified'], ['trust-u', 'kyr.trust.unverified']] },
  alert: { h: 'key.alert.h', rows: [['alert-unconfirmed', 'key.alert.unconfirmed'], ['alert-verified', 'key.alert.verified'], ['alert-retracted', 'key.alert.retracted']] },
  record: { h: 'key.record.h', rows: [['rec-verified', 'key.record.verified'], ['rec-reported', 'key.record.reported'], ['rec-disputed', 'key.record.disputed']] },
};
function sigRows(fam) {
  return SIG_FAMILIES[fam].rows.map(([m, lbl]) => `<div class="sigrow"><span class="sigmark">${sigMark(m)}</span><span class="sigdef">${t(lbl)}</span></div>`).join('');
}
function sigKey(fam) {
  return `<details class="sigkey"><summary>${t('key.h')}</summary><div class="sigbody">${sigRows(fam)}</div></details>`;
}
function sigKeyFull() {
  return `<section class="sigkeyfull"><h2>${t('key.full.h')}</h2>${Object.keys(SIG_FAMILIES).map((fam) => `<div class="sigfam"><h3>${t(SIG_FAMILIES[fam].h)}</h3><div class="sigbody">${sigRows(fam)}</div></div>`).join('')}</section>`;
}
function kyrResList(list) {
  return (list || []).map((r) => {
    const link = r.tel ? `<a href="tel:+${esc(r.tel)}">${esc(r.display || r.tel)}</a>`
      : r.url ? `<a href="${esc(r.url)}" rel="noreferrer noopener">${esc(r.url.replace('https://', '').replace('http://', ''))}</a>` : '';
    return `<p>${trustBadge(r.verified)}<strong>${esc(r.name)}</strong> <span class="muted small">${esc(t('kyr.type.' + r.type))}</span>${link ? `<br>${link}` : ''}${r.note ? ` <span class="muted small">${esc(r.note)}</span>` : ''}</p>`;
  }).join('');
}

function viewKyr() {
  app.innerHTML = `<h1>${t('kyr.h1')}</h1>
    <p class="lede">${t('kyr.lede')}</p>
    <div class="notice safety">${t('kyr.legal')}</div>
    ${installNudge('install.nudge.help')}
    <h2>${t('kyr.s1.h')}</h2>
    <ol class="how">
      <li><strong>${t('kyr.s1.a.h')}</strong> ${t('kyr.s1.a.p')}</li>
      <li><strong>${t('kyr.s1.b.h')}</strong> ${t('kyr.s1.b.p')}</li>
      <li><strong>${t('kyr.s1.c.h')}</strong> ${t('kyr.s1.c.p')}</li>
      <li><strong>${t('kyr.s1.d.h')}</strong> ${t('kyr.s1.d.p')}</li>
      <li><strong>${t('kyr.s1.e.h')}</strong> ${t('kyr.s1.e.p')}</li>
    </ol>
    <h2>${t('kyr.s2.h')}</h2>
    <ul>
      <li>${t('kyr.s2.a')}</li>
      <li>${t('kyr.s2.b')}</li>
      <li>${t('kyr.s2.c')}</li>
    </ul>
    <h2>${t('kyr.s3.h')}</h2>
    <ul>
      <li>${t('kyr.s3.a')}</li>
      <li>${t('kyr.s3.b')}</li>
      <li>${t('kyr.s3.c')}</li>
    </ul>
    <div class="card">
      <h2>${t('kyr.help.h')}</h2>
      <p>${t('kyr.help.moved')}</p>
    </div>
    <p class="muted small">${t('kyr.area')}</p>
    ${translationNote()}`;
}

// ------------------------------------------------------------------------------- About

async function viewRun() {
  app.innerHTML = `<div class="page-mark">${brandMark()}</div><h1>${t('run.h1')}</h1>
    <p class="lede">${t('run.lede')}</p>
    <div class="roles3">
      <div class="card"><strong>${t('run.host.h')}</strong><p>${t('run.host.p')}</p><p><a href="#/join/host">${t('join.host')}</a></p></div>
      <div class="card"><strong>${t('run.how.h')}</strong><p>${t('run.how.p')}</p><p><a href="#/how">${t('how.link')}</a></p></div>
      <div class="card"><strong>${t('run.docs.h')}</strong><p>${t('run.docs.p')}</p><p><a href="${esc(META.sourceUrl)}" target="_blank" rel="noopener noreferrer">${t('foot.code')}</a></p></div>
      <div class="card"><strong>${t('run.contact.h')}</strong><p>${t('run.contact.p', { _email: `<a href="mailto:${esc(META.contacts.admin)}">${esc(META.contacts.admin)}</a>` })}</p></div>
    </div>
    <p class="linkrow">${midrow([`<a href="#/about">${t('foot.about')}</a>`, `<a href="#/how">${t('how.link')}</a>`])}</p>${translationNote()}`;
}

async function viewAbout() {
  const tr = await api('/api/transparency').catch(() => null);
  app.innerHTML = `<div class="page-mark">${brandMark()}</div><h1>${t('about.h1')}</h1>
    <dl class="defn"><dt><span class="defn-word" lang="en" dir="ltr">common front <span class="defn-pron">/ˈkä-mən ˌfrənt/</span></span> <span class="defn-pos">${t('about.defn.pos')}</span></dt>
    <dd>${t('about.defn.def')}</dd></dl>
    <p class="chant">${t('about.chant')}</p>
    <p class="lede">${t('about.name')}</p>
    <p>${t('about.invite')}</p>
    <p>${t('about.story')}</p>

    <h2>${t('about.values.h')}</h2>
    <div class="card"><h3>${t('about.values.solidarity.h')}</h3><p>${t('about.values.solidarity.p')}</p></div>
    <div class="card"><h3>${t('about.values.safety.h')}</h3><p>${t('about.values.safety.p')}</p></div>
    <div class="card"><h3>${t('about.values.trust.h')}</h3><p>${t('about.values.trust.p')}</p></div>
    ${tr && tr.coverage ? `<p class="muted small">${t('about.coverage', { pct: tr.coverage.pct, days: tr.coverage.days })}</p>` : ''}
    ${tr && tr.recordActivity && (tr.recordActivity.published + tr.recordActivity.corrected + tr.recordActivity.retracted) ? `<p class="muted small">${t('about.recordactivity', { days: tr.recordActivity.days, pub: tr.recordActivity.published, cor: tr.recordActivity.corrected, ret: tr.recordActivity.retracted })}</p>` : ''}

    <h2>${t('about.vision.h')}</h2>
    <p>${t('about.vision.p')}</p>
    <p>${t('about.vision.coverage')} <a class="callforward" href="#/details">${t('how.details')}&nbsp;→</a></p>

    <h2>${t('about.contact.h')}</h2>
    <p>${t('about.contact', { _admin: `<a href="mailto:${esc(META.contacts.admin)}">${esc(META.contacts.admin)}</a>`, _volunteer: `<a href="mailto:${esc(META.contacts.volunteer)}">${esc(META.contacts.volunteer)}</a>`, _donate: `<a href="mailto:${esc(META.contacts.donate)}">${esc(META.contacts.donate)}</a>`, _legal: `<a href="mailto:${esc(META.contacts.legal)}">${esc(META.contacts.legal)}</a>`, _press: `<a href="mailto:${esc(META.contacts.press)}">${esc(META.contacts.press)}</a>` })}</p>
    <p class="muted small">${t('about.contact.note')}</p>

    <h2>${t('about.source.h')}</h2>
    <p>${t('about.source', { _link: `<a href="${esc(META.sourceUrl)}">`, _end: '</a>' })}</p>
    <p><a class="callforward" href="#/run">${t('run.link')}&nbsp;&rarr;</a></p>
    <p class="linkrow">${midrow([`<a href="#/how">${t('how.link')}</a>`, `<a href="#/terms">${t('foot.terms')}</a>`])}</p>
    ${lang() === 'en' ? '' : translationNote()}

    ${tr ? `<details><summary>${t('about.numbers')}</summary><table><tbody>${Object.entries(tr.counters).map(([k, v]) => `<tr><td class="mono">${esc(k)}</td><td>${v}</td></tr>`).join('')}
      <tr><td class="mono">open.reports</td><td>${tr.open.reports}</td></tr><tr><td class="mono">open.appeals</td><td>${tr.open.appeals}</td></tr>
      <tr><td class="mono">activeLegalHolds</td><td>${tr.open.activeLegalHolds}</td></tr><tr><td class="mono">storedEvidenceFiles</td><td>${tr.storedEvidenceFiles}</td></tr></tbody></table></details>` : ''}`;
}

// ------------------------------------------------------------------------------- Join
async function share() {
  const data = { title: 'Common Front', text: tt('share.text'), url: `${location.origin}/` };
  if (navigator.share) { try { await navigator.share(data); } catch { /* closed */ } return; }
  try { await navigator.clipboard.writeText(`${data.text} ${data.url}`); toast(tt('share.copied')); } catch { toast(data.url); }
}

function viewJoin(arg) {
  if (arg === 'volunteer') return viewVolunteer();
  if (arg === 'donate') return viewSupport();
  if (arg === 'host') return viewHost();
  app.innerHTML = `<h1>${t('join.h1')}</h1>
    <p class="lede">${t('join.lede')}</p>
    <div class="ladder">
      <a href="#/alerts"><strong>${t('join.alerts')}</strong><span class="muted">${t('join.alerts.p')}</span></a>
      <a href="#/install"><strong>${t('join.install')}</strong><span class="muted">${t('join.install.p')}</span></a>
      <button type="button" id="share"><strong>${t('join.share')}</strong><span class="muted">${t('join.share.p')}</span></button>
      <a href="#/join/volunteer"><strong>${t('join.review')}</strong><span class="muted">${t('join.review.p')}</span></a>
      <a href="#/join/donate"><strong>${t('join.give')}</strong><span class="muted">${t('join.give.p')}</span></a>
      <a href="#/join/host" class="tech"><span class="tag">${t('join.host.tag')}</span><strong>${t('join.host')}</strong><span class="muted">${t('join.host.p')}</span></a>
    </div>
    ${translationNote()}`;
  document.getElementById('share').onclick = share;
}

// ------------------------------------------------------------------------------- Host your own
function viewHost() {
  const repo = META.sourceUrl;
  const b = META.serviceArea.bounds;
  app.innerHTML = `<p><a href="#/join">${t('join.back')}</a></p>
    <span class="tag">${t('join.host.tag')}</span>
    <h1>${t('host.h1')}</h1>
    <p class="lede">${t('host.lede')}</p>
    <div class="notice">${t('host.who')}</div>
    <h2>${t('host.need.h')}</h2>
    <ul>${[1, 2, 3, 4, 5].map((i) => `<li>${t(`host.need.${i}`)}</li>`).join('')}</ul>
    <h2>${t('host.steps.h')}</h2>
    <ol class="steps-list">${[1, 2, 3, 4, 5, 6].map((i) => `<li>${t(`host.step.${i}`)}</li>`).join('')}</ol>
    <p>${t('host.example')}</p>
    <pre class="code" dir="ltr">SERVICE_AREA=${esc(b.join(','))}
SERVICE_AREA_NAME=${esc(META.serviceArea.name)}
SERVICE_JURISDICTIONS=${esc(META.serviceArea.jurisdictions.join(','))}
CONTACT_ADMIN=admin@your-domain.org</pre>
    <h2>${t('host.rules.h')}</h2>
    <ul>${[1, 2, 3].map((i) => `<li>${t(`host.rules.${i}`)}</li>`).join('')}</ul>
    <div class="cta">
      <a class="btn go" href="${esc(repo)}/blob/main/docs/HOST_YOUR_OWN.md" target="_blank" rel="noopener noreferrer">${t('host.guide')}</a>
      <a class="btn secondary" href="${esc(repo)}" target="_blank" rel="noopener noreferrer">${t('host.code')}</a>
    </div>
    ${translationNote()}`;
}

// ------------------------------------------------------------------------------- Install (PWA)
// A browser that supports installing fires this before offering it; we catch it to drive a one-tap button.
let deferredInstall = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; });
window.addEventListener('appinstalled', () => { deferredInstall = null; if (location.hash.replace(/^#\/?/, '') === 'install') viewInstall(); });
const isInstalled = () => matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
function installNudge(key) { return isInstalled() ? '' : `<p class="install-nudge"><a href="#/install">${t(key || 'install.nudge')}</a></p>`; }
function devicePlatform() {
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  return 'desktop';
}
// An honest banner for browsers that can't install the app or receive alerts here, so people
// aren't left following steps that silently won't work. On iPhone only Safari can add to the
// Home Screen; DuckDuckGo and desktop Firefox don't install PWAs — point them to one that does.
function browserHint() {
  if (isInstalled()) return '';
  const ua = navigator.userAgent || '';
  const plat = devicePlatform();
  const isDDG = /DuckDuckGo/i.test(ua);
  const iosNonSafari = plat === 'ios' && /CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo|Brave/i.test(ua);
  const fxDesktop = plat === 'desktop' && /Firefox/i.test(ua) && !/Seamonkey/i.test(ua);
  let key = '';
  if (plat === 'ios' && iosNonSafari) key = 'install.hint.iossafari';
  else if (isDDG || fxDesktop) key = 'install.hint.chromium';
  return key ? `<div class="notice">${t(key)}</div>` : '';
}
function viewInstall() {
  const steps = (p) => `<ol class="steps-list">${[1, 2, 3].map((i) => `<li>${t(`install.${p}.${i}`)}</li>`).join('')}</ol>`;
  const plat = devicePlatform();
  const oneTap = deferredInstall
    ? `<div class="cta"><button class="btn go" id="do-install">${t('install.btn')}</button></div><p class="muted small">${t('install.btn.sub')}</p>`
    : '';
  const ios = `<div class="card"><h2 style="margin-top:0">${t('install.ios.h')}</h2><p class="muted small">${t('install.ios.note')}</p>${steps('ios')}</div>`;
  const android = `<div class="card"><h2 style="margin-top:0">${t('install.android.h')}</h2>${oneTap}${steps('android')}</div>`;
  const desktop = `<div class="card"><h2 style="margin-top:0">${t('install.desktop.h')}</h2><p>${t('install.desktop.p')}</p></div>`;
  // Put the viewer's own platform first.
  const order = plat === 'ios' ? [ios, android, desktop] : plat === 'android' ? [android, ios, desktop] : [desktop, ios, android];
  app.innerHTML = `<p><a href="#/join">${t('join.back')}</a></p>
    <h1>${t('install.h1')}</h1>
    <p class="lede">${t('install.lede')}</p>
    ${browserHint()}
    ${isInstalled() ? `<div class="notice"><strong>${t('install.done.h')}</strong> ${t('install.done.p')}</div>` : order.join('')}
    <h2>${t('install.benefits.h')}</h2>
    <ul class="benefits">${[1, 2, 3, 4, 5].map((i) => `<li>${t(`install.benefits.${i}`)}</li>`).join('')}</ul>
    <div class="notice">${t('install.safe.p')}</div>
    ${translationNote()}`;
  document.getElementById('do-install')?.addEventListener('click', async () => {
    if (!deferredInstall) return;
    deferredInstall.prompt();
    try { await deferredInstall.userChoice; } catch {}
    deferredInstall = null; viewInstall();
  });
}

// ------------------------------------------------------------------------------- Support
function viewSupport() {
  const d = META.donate;
  const coins = [['xmr', 'Monero (XMR)', d.xmr], ['btc', 'Bitcoin (BTC)', d.btc]].filter((c) => c[2]);
  app.innerHTML = `<p><a href="#/join">${t('join.back')}</a></p><h1>${t('support.h1')}</h1>
    <p class="lede">${t('support.lede')}</p>
    <div class="notice">${t('support.notax')}</div>
    ${!d.openCollective && !coins.length ? `<p class="card muted">${t('support.none')}</p>` : ''}
    ${d.openCollective ? `<div class="card"><h2 style="margin-top:0">Open Collective</h2><p>${t('support.oc.p')}</p>
      <a class="btn go" href="${esc(d.openCollective)}" target="_blank" rel="noopener noreferrer">${t('support.oc.btn')}</a></div>` : ''}
    ${coins.length ? `<div class="card"><h2 style="margin-top:0">${t('support.crypto.h')}</h2><p>${t('support.crypto.p')}</p>
      ${coins.map(([id, name, addr]) => `<p><strong>${esc(name)}</strong><br><code class="mono small" style="word-break:break-all">${esc(addr)}</code><br>
        <button class="btn secondary" data-copy="${esc(addr)}">${t('support.copy')}</button></p>`).join('')}</div>` : ''}
    <p class="muted small">${t('support.privacy')}</p>
    <p class="muted small">${t('support.contact', { _email: `<a href="mailto:${esc(META.contacts.donate)}">${esc(META.contacts.donate)}</a>` })}</p>
    <h2>${t('support.other.h')}</h2>
    <p>${t('support.other.p')}</p>
    ${translationNote()}`;
  app.querySelectorAll('[data-copy]').forEach((b) => b.onclick = () => navigator.clipboard.writeText(b.dataset.copy).then(() => toast(tt('support.copied'))));
}

// ------------------------------------------------------------------------------- Volunteer
function viewVolunteer() {
  const V = META.volunteer;
  const guide = `${esc(META.sourceUrl)}/blob/main/docs/REVIEWER_GUIDE.md`;
  const box = (name, id, label) => `<label><input type="checkbox" name="${name}" value="${esc(id)}"> ${label}</label>`;
  app.innerHTML = `<p><a href="#/join">${t('join.back')}</a></p><h1>${t('vol.h1')}</h1>
    <p class="lede">${t('vol.lede')}</p>
    <div class="roles3">
      <div class="card"><strong>${t('vol.role.review.h')}</strong><p>${t('vol.role.review.p')}</p></div>
      <div class="card"><strong>${t('vol.role.translate.h')}</strong><p>${t('vol.role.translate.p')}</p></div>
    </div>
    <h2>${t('vol.what.h')}</h2>
    <ul><li>${t('vol.what.1')}</li><li>${t('vol.what.2', { _guide: `<a href="${guide}" target="_blank" rel="noopener noreferrer">`, _end: '</a>' })}</li><li>${t('vol.what.3')}</li><li>${t('vol.what.4')}</li></ul>
    <div class="notice">${t('vol.vet')}</div>
    <h2>${t('vol.apply.h')}</h2>
    <p>${t('vol.apply.lede')}</p>
    <form id="vf" novalidate>
      <fieldset><legend>${t('vol.roles.legend')}</legend><div class="choices">${box('role', 'review', t('vol.roles.review'))}${box('role', 'translate', t('vol.roles.translate'))}</div></fieldset>
      <label for="vn">${t('vol.name')} <span class="hint">${t('vol.name.hint')}</span></label><input type="text" id="vn" maxlength="80" autocomplete="off">
      <label for="vc">${t('vol.contact')} <span class="hint">${t('vol.contact.hint')}</span></label><input type="text" id="vc" maxlength="200" autocomplete="off">
      <label for="var">${t('vol.areas')} <span class="hint">${t('vol.areas.hint')}</span></label><input type="text" id="var" maxlength="200" autocomplete="off">
      <fieldset><legend>${t('vol.langs')}</legend><div class="choices">${V.languages.map((c) => box('lang', c, `<span lang="${esc(c)}">${esc(LANGS.find((l) => l.code === c)?.name || c)}</span>`)).join('')}</div></fieldset>
      <label for="va">${t('vol.avail')} <span class="hint">${t('vol.avail.hint')}</span></label><input type="text" id="va" maxlength="300" autocomplete="off">
      <label for="vw">${t('vol.why')} <span class="hint">${t('vol.why.hint')}</span></label><textarea id="vw" rows="5" maxlength="1500"></textarea>
      <label for="vv">${t('vol.vouch')} <span class="hint">${t('vol.vouch.hint')}</span></label><input type="text" id="vv" maxlength="120" autocomplete="off">
      <label class="check"><input type="checkbox" id="vadult"> ${t('vol.ack.adult')}</label>
      <label class="check"><input type="checkbox" id="vagree"> ${t('vol.ack.guide')}</label>
      <p class="muted small">${t('vol.privacy', { days: V.retainDays })}</p>
      <p class="error" id="ve" role="alert"></p>
      <button class="btn go big" id="vs">${t('vol.submit')}</button>
    </form>
    ${translationNote()}`;
  const f = document.getElementById('vf');
  f.onsubmit = async (e) => {
    e.preventDefault();
    const v = (id) => document.getElementById(id).value.trim();
    const checked = (name) => [...f.querySelectorAll(`input[name="${name}"]:checked`)].map((i) => i.value);
    const err = document.getElementById('ve');
    const body = { name: v('vn'), contact: v('vc'), areas: v('var'), languages: checked('lang'), roles: checked('role'), availability: v('va'), why: v('vw'), vouch: v('vv'),
      adult: document.getElementById('vadult').checked, agree: document.getElementById('vagree').checked };
    if (!body.name || !body.contact || !body.adult || !body.agree) { err.textContent = tt('vol.err.required'); return; }
    const btn = document.getElementById('vs'); btn.disabled = true; btn.textContent = tt('vol.sending'); err.textContent = '';
    try {
      const pow = await solvePow();
      await api('/api/volunteer', { method: 'POST', body: { ...body, pow } });
      app.innerHTML = `<h1>${t('vol.done.h')}</h1><p class="lede">${t('vol.done.p', { _email: `<a href="mailto:${esc(META.contacts.volunteer)}">${esc(META.contacts.volunteer)}</a>` })}</p><p><a href="#/">${t('vol.home')}</a></p>`;
      app.focus();
    } catch (ex) { err.textContent = ex.message; btn.disabled = false; btn.textContent = tt('vol.submit'); }
  };
}

// ------------------------------------------------------------------------- Suggest a resource
// Community contributions. Default-deny for new orgs: this enters the reviewer queue and nothing is
// published until two reviewers confirm it against sources — except a unique trusted-orgs match,
// which auto-stages with the unverified badge (see docs/CONTRIBUTING_RESOURCES.md).
function viewSuggest(arg) {
  if (arg && arg.startsWith('report-')) return viewResourceReport(arg.slice('report-'.length));
  const val = (id) => document.getElementById(id)?.value || '';
  const CATS = ['report', 'legal', 'kyr', 'detention'];
  const THREATS = ['immigration', 'police', 'hate'];
  const states = Object.keys(JURIS || {}).map((k) => [k, JURIS[k]]).sort((a, b) => a[1].localeCompare(b[1]));
  app.innerHTML = `<p><a href="#/help">${t('sug.back')}</a></p>
    <h1>${t('sug.h1')}</h1>
    <p class="lede">${t('sug.lede')}</p>
    <div class="notice">${t('sug.how')}</div>
    <form id="sgf" novalidate>
      <label for="sgcat">${t('sug.cat')}</label>
      <select id="sgcat"><option value="">${t('r.choose')}</option>${CATS.map((c) => `<option value="${c}">${t('sug.cat.' + c)}</option>`).join('')}</select>
      <label for="sgscope">${t('sug.scope')}</label>
      <select id="sgscope"><option value="">${t('r.choose')}</option><option value="national">${t('sug.scope.national')}</option>${states.map(([k, v]) => `<option value="${esc(k)}">${esc(v)}</option>`).join('')}</select>
      <div id="sgthreatwrap" hidden><label for="sgthreat">${t('sug.threat')}</label>
        <select id="sgthreat">${THREATS.map((c) => `<option value="${c}">${t('help.threat.' + c)}</option>`).join('')}</select></div>
      <label for="sgname">${t('sug.name')} <span class="hint">${t('sug.name.hint')}</span></label><input type="text" id="sgname" maxlength="120" autocomplete="off">
      <fieldset><legend>${t('sug.web')}</legend>
        <label for="sgurl">${t('sug.url')} <span class="hint">${t('sug.url.hint')}</span></label><input type="url" id="sgurl" maxlength="300" autocomplete="off">
        <label for="sgsocial">${t('sug.social')} <span class="hint">${t('sug.social.hint')}</span></label><input type="url" id="sgsocial" maxlength="300" autocomplete="off"></fieldset>
      <fieldset><legend>${t('sug.contactm')}</legend>
        <label for="sgphone">${t('sug.phone')} <span class="hint">${t('sug.phone.hint')}</span></label><input type="tel" id="sgphone" maxlength="40" autocomplete="off">
        <label for="sgemail">${t('sug.email')} <span class="hint">${t('sug.email.hint')}</span></label><input type="email" id="sgemail" maxlength="254" autocomplete="off"></fieldset>
      <label for="sgnote">${t('sug.note')} <span class="hint">${t('sug.note.hint')}</span></label><textarea id="sgnote" rows="2" maxlength="600"></textarea>
      <fieldset><legend>${t('sug.sources')}</legend><p class="hint">${t('sug.sources.hint')}</p>
        <input type="text" id="sgs0" maxlength="300" placeholder="${t('sug.src')}" autocomplete="off">
        <input type="text" id="sgs1" maxlength="300" placeholder="${t('sug.src')}" autocomplete="off">
        <input type="text" id="sgs2" maxlength="300" placeholder="${t('sug.src')}" autocomplete="off"></fieldset>
      <label for="sgcontact">${t('sug.contact')} <span class="hint">${t('sug.contact.hint')}</span></label><input type="text" id="sgcontact" maxlength="200" autocomplete="off">
      <p class="muted small">${t('sug.privacy')}</p>
      <p class="error" id="sge" role="alert"></p>
      <button class="btn go big" id="sgsub">${t('sug.submit')}</button>
    </form>
    ${translationNote()}`;
  const scope = document.getElementById('sgscope');
  scope.onchange = () => { document.getElementById('sgthreatwrap').hidden = scope.value !== 'national'; };
  document.getElementById('sgf').onsubmit = async (e) => {
    e.preventDefault();
    const err = document.getElementById('sge');
    const sources = ['sgs0', 'sgs1', 'sgs2'].map((id) => val(id).trim()).filter(Boolean);
    const body = {
      category: val('sgcat'), scope: scope.value, threat: scope.value === 'national' ? val('sgthreat') : undefined,
      name: val('sgname').trim(), phone: val('sgphone').trim(), email: val('sgemail').trim(),
      url: val('sgurl').trim(), social: val('sgsocial').trim(),
      note: val('sgnote').trim(), sources, contact: val('sgcontact').trim() || undefined,
    };
    if (!body.category || !body.scope || !body.name || (!body.url && !body.social) || (!body.phone && !body.email) || sources.length < 2) { err.textContent = tt('sug.err.required'); return; }
    const btn = document.getElementById('sgsub'); btn.disabled = true; btn.textContent = tt('sug.sending'); err.textContent = '';
    try {
      const pow = await solvePow();
      await api('/api/resources/suggest', { method: 'POST', body: { ...body, pow } });
      app.innerHTML = `<h1>${t('sug.done.h')}</h1><p class="lede">${t('sug.done.p')}</p><p><a href="#/help">${t('sug.home')}</a></p>`;
      app.focus();
    } catch (ex) { err.textContent = ex.message; btn.disabled = false; btn.textContent = tt('sug.submit'); }
  };
}

// Report a problem with a published community resource (community policing).
function viewResourceReport(id) {
  const val = (id2) => document.getElementById(id2)?.value || '';
  const REASONS = ['wrong-number', 'not-reachable', 'hostile', 'outdated', 'other'];
  app.innerHTML = `<p><a href="#/help">${t('sug.back')}</a></p>
    <h1>${t('sug.rep.h1')}</h1>
    <p class="lede">${t('sug.rep.lede')}</p>
    <form id="rpf" novalidate>
      <label for="rpr">${t('sug.rep.reason')}</label>
      <select id="rpr">${REASONS.map((r) => `<option value="${r}">${t('sug.rep.reason.' + r)}</option>`).join('')}</select>
      <label for="rpt">${t('sug.rep.text')} <span class="hint">${t('sug.rep.text.hint')}</span></label><textarea id="rpt" rows="4" maxlength="1000"></textarea>
      <p class="error" id="rpe" role="alert"></p>
      <button class="btn go big" id="rpsub">${t('sug.rep.submit')}</button>
    </form>${translationNote()}`;
  document.getElementById('rpf').onsubmit = async (e) => {
    e.preventDefault();
    const err = document.getElementById('rpe');
    const text = val('rpt').trim();
    if (text.length < 10) { err.textContent = tt('sug.rep.err'); return; }
    const btn = document.getElementById('rpsub'); btn.disabled = true; btn.textContent = tt('sug.sending'); err.textContent = '';
    try {
      const pow = await solvePow();
      await api(`/api/resources/${encodeURIComponent(id)}/dispute`, { method: 'POST', body: { text, reason: val('rpr'), pow } });
      app.innerHTML = `<h1>${t('sug.rep.done.h')}</h1><p class="lede">${t('sug.rep.done.p')}</p><p><a href="#/help">${t('sug.home')}</a></p>`;
      app.focus();
    } catch (ex) { err.textContent = ex.message; btn.disabled = false; btn.textContent = tt('sug.rep.submit'); }
  };
}

// ------------------------------------------------------------------------------- Terms
function viewPress() {
  const c = META.contacts;
  const area = esc(META.serviceArea.name);
  const ttlH = META.alerts.ttlMinutes / 60;
  app.innerHTML = `<div class="page-mark">${brandMark()}</div><h1>Press kit.</h1>
    <div lang="en" dir="ltr">
    <p class="lede">Common Front is a community-run early-warning network against ICE, police abuse, and organized hate. Neighbors report what they see; verified, area-level alerts go back out so people can stay safe. No company, no single leader — a common front.</p>

    <h2>The short version</h2>
    <div class="card"><p>Common Front is a free, community-run tool that turns firsthand sightings of ICE, police abuse, and organized hate into fast, verified, area-level alerts, so neighbors can stay safe. It keeps no accounts and no names, never tracks individuals, and is built and run by volunteers rather than a company. It currently covers ${area}, and any community can run its own.</p></div>

    <h2>What it is</h2>
    <ul>
      <li><strong>An early-warning network, not a confrontation tool.</strong> Alerts tell people which areas to avoid, never to go toward anyone.</li>
      <li><strong>Community-run.</strong> No company, no single owner. Volunteers review every report, and any community can stand up its own copy.</li>
      <li><strong>Private by design.</strong> No accounts, no names, and no precise location stored. It documents agencies and organized groups, never private individuals.</li>
      <li><strong>Outside the app stores.</strong> It installs straight from the web, so there is no Apple or Google chokepoint to pressure.</li>
      <li><strong>Open source.</strong> Every line that handles your information is public under the AGPL-3.0 license, for anyone to read and check.</li>
    </ul>

    <h2>The facts</h2>
    <ul>
      <li><strong>Launched:</strong> 2026, as an independent community project.</li>
      <li><strong>Coverage:</strong> ${area}, expanding as communities run their own.</li>
      <li><strong>Alerts:</strong> broad-area only, carry no identities or exact locations, and expire within ${ttlH} hours.</li>
      <li><strong>Public record:</strong> verified by two reviewers, published at least ${META.policy.publishDelayHours} hours after an incident.</li>
      <li><strong>Data:</strong> no accounts, no names; raw evidence deleted within ${META.policy.retention.rawEvidenceDays} days.</li>
      <li><strong>Cost:</strong> free, run on volunteers and small donations.</li>
    </ul>

    <h2>Describing it accurately</h2>
    <p>These distinctions keep coverage fair and keep people safe:</p>
    <ul>
      <li><strong>"Early-warning system," not "ICE tracker."</strong> It helps people stay away; it does not follow or target agents or anyone else.</li>
      <li><strong>"Minimal data," not "zero data" or "anonymous."</strong> It collects as little as possible and keeps nothing that identifies a person, but no system collects nothing.</li>
      <li><strong>Not an emergency service.</strong> It cannot send help.</li>
      <li><strong>Agencies and organized groups only,</strong> never private individuals.</li>
    </ul>

    <h2>The movement</h2>
    <p>"A common front" is what people build when the threat is bigger than any one group can face alone. The name goes back nearly a century of labor and anti-fascist organizing: the old street cry was <em>"Alerta, alerta, antifascista"</em> — alert, alert, antifascist. This is that, built for a phone and a block.</p>

    <h2>Spokesperson and contact</h2>
    <p><strong>Press contact:</strong> <a href="mailto:${esc(c.press)}">${esc(c.press)}</a>. Maxwell Neely, lead organizer, is available for interviews.</p>
     <figure class="headshot"><img src="/press/maxwell-neely.jpg" width="1000" height="1328" alt="Maxwell Neely, lead organizer, Common Front" loading="lazy"><figcaption>Maxwell Neely, lead organizer. <a href="/press/maxwell-neely.jpg" download>Download headshot (JPG)</a></figcaption></figure>
    <p class="muted small">Please don't publish anyone's home area, movements, or other operational details. The project protects reporters by not holding that information, and asks the same of coverage.</p>

    <h2>Logo and brand</h2>
    <p>Download the mark: ${midrow([`<a href="/press/logo.svg" download>SVG</a>`, `<a href="/icons/icon-512.png" download>PNG</a>`])}.</p>
    <p class="swatches"><span class="swatch" style="background:#1b2a6b"></span><code>#1b2a6b</code> indigo &nbsp; <span class="swatch" style="background:#e0115f"></span><code>#e0115f</code> ruby &nbsp; <span class="swatch" style="background:#ffd84d"></span><code>#ffd84d</code> gold</p>
    <p>Type: Anton (display), Inter (text).</p>

    <h2>More</h2>
    <p>${midrow([`<a href="#/how">How it works</a>`, `<a href="#/about">About</a>`, `<a href="${esc(META.sourceUrl)}" target="_blank" rel="noopener noreferrer">Source code</a>`])}</p>
    </div>`;
}

function viewTransparency() {
  renderTransparency();
}
// Public, live transparency dashboard, now an in-app view so it shares the app's
// header, footer and language/theme/Exit controls. Reads only the open,
// unauthenticated endpoints — counts of activity, never records of people.
async function renderTransparency() {
  app.innerHTML = `<div class="xp" lang="en" dir="ltr">
    <div class="page-mark">${brandMark()}</div>
    <h1>Transparency</h1>
    <p class="asof" id="xp-asof">Loading live figures…</p>
    <p class="lede">Every number here is pulled live from Common Front's public endpoints — the same data any visitor or mirror can read. No accounts, no tracking: these are counts of activity, not records of people.</p>
    <div id="xp-error" hidden class="error" role="alert"></div>
    <div id="xp-body"><p class="muted">Loading…</p></div>
  </div>${lang() === 'en' ? '' : translationNote()}`;

  const fmt = (n) => (n == null ? '—' : Number(n).toLocaleString(lang()));
  const humanize = (k) => { const s = String(k).replace(/[._]+/g, ' ').trim(); return s.charAt(0).toUpperCase() + s.slice(1); };
  const stat = (valText, label, note, o = {}) => `<div class="card stat"><div class="n${o.sub ? ' sub' : ''}">${o.raw ? valText : esc(valText == null ? '—' : String(valText))}</div><div class="k">${esc(label)}</div>${note ? `<div class="note">${esc(note)}</div>` : ''}</div>`;

  try {
    const [tr, p, stats] = await Promise.all([api('/api/transparency'), api('/api/pulse'), api('/api/stats')]);

    const staffed = `<span class="${p.staffed ? 'staffed-yes' : 'staffed-no'}">${p.staffed ? 'On duty' : 'Off duty'}</span>`;
    const now = [
      stat(staffed, 'Reviewers right now', 'Someone is on hand to screen and retract live alerts', { raw: true, sub: true }),
      stat(fmt(p.watching), 'Watching an area', p.watching == null ? 'Below the reporting threshold' : 'Devices subscribed to live alerts'),
      stat(fmt(p.verified), 'Verified summaries', 'Published incidents that passed review', { sub: true }),
      stat(fmt(tr.open.reports), 'Awaiting review', 'Reports in the queue or under appeal'),
      stat(fmt(tr.open.appeals), 'Open disputes', 'Appeals and disputes still open'),
      stat(fmt(tr.open.activeLegalHolds), 'Active legal holds', 'Reports preserved under a confirmed hold'),
      stat(fmt(tr.storedEvidenceFiles), 'Raw evidence files', 'Encrypted originals awaiting or in review', { sub: true }),
      stat(fmt(tr.communityResources), 'Community resources', 'Published, reviewer-verified listings', { sub: true }),
      stat(fmt(tr.open.resourceSuggestions), 'Resource suggestions', 'Community submissions in the queue', { sub: true }),
      stat(fmt(tr.cameras), 'Surveillance cameras', tr.cameraConfidence ? `${fmt(tr.cameraConfidence.reviewerVerified)} reviewer-verified · ${fmt(tr.cameraConfidence.corroborated)} corroborated · ${fmt(tr.cameraConfidence.single)} single-source` : 'Fixed cameras mapped (OSM + verified community)', { sub: true }),
    ].join('');

    const rec = tr.record || {};
    const cov = (tr.coverage && tr.coverage.pct != null)
      ? stat(tr.coverage.pct + '%', 'Area coverage', `Share of the service area with a report in the last ${tr.coverage.days} days`)
      : stat('Building…', 'Area coverage', 'Not yet a full lagged window of data', { sub: true });
    const headShort = rec.head ? `<span class="hashline">${esc(String(rec.head).slice(0, 16))}…</span>` : '—';
    const ra = tr.recordActivity || { published: 0, corrected: 0, retracted: 0, days: 30 };
    const record = [
      cov,
      stat(fmt(rec.seq), 'Public record entries', 'Signed, hash-chained events'),
      stat(headShort, 'Record head', 'Tamper-evident chain tip · verify it yourself', { raw: true, sub: true }),
      stat(fmt(ra.published), `Published · last ${ra.days} days`, `${fmt(ra.corrected)} corrected · ${fmt(ra.retracted)} retracted`, { sub: true }),
    ].join('');

    const counterEntries = Object.entries(tr.counters || {}).sort((a, b) => a[0].localeCompare(b[0]));
    const counters = counterEntries.length
      ? counterEntries.map(([k, v]) => `<tr><td>${esc(humanize(k))}</td><td class="v">${esc(fmt(v))}</td></tr>`).join('')
      : `<tr><td class="muted">No activity recorded yet.</td></tr>`;

    const rows = Array.isArray(stats) ? stats : [];
    let incidents;
    if (!rows.length) {
      incidents = `<p class="muted">No published incidents yet.</p>`;
    } else {
      const body = rows.slice(0, 15).map((r) => `<tr><td>${esc(r.subject)}<span class="muted small">  · ${esc(r.month)}</span></td><td class="v">${esc(fmt(r.incidents))}</td></tr>`).join('');
      incidents = `<table class="kv"><tbody>${body}</tbody></table>${rows.length > 15 ? `<p class="muted small">+ ${rows.length - 15} more subject-months</p>` : ''}`;
    }

    document.getElementById('xp-body').innerHTML = `
      <h2 class="sec-h">Right now</h2>
      <div class="grid">${now}</div>
      <h2 class="sec-h">Coverage &amp; record</h2>
      <div class="grid">${record}</div>
      <h2 class="sec-h">Activity · all time</h2>
      <div class="card"><table class="kv"><tbody>${counters}</tbody></table></div>
      <h2 class="sec-h">Published incidents · recent</h2>
      <div class="card quiet">${incidents}</div>
      <p class="foot-note">Live data from <code>/api/transparency</code>, <code>/api/pulse</code> and <code>/api/stats</code>. Anyone can re-check the public record in their browser on the <a href="#/verify">verify page</a>, or from source with <code>node scripts/verify-record.mjs</code>. Common Front is <a href="${esc(META.sourceUrl)}" target="_blank" rel="noreferrer noopener">open source</a> (AGPL-3.0-or-later).</p>`;
    const asof = document.getElementById('xp-asof');
    if (asof) asof.textContent = 'Live · fetched ' + new Date().toLocaleString(lang());
  } catch (e) {
    const box = document.getElementById('xp-error');
    if (box) { box.hidden = false; box.textContent = 'Could not load live figures (' + e.message + '). They may be momentarily unavailable — try reloading.'; }
    const body = document.getElementById('xp-body'); if (body) body.innerHTML = '';
    const asof = document.getElementById('xp-asof'); if (asof) asof.textContent = '';
  }
}


function viewVerify() {
  renderVerify();
}
// Verify the public record, now an in-app view so it shares the app's header, footer and controls.
// A Web Crypto port of scripts/verify-record.mjs: it re-walks the Ed25519-signed hash chain and
// checks every live summary against it, entirely in the browser. Nothing is sent anywhere. For an
// INDEPENDENT proof, paste the key published in the repo (out-of-band), not the server's served key.
async function renderVerify() {
  app.innerHTML = `<div class="vrf" lang="en" dir="ltr">
    <div class="page-mark">${brandMark()}</div>
    <h1>Verify the public record</h1>
    <p class="lede">This checks — entirely in your browser — that Common Front's public record is an unbroken, Ed25519-signed hash chain and that every live summary matches it. Nothing is sent anywhere.</p>
    <p class="muted small">For an <strong>independent</strong> proof, paste the public key published in the <a href="${esc(META.sourceUrl)}/blob/main/docs/VERIFIABLE_RECORD.md" target="_blank" rel="noreferrer noopener">repository</a> (out-of-band) instead of trusting the key this server serves.</p>
    <p><label for="vrf-pin">Pinned public key (optional, base64)</label><br>
      <input type="text" id="vrf-pin" class="pin" placeholder="leave blank to use the served key" autocomplete="off" spellcheck="false"></p>
    <p><button class="btn" id="vrf-run">Re-run the check</button></p>
    <div id="vrf-out" aria-live="polite"></div>
    <p class="muted small">Prefer the command line? Run <code>node scripts/verify-record.mjs ${esc(location.origin)} &lt;pinned-key&gt;</code> from the source.</p>
  </div>${lang() === 'en' ? '' : translationNote()}`;

  const GENESIS = '0'.repeat(64);
  const enc = new TextEncoder();
  const out = document.getElementById('vrf-out');
  const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const sha256hex = async (str) => hex(await crypto.subtle.digest('SHA-256', enc.encode(str)));
  const canonical = (v) => {
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
    return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
  };
  const recordContent = (s) => ({
    id: s.id, cell: s.cell, areaLabel: s.areaLabel, jurisdiction: s.jurisdiction,
    date: s.date, partOfDay: s.partOfDay, subject: { kind: s.subject.kind, label: s.subject.label },
    category: s.category, size: s.size, equipment: s.equipment, direction: s.direction,
    summaryText: s.summaryText, verifiedFields: s.verifiedFields, corroboration: s.corroboration,
    images: typeof s.images === 'number' ? s.images : (s.images?.length || 0),
    status: s.status, corrections: s.corrections, publishedAt: s.publishAfter ?? s.publishedAt ?? null,
  });
  const contentHash = (s) => sha256hex(canonical(recordContent(s)));
  const entryHash = (e) => sha256hex(canonical(e));
  const b64bytes = (b64) => { const s = atob(b64.trim()); const a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a; };
  const verifyChain = async (entries) => {
    const sorted = [...entries].sort((a, b) => a.seq - b.seq);
    let prev = GENESIS;
    for (let i = 0; i < sorted.length; i++) {
      const e = sorted[i];
      if (e.seq !== i + 1) return { ok: false, at: e.seq, reason: 'non-contiguous seq' };
      if (e.prevHash !== prev) return { ok: false, at: e.seq, reason: 'prevHash mismatch (tampered or reordered)' };
      prev = await entryHash(e);
    }
    return { ok: true, head: prev, seq: sorted.length };
  };
  const verifyLive = async (entries, summaries) => {
    const problems = [];
    const by = new Map();
    for (const e of [...entries].sort((a, b) => a.seq - b.seq)) { if (!by.has(e.summaryId)) by.set(e.summaryId, []); by.get(e.summaryId).push(e); }
    const live = new Map(summaries.map((s) => [s.id, s]));
    for (const s of summaries) {
      const evs = by.get(s.id) || []; const last = evs[evs.length - 1];
      if (!last) { problems.push(s.id + ': live but not in the log'); continue; }
      if (s.status === 'withdrawn') { if (last.event !== 'retracted') problems.push(s.id + ': withdrawn but no retracted entry'); continue; }
      if (last.event === 'retracted') { problems.push(s.id + ': served as published but the log says retracted'); continue; }
      if ((await contentHash(s)) !== last.contentHash) problems.push(s.id + ': live content does not match the logged hash');
    }
    for (const [id, evs] of by) if (evs[evs.length - 1].event === 'retracted') { const s = live.get(id); if (s && s.status !== 'withdrawn') problems.push(id + ': retracted in the log but still served'); }
    return { ok: problems.length === 0, problems };
  };
  const getJson = async (p) => { const r = await fetch(p, { cache: 'no-store' }); if (!r.ok) throw new Error(p + ' -> ' + r.status); return r.json(); };
  const add = (cls, text) => { const p = document.createElement('p'); p.className = cls; p.textContent = text; out.appendChild(p); };

  const run = async () => {
    out.innerHTML = '';
    if (!(window.crypto && crypto.subtle && crypto.subtle.importKey)) return add('bad', 'This browser has no Web Crypto. Use the command-line verifier instead.');
    const pinned = document.getElementById('vrf-pin').value.trim();
    add('muted', 'Fetching the record…');
    let log, head, keyInfo, summaries;
    try { [log, head, keyInfo, summaries] = await Promise.all([getJson('/api/record/log'), getJson('/api/record/head'), getJson('/api/record/key').catch(() => null), getJson('/api/summaries')]); }
    catch (e) { out.innerHTML = ''; return add('bad', 'Could not fetch the record: ' + e.message); }
    out.innerHTML = '';
    if (!head || head.seq === 0) return add('ok', 'The record is empty — no public-record events have been published yet.');

    const chain = await verifyChain(log);
    if (!chain.ok) return add('bad', 'FAIL — chain broken at seq ' + chain.at + ' (' + chain.reason + ').');
    if (chain.head !== head.head || chain.seq !== head.seq) return add('bad', 'FAIL — the recomputed head does not match the published head.');
    add('ok', '✓ ' + chain.seq + ' entries form one unbroken hash chain.');

    const pub = pinned || (keyInfo && keyInfo.current);
    if (!pub) return add('bad', 'FAIL — no public key available to check the signature.');
    let key;
    try { key = await crypto.subtle.importKey('spki', b64bytes(pub), { name: 'Ed25519' }, false, ['verify']); }
    catch (e) { return add('bad', 'This browser cannot verify Ed25519 keys (' + e.message + '). Try the latest Chrome, Safari or Firefox, or the command-line verifier.'); }
    const cp = head.checkpoint || {};
    const sigOk = cp.sig && cp.head && cp.at && await crypto.subtle.verify('Ed25519', key, b64bytes(cp.sig), enc.encode(canonical({ head: cp.head, at: cp.at }))).catch(() => false);
    if (!sigOk) return add('bad', 'FAIL — the signed checkpoint does not verify against the ' + (pinned ? 'pinned' : 'served') + ' key.');
    if (cp.head !== chain.head) return add('bad', 'FAIL — the signed checkpoint head does not match the chain.');
    add('ok', '✓ The checkpoint is validly signed' + (pinned ? ' by your pinned key.' : ' by the served key.'));
    if (!pinned) add('warn', 'Note: this used the key the server served. For an independent proof, paste the key published in the repo above and re-run.');

    const liveCheck = await verifyLive(log, summaries);
    if (!liveCheck.ok) { add('bad', 'FAIL — live content does not reconcile with the log:'); liveCheck.problems.forEach((p) => add('bad', '• ' + p)); return; }
    add('ok', '✓ All ' + summaries.length + ' live summaries reconcile with the log.');
    add('pass', 'PASS — the public record is intact, signed, and matches what the app is serving.');
    add('muted', 'Head ' + chain.head.slice(0, 24) + '… · checkpoint signed ' + cp.at);
    if (keyInfo && keyInfo.current) add('muted', 'Served key fingerprint: ' + (await sha256hex(keyInfo.current)).slice(0, 32) + '…');
  };
  document.getElementById('vrf-run').onclick = run;
  run();
}


function viewTerms() {
  const c = META.contacts;
  app.innerHTML = `<h1>${t('terms.h1')}</h1>
    ${lang() === 'en' ? '' : `<div class="card"><p>${t('terms.summary')}</p>${translationNote()}</div><h2>${t('full.english')}</h2>`}
    <div lang="en" dir="ltr">
    <p class="muted small">Plain-language terms. Last updated ${'2026-11-27'}.</p>
    <h2>What this service is</h2>
    <p>Common Front is a community documentation project covering ${esc(META.serviceArea.name)}. It collects firsthand reports about the conduct of government agencies and organized groups, verifies them with volunteer reviewers, sends area-level alerts, and publishes verified summaries. It is run by an individual volunteer, not a company, law firm, news organization or government body.</p>
    <h2>It is not an emergency service</h2>
    <p>Nobody monitors reports in a way that can send help. If anyone is in danger, get to safety and alert the people around you and your rapid-response network.</p>
    <h2>What you agree to</h2>
    <ul>
      <li>Report only what you saw or heard yourself, as accurately as you can.</li>
      <li>Don't submit reports you know are false, or use the service to harass, threaten, locate, or target any person.</li>
      <li>Don't follow, block, or confront anyone to make a report, and don't go to alert areas to confront anyone.</li>
      <li>Upload only recordings you made lawfully: photos or silent video of activity in public, or sound recorded openly in a public place or with everyone's knowledge.</li>
      <li>Don't include names, faces, badge numbers, license plates, addresses, or other identifying details. They'll be removed anyway.</li>
    </ul>
    <h2>Your reports</h2>
    <p>You keep any rights you have in what you submit. You allow Common Front to store it, review it, and publish summaries written by reviewers. Raw files are never published${META.policy.publishImages ? ' except as reviewer-redacted photos' : ''}. You can delete your report at any time with your receipt.</p>
    <h2>Accuracy and corrections</h2>
    <p>Reports and alerts can be wrong. Facts marked ${verifiedIcon(true)} were confirmed by reviewers; everything else is unverified. Anyone can ask for a correction on any summary. Reviewers may decline, edit, withdraw, or retract anything at their discretion.</p>
    <h2>Requests from government or courts</h2>
    <p>We collect as little as possible so there is little to hand over. Legal process should go to <a href="mailto:${esc(c.legal)}">${esc(c.legal)}</a>. We review every request with a lawyer, challenge requests that are overbroad when we can, and publish counts of requests in our transparency reports where the law allows. Because reports are anonymous, we usually cannot notify the person a request concerns.</p>
    <h2>No warranty</h2>
    <p>The service is provided as is, without warranties of any kind, and may change or stop at any time. To the extent the law allows, the operator is not liable for how anyone uses information from the service.</p>
    <h2>Privacy</h2>
    <p>See <a href="#/about">How it works</a> for exactly what is collected, why, and when it is deleted.</p>
    <h2>Contact</h2>
    <p>General: <a href="mailto:${esc(c.admin)}">${esc(c.admin)}</a><br>
       Legal: <a href="mailto:${esc(c.legal)}">${esc(c.legal)}</a><br>
       Press: <a href="mailto:${esc(c.press)}">${esc(c.press)}</a></p>
    </div>`;
}

boot().catch((e) => { app.innerHTML = `<p class="error pad">${t('load.fail', { msg: e.message })}</p>`; });
