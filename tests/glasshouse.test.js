// SPDX-License-Identifier: AGPL-3.0-or-later
// White-hat glasshouse + canary tripwire. See docs/SECURITY_GLASSHOUSE.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-hp-test-'));
process.env.MASTER_KEY_HEX = 'a'.repeat(64);

const { Store } = await import('../server/store.js');
const HP = await import('../server/glasshouse.js');

const freshStore = () => new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'cf-hp-s-')));
const mkReq = (pathname, { method = 'GET', headers = {} } = {}) =>
  ({ method, url: pathname, headers: { 'user-agent': 'sqlmap/1.0', ...headers }, socket: { remoteAddress: '203.0.113.7' } });
const mkRes = () => ({ writeHead(c, h) { this.code = c; this.headers = h || {}; return this; }, end(b) { this.body = b || ''; this.ended = true; return this; } });
const U = (pathname) => new URL('http://x' + pathname);
const onDuty = (s) => {
  s.data.reviewers.r1 = { username: 'r1', role: 'admin', onDuty: true };
  s.data.reviewerPushSubs.p1 = { id: 'p1', username: 'r1', endpoint: 'https://fcm.googleapis.com/fcm/send/r1', keys: { p256dh: 'k', auth: 'z' } };
};
const counter = () => { const o = { n: 0, fetch: async () => { o.n++; return { ok: true, status: 201 }; } }; return o; };

test('ensureCanaries generates three stable per-node tokens', () => {
  const s = freshStore();
  const c1 = HP.ensureCanaries(s);
  assert.equal(c1.length, 3);
  assert.deepEqual(HP.ensureCanaries(s), c1); // stable across calls
  assert.ok(c1.every((t) => typeof t === 'string' && t.length > 12));
});

test('a scanner probe is served a decoy and logged low severity, never alerts', async () => {
  const s = freshStore(); onDuty(s); const c = counter();
  const res = mkRes();
  const handled = await HP.handle(s, mkReq('/.env'), res, U('/.env'), c.fetch);
  assert.equal(handled, true);
  assert.equal(res.code, 200);
  assert.match(res.body, /CF_ADMIN_TOKEN=/); // the decoy embeds a canary
  const log = HP.glasshouseLog(s);
  assert.equal(log.counts.total, 1);
  assert.equal(log.hits[0].severity, 'low');
  assert.equal(c.n, 0); // noise never buzzes
});

test('a trap bait path is high severity and buzzes on-duty reviewers', async () => {
  const s = freshStore(); onDuty(s); const c = counter();
  const handled = await HP.handle(s, mkReq('/api/internal/backup'), mkRes(), U('/api/internal/backup'), c.fetch);
  assert.equal(handled, true);
  const log = HP.glasshouseLog(s);
  assert.equal(log.hits[0].severity, 'high');
  assert.equal(log.counts.high, 1);
  assert.equal(c.n, 1);
});

test('a planted canary used on a request is critical, alerts, and does not short-circuit routing', async () => {
  const s = freshStore(); onDuty(s); const c = counter();
  const [, adminToken] = HP.ensureCanaries(s);
  const res = mkRes();
  const handled = await HP.handle(s, mkReq('/api/summaries', { headers: { authorization: 'Bearer ' + adminToken } }), res, U('/api/summaries'), c.fetch);
  assert.equal(handled, false);      // routing continues; the fake token fails auth normally
  assert.notEqual(res.ended, true);  // the glasshouse served nothing
  const log = HP.glasshouseLog(s);
  assert.equal(log.counts.critical, 1);
  assert.equal(log.hits[0].canary, true);
  assert.equal(c.n, 1);
});

test('high-severity alerts dedupe within the window', async () => {
  const s = freshStore(); onDuty(s); const c = counter();
  await HP.handle(s, mkReq('/cf-ops'), mkRes(), U('/cf-ops'), c.fetch);
  await HP.handle(s, mkReq('/ops-console'), mkRes(), U('/ops-console'), c.fetch);
  assert.equal(c.n, 1); // the second high hit in-window does not re-buzz
});

test('a normal path is ignored entirely', async () => {
  const s = freshStore();
  const handled = await HP.handle(s, mkReq('/api/summaries'), mkRes(), U('/api/summaries'));
  assert.equal(handled, false);
  assert.equal(HP.glasshouseLog(s).counts.total, 0);
});

test('sweepGlasshouse drops hits past retention', async () => {
  const s = freshStore();
  await HP.handle(s, mkReq('/.env'), mkRes(), U('/.env'));
  const id = Object.keys(s.data.glasshouse)[0];
  s.data.glasshouse[id].at = new Date(Date.now() - 999 * 86400e3).toISOString();
  assert.equal(HP.sweepGlasshouse(s), 1);
  assert.equal(HP.glasshouseLog(s).counts.total, 0);
});
