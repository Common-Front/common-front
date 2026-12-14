// SPDX-License-Identifier: AGPL-3.0-or-later
// Public transparency dashboard. Reads only the open, unauthenticated endpoints
// (/api/transparency, /api/pulse, /api/stats) and renders them. No tracking, no
// writes, nothing sensitive: these are counts of activity, never records of people.
const $ = (id) => document.getElementById(id);

const fmt = (n) => (n == null ? '—' : Number(n).toLocaleString());
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};
// Turn a counter key like "alerts.created" into "Alerts created".
const humanize = (k) => {
  const s = k.replace(/[._]+/g, ' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

/** One stat card: big number, label, optional note. valueNode lets the staffed card style its value. */
function statCard(valueText, label, note, { valueNode, sub } = {}) {
  const card = el('div', 'card stat');
  const n = valueNode || el('div', sub ? 'n sub' : 'n', valueText);
  if (!valueNode) n.className = sub ? 'n sub' : 'n';
  card.append(n, el('div', 'k', label));
  if (note) card.append(el('div', 'note', note));
  return card;
}

function renderNow(t, p) {
  const wrap = $('now');
  wrap.textContent = '';

  // Staffed — styled value (caution-tape yellow when on duty).
  const sv = el('span', p.staffed ? 'staffed-yes' : 'staffed-no', p.staffed ? 'On duty' : 'Off duty');
  const svWrap = el('div', 'n sub');
  svWrap.append(sv);
  wrap.append(statCard(null, 'Reviewers right now', 'Someone is on hand to screen and retract live alerts', { valueNode: svWrap }));

  wrap.append(statCard(fmt(p.watching), 'Watching an area', p.watching == null ? 'Below the reporting threshold' : 'Devices subscribed to live alerts'));
  wrap.append(statCard(fmt(p.verified), 'Verified summaries', 'Published incidents that passed review', { sub: true }));
  wrap.append(statCard(fmt(t.open.reports), 'Awaiting review', 'Reports in the queue or under appeal'));
  wrap.append(statCard(fmt(t.open.appeals), 'Open disputes', 'Appeals and disputes still open'));
  wrap.append(statCard(fmt(t.open.activeLegalHolds), 'Active legal holds', 'Reports preserved under a confirmed hold'));
  wrap.append(statCard(fmt(t.storedEvidenceFiles), 'Raw evidence files', 'Encrypted originals awaiting or in review', { sub: true }));
  wrap.append(statCard(fmt(t.communityResources), 'Community resources', 'Published, reviewer-verified listings', { sub: true }));
  wrap.append(statCard(fmt(t.open.resourceSuggestions), 'Resource suggestions', 'Community submissions in the queue', { sub: true }));
  wrap.append(statCard(fmt(t.cameras), 'Surveillance cameras', 'Fixed cameras mapped (OSM + verified community)', { sub: true }));
}

function renderRecord(t) {
  const wrap = $('record');
  wrap.textContent = '';

  // Coverage.
  if (t.coverage && t.coverage.pct != null) {
    wrap.append(statCard(t.coverage.pct + '%', 'Area coverage', `Share of the service area with a report in the last ${t.coverage.days} days`));
  } else {
    wrap.append(statCard('Building…', 'Area coverage', 'Not yet a full lagged window of data', { sub: true }));
  }

  const rec = t.record || {};
  wrap.append(statCard(fmt(rec.seq), 'Public record entries', 'Signed, hash-chained events'));

  // Record head hash — short, mono.
  const headShort = rec.head ? String(rec.head).slice(0, 16) + '…' : '—';
  const hv = el('div', 'n sub');
  hv.append(el('span', 'hashline', headShort));
  wrap.append(statCard(null, 'Record head', 'Tamper-evident chain tip · verify it yourself', { valueNode: hv }));

  // Last-30-days record activity.
  const ra = t.recordActivity || { published: 0, corrected: 0, retracted: 0, days: 30 };
  wrap.append(statCard(fmt(ra.published), `Published · last ${ra.days} days`, `${fmt(ra.corrected)} corrected · ${fmt(ra.retracted)} retracted`, { sub: true }));
}

function renderCounters(t) {
  const tbody = $('counters').querySelector('tbody');
  tbody.textContent = '';
  const entries = Object.entries(t.counters || {}).sort((a, b) => a[0].localeCompare(b[0]));
  if (!entries.length) {
    const tr = el('tr'); tr.append(el('td', 'muted', 'No activity recorded yet.')); tbody.append(tr); return;
  }
  for (const [k, v] of entries) {
    const tr = el('tr');
    tr.append(el('td', null, humanize(k)));
    tr.append(el('td', 'v', fmt(v)));
    tbody.append(tr);
  }
}

function renderIncidents(rows) {
  const wrap = $('incidents');
  wrap.textContent = '';
  if (!Array.isArray(rows) || !rows.length) {
    wrap.append(el('p', 'muted', 'No published incidents yet.'));
    return;
  }
  const table = el('table', 'kv');
  const tb = el('tbody');
  for (const r of rows.slice(0, 15)) {
    const tr = el('tr');
    const left = el('td');
    left.append(document.createTextNode(r.subject));
    left.append(el('span', 'muted small', `  · ${r.month}`));
    tr.append(left);
    tr.append(el('td', 'v', fmt(r.incidents)));
    tb.append(tr);
  }
  table.append(tb);
  wrap.append(table);
  if (rows.length > 15) wrap.append(el('p', 'muted small', `+ ${rows.length - 15} more subject-months`));
}

async function load() {
  const getJSON = async (path) => {
    const res = await fetch(path, { headers: { 'X-Common-Front': '1' } });
    if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
    return res.json();
  };
  try {
    const [t, p, stats] = await Promise.all([
      getJSON('/api/transparency'),
      getJSON('/api/pulse'),
      getJSON('/api/stats'),
    ]);
    renderNow(t, p);
    renderRecord(t);
    renderCounters(t);
    renderIncidents(stats);
    $('asof').textContent = 'Live · fetched ' + new Date().toLocaleString();
    $('error').hidden = true;
  } catch (e) {
    const box = $('error');
    box.hidden = false;
    box.textContent = 'Could not load live figures (' + e.message + '). They may be momentarily unavailable — try reloading.';
    $('asof').textContent = '';
  }
}

load();
// Refresh on return to the tab, so an open dashboard stays current without polling.
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
