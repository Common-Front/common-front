// SPDX-License-Identifier: AGPL-3.0-or-later
// Reviewer console workflow. Served ONLY to an authenticated reviewer, from the
// authenticated route GET /api/review/app.js (404 without a valid session) — it is
// not part of the public static tree, so the reviewer workflow and its endpoints are
// never fetchable or fingerprintable by the public. The /console/ shell (public) loads
// this after sign-in. All rules are still enforced on the server; this UI only makes
// them easy to follow. Imports are absolute because this module is served from /api/review/.
import { esc, api as baseApi, toast, verifiedIcon, alertStatus, ago, clock } from '/js/util.js';
import { scrub, hasIdentifiers } from '/shared/scrub.js';

const app = document.getElementById('app');
const api = (path, opts = {}) => baseApi(path, { ...opts, headers: { 'X-Common-Front': '1', ...(opts.headers || {}) } });
let META, Q;
const FIELDS = { time: 'Time', area: 'Area', size: 'Number of people', activity: 'What happened', unit: 'Who', equipment: 'Equipment', direction: 'Direction' };
const REASON = { ai: 'flagged: possible AI', inaccurate: 'factually wrong', identifies: 'identifies a private individual', other: 'other' };
const catLabel = (id) => META.categories.find((c) => c.id === id)?.label || id;
const subjLabel = (u) => u.kind === 'agency' ? META.subjects.agencies.find((a) => a.id === u.subjectId)?.label : u.kind === 'group' ? (META.subjects.groups.find((g) => g.id === u.subjectId)?.label || 'Unlisted group') : 'Unidentified';

const val = (id) => document.getElementById(id)?.value;

// Step-up for raw evidence (audit H5): ask for a current authenticator code, resolve it, or
// null if cancelled. Self-contained overlay (no extra CSS).
function freshCode() {
  return new Promise((resolve) => {
    const ov = document.createElement('div');
    ov.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.5);display:flex;align-items:center;justify-content:center;z-index:1000';
    ov.innerHTML = '<div style="background:var(--bg,#fff);color:var(--ink,#111);padding:16px;border-radius:8px;max-width:340px;width:90%">'
      + '<p style="margin:0 0 8px">Enter a current code from your authenticator to open raw evidence.</p>'
      + '<input type="text" inputmode="numeric" autocomplete="one-time-code" id="cf-code" placeholder="6-digit code" style="width:100%;box-sizing:border-box">'
      + '<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:10px"><button class="btn secondary" id="cf-code-cancel" type="button">Cancel</button><button class="btn" id="cf-code-ok" type="button">Unlock</button></div></div>';
    document.body.appendChild(ov);
    const done = (v) => { ov.remove(); resolve(v); };
    const input = ov.querySelector('#cf-code');
    ov.querySelector('#cf-code-cancel').onclick = () => done(null);
    ov.querySelector('#cf-code-ok').onclick = () => done(input.value.trim() || null);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); done(input.value.trim() || null); } if (e.key === 'Escape') done(null); });
    input.focus();
  });
}

// Fetch raw evidence; if the server asks for a fresh code, prompt once, unlock, and retry.
async function openRawEvidence(eid, why) {
  const u = `/api/review/evidence/${eid}?reason=${encodeURIComponent(why)}`;
  try { return await api(u); }
  catch (e) {
    if (e.message !== 'evidence_unlock_required') throw e;
    const code = await freshCode();
    if (!code) return null;
    await api('/api/review/evidence-unlock', { method: 'POST', body: { code } });
    return api(u);
  }
}

function start() {
  document.getElementById('tabs').hidden = false;
  const lo = document.getElementById('logout'); lo.hidden = false;
  lo.onclick = async () => { await api('/api/review/logout', { method: 'POST' }); location.reload(); };
  const duty = document.getElementById('duty');
  if (duty) { duty.onclick = () => setDuty(duty.dataset.on !== '1'); api('/api/review/me').then((me) => setDutyUI(!!me.onDuty)).catch(() => {}); }
  // Live reviewer presence (count only). Refreshes on navigation (from the queue payload) and on a
  // 60 s tick while the tab is visible; the poll also keeps this reviewer's own presence fresh.
  pollPresence();
  setInterval(() => { if (!document.hidden) pollPresence(); }, 60000);
  window.onhashchange = route;
  if (!location.hash) location.hash = '#alerts'; else route();
  // Live alerts change quickly; refresh that tab every 20 s while open.
  setInterval(() => { if (location.hash === '#alerts' && !document.hidden) route(); }, 20000);
}

