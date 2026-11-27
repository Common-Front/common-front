// SPDX-License-Identifier: AGPL-3.0-or-later
import { esc, api, toast, verifiedIcon, alertStatus, ago, clock, solvePow, kvGet, kvSet, wipeLocal } from './util.js';
import { t, tt, LANGS, setLang, pickInitial, lang } from './i18n.js';
import { createMap } from './map.js';
import { stripImage, kindOf, ACCEPTED } from './media.js';
import { scrub } from '/shared/scrub.js';
import { encode, coarsen, center } from '/shared/geohash.js';

const app = document.getElementById('app');
let META, JURIS;
const catLabel = (id) => tt(`cat.${id}`);
const eqLabel = (id) => tt(`eq.${id}`);
const dirLabel = (id) => tt(`dir.${id}`);
const sizeLabel = (s) => (s === 'unknown' ? tt('size.unknown') : s);
const areaName = () => tt('area.name');
const translationNote = () => (lang() === 'en' ? '' : `<p class="muted small">${t('translation.note')}</p>`);

// =====================================================================================
// Boot
// =====================================================================================
async function boot() {
  await setLang(pickInitial());
  [META, JURIS] = await Promise.all([api('/api/meta'), api('/data/jurisdictions.json')]);
  const sel = document.getElementById('lang');
  sel.innerHTML = LANGS.map((l) => `<option value="${l.code}" lang="${l.code}" ${l.code === lang() ? 'selected' : ''}>${esc(l.name)}</option>`).join('');
  sel.onchange = async () => { await setLang(sel.value, true); live.update(); route(); };
  document.getElementById('source-link').href = META.sourceUrl;
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  setupQuickExit();
  live.connect();
  window.addEventListener('hashchange', route);
  route();
}

function setupQuickExit() {
  const exit = async () => { document.body.innerHTML = ''; await wipeLocal(); location.replace('https://www.weather.gov/'); };
  document.getElementById('quick-exit').addEventListener('click', exit);
  let presses = [];
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    presses = [...presses.filter((t) => Date.now() - t < 1500), Date.now()];
    if (presses.length >= 3) exit();
  });
}

