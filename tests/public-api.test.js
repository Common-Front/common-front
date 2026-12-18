// SPDX-License-Identifier: AGPL-3.0-or-later
// Guards the public /api/v1 contract: the public projections must not grow new fields (a field
// leak would widen what leaves the server without a reviewer login), and the v1 routes must carry
// CORS and expose nothing beyond those projections. See docs/PUBLIC_API.md.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-v1-'));
process.env.MASTER_KEY_HEX = 'c'.repeat(64);

const { publicAlert } = await import('../server/alerts.js');
const { publicSummary } = await import('../server/domain.js');
const { createServer } = await import('../server/index.js');
const { Store } = await import('../server/store.js');

// ---- frozen key sets: adding a field here is a deliberate contract change; leaking one fails. ----
const ALERT_KEYS = ['id', 'cell', 'status', 'subject', 'category', 'size', 'reportCount', 'screened', 'verified', 'firstReportedAt', 'updatedAt', 'expiresAt', 'witnessCall', 'retractionReason'].sort();
const SUMMARY_KEYS = ['id', 'cell', 'areaLabel', 'jurisdiction', 'date', 'partOfDay', 'subject', 'category', 'size', 'equipment', 'direction', 'summaryText', 'verifiedFields', 'corroboration', 'images', 'status', 'corrections', 'disputed', 'aiFlagOpen', 'publishedAt'].sort();

// internal objects carry secrets the public must never see; stuff them with extras and confirm none leak.
const INTERNAL_ALERT = {
  id: 'a1', cell: 'dqcjr', status: 'verified', subject: 'ICE', category: 'patrol', size: 'small',
  reportCount: 3, screenedBy: 'rev', firstReportedAt: '2026-11-15T12:00:00Z', updatedAt: '2026-11-15T12:00:00Z', expiresAt: '2999-01-01T00:00:00Z', retractionReason: null,
  reportIds: ['r1', 'r2'], subjectKey: 'ice', screenedByIp: '1.2.3.4', notes: 'internal',
};
const INTERNAL_SUMMARY = {
  id: 's1', cell: 'dqcjr', areaLabel: 'DC', jurisdiction: 'US-DC', date: '2026-11-15', partOfDay: 'afternoon',
  subject: { kind: 'agency', label: 'ICE', internalId: 'secret' }, category: 'patrol', size: 'small', equipment: [],
  direction: 'n', summaryText: 'x', verifiedFields: [], corroboration: 1, images: ['e1'], status: 'published',
  corrections: [], disputed: false, aiFlagOpen: false, publishAfter: '2020-01-01T00:00:00Z',
  reportIds: ['r1'], evidenceIds: ['e1'], review: { claimedBy: 'rev', reason: 'secret' }, draftedBy: 'rev',
};

test('publicAlert exposes exactly the frozen key set and leaks no internal field', () => {
  const out = publicAlert(INTERNAL_ALERT);
  assert.deepEqual(Object.keys(out).sort(), ALERT_KEYS);
  for (const leak of ['reportIds', 'subjectKey', 'screenedByIp', 'notes', 'screenedBy']) assert.ok(!(leak in out), `leaked ${leak}`);
  if (out.witnessCall) for (const leak of ['openedBy', 'auto']) assert.ok(!(leak in out.witnessCall), `witnessCall leaked ${leak}`);
});

test('publicSummary exposes exactly the frozen key set and leaks no internal field', () => {
  const out = publicSummary(INTERNAL_SUMMARY);
  assert.deepEqual(Object.keys(out).sort(), SUMMARY_KEYS);
  for (const leak of ['reportIds', 'evidenceIds', 'review', 'draftedBy', 'publishAfter']) assert.ok(!(leak in out), `leaked ${leak}`);
  assert.deepEqual(Object.keys(out.subject).sort(), ['kind', 'label'], 'subject sub-object must not leak internalId');
});

let server, base;
before(async () => {
  const store = new Store();
  store.data.summaries.s1 = { ...INTERNAL_SUMMARY };
  store.data.alerts.a1 = { ...INTERNAL_ALERT, reportIds: ['r1'] };
  server = createServer(store);
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test('/api/v1 reads are CORS-enabled and carry only public fields', async () => {
  const r = await fetch(base + '/api/v1/summaries');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('access-control-allow-origin'), '*');
  assert.match(r.headers.get('cache-control') || '', /max-age/);
  const list = await r.json();
  assert.equal(list.length, 1);
  assert.deepEqual(Object.keys(list[0]).sort(), SUMMARY_KEYS);

  const a = await (await fetch(base + '/api/v1/alerts/active')).json();
  assert.deepEqual(Object.keys(a[0]).sort(), ALERT_KEYS);
});

test('/api/v1 OPTIONS preflight returns 204 + CORS', async () => {
  const r = await fetch(base + '/api/v1/summaries', { method: 'OPTIONS' });
  assert.equal(r.status, 204);
  assert.equal(r.headers.get('access-control-allow-origin'), '*');
});

test('/api/v1/policy exposes config only, never secrets', async () => {
  const r = await fetch(base + '/api/v1/policy');
  assert.equal(r.status, 200);
  const body = await r.text();
  assert.ok(!/MASTER_KEY|masterKey|passwordHash|vapid|PRIVATE/i.test(body), 'policy must not contain secrets');
  const p = JSON.parse(body);
  assert.ok(p.serviceArea && p.policy, 'has serviceArea + policy');
});

test('/api/v1 unknown summary is 404', async () => {
  assert.equal((await fetch(base + '/api/v1/summaries/nope')).status, 404);
});

test('/api/v1/summaries paginates with ?limit + ?before and a Link header', async () => {
  const st = new Store();
  for (let i = 0; i < 3; i++) st.data.summaries['p' + i] = { ...INTERNAL_SUMMARY, id: 'p' + i, date: '2026-11-1' + i };
  const srv = createServer(st);
  await new Promise((r) => srv.listen(0, r));
  const b = `http://127.0.0.1:${srv.address().port}`;
  try {
    const r1 = await fetch(b + '/api/v1/summaries?limit=2');
    const page1 = await r1.json();
    assert.equal(page1.length, 2, 'first page honors limit');
    const link = r1.headers.get('link');
    assert.match(link || '', /rel="next"/, 'Link header advertises next page');
    const next = /<([^>]+)>/.exec(link)[1];
    const page2 = await (await fetch(b + next)).json();
    assert.equal(page2.length, 1, 'cursor returns the remainder');
    assert.notEqual(page1[0].id, page2[0].id, 'no overlap across pages');
  } finally { srv.close(); }
});