async function route() {
  const [tab, id] = location.hash.slice(1).split('/');
  document.querySelectorAll('[data-nav]').forEach((a) => (a.dataset.nav === tab ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  const groups = { review: ['alerts', 'queue', 'summaries', 'appeals'], content: ['cameras', 'resources'], admin: ['dashboard', 'admin', 'status', 'security'] };
  document.querySelectorAll('.nav-group').forEach((g) => { g.removeAttribute('open'); g.classList.toggle('active', (groups[g.dataset.group] || []).includes(tab)); });
  try {
    Q = await api('/api/review/queue');
    setPresence(Q.onDutyCount);
    ({ dashboard: viewDashboard, alerts: viewAlerts, queue: id ? () => viewReport(id) : viewQueue, summaries: viewSummaries, resources: viewResources, cameras: viewCameras, appeals: viewAppeals, admin: viewAdmin, security: viewSecurity, status: viewStatus }[tab] || viewQueue)();
  } catch (e) { if (/Sign in|expired|\(401\)/.test(e.message)) location.reload(); else app.innerHTML = `<p class="error">${esc(e.message)}</p>`; }
}

// ---------------------------------------------------------------------------- dashboard
// Operator overview. Built entirely from the already-fetched, reviewer-gated queue payload
// (Q) plus META — no new endpoint, no new data. A calm "where do things stand right now"
// landing a reviewer can scan before diving into alerts or the queue.
function stat(n, label, note, { warn = false, good = false } = {}) {
  const cls = warn ? ' style="color:var(--danger)"' : good ? ' style="color:var(--ink)"' : '';
  return `<div class="card"><div style="font:400 clamp(30px,6vw,44px)/1 var(--display);color:var(--ink);font-variant-numeric:tabular-nums"${cls}>${esc(String(n))}</div>
    <div style="font-weight:700;margin-top:6px">${esc(label)}</div>${note ? `<div class="muted small" style="margin-top:2px">${esc(note)}</div>` : ''}</div>`;
}
function viewDashboard() {
  const reports = Q.reports || [];
  const byStatus = reports.reduce((m, r) => ((m[r.status] = (m[r.status] || 0) + 1), m), {});
  const unclaimed = reports.filter((r) => !r.claimedBy).length;
  const oldest = reports.length ? reports[0] : null; // server sorts the queue oldest-first
  const alerts = Q.alerts || [];
  const verifiedAlerts = alerts.filter((a) => a.status === 'verified').length;
  const drafts = Q.summaries || [];
  const appeals = Q.appeals || [];
  const cov = Q.coverage;
  const me = Q.me || {};
  const lowCodes = me.recoveryCodesLeft != null && me.recoveryCodesLeft <= 2;

  app.innerHTML = `<h1>Dashboard</h1>
    <p class="muted small">A live overview from the review queue. Internal only — nothing here is public. Updates each time you open this tab.</p>

    <h2>Right now</h2>
    <div class="grid">
      ${stat(Q.onDutyCount ?? '—', 'Reviewers on duty', Q.staffed ? 'The public sees: staffed' : 'The public sees: nobody on duty', { warn: !Q.staffed })}
      ${stat(reports.length, 'Awaiting review', unclaimed + ' unclaimed')}
      ${stat(drafts.length, 'Drafts to approve', 'Summaries pending two-person approval')}
      ${stat(appeals.length, 'Open appeals', 'Disputes and appeals still open')}
      ${stat(alerts.length, 'Active alerts', verifiedAlerts + ' verified · ' + (alerts.length - verifiedAlerts) + ' unconfirmed')}
      ${stat((Q.alertable || []).length, 'Eligible to alert', 'Recent single reports not yet alerted')}
    </div>

    <h2>Queue</h2>
    <div class="card">
      <table class="facts" style="width:100%"><tbody>
        <tr><td>Submitted</td><td style="text-align:right">${byStatus.submitted || 0}</td></tr>
        <tr><td>In review</td><td style="text-align:right">${byStatus.in_review || 0}</td></tr>
        <tr><td>Under appeal</td><td style="text-align:right">${byStatus.under_appeal || 0}</td></tr>
        <tr><td>Unclaimed</td><td style="text-align:right">${unclaimed}</td></tr>
        <tr><td>Oldest waiting</td><td style="text-align:right">${oldest ? `<a href="#queue/${esc(oldest.id)}">${esc(ago(oldest.createdAt))}</a>` : '—'}</td></tr>
      </tbody></table>
      ${reports.length ? `<p class="small" style="margin:10px 0 0"><a href="#queue">Open the queue →</a></p>` : '<p class="muted small" style="margin:10px 0 0">Queue is empty.</p>'}
    </div>

    <h2>Reviewer coverage <span class="muted small" style="font-weight:400">(internal)</span></h2>
    <div class="card">
      ${cov ? `<p>Share of hours with a reviewer on duty: <strong>${cov['1'].pct}%</strong> today · <strong>${cov['7'].pct}%</strong> over 7 days · <strong>${cov['30'].pct}%</strong> over 30 days.</p>
      <p class="muted small">Goal: a reviewer on duty across local daytime hours, so a false alert can be retracted quickly.</p>` : '<p class="muted">Not enough data yet.</p>'}
    </div>

    <h2>Your session</h2>
    <div class="card">
      <p>Signed in as <strong>${esc(me.username || '')}</strong> (${esc(me.role || 'reviewer')}) · ${me.onDuty ? 'on duty' : 'off duty'}.</p>
      <p class="${me.twoFactor ? 'muted' : 'error'}">Two-factor: ${me.twoFactor ? 'on' : 'OFF — enable it from Account & admin.'}</p>
      ${me.recoveryCodesLeft != null ? `<p class="${lowCodes ? 'error' : 'muted'}">Recovery codes left: ${me.recoveryCodesLeft}${lowCodes ? ' — regenerate a fresh set soon.' : ''}</p>` : ''}
    </div>`;
}

// ------------------------------------------------------------------------------- status
// Project / security status (dashboard C). Admin-only: it names known, still-open security
// gaps, so it must never be public. Reads /api/review/status (admin-gated) = the live running
// build plus the committed audit-status manifest.
// ------------------------------------------------------------------------------- security (glasshouse)
// Admin-only. The white-hat glasshouse log: scanner probes, decoy engagement, and — the real signal —
// any use of a planted canary token. High and critical hits also buzz on-duty reviewers.
async function viewSecurity() {
  if (Q.me.role !== 'admin') { app.innerHTML = '<h1>Security</h1><p class="muted">Admins only.</p>'; return; }
  let d;
  try { d = await api('/api/review/glasshouse'); }
  catch (e) { app.innerHTML = `<h1>Security</h1><p class="error">${esc(e.message)}</p>`; return; }
  const sev = (s) => s === 'critical' ? '<strong class="error">critical</strong>' : s === 'high' ? '<strong>high</strong>' : '<span class="muted">low</span>';
  const when = (t) => esc(String(t).replace('T', ' ').slice(0, 19));
  const row = (h) => `<tr>
    <td class="small muted">${when(h.at)}</td>
    <td class="small">${sev(h.severity)}${h.canary ? ' <span class="muted">· canary</span>' : ''}</td>
    <td class="small">${esc(h.method)} ${esc(h.path)}</td>
    <td class="small muted">${esc(h.ip || '')}</td>
    <td class="small muted" style="max-width:240px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(h.ua || '')}</td></tr>`;
  app.innerHTML = `<h1>Security</h1>
    <p class="muted">A white-hat glasshouse. No legitimate client ever touches these bait paths, so every hit is a scan or an intrusion attempt — logged here, never acted on, nothing attacked back. A <strong>critical</strong> hit means a planted canary token was used: someone is using credentials they could only have taken from a decoy. High and critical hits buzz on-duty reviewers.</p>
    <div class="card"><table class="facts" style="width:100%"><tbody>
      <tr><th style="text-align:left">Hits logged</th><td style="text-align:right">${d.counts.total}</td></tr>
      <tr><th style="text-align:left">High severity</th><td style="text-align:right">${d.counts.high}</td></tr>
      <tr><th style="text-align:left">Critical (canary used)</th><td style="text-align:right">${d.counts.critical}</td></tr>
      <tr><th style="text-align:left">Last alert sent</th><td style="text-align:right">${d.lastAlertAt ? when(d.lastAlertAt) : '—'}</td></tr>
    </tbody></table></div>
    ${d.counts.critical ? '<p class="error"><strong>A planted canary token has been used.</strong> Treat the live store and reviewer accounts as potentially compromised: rotate secrets and review access.</p>' : ''}
    <h2>Recent hits</h2>
    ${d.hits.length ? `<div class="card"><table class="facts small" style="width:100%"><thead><tr><th style="text-align:left">When (UTC)</th><th style="text-align:left">Severity</th><th style="text-align:left">Request</th><th style="text-align:left">IP</th><th style="text-align:left">User-agent</th></tr></thead><tbody>${d.hits.map(row).join('')}</tbody></table></div>` : '<p class="muted">Nothing caught yet.</p>'}`;
}

async function viewStatus() {
  if (Q.me.role !== 'admin') { app.innerHTML = '<h1>Status</h1><p class="muted">Admins only.</p>'; return; }
  let d;
  try { d = await api('/api/review/status'); }
  catch (e) { app.innerHTML = `<h1>Status</h1><p class="error">${esc(e.message)}</p>`; return; }
  const st = d.status || {};
  const pill = (txt) => `<span class="tag" style="background:var(--muted)">${esc(txt)}</span>`;
  const shipped = (st.shipped || []).map((x) => `<tr><td class="mono small">${esc(x.id)}</td><td>${esc(x.title)}</td><td style="text-align:right">${x.pr ? '#' + esc(String(x.pr)) : '—'}</td></tr>`).join('');
  const decided = (st.decided || []).map((x) => `<div class="card quiet"><strong class="mono small">${esc(x.id)}</strong> ${esc(x.title)} — <strong>${esc(x.decision || 'decided')}</strong><div class="muted small">${esc(x.note || '')}</div></div>`).join('');
  const open = (st.open || []).map((x) => `<tr><td class="mono small">${esc(x.id)}</td><td>${esc(x.title)}</td><td style="text-align:right">${pill(x.status || 'open')}</td></tr>`).join('');
  const low = (st.low || []).map((x) => `<li>${esc(x)}</li>`).join('');

  app.innerHTML = `<h1>Status</h1>
    <p class="muted small">Admin-only. Lists known security gaps, so it is never shown publicly. The public transparency page is at <a href="/transparency">/transparency</a>.</p>

    <div class="grid">
      <div class="card"><div style="font:400 clamp(26px,5vw,38px)/1 var(--display);color:var(--ink)">${esc(d.version || '?')}</div><div style="font-weight:700;margin-top:6px">App version</div></div>
      <div class="card"><div class="mono" style="font-size:18px;color:var(--ink);word-break:break-all">${esc(d.commit || 'dev')}</div><div style="font-weight:700;margin-top:6px">Running build</div><div class="muted small">Stamped at deploy</div></div>
    </div>

    ${st.summary ? `<p class="lede" style="font-size:16px">${esc(st.summary)}</p>` : ''}

    <h2>Shipped <span class="muted small" style="font-weight:400">(audit ${esc(st.audit || '')})</span></h2>
    <div class="card"><table style="width:100%"><thead><tr><th style="text-align:left">Item</th><th style="text-align:left">What</th><th style="text-align:right">PR</th></tr></thead><tbody>${shipped || '<tr><td class="muted">None.</td></tr>'}</tbody></table></div>

    <h2>Decided — deliberately no code change</h2>
    ${decided || '<p class="muted">None.</p>'}

    <h2>Still open</h2>
    <div class="card"><table style="width:100%"><tbody>${open || '<tr><td class="muted">None.</td></tr>'}</tbody></table></div>

    <h2>Low-severity backlog</h2>
    <div class="card quiet"><ul style="margin:0;padding-left:20px">${low || '<li class="muted">None.</li>'}</ul></div>

    <p class="muted small" style="margin-top:20px">Manifest updated ${esc(st.updated || '?')} · generated ${esc((d.generatedAt || '').slice(0, 19).replace('T', ' '))}. Edit <code>docs/project-status.json</code> to update this page.</p>`;
}

// ------------------------------------------------------------------------------- alerts
function viewAlerts() {
  const byId = Object.fromEntries(Q.reports.map((r) => [r.id, r]));
  const witRoles = (r) => { const m = { record: 'filming', legal: 'legal', car: 'car', lang: 'interpret' };
    const parts = Object.keys(m).filter((k) => (r?.[k] || 0) > 0).map((k) => `${r[k]} ${m[k]}`); return parts.length ? ' \u00b7 ' + parts.join(', ') : ''; };
  app.innerHTML = `<h1>Live alerts</h1>
    <p class="muted small">${Q.staffed ? 'Public status: reviewers on duty.' : 'Public status: nobody on duty.'} Duty toggle is in the header.</p>
    <details class="guidance"><summary class="muted small">Screening guidance</summary>
      <p class="muted small">Screen a single report only if it is plausible, firsthand, recent, and not an obvious attempt to draw people somewhere. Retract anything that looks false — retractions are pushed to devices. Honeypot risk is highest for forming assemblies: confirm a real, lawful call, or retract a likely lure.</p></details>
    <h2>Active alerts</h2>
    ${Q.alerts.length ? Q.alerts.map((a) => `<div class="card"><div class="row" style="justify-content:space-between"><strong>${esc(a.subject.label)} — ${esc(catLabel(a.category))}</strong>${alertStatus(a)}</div>
      <p class="small muted">Cell ${esc(a.cell)} · ${esc(a.size)} people · ${a.reportCount} report(s) · first ${clock(a.firstReportedAt)} · expires ${clock(a.expiresAt)}${a.screenedBy ? ` · screened by ${esc(a.screenedBy)}` : ''}${a.verifiedBy ? ` · verified by ${esc(a.verifiedBy)}` : ''}</p>
      <p class="small">Reports: ${a.reportIds.map((id) => `<a href="#queue/${esc(id)}">${esc(id.slice(0, 6))}</a>`).join(', ')}</p>
      ${a.status !== 'retracted' ? `<div class="row">${a.status !== 'verified' ? `<button class="btn" data-verify="${a.id}">Verify alert</button>` : ''}
        <input type="text" placeholder="Public reason for retraction" data-reason="${a.id}" style="max-width:300px"><button class="btn danger" data-retract="${a.id}">Retract</button></div>
      ${a.witnessCall ? `<p class="small" style="margin-top:6px"><strong>Witnesses called</strong>${a.witnessCall.auto ? ' automatically (2 phones)' : a.witnessCall.openedBy ? ' by ' + esc(a.witnessCall.openedBy) : ''} \u00b7 ${a.witnessCall.count} on the way${witRoles(a.witnessCall.roles)}</p>` : `<div class="row" style="margin-top:6px"><button class="btn secondary" data-witness="${a.id}">Call for witnesses</button><span class="muted small">Asks nearby people to come observe &amp; record from a safe distance.</span></div>`}` : `<p class="small">Retracted: ${esc(a.retractionReason)}</p>`}
    </div>`).join('') : '<p class="muted">None.</p>'}
    <h2>Forming assemblies</h2>
    <p class="muted small">Independent commitments to show up form an Unconfirmed signal here (see guidance above).</p>
    ${(Q.assemblies || []).length ? Q.assemblies.map((a) => `<div class="card"><div class="row" style="justify-content:space-between"><strong>Forming — ${esc(a.cell)} · ${esc(a.kind)}</strong>${a.status === 'verified' ? '<span class="status verified">confirmed</span>' : a.status === 'retracted' ? '<span class="status">retracted</span>' : '<span class="status unconfirmed">unconfirmed</span>'}</div>
      <p class="small muted">${a.count} committed · window ${esc(a.kind)} · expires ${clock(a.expiresAt)}${a.verifiedBy ? ` · verified by ${esc(a.verifiedBy)}` : ''}</p>
      ${a.status !== 'retracted' ? `<div class="row">${a.status !== 'verified' ? `<button class="btn" data-asmverify="${a.id}">Confirm forming</button>` : ''}<input type="text" placeholder="Public reason for retraction" data-asmreason="${a.id}" style="max-width:300px"><button class="btn danger" data-asmretract="${a.id}">Retract</button></div>` : `<p class="small">Retracted: ${esc(a.retractionReason)}</p>`}
    </div>`).join('') : '<p class="muted">None.</p>'}
    <h2>Recent reports eligible for a screened alert</h2>
    <p class="muted small">Single reports from the last ${META.alerts.maxReportAgeMinutes} minutes not already in an alert. ${META.alerts.minReports}+ independent reports alert automatically.</p>
    ${Q.alertable.length ? Q.alertable.map((id) => { const r = byId[id]; return `<div class="card row" style="justify-content:space-between">
      <span><a href="#queue/${esc(id)}">${esc(subjLabel(r.unit))} — ${esc(catLabel(r.category))}</a> <span class="muted small">${ago(r.occurredAt)} · ${esc(r.jurisdiction)} · ${r.evidence} file(s)</span></span>
      <button class="btn secondary" data-screen="${esc(id)}">Release as unconfirmed alert</button></div>`; }).join('') : '<p class="muted">None.</p>'}`;
  app.querySelectorAll('[data-verify]').forEach((b) => b.onclick = () => act(`/api/review/alerts/${b.dataset.verify}/verify`, {}, 'Alert verified'));
  app.querySelectorAll('[data-retract]').forEach((b) => b.onclick = () => act(`/api/review/alerts/${b.dataset.retract}/retract`, { reason: app.querySelector(`[data-reason="${b.dataset.retract}"]`).value }, 'Alert retracted'));
  app.querySelectorAll('[data-witness]').forEach((b) => b.onclick = () => { if (confirm('Call for witnesses on this alert? Nearby people get a push asking them to come observe, record and support from a safe distance \u2014 use only for a real, active incident.')) act(`/api/review/alerts/${b.dataset.witness}/witness`, {}, 'Witnesses called'); });
  app.querySelectorAll('[data-screen]').forEach((b) => b.onclick = () => { if (confirm('Release this single report as an Unconfirmed area alert now?')) act(`/api/review/reports/${b.dataset.screen}/screen-alert`, {}, 'Alert released'); });
  app.querySelectorAll('[data-asmverify]').forEach((b) => b.onclick = () => { if (confirm('Confirm this forming assembly as authentic? It flips to confirmed and pushes to the area.')) act(`/api/review/assemblies/${b.dataset.asmverify}/verify`, {}, 'Assembly confirmed'); });
  app.querySelectorAll('[data-asmretract]').forEach((b) => b.onclick = () => act(`/api/review/assemblies/${b.dataset.asmretract}/retract`, { reason: app.querySelector(`[data-asmreason="${b.dataset.asmretract}"]`).value }, 'Assembly retracted'));
}
// Duty is a persistent flag now (no heartbeat). The header toggle is the control; going on duty
// also enables push so an on-duty reviewer is buzzed with the console closed.
let dutyOn = false;
function setPresence(n) {
  const el = document.getElementById('presence');
  if (!el || n == null) return;
  el.hidden = false;
  el.textContent = `● ${n} on duty`;
  el.style.color = n > 0 ? 'var(--ok, #2e7d32)' : 'var(--muted)';
  el.title = `${n} reviewer${n === 1 ? '' : 's'} on duty right now` + (n <= 1 ? ' — you may be on your own.' : '.');
}
const pollPresence = () => api('/api/review/presence').then((p) => setPresence(p.count)).catch(() => {});

function setDutyUI(on) {
  dutyOn = on;
  const d = document.getElementById('duty');
  if (d) { d.hidden = false; d.textContent = on ? '● On duty' : 'Go on duty'; d.className = 'btn' + (on ? ' danger' : ''); d.dataset.on = on ? '1' : ''; }
}
async function setDuty(on) {
  if (on) { const r = await enableReviewerPush(); if (!r.ok && r.reason === 'denied') toast(typeof Notification !== 'undefined' && Notification.permission === 'denied' ? 'Notifications are blocked for this site. Open your browser site settings (the lock or info icon in the address bar) -> Permissions -> Notifications -> Allow, then toggle duty again.' : 'Allow notifications to be buzzed while the console is closed'); }
  try {
    const res = await api('/api/review/duty', { method: 'POST', body: { on } });
    setDutyUI(res.onDuty);
    if (on && (typeof Notification === 'undefined' || Notification.permission !== 'granted')) toast('On duty — but notifications are off, so you will not be buzzed while the console is closed');
  } catch (e) { toast(e.message); }
}
async function enableReviewerPush() {
  if (!('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window)) return { ok: false, reason: 'unsupported' };
  if (Notification.permission !== 'granted' && await Notification.requestPermission() !== 'granted') return { ok: false, reason: 'denied' };
  try {
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      const meta = await api('/api/meta');
      const key = Uint8Array.from(atob(meta.vapidPublicKey.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    }
    await api('/api/review/push/subscribe', { method: 'POST', body: { endpoint: sub.endpoint, keys: sub.toJSON().keys } });
    return { ok: true };
  } catch { return { ok: false, reason: 'error' }; }
}

async function act(path, body, msg) {
  try { await api(path, { method: 'POST', body }); toast(msg); route(); } catch (e) { toast(e.message); }
}

// ------------------------------------------------------------------------------- reports
function viewQueue() {
  const rows = Q.reports;
  app.innerHTML = `<h1>Reports</h1><p class="muted">Oldest first. Signed in as <strong>${esc(Q.me.username)}</strong> (${esc(Q.me.role)}).</p>
    <table><thead><tr><th>Received</th><th>Subject</th><th>Category</th><th>State</th><th>Status</th><th>Files</th></tr></thead><tbody>
    ${rows.map((r) => `<tr><td><a href="#queue/${esc(r.id)}">${esc(r.createdAt.slice(0, 16).replace('T', ' '))}</a></td><td>${esc(subjLabel(r.unit))}</td><td>${esc(catLabel(r.category))}</td><td>${esc(r.jurisdiction.slice(3))}</td>
      <td>${esc(r.status)}${r.claimedBy ? ` · ${esc(r.claimedBy)}` : ''}${r.summaryId ? ' · in summary' : ''}</td><td>${r.evidence}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Queue is empty.</td></tr>'}
    </tbody></table>`;
}

async function viewReport(id) {
  const { report: r, corroboration } = await api(`/api/review/reports/${encodeURIComponent(id)}`);
  const mine = r.review.claimedBy === Q.me.username;
  const s = r.salute;
  app.innerHTML = `<p><a href="#queue">← Reports</a></p>
    <h1>${esc(subjLabel(s.unit))} — ${esc(catLabel(s.activity.category))}</h1>
    <p class="muted">Status: <strong>${esc(r.status)}</strong>${r.review.claimedBy ? ` · claimed by ${esc(r.review.claimedBy)}` : ''} · received ${esc(r.createdAt.slice(0, 16).replace('T', ' '))}</p>
    <div class="card"><dl class="facts">
      <dt>When</dt><dd>${esc(new Date(r.occurredAt).toLocaleString())}</dd>
      <dt>Where</dt><dd>cell <span class="mono">${esc(r.cell)}</span>, ${esc(r.jurisdiction)}${r.landmark ? ` · ${esc(r.landmark)}` : ''}</dd>
      <dt>Who</dt><dd>${esc(subjLabel(s.unit))}${s.unit.markings ? ` · markings: ${esc(s.unit.markings)}` : ''}</dd>
      <dt>People</dt><dd>${esc(s.size)}</dd><dt>Vehicles</dt><dd>${esc(s.vehicles)}</dd>
      <dt>Equipment</dt><dd>${esc(s.equipment.join(', ') || '—')}</dd><dt>Direction</dt><dd>${esc(s.direction)}</dd>
      <dt>Redactions</dt><dd>${r.redactions.map((x) => `${x.count} ${esc(x.label)}`).join(', ') || 'none'}</dd>
    </dl><strong>Description</strong><div class="redaction-preview">${esc(s.activity.description)}</div>
    ${r.corrections.length ? `<h3>Reporter corrections</h3><ul>${r.corrections.map((c) => `<li>${esc(c.at.slice(0, 16))}: ${esc(c.text)}</li>`).join('')}</ul>` : ''}
    ${r.review.notes.length ? `<h3>Review notes</h3><ul>${r.review.notes.map((n) => `<li><strong>${esc(n.by)}</strong> ${esc(n.at.slice(0, 16))}: ${esc(n.text)}</li>`).join('')}</ul>` : ''}</div>

    <h2>Evidence</h2>
    <p class="muted small">Opening raw evidence is logged with your reason. Don't download or screenshot it. "Metadata stripped: no" means location or device details may still be inside the file.</p>
    ${r.evidence.map((e) => `<div class="card"><strong>${esc(e.kind)}</strong> · ${Math.round(e.bytes / 1024)} KB · consent basis: ${esc(e.consentBasis)} · metadata stripped: ${e.metadataStripped ? 'yes' : '<strong>no</strong>'}
      <div class="row" style="margin-top:6px"><input type="text" placeholder="Reason for opening" data-why="${e.id}" style="max-width:280px"><button class="btn secondary" data-open="${e.id}" data-kind="${e.kind}" data-mime="${esc(e.mime)}">Open</button></div>
      <div data-view="${e.id}"></div></div>`).join('') || '<p class="muted">None.</p>'}

    <h2>Possible corroboration</h2>
    <p class="muted small">Other firsthand reports in this or adjacent cells within ${3} hours. Check they're independent (different wording, details, vantage point), not copies.</p>
    ${corroboration.length ? `<table><thead><tr><th>Report</th><th>Time</th><th>Who</th><th>Category</th><th>Size</th><th>Dir.</th><th>Status</th></tr></thead><tbody>${corroboration.map((c) => `<tr><td><a href="#queue/${esc(c.id)}">${esc(c.id.slice(0, 6))}</a></td><td>${clock(c.occurredAt)}</td><td>${esc(subjLabel(c.unit))}</td><td>${esc(catLabel(c.category))}</td><td>${esc(c.size)}</td><td>${esc(c.direction)}</td><td>${esc(c.status)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">None found.</p>'}

    <h2>Decision</h2>
    ${!r.review.claimedBy || (!mine && r.status === 'submitted') ? `<form id="claim" class="card"><label class="check"><input type="checkbox" id="coi"> I have no personal connection to the people, place, agency or group involved, and no stake in the outcome.</label><button class="btn">Claim this report</button></form>`
      : !mine && r.status === 'in_review' ? ((Q.me.role === 'admin' || r.canTakeOver)
        ? `<form id="claim" class="card"><p class="small">Claimed by <strong>${esc(r.review.claimedBy)}</strong>${r.review.claimedAt ? ` ${esc(ago(r.review.claimedAt))}` : ''}. Take it over only if they can't finish it. The takeover is logged.</p><label class="check"><input type="checkbox" id="coi"> I have no personal connection to the people, place, agency or group involved, and no stake in the outcome.</label><button class="btn secondary">Take over this report</button></form>`
        : `<p class="muted small">Claimed by ${esc(r.review.claimedBy)}. If they can't finish it, any reviewer can take it over 24 hours after the claim, or an admin can sooner.</p>`) : ''}
    ${mine && ['in_review'].includes(r.status) ? `<form id="dec" class="card">
      <label>Decision</label><div class="choices">
        <label><input type="radio" name="d" value="verify"> Verify</label><label><input type="radio" name="d" value="not_verified"> Can't verify</label><label><input type="radio" name="d" value="reject"> Reject</label></div>
      <div id="vbox"><label>Which facts are confirmed? <span class="hint">Only these will carry the ${verifiedIcon(true)} mark.</span></label>
        <div class="choices">${Object.entries(FIELDS).map(([k, l]) => `<label><input type="checkbox" name="fv" value="${k}"> ${l}</label>`).join('')}</div>
        <label>Basis</label><div class="choices">
          <label><input type="radio" name="basis" value="evidence"> Evidence</label><label><input type="radio" name="basis" value="independent-reports"> Independent firsthand reports</label>
          <label><input type="radio" name="basis" value="both"> Both</label><label><input type="radio" name="basis" value="public-record"> Public record (e.g. agency statement, court filing)</label></div></div>
      <label for="reason">Reason shown to the reporter (required unless verifying)</label><input type="text" id="reason" maxlength="500">
      <label for="note">Internal note</label><textarea id="note"></textarea>
      <p class="error" id="derr"></p><button class="btn">Record decision</button></form>` : ''}`;

  app.querySelectorAll('[data-open]').forEach((b) => b.onclick = async () => {
    const eid = b.dataset.open, why = app.querySelector(`[data-why="${eid}"]`).value;
    try {
      const blob = await openRawEvidence(eid, why);
      if (!blob) return;
      const url = URL.createObjectURL(blob), box = app.querySelector(`[data-view="${eid}"]`);
      const k = b.dataset.kind;
      box.innerHTML = k === 'image' ? `<img src="${url}" alt="Evidence" style="max-width:100%;margin-top:8px">${META.policy.publishImages && pendingFor(r).length ? `<button class="btn secondary" id="redact-${eid}" style="margin-top:8px">Redact for a summary…</button>` : ''}`
        : k === 'video' ? `<video src="${url}" controls style="max-width:100%;margin-top:8px"></video>` : `<audio src="${url}" controls style="margin-top:8px"></audio>`;
      document.getElementById(`redact-${eid}`)?.addEventListener('click', () => redactor(blob, eid, pendingFor(r)));
    } catch (e) { toast(e.message); }
  });
  document.getElementById('claim')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api(`/api/review/reports/${id}/claim`, { method: 'POST', body: { conflictDeclaration: document.getElementById('coi').checked } }); route(); } catch (ex) { toast(ex.message); }
  });
  document.getElementById('dec')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fieldVerification = Object.fromEntries([...app.querySelectorAll('input[name=fv]:checked')].map((i) => [i.value, true]));
    try {
      await api(`/api/review/reports/${id}/decision`, { method: 'POST', body: {
        decision: app.querySelector('input[name=d]:checked')?.value, fieldVerification,
        basis: app.querySelector('input[name=basis]:checked')?.value, reason: val('reason'), note: val('note'),
      } });
      toast('Decision recorded'); route();
    } catch (ex) { document.getElementById('derr').textContent = ex.message; }
  });
}
const pendingFor = (r) => Q.summaries.filter((s) => s.status === 'pending_approval' && s.reportIds.includes(r.id) && s.draftedBy === Q.me.username);

/** Black-box redaction. Boxes are opaque fills (not blur, which can be reversed). */
function redactor(blob, sourceId, summaries) {
  const box = document.createElement('div');
  box.className = 'card redactor';
  box.innerHTML = `<h3>Redact image</h3><p class="muted small">Drag to black out every face, tattoo, name tag, badge, plate, house number, and any bystander. When in doubt, cover it. A second reviewer checks before publication.</p>
    <canvas></canvas><div class="row" style="margin-top:8px"><button class="btn secondary" id="undo">Undo</button>
    <select id="sum">${summaries.map((s) => `<option value="${s.id}">${esc(s.areaLabel)} — ${esc(s.date)}</option>`).join('')}</select>
    <label class="check small" style="margin:0"><input type="checkbox" id="done"> I covered all faces and identifying details</label>
    <button class="btn" id="save">Attach to summary</button></div>`;
  app.prepend(box); box.scrollIntoView();
  const c = box.querySelector('canvas'), ctx = c.getContext('2d');
  const rects = []; let img, start;
  createImageBitmap(blob).then((b) => { img = b; c.width = b.width; c.height = b.height; draw(); });
  const draw = (tmp) => { ctx.drawImage(img, 0, 0); ctx.fillStyle = '#000'; for (const r of [...rects, ...(tmp ? [tmp] : [])]) ctx.fillRect(r.x, r.y, r.w, r.h); };
  const pt = (e) => { const b = c.getBoundingClientRect(); return { x: (e.clientX - b.left) * (c.width / b.width), y: (e.clientY - b.top) * (c.height / b.height) }; };
  const norm = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
  c.onpointerdown = (e) => { start = pt(e); c.setPointerCapture(e.pointerId); };
  c.onpointermove = (e) => { if (start) draw(norm(start, pt(e))); };
  c.onpointerup = (e) => { if (start) { const r = norm(start, pt(e)); if (r.w > 3 && r.h > 3) rects.push(r); start = null; draw(); } };
  box.querySelector('#undo').onclick = () => { rects.pop(); draw(); };
  box.querySelector('#save').onclick = async () => {
    if (!box.querySelector('#done').checked) return toast('Confirm that all identifying details are covered');
    if (!rects.length && !confirm('No boxes drawn. Is there really nothing identifying in this image?')) return;
    draw();
    const png = await new Promise((r) => c.toBlob(r, 'image/png')); // re-encode: no metadata survives
    try {
      await api(`/api/review/summaries/${box.querySelector('#sum').value}/image`, { method: 'POST', raw: png, headers: { 'Content-Type': 'image/png', 'X-Source-Evidence': sourceId } });
      toast('Redacted image attached'); box.remove();
    } catch (e) { toast(e.message); }
  };
}

// ------------------------------------------------------------------------------- summaries
function viewSummaries() {
  const ready = Q.reports.filter((r) => r.status === 'verified' && !r.summaryId);
  app.innerHTML = `<h1>Summaries</h1>
    <h2>Awaiting second-reviewer approval</h2>
    ${Q.summaries.length ? Q.summaries.map((s) => `<div class="card">
      <div class="row" style="justify-content:space-between"><strong>${esc(s.subject.label)} — ${esc(catLabel(s.category))}</strong><span class="muted small">drafted by ${esc(s.draftedBy)}</span></div>
      <p class="muted small">${esc(s.areaLabel)} · ${esc(s.date)} ${esc(s.partOfDay)} · ${s.reportIds.length} report(s) · ${s.images.length} redacted image(s)${s.needsRereview ? ' · <strong>needs re-review: a source was withdrawn</strong>' : ''}</p>
      <p>${esc(s.summaryText)}</p>
      <p class="small">Verified fields: ${Object.entries(s.verifiedFields).map(([k, v]) => `${FIELDS[k]} ${verifiedIcon(v)}`).join(' ')}</p>
      ${s.images.map((_, i) => `<figure style="margin:8px 0"><img src="/api/review/summaries/${esc(s.id)}/image/${i}" alt="Redacted image ${i + 1} as it will be published" style="max-width:100%;max-height:420px;border:1px solid var(--line);border-radius:8px"><figcaption class="small muted">Image ${i + 1}, exactly as it will be published. Check every face, sign, plate, tattoo and bystander.</figcaption></figure>`).join('')}
      ${s.status === 'pending_approval' ? (s.canApprove
        ? `<label class="check"><input type="checkbox" data-chk="${s.id}"> I read the text and checked every image: no names, faces, plates, numbers, addresses or bystanders; every ✓ is supported.</label><button class="btn" data-approve="${s.id}">Approve for publication</button>`
        : '<p class="muted small">You drafted this or verified its sources, so another reviewer must approve it.</p>') : ''}
      <div class="row" style="margin-top:8px"><input type="text" placeholder="Public reason for withdrawal" data-wr="${s.id}" style="max-width:320px"><button class="btn danger" data-withdraw="${s.id}">Withdraw</button></div>
    </div>`).join('') : '<p class="muted">None.</p>'}
    <h2>Draft a new summary</h2>
    ${ready.length ? `<form id="sf" class="card">
      <label>Verified reports to include <span class="hint">Combine only reports about the same incident.</span></label>
      ${ready.map((r) => `<label class="check"><input type="checkbox" name="rid" value="${r.id}"> ${esc(subjLabel(r.unit))} — ${esc(catLabel(r.category))} · ${esc(new Date(r.occurredAt).toLocaleString())} · ${esc(r.jurisdiction)}</label>`).join('')}
      <label for="area">Public area name <span class="hint">Neighbourhood or town. Never an address.</span></label><input type="text" id="area" maxlength="60">
      <label for="tz">Time zone for "morning/afternoon"</label><input type="text" id="tz" value="${esc(Intl.DateTimeFormat().resolvedOptions().timeZone)}">
      <label for="txt">Summary text <span class="hint">Write it fresh in neutral language. Describe conduct, not people. No names, numbers, plates, faces, addresses, or details that would identify a bystander or the reporter.</span></label>
      <textarea id="txt" maxlength="1500"></textarea><div id="chk" class="small"></div>
      <p class="error" id="serr"></p><button class="btn">Save draft</button></form>` : '<p class="muted">No verified reports waiting.</p>'}`;
  const txt = document.getElementById('txt');
  if (txt) txt.oninput = () => { const r = scrub(txt.value); document.getElementById('chk').innerHTML = r.redactions.length ? `<span class="error">Contains: ${r.redactions.map((x) => esc(x.label)).join(', ')}</span>` : '<span class="muted">No identifiers detected.</span>'; };
  document.getElementById('sf')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      if (hasIdentifiers(val('txt'))) throw new Error('Remove identifying details first');
      await api('/api/review/summaries', { method: 'POST', body: { reportIds: [...app.querySelectorAll('input[name=rid]:checked')].map((i) => i.value), areaLabel: val('area'), summaryText: val('txt'), timeZone: val('tz') } });
      toast('Draft saved'); route();
    } catch (ex) { document.getElementById('serr').textContent = ex.message; }
  });
  app.querySelectorAll('[data-approve]').forEach((b) => b.onclick = () => {
    if (!app.querySelector(`[data-chk="${b.dataset.approve}"]`).checked) return toast('Confirm the checklist first');
    act(`/api/review/summaries/${b.dataset.approve}/approve`, {}, 'Approved. It will appear after the publication delay.');
  });
  app.querySelectorAll('[data-withdraw]').forEach((b) => b.onclick = () => act(`/api/review/summaries/${b.dataset.withdraw}/withdraw`, { reason: app.querySelector(`[data-wr="${b.dataset.withdraw}"]`).value }, 'Withdrawn'));
}

// ------------------------------------------------------------------------------- community resources
const RES_CAT = { report: 'Report / rapid response', legal: 'Legal help', kyr: 'Know your rights', detention: 'Detention support' };
const RES_THREAT = { immigration: 'Immigration & ICE', police: 'Police misconduct', hate: 'Organized hate' };
const scopeLabel = (s) => (s === 'national' ? 'Nationwide' : s.replace('US-', ''));
const contactLine = (r) => [r.phoneDisplay || r.display, r.email, r.url, r.social].filter(Boolean).join(' · ') || '—';

async function viewResources() {
  const { submissions, community, denylist } = await api('/api/review/resources');
  const me = Q.me.username;
  const open = submissions.filter((s) => s.status === 'pending' || s.status === 'verified');
  const closed = submissions.filter((s) => s.status === 'rejected' || s.status === 'flagged' || s.status === 'published');
  const published = community.filter((r) => r.status === 'published');
  const disputed = published.filter((r) => r.disputed);
  const autostaged = community.filter((r) => r.status === 'autostaged');

  const flagPill = (f) => `<span class="status ${f.startsWith('volume') ? 'unconfirmed' : 'disputed'}">${esc(f)}</span>`;
  const subCard = (s) => {
    const srcBoxId = `src-${s.id}`;
    return `<div class="card">
      <div class="row" style="justify-content:space-between"><strong>${esc(s.name)}</strong><span class="muted small">${esc(s.status)}${s.verifiedBy ? ` · verified by ${esc(s.verifiedBy)}` : ''}</span></div>
      <p class="small muted">${esc(RES_CAT[s.category] || s.category)} · ${esc(scopeLabel(s.scope))}${s.threat ? ` · ${esc(RES_THREAT[s.threat] || s.threat)}` : ''} · suggested ${esc(s.createdAt.slice(0, 10))}${s.hasContact ? ' · contact provided' : ''}</p>
      ${s.flags.length ? `<p class="small">${s.flags.map(flagPill).join(' ')}</p>` : ''}
      <dl class="facts"><dt>Contact</dt><dd class="mono">${esc(contactLine(s))}</dd>
        ${s.note ? `<dt>Note</dt><dd>${esc(s.note)}</dd>` : ''}
        <dt>Submitter’s sources</dt><dd>${s.sources.map((x) => `<div>${esc(x)}</div>`).join('') || '—'}</dd></dl>
      <p class="muted small">Don’t trust the submitter’s number or sources. Re-find the organization yourself and confirm it against ${s.phoneDisplay ? 'three' : 'two'}+ authoritative sources. ${s.phoneDisplay ? 'Call or check the number reaches the organization — a malicious number is the highest-harm attack.' : ''}</p>
      ${s.status === 'pending' ? `<form data-verifyf="${s.id}" class="card" style="border-style:dashed">
          <label>Sources you re-found (one per line) <span class="hint">${s.phoneDisplay ? 'Three or more' : 'Two or more'} authoritative sources: the org’s official site, a legal-aid or government directory, a reputable listing.</span></label>
          <textarea id="${srcBoxId}" rows="3"></textarea>
          ${s.phoneDisplay ? '<label class="check"><input type="checkbox" data-numok="' + s.id + '"> I confirmed the phone number reaches this organization.</label>' : ''}
          <label class="check"><input type="checkbox" data-indep="${s.id}"> I re-found this independently and have no connection to the organization.</label>
          <button class="btn">Verify</button></form>` : ''}
      ${s.status === 'verified' ? (s.verifiedBy !== me
        ? `<button class="btn" data-publish="${s.id}">Publish (second-reviewer approval)</button>`
        : '<p class="muted small">You verified this, so a different reviewer must publish it (two-person rule).</p>') : ''}
      ${(s.status === 'pending' || s.status === 'verified') ? `<div class="row" style="margin-top:8px">
        <input type="text" placeholder="Reason" data-rr="${s.id}" style="max-width:260px">
        <button class="btn secondary" data-reject="${s.id}">Reject</button>
        <button class="btn danger" data-flag="${s.id}">Flag malicious</button></div>` : ''}
      ${s.reviewLog && s.reviewLog.length ? `<details class="small" style="margin-top:6px"><summary class="muted">History</summary><ul>${s.reviewLog.map((l) => `<li>${esc(l.at.slice(0, 16).replace('T', ' '))} · <strong>${esc(l.by)}</strong> ${esc(l.action)}${l.note ? `: ${esc(l.note)}` : ''}</li>`).join('')}</ul></details>` : ''}
    </div>`;
  };

  const pubCard = (r) => `<div class="card">
    <div class="row" style="justify-content:space-between"><strong>${verifiedIcon(true)} ${esc(r.name)}</strong>${r.reverifyDue ? ` <span class="status unconfirmed">re-verify due</span>` : ''}<span class="muted small">${esc(scopeLabel(r.scope))}${r.threat ? ` · ${esc(RES_THREAT[r.threat] || r.threat)}` : ''} · by ${esc(r.publishedBy)}</span></div>
    <p class="small muted">${esc(RES_CAT[r.type] || r.type)} · ${esc(contactLine(r))}${r.note ? ` · ${esc(r.note)}` : ''}</p>
    ${r.disputed ? `<div class="notice"><strong>Reported problem(s):</strong><ul>${r.disputes.filter((d) => d.status === 'open').map((d) => `<li>${esc(d.reason)}: ${esc(d.text)}</li>`).join('')}</ul>
      ${(r.publishedBy !== me && r.verifiedBy !== me)
        ? `<form data-resolvef="${r.id}"><label>Resolution note</label><input type="text" id="resn-${r.id}" maxlength="300">
            <label class="check"><input type="checkbox" id="resret-${r.id}"> Retract this resource</label>
            <label class="check"><input type="checkbox" id="resmal-${r.id}"> …and add its number/domain to the denylist (malicious)</label>
            <button class="btn">Resolve dispute</button></form>`
        : '<p class="muted small">You verified or published this, so another reviewer must resolve the dispute.</p>'}</div>` : ''}
    <div class="row" style="margin-top:8px">${r.reverifyDue ? `<button class="btn secondary" data-reverify="${r.id}">Mark re-verified</button>` : ''}<input type="text" placeholder="Public reason for retraction" data-pr="${r.id}" style="max-width:300px">
      <label class="check small" style="margin:0"><input type="checkbox" data-pmal="${r.id}"> malicious</label>
      <button class="btn danger" data-retract="${r.id}">Retract</button></div></div>`;

  const autoCard = (r) => `<div class="card" style="border-style:dashed">
    <div class="row" style="justify-content:space-between"><strong>${esc(r.name)}</strong><span class="status unconfirmed">auto-staged · unverified</span></div>
    <p class="small muted">${esc(RES_CAT[r.type] || r.type)} · ${esc(scopeLabel(r.scope))}${r.threat ? ` · ${esc(RES_THREAT[r.threat] || r.threat)}` : ''} · ${esc(contactLine(r))}</p>
    <p class="muted small">Machine-matched to the trusted-orgs dataset and live now with the unverified badge. Spot-check it against its sources, then confirm to publish — or retract. It auto-expires if left${r.autoExpireAt ? ` (by ${esc(r.autoExpireAt.slice(0, 10))})` : ''}.</p>
    ${r.sources && r.sources.length ? `<dl class="facts"><dt>Trusted sources</dt><dd>${r.sources.map((x) => `<div>${esc(x)}</div>`).join('')}</dd></dl>` : ''}
    <div class="row" style="margin-top:8px"><button class="btn" data-confirm="${r.id}">Confirm (publish)</button>
      <input type="text" placeholder="Reason for retraction" data-pr="${r.id}" style="max-width:240px">
      <label class="check small" style="margin:0"><input type="checkbox" data-pmal="${r.id}"> malicious</label>
      <button class="btn danger" data-retract="${r.id}">Retract</button></div></div>`;

  app.innerHTML = `<h1>Community resources</h1>
    <p class="muted">Default-deny for new organizations: a suggestion is a claim to verify, never trusted on arrival, and nothing new is published until a second reviewer approves it. The exception is the auto-staged matches below — already live with the unverified badge, awaiting your spot-check. A wrong hotline during a raid is catastrophic — when in doubt, don’t publish.</p>
    ${disputed.length ? `<h2>Needs attention — reported problems</h2>${disputed.map(pubCard).join('')}` : ''}
    ${autostaged.length ? `<h2>Auto-staged — needs confirmation</h2>
      <p class="muted small">Matched automatically to the trusted-orgs dataset and live now with the unverified badge. Confirm to publish, or retract. Unconfirmed entries auto-expire.</p>
      ${autostaged.map(autoCard).join('')}` : ''}
    <h2>Suggestions in the queue</h2>
    ${open.length ? open.map(subCard).join('') : '<p class="muted">Nothing waiting.</p>'}
    <h2>Published community resources</h2>
    ${published.length ? published.filter((r) => !r.disputed).map(pubCard).join('') || '<p class="muted">All shown above.</p>' : '<p class="muted">None yet.</p>'}
    ${Q.me.role === 'admin' ? `<h2>Denylist</h2><p class="muted small">Numbers and domains flagged as malicious. New suggestions matching these are refused automatically.</p>
      ${(denylist.blockedNumbers.length || denylist.blockedDomains.length)
        ? `<table><thead><tr><th>Blocked</th><th></th></tr></thead><tbody>
          ${denylist.blockedNumbers.map((n) => `<tr><td class="mono">${esc(n)}</td><td><button class="btn secondary" data-dln="${esc(n)}">Remove</button></td></tr>`).join('')}
          ${denylist.blockedDomains.map((d) => `<tr><td class="mono">${esc(d)}</td><td><button class="btn secondary" data-dld="${esc(d)}">Remove</button></td></tr>`).join('')}</tbody></table>`
        : '<p class="muted">Empty.</p>'}` : ''}
    ${closed.length ? `<details style="margin-top:16px"><summary class="muted">Recently closed (${closed.length})</summary>
      ${closed.map((s) => `<div class="card small"><strong>${esc(s.name)}</strong> · ${esc(s.status)} · ${esc(scopeLabel(s.scope))}</div>`).join('')}</details>` : ''}`;

  app.querySelectorAll('[data-verifyf]').forEach((f) => f.onsubmit = (e) => {
    e.preventDefault();
    const id = f.dataset.verifyf;
    const sources = document.getElementById(`src-${id}`).value.split('\n').map((x) => x.trim()).filter(Boolean);
    const numberConfirmed = app.querySelector(`[data-numok="${id}"]`)?.checked ?? false;
    const independent = app.querySelector(`[data-indep="${id}"]`)?.checked ?? false;
    act(`/api/review/resources/${id}/verify`, { sources, numberConfirmed, independent }, 'Verified');
  });
  app.querySelectorAll('[data-publish]').forEach((b) => b.onclick = () => { if (confirm('Publish this resource? It becomes publicly visible to everyone.')) act(`/api/review/resources/${b.dataset.publish}/publish`, {}, 'Published'); });
  app.querySelectorAll('[data-reject]').forEach((b) => b.onclick = () => act(`/api/review/resources/${b.dataset.reject}/reject`, { reason: app.querySelector(`[data-rr="${b.dataset.reject}"]`).value }, 'Rejected'));
  app.querySelectorAll('[data-flag]').forEach((b) => b.onclick = () => { if (confirm('Flag as malicious? Its number/domain goes on the denylist.')) act(`/api/review/resources/${b.dataset.flag}/flag`, { reason: app.querySelector(`[data-rr="${b.dataset.flag}"]`).value }, 'Flagged'); });
  app.querySelectorAll('[data-confirm]').forEach((b) => b.onclick = () => { if (confirm('Confirm this auto-staged resource? It becomes a verified, published resource.')) act(`/api/review/community/${b.dataset.confirm}/confirm`, {}, 'Confirmed'); });
  app.querySelectorAll('[data-retract]').forEach((b) => b.onclick = () => { if (confirm('Retract this resource?')) act(`/api/review/community/${b.dataset.retract}/retract`, { reason: app.querySelector(`[data-pr="${b.dataset.retract}"]`).value, malicious: app.querySelector(`[data-pmal="${b.dataset.retract}"]`)?.checked }, 'Retracted'); });
  app.querySelectorAll('[data-reverify]').forEach((b) => b.onclick = () => { if (confirm('Mark this resource re-verified against current sources? This resets its staleness clock.')) act(`/api/review/community/${b.dataset.reverify}/reverify`, {}, 'Re-verified'); });
  app.querySelectorAll('[data-resolvef]').forEach((f) => f.onsubmit = (e) => {
    e.preventDefault();
    const id = f.dataset.resolvef;
    act(`/api/review/community/${id}/dispute-resolve`, { note: document.getElementById(`resn-${id}`).value, retract: document.getElementById(`resret-${id}`).checked, malicious: document.getElementById(`resmal-${id}`).checked }, 'Dispute resolved');
  });
  app.querySelectorAll('[data-dln]').forEach((b) => b.onclick = () => act('/api/review/denylist/remove', { number: b.dataset.dln }, 'Removed'));
  app.querySelectorAll('[data-dld]').forEach((b) => b.onclick = () => act('/api/review/denylist/remove', { host: b.dataset.dld }, 'Removed'));
}

// Surveillance-camera review. Pending community submissions await verify/reject; OSM imports are
// live-but-unverified and can be taken down. Reports are never cameras — these are fixed, public
// infrastructure. Never publish a camera aimed inside a home or one that identifies a person.
const CAM_LABEL = { alpr: 'License-plate reader (ALPR / Flock)', face: 'Face recognition', traffic: 'Red-light / speed', cctv: 'Fixed CCTV', other: 'Other fixed camera' };
async function viewCameras() {
  const { pending, published, counts } = await api('/api/review/cameras');
  const loc = (c) => `${c.lat.toFixed(5)}, ${c.lon.toFixed(5)}`;
  const osm = (c) => `https://www.openstreetmap.org/?mlat=${c.lat}&mlon=${c.lon}#map=19/${c.lat}/${c.lon}`;
  const pendCard = (c) => `<div class="card">
    <div class="row" style="justify-content:space-between"><strong>${esc(CAM_LABEL[c.type] || c.type)}</strong><span class="muted small">suggested ${esc(c.createdAt.slice(0, 10))}</span></div>
    <p class="small muted">${loc(c)} · <a href="${osm(c)}" target="_blank" rel="noopener noreferrer">view location on OSM</a></p>
    ${c.note ? `<p class="small">${esc(c.note)}</p>` : ''}
    <p class="muted small">Confirm it is a fixed camera in plain public view. Do not publish anything aimed inside a home, or that identifies a person or vehicle.</p>
    <div class="row"><button class="btn" data-camverify="${c.id}">Verify &amp; publish</button>
      <input type="text" placeholder="Reason (optional)" data-camrr="${c.id}" style="max-width:240px">
      <button class="btn secondary" data-camreject="${c.id}">Reject</button></div></div>`;
  const pubCard = (c) => `<div class="card small">
    <div class="row" style="justify-content:space-between"><strong>${c.verified ? verifiedIcon(true) + ' ' : ''}${esc(CAM_LABEL[c.type] || c.type)}</strong><span class="muted small">${esc(c.source)}${c.verified ? ' · verified' : ' · unverified'}</span></div>
    <p class="small muted">${loc(c)}${c.note ? ` · ${esc(c.note)}` : ''} · <a href="${osm(c)}" target="_blank" rel="noopener noreferrer">OSM</a></p>
    <div class="row"><input type="text" placeholder="Reason for takedown" data-camrr="${c.id}" style="max-width:260px"><button class="btn danger" data-camreject="${c.id}">Remove</button></div></div>`;
  app.innerHTML = `<h1>Surveillance cameras</h1>
    <p class="muted">Community-submitted and OpenStreetMap-imported fixed-camera locations for the public map. Pending submissions wait for review; OSM imports are already live with an “unverified” badge until a reviewer confirms them. Only publish cameras in plain public view — never one aimed inside a home or that identifies a person.</p>
    <div class="card"><table class="facts" style="width:100%"><tbody>
      <tr><th style="text-align:left">On the public map</th><td style="text-align:right">${counts.published}</td></tr>
      <tr><th style="text-align:left">— from OpenStreetMap</th><td style="text-align:right">${counts.fromOsm}</td></tr>
      <tr><th style="text-align:left">— community, verified</th><td style="text-align:right">${counts.communityVerified}</td></tr>
      <tr><th style="text-align:left">— reviewer-verified</th><td style="text-align:right">${counts.byConfidence ? counts.byConfidence.reviewerVerified : '\u2014'}</td></tr>
      <tr><th style="text-align:left">— corroborated (2+ sources)</th><td style="text-align:right">${counts.byConfidence ? counts.byConfidence.corroborated : '\u2014'}</td></tr>
      <tr><th style="text-align:left">— single-source</th><td style="text-align:right">${counts.byConfidence ? counts.byConfidence.single : '\u2014'}</td></tr>
      <tr><th style="text-align:left">Pending review</th><td style="text-align:right">${counts.pending}</td></tr>
    </tbody></table></div>
    <h2>Pending submissions</h2>
    ${pending.length ? pending.map(pendCard).join('') : '<p class="muted">Nothing waiting.</p>'}
    <h2>On the public map (${published.length})</h2>
    <p class="muted small">Remove any that are wrong, gone, or should not be shown.</p>
    ${published.length ? published.map(pubCard).join('') : '<p class="muted">None yet.</p>'}`;
  app.querySelectorAll('[data-camverify]').forEach((b) => b.onclick = () => { if (confirm('Verify and publish this camera? It becomes visible on the public map.')) act(`/api/review/cameras/${b.dataset.camverify}/verify`, {}, 'Camera published'); });
  app.querySelectorAll('[data-camreject]').forEach((b) => b.onclick = () => { if (confirm('Reject / remove this camera? It will not appear on the public map.')) act(`/api/review/cameras/${b.dataset.camreject}/reject`, { reason: app.querySelector(`[data-camrr="${b.dataset.camreject}"]`)?.value || undefined }, 'Done'); });
}

// ------------------------------------------------------------------------------- appeals
function viewAppeals() {
  app.innerHTML = `<h1>Disputes and appeals</h1>
    <p class="muted">You can only resolve requests about work you weren't involved in. Write resolutions as if the requester will read them, because they may.</p>
    ${Q.appeals.length ? Q.appeals.map((a) => `<form class="card" data-appeal="${a.id}">
      <strong>${a.kind === 'dispute' ? 'Dispute of a published summary' : 'Reporter appeal'}</strong>${a.kind === 'dispute' ? ` <span class="status ${a.reason === 'ai' ? 'disputed' : 'unconfirmed'}">${esc(REASON[a.reason] || 'other')}</span>` : ''}
      <p class="muted small">${esc(a.createdAt.slice(0, 16).replace('T', ' '))} · ${a.summaryId ? `summary ${esc(a.summaryId.slice(0, 6))}` : `<a href="#queue/${esc(a.reportId)}">report ${esc(a.reportId.slice(0, 6))}</a>`}${a.contact ? ' · contact provided' : ''}</p>
      <div class="redaction-preview">${esc(a.text)}</div>
      <div class="choices" style="margin-top:8px"><label><input type="radio" name="o" value="upheld"> Uphold</label><label><input type="radio" name="o" value="denied"> Deny</label></div>
      <label>Resolution (explain your reasoning)</label><textarea name="res"></textarea>
      ${a.kind === 'dispute' ? '<label>Public correction text (if upheld)</label><input type="text" name="corr" maxlength="600"><label class="check"><input type="checkbox" name="closeai"> Remove the public "possible AI" flag option from this summary (stops re-flagging after your decision)</label>' : ''}
      <button class="btn">Resolve</button></form>`).join('') : '<p class="muted">Nothing open.</p>'}`;
  app.querySelectorAll('[data-appeal]').forEach((f) => f.onsubmit = (e) => {
    e.preventDefault();
    act(`/api/review/appeals/${f.dataset.appeal}/resolve`, { outcome: f.querySelector('input[name=o]:checked')?.value, resolution: f.res.value, correctionText: f.corr?.value, closeAiFlag: f.closeai?.checked }, 'Resolved');
  });
}

// ------------------------------------------------------------------------------- admin
const accountHtml = () => {
  const left = Q.me.recoveryCodesLeft ?? 0;
  const low = Q.me.twoFactor && left <= 2;
  return `<h2>Your account</h2>
    <form id="pwf" class="card" style="max-width:420px"><label for="cur">Current password</label><input type="password" id="cur" autocomplete="current-password">
      <label for="nxt">New password (14+ characters)</label><input type="password" id="nxt" autocomplete="new-password">
      <button class="btn">Change password</button><p class="muted small">Changing it signs you out everywhere else.</p></form>
    <div class="card" style="max-width:420px">
      <h3 style="margin-top:0">Recovery codes</h3>
      ${Q.me.twoFactor
        ? `<p class="muted small">If you lose your authenticator, a recovery code gets you back in. Each one works once.</p>
           <p class="small ${low ? 'error' : 'muted'}"><strong>${left}</strong> code${left === 1 ? '' : 's'} left.${low ? ' Generate a fresh set soon.' : ''}</p>
           <form id="rcf"><label for="rcpw" class="small">Confirm your password to generate a new set</label>
             <input type="password" id="rcpw" autocomplete="current-password">
             <button class="btn secondary">Generate new recovery codes</button>
             <p class="muted small">This replaces any codes you have now — the old ones stop working immediately.</p></form>
           <div id="rcout"></div>`
        : `<p class="muted small">Two-factor sign-in isn't on for your account yet. Ask an admin to run <code>cf enroll-totp ${esc(Q.me.username)}</code> — recovery codes are issued with it.</p>`}
    </div>
    <div class="card" style="max-width:420px"><h3 style="margin-top:0">This session</h3>
      <button class="btn secondary" id="logout-all-acct">Sign out everywhere</button>
      <p class="muted small">Ends every session on every device, including this one.</p></div>`;
};
function bindAccount() {
  document.getElementById('pwf').onsubmit = (e) => { e.preventDefault(); act('/api/review/password', { current: val('cur'), next: val('nxt') }, 'Password changed'); };
  const rcf = document.getElementById('rcf');
  if (rcf) rcf.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const { codes } = await api('/api/review/recovery-codes', { method: 'POST', body: { current: val('rcpw') } });
      document.getElementById('rcpw').value = '';
      showRecoveryCodes(codes);
    } catch (ex) { toast(ex.message); }
  };
  const loaAcct = document.getElementById('logout-all-acct');
  if (loaAcct) loaAcct.onclick = async () => { if (confirm('Sign out of every device, including this one?')) { await api('/api/review/logout-all', { method: 'POST' }); location.reload(); } };
}
function showRecoveryCodes(codes) {
  const text = codes.join('\n');
  const out = document.getElementById('rcout');
  out.innerHTML = `<div class="card" style="border-width:2px;margin-top:12px">
    <p class="small"><strong>Save these now — they won't be shown again.</strong> Each code works once. Keep them somewhere safe and offline: a password manager, or printed and locked away.</p>
    <pre class="code" dir="ltr" style="user-select:all;white-space:pre-wrap">${codes.map(esc).join('\n')}</pre>
    <div class="row"><button class="btn secondary" id="rccopy">Copy</button><button class="btn secondary" id="rcdl">Download .txt</button></div></div>`;
  document.getElementById('rccopy').onclick = () => navigator.clipboard?.writeText(text).then(() => toast('Copied'), () => toast('Copy failed'));
  document.getElementById('rcdl').onclick = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text + '\n'], { type: 'text/plain' }));
    a.download = 'common-front-recovery-codes.txt'; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
}
async function viewAdmin() {
  if (Q.me.role !== 'admin') { app.innerHTML = `<h1>Account</h1>${accountHtml()}`; bindAccount(); return; }
  const [audit, vols] = await Promise.all([api('/api/review/audit'), api('/api/review/volunteers')]);
  const STATUS = { new: 'New', contacted: 'Contacted', accepted: 'Accepted', declined: 'Declined' };
  app.innerHTML = `<h1>Admin</h1>${accountHtml()}
    <h2>Reviewer applications</h2>
    <p class="muted">Encrypted at rest and deleted automatically. Opening this list is logged. Vet everyone in person or by video before running <code>cf add-reviewer</code>.</p>
    ${vols.length ? vols.map((v) => `<div class="card">
      <div class="row" style="justify-content:space-between"><strong>${esc(v.name)}</strong><span class="muted small">${esc(STATUS[v.status])} · received ${esc(v.createdAt.slice(0, 10))} · deleted by ${esc(v.deleteBy.slice(0, 10))}</span></div>
      <dl class="facts"><dt>Contact</dt><dd class="mono">${esc(v.contact)}</dd><dt>Areas</dt><dd>${esc(v.areas || '—')}</dd>
        <dt>Languages</dt><dd>${esc(v.languages.join(', ') || '—')}</dd><dt>Available</dt><dd>${esc(v.availability || '—')}</dd>
        <dt>Reference</dt><dd>${esc(v.vouch || '—')}</dd></dl>
      ${v.why ? `<p style="white-space:pre-wrap">${esc(v.why)}</p>` : ''}
      <div class="row">${['contacted', 'accepted', 'declined'].filter((x) => x !== v.status).map((x) => `<button class="btn secondary" data-vs="${esc(v.id)}" data-to="${x}">Mark ${STATUS[x].toLowerCase()}</button>`).join('')}
        <button class="btn danger" data-vd="${esc(v.id)}">Delete now</button></div></div>`).join('') : '<p class="muted">No applications.</p>'}
    <h2>Legal hold</h2>
    <p class="muted">Pauses automatic deletion for one report or summary. Needs a documented reason (e.g. a preservation letter), a second administrator to confirm, and expires within ${META.policy.retention.legalHoldMaxDays} days.</p>
    <form id="hf" class="card"><label>Report or summary ID</label><input type="text" id="ht"><label>Reason</label><input type="text" id="hr"><label>Days</label><input type="text" id="hd" value="30">
      <button class="btn">Propose hold</button></form>
    <form id="hc" class="card row"><input type="text" id="hid" placeholder="Hold ID to confirm" style="max-width:260px"><button class="btn secondary">Confirm hold</button></form>
    <h2>Audit log</h2><p class="muted small">Latest 500 entries. No report content is ever logged.</p>
    <table><thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Target</th></tr></thead><tbody>
    ${audit.map((e) => `<tr><td>${esc(e.at.slice(0, 19).replace('T', ' '))}</td><td>${esc(e.actor)}</td><td>${esc(e.action)}</td><td class="mono small">${esc(e.target)}</td></tr>`).join('')}</tbody></table>`;
  bindAccount();
  app.querySelectorAll('[data-vs]').forEach((b) => b.onclick = () => act(`/api/review/volunteers/${b.dataset.vs}/status`, { status: b.dataset.to }, 'Updated'));
  app.querySelectorAll('[data-vd]').forEach((b) => b.onclick = () => { if (confirm('Delete this application now? This cannot be undone.')) act(`/api/review/volunteers/${b.dataset.vd}/delete`, {}, 'Deleted'); });
  document.getElementById('hf').onsubmit = async (e) => { e.preventDefault(); try { const h = await api('/api/review/holds', { method: 'POST', body: { targetId: val('ht'), reason: val('hr'), days: Number(val('hd')) } }); toast(`Hold ${h.id} proposed; another admin must confirm`); } catch (ex) { toast(ex.message); } };
  document.getElementById('hc').onsubmit = (e) => { e.preventDefault(); act(`/api/review/holds/${val('hid')}/confirm`, {}, 'Hold confirmed'); };
}

// This module is only ever served to an authenticated reviewer, so it boots straight
// into the console. If the session is gone by the time it runs, reload to the shell's sign-in.
(async () => {
  try {
    META = await baseApi('/api/meta');
    const me = await api('/api/review/me'); dutyOn = me.onDuty;
    start();
  } catch { location.reload(); }
})();