const ROUTES = {
  '': viewHome, terms: viewTerms, live: viewLive, report: viewReport, record: viewRecord, summary: viewSummary, status: viewStatus, about: viewAbout,
};
function route() {
  const [name, arg] = location.hash.replace(/^#\/?/, '').split('/');
  document.querySelectorAll('[data-nav]').forEach((a) => { if (a.dataset.nav !== name) a.removeAttribute('aria-current'); else a.setAttribute('aria-current', 'page'); });
  live.onView = null;
  (ROUTES[name] || viewHome)(arg);
  app.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

// =====================================================================================
// Real-time alerts (live connection + watched areas live on this device only)
// =====================================================================================
const live = {
  alerts: new Map(),
  watched: [],          // [{ name, cell(gh4) }]
  connected: false,
  onView: null,
  async connect() {
    this.watched = (await kvGet('watched')) || [];
    const es = new EventSource('/api/alerts/stream');
    es.addEventListener('snapshot', (e) => { this.alerts = new Map(JSON.parse(e.data).map((a) => [a.id, a])); this.update(); });
    es.addEventListener('alert', (e) => {
      const a = JSON.parse(e.data);
      const isNew = !this.alerts.has(a.id);
      this.alerts.set(a.id, a);
      const where = this.matchWatched(a);
      if (where) {
        const msg = tt('notif.body', { status: tt(`st.${a.status}`), subject: a.subject.label, category: catLabel(a.category), area: where.name });
        if (document.hidden && Notification?.permission === 'granted') {
          navigator.serviceWorker?.ready.then((r) => r.showNotification(tt('notif.title'), { body: msg, tag: a.id, renotify: isNew, data: { url: '/#/live' } }));
        } else toast(msg);
      }
      this.update();
    });
    es.onopen = () => { this.connected = true; this.update(); };
    es.onerror = () => { this.connected = false; this.update(); };
  },
  active() {
    const now = Date.now();
    return [...this.alerts.values()].filter((a) => Date.parse(a.expiresAt) > now).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  },
  matchWatched(a) { return this.watched.find((w) => a.cell.startsWith(w.cell)); },
  update() {
    const mine = this.active().filter((a) => a.status !== 'retracted' && this.matchWatched(a));
    const b = document.getElementById('live-banner');
    b.hidden = mine.length === 0 || location.hash.startsWith('#/live');
    b.innerHTML = t('banner.alerts', { n: mine.length });
    this.onView?.();
  },
  async saveWatched() {
    await kvSet('watched', this.watched);
    this.update();
    const reg = await navigator.serviceWorker?.getRegistration();
    const sub = await reg?.pushManager?.getSubscription();
    if (sub) await pushSubscribe(sub).catch(() => {});
  },
};

async function pushSubscribe(sub) {
  const regions = live.watched.map((w) => w.cell);
  if (!regions.length) { await api('/api/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } }); return; }
  await api('/api/push/subscribe', { method: 'POST', body: { endpoint: sub.endpoint, regions } });
}

function inArea(cell) {
  const c = center(cell), [s, w, n, e] = META.serviceArea.bounds;
  return c.lat >= s && c.lat <= n && c.lon >= w && c.lon <= e;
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

// =====================================================================================
// Views
// =====================================================================================
function viewHome() {
  live.onView = () => { if (!location.hash.replace(/^#\/?/, '')) renderHome(); };
  renderHome();
}
function renderHome() {
  const mine = live.active().filter((a) => a.status !== 'retracted' && live.matchWatched(a)).length;
  app.innerHTML = `
    <h1>${t('home.h1')}</h1>
    <p class="small muted">${t('home.covering', { area: areaName() })}</p>
    <p class="lede">${t('home.lede')}</p>
    <div class="grid" style="margin-top:18px">
      <a class="tile" href="#/live"><strong><span class="dot ${live.connected ? '' : 'off'}"></span> ${t('home.live')}</strong><span class="muted">${mine ? t('home.live.active', { n: mine }) : t('home.live.none', { h: META.alerts.ttlMinutes / 60 })}</span></a>
      <a class="tile" href="#/report"><strong>${t('home.report')}</strong><span class="muted">${t('home.report.sub')}</span></a>
      <a class="tile" href="#/record"><strong>${t('home.record')}</strong><span class="muted">${t('home.record.sub', { h: META.policy.publishDelayHours })}</span></a>
      <a class="tile" href="#/status"><strong>${t('home.status')}</strong><span class="muted">${t('home.status.sub')}</span></a>
    </div>
    <div class="notice safety">${t('home.safety')}</div>
    <h2>${t('home.never.h')}</h2>
    <p>${t('home.never')} <a href="#/about">${t('home.how')}</a>.</p>
    ${translationNote()}`;
}

// ------------------------------------------------------------------------------- Live
function viewLive() {
  let showAll = false;
  app.innerHTML = `
    <h1>${t('live.h1')}</h1>
    <p class="row"><span class="dot ${live.connected ? '' : 'off'}" id="conn"></span><span class="muted" id="conn-label"></span></p>
    <p id="staffing" class="small"></p>
    <div class="notice safety">${t('live.safety')}</div>
    <div id="map"></div>
    <h2>${t('live.watched.h')}</h2>
    <p class="muted small">${t('live.watched.note')}</p>
    <div id="watched"></div>
    <div class="row">
      <input type="text" id="w-name" placeholder="${tt('live.name.ph')}" maxlength="24" style="max-width:220px">
      <button class="btn secondary" id="w-here">${t('live.add.here')}</button>
      <span class="muted small">${t('live.or.tap')}</span>
    </div>
    <div class="card" id="push-card"></div>
    <h2 class="row" style="justify-content:space-between">${t('live.alerts.h')} <label class="check small" style="margin:0"><input type="checkbox" id="show-all"> ${t('live.showall')}</label></h2>
    <div id="alerts"></div>`;

  const map = createMap(document.getElementById('map'), { tileUrl: META.tileUrl, home: META.serviceArea.bounds });
  const nameInput = document.getElementById('w-name');
  const addArea = async (cell) => {
    const name = nameInput.value.trim() || tt('live.area.default', { n: live.watched.length + 1 });
    if (live.watched.some((w) => w.cell === cell)) return toast(tt('live.area.dup'));
    if (live.watched.length >= 10) return toast(tt('live.area.max'));
    live.watched.push({ name, cell }); nameInput.value = '';
    await live.saveWatched(); render(true);
  };
  map.onClick(({ cellAt }) => addArea(cellAt(4)));
  document.getElementById('w-here').onclick = async () => {
    try { await addArea(await approxLocation(4)); } catch (e) { toast(e.message); }
  };
  document.getElementById('show-all').onchange = (e) => { showAll = e.target.checked; render(); };

  async function renderPush() {
    const card = document.getElementById('push-card');
    const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
    if (!supported) { card.innerHTML = `<strong>${t('push.h')}</strong><p class="muted">${t('push.unsupported')}</p>`; return; }
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    card.innerHTML = `<strong>${t('push.h')}</strong>
      <p class="muted">${sub ? t('push.on') : t('push.off')}</p>
      <button class="btn ${sub ? 'secondary' : ''}" id="push-toggle">${sub ? t('push.turnoff') : t('push.turnon')}</button>`;
    document.getElementById('push-toggle').onclick = async () => {
      try {
        if (sub) { await api('/api/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } }); await sub.unsubscribe(); }
        else {
          if (!live.watched.length) return toast(tt('push.needarea'));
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
    document.getElementById('conn-label').textContent = live.connected ? tt('live.connected') : tt('live.reconnecting');
    document.getElementById('watched').innerHTML = live.watched.length
      ? `<ul>${live.watched.map((w, i) => `<li>${esc(w.name)} <button class="btn secondary small" data-rm="${i}" style="padding:2px 10px;font-size:13px">${t('remove')}</button></li>`).join('')}</ul>`
      : `<p class="muted">${t('live.area.none')}</p>`;
    document.querySelectorAll('[data-rm]').forEach((b) => b.onclick = async () => { live.watched.splice(Number(b.dataset.rm), 1); await live.saveWatched(); render(); });

    const all = live.active();
    const shown = showAll ? all : all.filter((a) => live.matchWatched(a));
    document.getElementById('alerts').innerHTML = shown.length ? shown.map(alertCard).join('')
      : `<p class="muted">${live.watched.length ? t('live.empty.watched') : t('live.empty.none')}</p>`;
    map.setLayers([
      { legend: tt('legend.watched'), color: '--ink-2', fill: 0.06, dashed: true, items: live.watched.map((w) => ({ cell: w.cell, label: w.name })) },
      { legend: tt('legend.unconfirmed'), color: '--unconfirmed', items: shown.filter((a) => a.status === 'unconfirmed').map((a) => ({ cell: a.cell, label: a.subject.label })) },
      { legend: tt('legend.verified'), color: '--verified', items: shown.filter((a) => a.status === 'verified').map((a) => ({ cell: a.cell, label: a.subject.label })) },
      { color: '--retracted', fill: 0.1, dashed: true, items: shown.filter((a) => a.status === 'retracted').map((a) => ({ cell: a.cell })) },
    ]);
    if (refit) map.fitCells([...live.watched.map((w) => w.cell), ...shown.map((a) => a.cell)]);
  }
  const staffing = async () => {
    const el = document.getElementById('staffing'); if (!el) return clearInterval(st);
    try {
      const { staffed } = await api('/api/alerts/staffing');
      el.innerHTML = staffed
        ? `<span class="status verified">${t('live.staffed')}</span> ${t('live.staffed.sub')}`
        : `<span class="status unconfirmed">${t('live.unstaffed')}</span> ${t('live.unstaffed.sub', { n: META.alerts.minReports })}`;
    } catch { el.textContent = ''; }
  };
  const st = setInterval(staffing, 60e3); staffing();
  live.onView = () => render();
  render(true);
  renderPush();
}

function alertCard(a) {
  const w = live.matchWatched(a);
  return `<article class="card alert ${a.status}">
    <div><h3>${esc(a.subject.label)} — ${esc(catLabel(a.category))}</h3>
      <dl class="facts">
        <dt>${t('a.people')}</dt><dd>${esc(sizeLabel(a.size))} ${verifiedIcon(a.verified)}</dd>
        <dt>${t('a.first')}</dt><dd>${t('a.first.v', { time: clock(a.firstReportedAt), ago: ago(a.firstReportedAt) })}</dd>
        <dt>${t('a.area')}</dt><dd>${w ? t('a.in', { name: w.name }) : t('a.out')} · ${t('a.cell')}</dd>
        <dt>${t('a.backed')}</dt><dd>${t('a.backed.v', { n: a.reportCount })}${a.screened ? ` · ${t('a.screened')}` : ''}</dd>
        ${a.status === 'retracted' ? `<dt>${t('a.retracted')}</dt><dd>${esc(a.retractionReason)}</dd>` : `<dt>${t('a.expires')}</dt><dd>${clock(a.expiresAt)}</dd>`}
      </dl></div>
    <div>${alertStatus(a)}</div>
  </article>`;
}

// ------------------------------------------------------------------------------- Report
function viewReport() {
  const st = { step: 0, data: { salute: { equipment: [], unit: {}, activity: {} } }, files: [] };
  const STEPS = [0, 1, 2, 3, 4].map((i) => tt(`r.s${i}`));

  function shell(inner) {
    app.innerHTML = `<h1>${t('r.h1')}</h1>
      <div class="steps" aria-hidden="true">${STEPS.map((_, i) => `<span class="${i <= st.step ? 'on' : ''}"></span>`).join('')}</div>
      <p class="muted">${t('r.step', { n: st.step + 1, total: STEPS.length, name: STEPS[st.step] })}</p>
      <form id="f" novalidate>${inner}<p class="error" id="err" role="alert"></p>
        <div class="row" style="margin-top:12px">
          ${st.step > 0 ? `<button type="button" class="btn secondary" id="back">${t('r.back')}</button>` : ''}
          <button class="btn" id="next">${st.step === STEPS.length - 1 ? t('r.submit') : t('r.next')}</button>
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
            <select id="j"><option value="">${t('r.choose')}</option>${Object.entries(JURIS).filter(([k]) => META.serviceArea.jurisdictions.includes(k)).sort((a, b) => a[1].localeCompare(b[1])).map(([k, v]) => `<option value="${k}" ${st.data.jurisdiction === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>
            <label>${t('r.area')} <span class="hint">${t('r.area.hint')}</span></label>
            <div class="row"><button type="button" class="btn secondary" id="here">${t('r.here')}</button><span id="cell-label" class="muted">${st.data.cell ? t('r.area.set') : t('r.area.unset')}</span></div>
            <div id="map" style="margin-top:10px"></div>
            <label for="lm">${t('r.landmark')} <span class="hint">${t('r.landmark.hint')}</span></label>
            <input type="text" id="lm" maxlength="120" value="${esc(st.data.landmark || '')}">
          </fieldset>`);
        const map = createMap(document.getElementById('map'), { tileUrl: META.tileUrl, home: META.serviceArea.bounds });
        const show = () => { map.setLayers([{ legend: tt('legend.reported'), color: '--ink', items: st.data.cell ? [{ cell: st.data.cell }] : [] }]); if (st.data.cell) map.fitCells([coarsen(st.data.cell, 4)]); document.getElementById('cell-label').textContent = st.data.cell ? tt('r.area.set') : tt('r.area.unset'); };
        map.onClick(({ cellAt }) => { if (!inArea(cellAt(6))) return toast(tt('loc.outside.tap', { area: areaName() })); st.data.cell = cellAt(6); map.setLayers([{ legend: tt('legend.reported'), color: '--ink', items: [{ cell: st.data.cell }] }]); document.getElementById('cell-label').textContent = tt('r.area.set'); });
        document.getElementById('here').onclick = async () => {
          try {
            const cell = await approxLocation(6);
            if (!inArea(cell)) return toast(tt('loc.outside', { area: areaName() }));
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
          <fieldset><legend>${t('r.equip')}</legend>
            <div class="choices">${META.equipment.map((e) => `<label><input type="checkbox" name="eq" value="${e}" ${s.equipment.includes(e) ? 'checked' : ''}> ${esc(eqLabel(e))}</label>`).join('')}</div>
            <label>${t('r.vehicles')} <span class="hint">${t('r.vehicles.hint')}</span></label>${radios('veh', META.vehicles, s.vehicles || 'unknown', sizeLabel)}
          </fieldset>
          <fieldset><legend>${t('r.dir')}</legend>
            <p class="muted small">${t('r.dir.note')}</p>
            ${radios('dir', META.directions, s.direction || 'unknown', dirLabel)}
          </fieldset>`);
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
            <dt>${t('f.where')}</dt><dd>${t('r.rv.where.v', { state: JURIS[st.data.jurisdiction] })}${st.data.landmark ? ` · ${esc(scrub(st.data.landmark).text)}` : ''}</dd>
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
        const btn = document.getElementById('next'); btn.disabled = true; btn.textContent = tt('r.busy.pow');
        try {
          const pow = await solvePow();
          btn.textContent = tt('r.busy.send');
          const { occurredLocal, accurate, ...payload } = st.data;
          const res = await api('/api/reports', { method: 'POST', body: { ...payload, pow } });
          const failed = [];
          for (const [i, f] of st.files.entries()) {
            btn.textContent = tt('r.busy.upload', { n: i + 1, total: st.files.length });
            try {
              await api('/api/status/evidence', { method: 'POST', raw: f.blob, headers: {
                'Content-Type': f.mime, 'X-Receipt': res.receipt, 'X-Consent-Basis': f.consentBasis || 'no-audio',
                'X-Has-Audio': String(f.hasAudio !== false), 'X-Metadata-Stripped': String(f.kind === 'image'),
              } });
            } catch (e) { failed.push(e.message); }
          }
          showReceipt(res, failed);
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
    <ol><li>${t('rc.n1')}</li><li>${t('rc.n2', { _icon: verifiedIcon(true) })}</li><li>${t('rc.n3', { h: META.policy.publishDelayHours })}</li></ol>`;
  document.getElementById('copy').onclick = () => navigator.clipboard.writeText(res.receipt).then(() => toast(tt('rc.copied')));
  document.getElementById('keep').onchange = async (e) => {
    const list = (await kvGet('receipts')) || [];
    await kvSet('receipts', e.target.checked ? [...new Set([...list, res.receipt])] : list.filter((x) => x !== res.receipt));
  };
}

// ------------------------------------------------------------------------------- Public record
async function viewRecord() {
  app.innerHTML = `<h1>${t('rec.h1')}</h1>
    <p class="lede">${t('rec.lede', { h: META.policy.publishDelayHours })}</p>
    <div id="map"></div>
    <div class="row" style="margin:12px 0">
      <select id="fk" style="max-width:220px"><option value="">${t('rec.all.subjects')}</option><option value="agency">${t('rec.agencies')}</option><option value="group">${t('rec.groups')}</option></select>
      <select id="fc" style="max-width:260px"><option value="">${t('rec.all.cats')}</option>${META.categories.map((c) => `<option value="${c.id}">${esc(catLabel(c.id))}</option>`).join('')}</select>
    </div>
    <div id="list"><p class="muted">${t('loading')}</p></div>
    <h2>${t('rec.patterns')}</h2>
    <p class="muted small">${t('rec.patterns.note')}</p>
    <div id="stats"></div>`;
  const [items, stats] = await Promise.all([api('/api/summaries'), api('/api/stats')]);
  const map = createMap(document.getElementById('map'), { tileUrl: META.tileUrl, home: META.serviceArea.bounds });
  let cellFilter = null;
  map.onClick(({ cellAt }) => { cellFilter = cellFilter === cellAt(5) ? null : cellAt(5); draw(); });
  const draw = (refit) => {
    const k = val('fk'), c = val('fc');
    const shown = items.filter((s) => (!k || s.subject.kind === k) && (!c || s.category === c) && (!cellFilter || s.cell === cellFilter));
    document.getElementById('list').innerHTML = (cellFilter ? `<p class="muted small">${t('rec.filtered')}</p>` : '')
      + (shown.length ? shown.map(summaryCard).join('') : `<p class="muted">${t('rec.none')}</p>`);
    map.setLayers([{ legend: tt('legend.record'), color: '--verified', items: shown.filter((s) => s.status === 'published').map((s) => ({ cell: s.cell, label: s.areaLabel })) }]);
    if (refit) map.fitCells(shown.map((s) => s.cell));
  };
  const val = (id) => document.getElementById(id).value;
  document.getElementById('fk').onchange = document.getElementById('fc').onchange = () => draw(true);
  draw(true);
  const max = Math.max(1, ...stats.map((r) => r.incidents));
  document.getElementById('stats').innerHTML = stats.length ? `<table><thead><tr><th>${t('rec.month')}</th><th>${t('rec.subject')}</th><th>${t('rec.count')}</th><th></th></tr></thead><tbody>
    ${stats.map((r) => `<tr><td>${esc(r.month)}</td><td>${esc(r.subject)}</td><td>${r.incidents}</td><td style="width:35%"><div class="bar" style="width:${(r.incidents / max) * 100}%"></div></td></tr>`).join('')}</tbody></table>` : `<p class="muted">${t('rec.nodata')}</p>`;
}

function summaryCard(s) {
  return `<article class="card">
    <div class="row" style="justify-content:space-between"><h3 style="margin:0"><a href="#/summary/${esc(s.id)}">${esc(s.subject.label)} — ${esc(catLabel(s.category))}</a></h3>
      <span>${s.status === 'withdrawn' ? `<span class="status retracted">${t('st.withdrawn')}</span>` : s.disputed ? `<span class="status disputed">${t('st.disputed')}</span>` : `<span class="status verified">${t('st.summary')}</span>`}</span></div>
    <p class="muted small">${t('rec.meta', { area: s.areaLabel, date: s.date, pod: tt(`pod.${s.partOfDay}`), n: s.corroboration.firsthandReports })}${s.corroboration.evidenceReviewed ? ` · ${t('rec.evidence')}` : ''}</p>
    <p lang="en">${esc(s.summaryText)}</p>
    ${s.corrections.length ? `<p class="small"><strong>${t('rec.corrected')}</strong> ${esc(s.corrections.at(-1).at.slice(0, 10))}</p>` : ''}
  </article>`;
}

async function viewSummary(id) {
  let s;
  try { s = await api(`/api/summaries/${encodeURIComponent(id)}`); } catch { app.innerHTML = `<h1>${t('sum.nf.h')}</h1><p>${t('sum.nf')}</p>`; return; }
  const v = s.verifiedFields;
  app.innerHTML = `<p><a href="#/record">${t('sum.back')}</a></p>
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
    <form id="df"><label for="dt">${t('sum.wrong.q')}</label><textarea id="dt" maxlength="2000"></textarea>
      <label for="dc">${t('sum.contact')} <span class="hint">${t('sum.contact.hint')}</span></label><input type="text" id="dc" maxlength="200">
      <p class="error" id="derr"></p><button class="btn">${t('sum.send')}</button></form>`;
  document.getElementById('df').onsubmit = async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button'); btn.disabled = true;
    try {
      const pow = await solvePow();
      await api(`/api/summaries/${encodeURIComponent(s.id)}/dispute`, { method: 'POST', body: { text: document.getElementById('dt').value, contact: document.getElementById('dc').value || undefined, pow } });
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

// ------------------------------------------------------------------------------- About
async function viewAbout() {
  const tr = await api('/api/transparency').catch(() => null);
  const R = META.policy.retention;
  app.innerHTML = `<h1>${t('about.h1')}</h1>
    ${lang() === 'en' ? '' : `<div class="card"><p>${t('about.summary')}</p>${translationNote()}</div><h2>${t('full.english')}</h2>`}
    <div lang="en" dir="ltr">
    <p class="lede">A plain-language account of what this app does, what it doesn't, and what happens to your information.</p>

    <h2>Two channels, on purpose</h2>
    <p><strong>Live alerts</strong> tell people that something is reported in a broad area right now, so they can stay away or stay safe. An alert names the agency or group, the kind of activity, roughly how many people, and a ${esc(META.alerts.cellKm)} area. It never includes direction of travel, vehicles, descriptions, photos or anyone's identity. It goes out when ${META.alerts.minReports} independent firsthand reports agree within ${META.alerts.windowMinutes} minutes, or when an on-duty reviewer screens a single report. Every alert says <span class="status unconfirmed">Unconfirmed</span> until a reviewer verifies it. Reviewers can retract alerts, and retractions are pushed too. Alerts vanish after ${META.alerts.ttlMinutes / 60} hours and are deleted a day later.</p>
    <p><strong>The public record</strong> is slower and more careful: verified summaries written by a reviewer, approved by a second reviewer, published at least ${META.policy.publishDelayHours} hours after the incident.</p>

    <h2>What Common Front will not do</h2>
    <ul><li>Track or follow specific people or vehicles, or predict where they will go.</li>
      <li>Collect faces for identification, license plates, names, badge numbers or addresses. They are removed from text on your device and again on the server.</li>
      <li>Store your precise location. Your device turns it into a coarse area before anything is sent.</li>
      <li>Accept secondhand reports, or reports about private individuals.</li></ul>

    <h2>The ${verifiedIcon(true)} mark</h2>
    <p>Appears next to each individual fact a reviewer could confirm from evidence or independent firsthand reports. Facts without it are labeled ${verifiedIcon(false)}.</p>

    <h2>Review, corrections and appeals</h2>
    <ul><li>Reviewers declare they have no personal connection before taking a report.</li>
      <li>Two-person rule: the reviewer who approves a public summary can't be the one who wrote it or verified its sources.</li>
      <li>Reporters can add corrections, appeal a decision, or delete their report at any time with their receipt.</li>
      <li>Anyone, including people or groups described, can dispute a summary. A reviewer who wasn't involved decides, and corrections are logged publicly.</li>
      <li>Every reviewer action and every opening of raw evidence is logged (without content).</li></ul>

    <h2>Guarding against false or retaliatory reports</h2>
    <p>Firsthand attestation, a per-device anti-spam check, daily limits per connection, the requirement that reports concern agencies or organized groups, independent-source checks before alerts, human review before publication, and a public dispute process. None of these is perfect. If you think a report is false, dispute it.</p>

    <h2>Retention</h2>
    <table><tbody>
      <tr><td>Raw photos, video, audio</td><td>Deleted after ${R.rawEvidenceDays} days, or ${R.evidenceAfterCloseDays} days after review closes, whichever is first. Deletion destroys the file's encryption key.</td></tr>
      <tr><td>Reports not published</td><td>${R.unpublishedReportDays} days after closing</td></tr>
      <tr><td>Source reports behind a published summary</td><td>${R.sourceTextAfterPublishDays} days after publication; the summary remains</td></tr>
      <tr><td>Live alerts</td><td>Expire after ${META.alerts.ttlMinutes / 60} h; deleted 24 h later</td></tr>
      <tr><td>Correction requests and appeals</td><td>${R.appealsDays} days after resolution</td></tr>
      <tr><td>Audit log (no content)</td><td>${R.auditDays} days</td></tr>
      <tr><td>Legal holds</td><td>Need two administrators, a documented reason, and expire within ${R.legalHoldMaxDays} days</td></tr>
      <tr><td>Your connection address</td><td>Never stored. A daily-rotating scrambled form is kept in memory for spam limits.</td></tr>
    </tbody></table>

    <h2>Recording rules</h2>
    <p>Common Front applies one rule in every state. Photos and silent video of agencies or groups in public are accepted. Recordings with sound are accepted only if they were made <strong>openly in a public place</strong>, or <strong>everyone recorded knew</strong>. Hidden recordings of conversations are never accepted. This is stricter than most states require, so the app doesn't need to keep track of 51 sets of rules. For your own state's law, see the Reporters Committee's <a href="${esc(META.recordingGuideUrl)}" rel="noreferrer noopener">Recording Guide</a>.</p>

    <h2>Limits</h2>
    <ul><li>Common Front is not an emergency service and can't send help.</li>
      <li>Alerts can be wrong, late, or deliberately false. Don't act on one by going there.</li>
      <li>Automatic redaction misses things and sometimes removes too much; reviewers check, but mistakes happen.</li>
      <li>Video and audio are cleaned on our server, not on your phone, so the original file does travel (encrypted in transit) before cleaning. Only reviewers see them and they're deleted on schedule.</li>
      <li>Anyone running a copy of Common Front controls their server. Look for an operator who publishes their configuration and transparency numbers.</li></ul>

    <h2>On this device</h2>
    <p>Watched areas and any receipts you choose to remember are stored only here. <strong>Exit</strong> (or Esc three times) erases them, turns off notifications, and leaves the site.</p>

    <h2>Contact</h2>
    <p>General and security: <a href="mailto:${esc(META.contacts.admin)}">${esc(META.contacts.admin)}</a> · Legal requests and notices: <a href="mailto:${esc(META.contacts.legal)}">${esc(META.contacts.legal)}</a> · Press: <a href="mailto:${esc(META.contacts.press)}">${esc(META.contacts.press)}</a>. Please don't email reports; use the form, which protects your identity.</p>
    <h2>Open source</h2>
    <p>Every line of code that handles your information is public under the AGPL-3.0 license, and anyone running a modified version must publish their changes. <a href="${esc(META.sourceUrl)}">Read the source</a>.</p>
    ${tr ? `<h2>Transparency numbers</h2><table><tbody>${Object.entries(tr.counters).map(([k, v]) => `<tr><td class="mono">${esc(k)}</td><td>${v}</td></tr>`).join('')}
      <tr><td class="mono">open.reports</td><td>${tr.open.reports}</td></tr><tr><td class="mono">open.appeals</td><td>${tr.open.appeals}</td></tr>
      <tr><td class="mono">activeLegalHolds</td><td>${tr.open.activeLegalHolds}</td></tr><tr><td class="mono">storedEvidenceFiles</td><td>${tr.storedEvidenceFiles}</td></tr></tbody></table>` : ''}
    </div>`;
}

// ------------------------------------------------------------------------------- Terms
function viewTerms() {
  const c = META.contacts;
  app.innerHTML = `<h1>${t('terms.h1')}</h1>
    ${lang() === 'en' ? '' : `<div class="card"><p>${t('terms.summary')}</p>${translationNote()}</div><h2>${t('full.english')}</h2>`}
    <div lang="en" dir="ltr">
    <p class="muted small">Plain-language terms. Last updated ${'2026-11-27'}.</p>
    <h2>What this service is</h2>
    <p>Common Front is a community documentation project covering ${esc(META.serviceArea.name)}. It collects firsthand reports about the conduct of government agencies and organized groups, verifies them with volunteer reviewers, sends area-level alerts, and publishes verified summaries. It is run by an individual volunteer, not a company, law firm, news organization or government body.</p>
    <h2>It is not an emergency service</h2>
    <p>Nobody monitors reports in a way that can send help. If anyone is in danger, call 911.</p>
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
    <p>General: <a href="mailto:${esc(c.admin)}">${esc(c.admin)}</a> · Legal: <a href="mailto:${esc(c.legal)}">${esc(c.legal)}</a> · Press: <a href="mailto:${esc(c.press)}">${esc(c.press)}</a></p>
    </div>`;
}

boot().catch((e) => { app.innerHTML = `<p class="error pad">${t('load.fail', { msg: e.message })}</p>`; });
