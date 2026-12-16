// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-http-'));
process.env.MASTER_KEY_HEX = 'b'.repeat(64);
process.env.POW_DIFFICULTY_BITS = '8';

const { createServer } = await import('../server/index.js');
const { Store } = await import('../server/store.js');
const { hashPassword } = await import('../server/crypto.js');
const gh = await import('../shared/geohash.js');

let server, base;
before(async () => {
  const store = new Store();
  store.data.reviewers.rev = { username: 'rev', role: 'reviewer', passwordHash: hashPassword('a-long-test-password'), active: true };
  server = createServer(store);
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

async function pow() {
  const { challenge, difficulty } = await (await fetch(base + '/api/pow')).json();
  for (let n = 0; ; n++) {
    const h = crypto.createHash('sha256').update(`${challenge}:${n.toString(36)}`).digest();
    let z = 0; for (const b of h) { if (b === 0) { z += 8; continue; } z += Math.clz32(b) - 24; break; }
    if (z >= difficulty) return { challenge, nonce: n.toString(36) };
  }
}

test('security headers and no third-party sources', async () => {
  const r = await fetch(base + '/');
  const csp = r.headers.get('content-security-policy');
  assert.match(csp, /script-src 'self'(;|$)/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
});

test('report submission requires proof of work; receipt grants status; SSE delivers snapshot', async () => {
  const body = {
    firsthand: true, noPrivateIndividuals: true, occurredAt: new Date().toISOString(), cell: gh.encode(38.88, -77.10, 6), jurisdiction: 'US-VA',
    salute: { size: '2-5', direction: 'unknown', vehicles: 'unknown', equipment: [], activity: { category: 'intimidation', description: 'Two people in matching jackets followed and shouted at a family outside the market.' }, unit: { kind: 'group', subjectId: 'unlisted' } },
  };
  const bad = await fetch(base + '/api/reports', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal(bad.status, 429);
  const ok = await fetch(base + '/api/reports', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, pow: await pow() }) });
  const { receipt } = await ok.json();
  assert.equal(ok.status, 200);
  const st = await (await fetch(base + '/api/status', { headers: { 'X-Receipt': receipt } })).json();
  assert.equal(st.status, 'submitted');

  const ctrl = new AbortController();
  const sse = await fetch(base + '/api/alerts/stream', { signal: ctrl.signal });
  assert.equal(sse.headers.get('content-type'), 'text/event-stream');
  const { value } = await sse.body.getReader().read();
  assert.match(Buffer.from(value).toString(), /event: snapshot/);
  ctrl.abort();
});

test('reviewer endpoints need a session and the CSRF header', async () => {
  assert.equal((await fetch(base + '/api/review/queue')).status, 401);
  const login = await fetch(base + '/api/review/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'rev', password: 'a-long-test-password' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  assert.match(login.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  assert.equal((await fetch(base + '/api/review/queue', { headers: { Cookie: cookie } })).status, 200);
  const noHeader = await fetch(base + '/api/review/holds', { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(noHeader.status, 403);
});

test('reviewer presence: count-only, needs a session, never exposed publicly', async () => {
  // Gated like every other reviewer route.
  assert.equal((await fetch(base + '/api/review/presence')).status, 401);

  const login = await fetch(base + '/api/review/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'rev', password: 'a-long-test-password' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const H = { Cookie: cookie, 'X-Common-Front': '1' };

  // Signed in but off duty -> not counted.
  let pres = await (await fetch(base + '/api/review/presence', { headers: H })).json();
  assert.equal(pres.count, 0, 'off-duty reviewer is not counted');
  assert.equal(pres.staffed, false);

  // On duty -> counted, and surfaced on the queue payload.
  await fetch(base + '/api/review/duty', { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ on: true }) });
  pres = await (await fetch(base + '/api/review/presence', { headers: H })).json();
  assert.equal(pres.count, 1, 'on-duty, reachable reviewer is counted');
  assert.equal(pres.staffed, true);
  const q = await (await fetch(base + '/api/review/queue', { headers: H })).json();
  assert.equal(q.onDutyCount, 1, 'queue carries the live count for the console header');

  // The EXACT count must never leak to the public surface (only a boolean "staffed").
  for (const pub of ['/api/pulse', '/api/alerts/staffing']) {
    const j = await (await fetch(base + pub)).json();
    const keys = JSON.stringify(j);
    assert.ok(!/onDutyCount|"count"/.test(keys), `${pub} must not expose a reviewer count`);
    if ('staffed' in j) assert.equal(typeof j.staffed, 'boolean', `${pub} staffed stays a boolean`);
  }

  // Leave the shared store as we found it for later tests.
  await fetch(base + '/api/review/duty', { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ on: false }) });
});

test('/go/<key> redirects to an allowlisted URL; unknown key 404s', async () => {
  const eff = await fetch(base + '/go/eff', { redirect: 'manual' });
  assert.equal(eff.status, 302);
  assert.equal(eff.headers.get('location'), 'https://ssd.eff.org');
  assert.equal((await fetch(base + '/go/nope', { redirect: 'manual' })).status, 404);
});

test('browser proof-of-work hash matches node sha256', async () => {
  const src = fs.readFileSync(new URL('../public/js/pow-worker.js', import.meta.url), 'utf8');
  const posted = [];
  const self = { postMessage: (m) => posted.push(m) };
  new Function('self', 'TextEncoder', src)(self, TextEncoder);
  self.onmessage({ data: { challenge: 'abc.def.123', difficulty: 10 } });
  const h = crypto.createHash('sha256').update(`abc.def.123:${posted[0].nonce}`).digest();
  assert.ok(h[0] === 0 && h[1] < 64, 'worker-found nonce satisfies difficulty under real SHA-256');
});

test('a repeated X-Idempotency-Key returns the same receipt, not a second report', async () => {
  const body = {
    firsthand: true, noPrivateIndividuals: true, occurredAt: new Date().toISOString(), cell: gh.encode(38.88, -77.10, 6), jurisdiction: 'US-VA',
    salute: { size: '2-5', direction: 'unknown', vehicles: 'unknown', equipment: [], activity: { category: 'intimidation', description: 'A queued report replayed after the connection dropped mid-submit, same idempotency key.' }, unit: { kind: 'group', subjectId: 'unlisted' } },
  };
  const key = 'idem-' + crypto.randomUUID();
  const post = async (idem) => (await fetch(base + '/api/reports', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(idem ? { 'X-Idempotency-Key': idem } : {}) },
    body: JSON.stringify({ ...body, pow: await pow() }),
  })).json();

  const first = await post(key);
  assert.ok(first.receipt);
  const replay = await post(key);                 // same key, fresh PoW (as a real flush would)
  assert.equal(replay.receipt, first.receipt, 'replay returns the same receipt');
  assert.equal(replay.id, first.id, 'and the same report id — no second report');

  const other = await post('idem-' + crypto.randomUUID());
  assert.notEqual(other.receipt, first.receipt, 'a different key creates a distinct report');
});
