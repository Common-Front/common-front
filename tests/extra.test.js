// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-extra-'));
process.env.MASTER_KEY_HEX = 'c'.repeat(64);
process.env.POW_DIFFICULTY_BITS = '4';
process.env.REQUIRE_TOTP = '1';
process.env.PUBLISH_IMAGES = '1';

const { totpAt, verifyTotp, newTotpSecret, hashPassword, encryptSmall } = await import('../server/crypto.js');
const { SqliteStore, openStore } = await import('../server/store.js');
const D = await import('../server/domain.js');
const A = await import('../server/alerts.js');
const gh = await import('../shared/geohash.js');
const { config } = await import('../server/config.js');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cf-x-'));
const input = (o = {}) => ({
  firsthand: true, noPrivateIndividuals: true, occurredAt: new Date(Date.now() - 5 * 60e3).toISOString(),
  cell: gh.encode(39.29, -76.61, 6), jurisdiction: 'US-MD',
  salute: { size: '2-5', direction: 'S', vehicles: '1', equipment: [], activity: { category: 'intimidation', description: 'Several people in matching shirts blocked the entrance and shouted at people.' }, unit: { kind: 'group', subjectId: 'unlisted' } }, ...o,
});

test('TOTP matches the RFC 6238 test vector and rejects replays', () => {
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; // ASCII "12345678901234567890"
  assert.equal(totpAt(secret, 1), '287082');            // T = 59 s
  assert.equal(totpAt(secret, 37037036), '081804');     // T = 1111111109 s
  const s = newTotpSecret();
  const now = Date.now(), code = totpAt(s, Math.floor(now / 30000));
  const step = verifyTotp(s, code, -1, now);
  assert.ok(step > 0);
  assert.equal(verifyTotp(s, code, step, now), -1, 'same code cannot be reused');
  assert.equal(verifyTotp(s, '000000x', -1, now), -1);
});

test('SQLite store persists incrementally, mirrors audit retention, and expires backups', () => {
  const dir = tmp();
  let s = new SqliteStore(dir);
  const { report } = D.createReport(s, input());
  s.save();
  s = new SqliteStore(dir);
  assert.ok(s.data.reports[report.id], 'report survives reopen');
  assert.equal(s.data.counters['reports.received'], 1);
  delete s.data.reports[report.id]; s.save();
  s = new SqliteStore(dir);
  assert.equal(s.data.reports[report.id], undefined, 'deletion persisted');
  // audit trimming
  s.data.audit = []; s.audit('x', 'y', 'z'); s.save();
  s = new SqliteStore(dir);
  assert.equal(s.data.audit.length, 1);
  // backups
  const b = s.backup(7);
  assert.ok(fs.existsSync(b.file));
  const old = path.join(dir, 'backups', 'db-old.sqlite');
  fs.writeFileSync(old, 'x'); const t = (Date.now() - 8 * 86400e3) / 1000; fs.utimesSync(old, t, t);
  assert.equal(s.backup(7).pruned, 1);
  assert.ok(!fs.existsSync(old));
});

test('JSON store migrates into SQLite and the plaintext file is removed', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'db.json'), JSON.stringify({ reports: { r1: { id: 'r1', status: 'submitted' } }, audit: [{ at: new Date().toISOString(), actor: 'a', action: 'b', target: 'c' }], counters: { n: 2 } }));
  const s = openStore(dir);
  assert.ok(s instanceof SqliteStore);
  assert.equal(s.data.reports.r1.status, 'submitted');
  assert.ok(!fs.existsSync(path.join(dir, 'db.json')));
  assert.equal(new SqliteStore(dir).data.counters.n, 2);
});

test('reports with unknown source (e.g. from before a restart) never count toward an automatic alert', () => {
  const s = new SqliteStore(tmp());
  // Listed agency so the auto-alert path runs (unlisted groups never auto-alert, see M8a);
  // this test is about source independence, not the subject.
  const listed = () => input({ salute: { ...input().salute, unit: { kind: 'agency', subjectId: 'ice' } } });
  const { report: r1 } = D.createReport(s, listed()); // no noteReportSource → unknown
  const { report: r2 } = D.createReport(s, listed());
  A.noteReportSource(r2.id, 'fresh-source');
  assert.equal(A.evaluateReport(s, r2), null);
  const { report: r3 } = D.createReport(s, listed());
  A.noteReportSource(r3.id, 'another-source');
  assert.equal(A.evaluateReport(s, r3).reportCount, 2, 'two known, different sources still alert');
  void r1;
});

test('HTTP: two-factor login, password change ends other sessions, staffing, approver image preview, dispute limits', async () => {
  const { createServer } = await import('../server/index.js');
  const store = new SqliteStore(tmp());
  const secret = newTotpSecret();
  for (const u of ['ann', 'ben']) store.data.reviewers[u] = { username: u, role: 'admin', passwordHash: hashPassword('a-long-test-password'), active: true, totpSecret: u === 'ann' ? encryptSmall(secret) : undefined };
  const server = createServer(store);
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (p, body, h = {}) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Common-Front': '1', ...h }, body: JSON.stringify(body) });
  try {
    assert.equal((await post('/api/review/login', { username: 'ben', password: 'a-long-test-password' })).status, 403, 'unenrolled reviewer blocked when 2FA required');
    assert.equal((await post('/api/review/login', { username: 'ann', password: 'a-long-test-password', code: '123456' })).status, 401);
    const code = () => totpAt(secret, Math.floor(Date.now() / 30000));
    const l1 = await post('/api/review/login', { username: 'ann', password: 'a-long-test-password', code: code() });
    assert.equal(l1.status, 200);
    const c1 = l1.headers.get('set-cookie').split(';')[0];
    // second session needs the next code (replay protection), so fake one by inserting directly
    const { hashToken } = await import('../server/crypto.js');
    store.data.sessions[hashToken('other-session-token-xx')] = { username: 'ann', expiresAt: new Date(Date.now() + 3600e3).toISOString() };
    assert.equal((await post('/api/review/password', { current: 'a-long-test-password', next: 'another-long-password!' }, { Cookie: c1 })).status, 200);
    assert.equal(store.data.sessions[hashToken('other-session-token-xx')], undefined, 'other session ended');
    assert.equal((await fetch(base + '/api/review/me', { headers: { Cookie: c1 } })).status, 200, 'current session kept');

    assert.equal((await (await fetch(base + '/api/alerts/staffing')).json()).staffed, false);
    await post('/api/review/duty', { on: true }, { Cookie: c1 });
    assert.equal((await (await fetch(base + '/api/alerts/staffing')).json()).staffed, true);

    // approver can preview a redacted image before approval
    const { report } = D.createReport(store, input());
    D.claimReport(store, { username: 'ben' }, report, { conflictDeclaration: true });
    D.addEvidence(store, report, { mime: 'image/png', buf: Buffer.from('89504e470d0a1a0a00', 'hex') });
    D.decide(store, { username: 'ben' }, report, { decision: 'verify', basis: 'evidence', fieldVerification: { activity: true } });
    const sum = D.draftSummary(store, { username: 'ben' }, { reportIds: [report.id], areaLabel: 'The Loop', summaryText: 'A group in matching shirts blocked a building entrance and shouted at people entering it.' });
    D.addRedactedImage(store, { username: 'ben' }, sum, Buffer.from('89504e470d0a1a0a0001', 'hex'), 'image/png');
    const img = await fetch(`${base}/api/review/summaries/${sum.id}/image/0`, { headers: { Cookie: c1 } });
    assert.equal(img.status, 200);
    assert.equal(img.headers.get('content-type'), 'image/png');
    assert.equal((await fetch(`${base}/api/summaries/${sum.id}/image/0`)).status, 404, 'not public before approval');

    // dispute limit: 5 per day per connection
    D.approveSummary(store, { username: 'ann' }, sum);
    let last;
    for (let i = 0; i < 6; i++) last = await post(`/api/summaries/${sum.id}/dispute`, { text: 'short' });
    assert.equal(last.status, 429);
  } finally { server.close(); }
});

test('video metadata (GPS, device) is stripped and a "no sound" video loses its audio track', async (t) => {
  process.env.FFMPEG_NET_ISOLATION = 'off'; // this test exercises stripping, not the M7 network isolation
  const { stripAV, ffmpegAvailable } = await import('../server/avstrip.js');
  if (!(await ffmpegAvailable())) return t.skip('ffmpeg not installed');
  const { execFileSync } = await import('node:child_process');
  const dir = tmp(), src = path.join(dir, 'src.mp4');
  execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=64x64:rate=5:duration=1', '-f', 'lavfi', '-i', 'sine=duration=1',
    '-shortest', '-c:v', 'mpeg4', '-c:a', 'aac', '-metadata', 'location=+40.7128-074.0060/', '-metadata', 'make=TestPhone', '-metadata', 'model=X1', src]);
  const probe = (f) => JSON.parse(execFileSync('ffprobe', ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', f]).toString());
  assert.match(JSON.stringify(probe(src).format.tags), /40\.7128/);
  const cleaned = await stripAV(fs.readFileSync(src), 'video/mp4');
  fs.writeFileSync(path.join(dir, 'a.mp4'), cleaned);
  const p = probe(path.join(dir, 'a.mp4'));
  assert.doesNotMatch(JSON.stringify(p), /40\.7128|TestPhone|X1/);
  assert.ok(p.streams.some((s) => s.codec_type === 'audio'));
  const silent = await stripAV(fs.readFileSync(src), 'video/mp4', { dropAudio: true });
  fs.writeFileSync(path.join(dir, 'b.mp4'), silent);
  assert.ok(!probe(path.join(dir, 'b.mp4')).streams.some((s) => s.codec_type === 'audio'), 'audio removed');
});

test('reviewer applications are encrypted, listed for admins and deleted on schedule', async () => {
  const { Store } = await import('../server/store.js');
  const V = await import('../server/volunteers.js');
  const os = await import('node:os'); const fs = await import('node:fs'); const path = await import('node:path');
  const s = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'cf-vol-')));
  assert.throws(() => V.createVolunteer(s, { name: 'Sam', contact: 'sam.01', adult: true }), /confirm/);
  const v = V.createVolunteer(s, { name: 'Sam', contact: 'sam.01', areas: 'Frederick County', languages: ['es', 'xx'], adult: true, agree: true });
  assert.ok(!JSON.stringify(s.data.volunteers).includes('sam.01'), 'contact must not be stored in the clear');
  assert.deepEqual(v.languages, ['es']);
  const [listed] = V.listVolunteers(s);
  assert.equal(listed.contact, 'sam.01'); assert.equal(listed.areas, 'Frederick County');
  V.setVolunteerStatus(s, { username: 'admin1' }, v, 'declined');
  assert.equal(V.sweepVolunteers(s, Date.now() + 13 * 86400e3), 0);
  assert.equal(V.sweepVolunteers(s, Date.now() + 15 * 86400e3), 1);
});

test('taking over a claim: admins any time, others only once it is stale', async () => {
  const { openStore } = await import('../server/store.js');
  const D = await import('../server/domain.js');
  const fs = await import('node:fs'); const os = await import('node:os'); const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-take-'));
  const store = openStore(dir);
  const report = { id: 'r1', status: 'in_review', review: { claimedBy: 'ann', claimedAt: new Date().toISOString(), notes: [] } };
  assert.throws(() => D.claimReport(store, { username: 'ben', role: 'reviewer' }, report, { conflictDeclaration: true }), /Claimed by ann/);
  D.claimReport(store, { username: 'cat', role: 'admin' }, report, { conflictDeclaration: true });
  assert.equal(report.review.claimedBy, 'cat');
  report.review.claimedAt = new Date(Date.now() - 25 * 3600e3).toISOString();
  D.claimReport(store, { username: 'ben', role: 'reviewer' }, report, { conflictDeclaration: true });
  assert.equal(report.review.claimedBy, 'ben');
  assert.ok(store.data.audit.some((e) => e.action === 'report.takeover' && e.target === 'r1 from cat'));
});

test('recovery codes: one-time use, case/format tolerant, regeneration invalidates old', () => {
  const r = { username: 'max', role: 'admin', active: true };
  const codes = D.generateRecoveryCodes(r);
  assert.equal(codes.length, D.RECOVERY_CODE_COUNT);
  assert.equal(D.recoveryCodesLeft(r), D.RECOVERY_CODE_COUNT);
  assert.ok(/^[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$/.test(codes[0]), 'readable XXXXX-XXXXX format');

  // Accepts the code lowercased, without the dash, with stray spaces.
  const messy = ' ' + codes[0].toLowerCase().replace('-', '') + ' ';
  assert.equal(D.useRecoveryCode(r, messy), true);
  assert.equal(D.recoveryCodesLeft(r), D.RECOVERY_CODE_COUNT - 1);

  // A spent code cannot be reused.
  assert.equal(D.useRecoveryCode(r, codes[0]), false);
  // A wrong code is rejected.
  assert.equal(D.useRecoveryCode(r, 'AAAAA-BBBBB'), false);

  // Regenerating replaces the set; old codes stop working, new ones work.
  const fresh = D.generateRecoveryCodes(r);
  assert.equal(D.recoveryCodesLeft(r), D.RECOVERY_CODE_COUNT);
  assert.equal(D.useRecoveryCode(r, codes[1]), false, 'old code invalid after regen');
  assert.equal(D.useRecoveryCode(r, fresh[0]), true);

  // All codes in a set are distinct.
  assert.equal(new Set(fresh).size, fresh.length);
});

test('a lost authenticator can be recovered with a recovery code at login', async () => {
  const store = openStore();
  const secret = newTotpSecret();
  store.data.reviewers.rosa = {
    username: 'rosa', role: 'reviewer', active: true,
    passwordHash: hashPassword('correct horse battery staple'),
    totpSecret: encryptSmall(secret), totpLastStep: -1,
  };
  const codes = D.generateRecoveryCodes(store.data.reviewers.rosa);

  const srv = (await import('../server/index.js')).createServer(store);
  await new Promise((r) => srv.listen(0, r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const login = (code) => fetch(base + '/api/review/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'rosa', password: 'correct horse battery staple', code }),
  });
  try {
    // Wrong value in the code field fails; a real recovery code signs in and is then spent.
    assert.equal((await login('000000')).status, 401);
    assert.equal((await login(codes[0])).status, 200);
    assert.equal(D.recoveryCodesLeft(store.data.reviewers.rosa), codes.length - 1);
    assert.equal((await login(codes[0])).status, 401, 'a recovery code works only once');
    // A still-unused code continues to work.
    assert.equal((await login(codes[1])).status, 200);
  } finally {
    srv.close();
  }
});

test('public transparency page is served at /transparency and reads only public endpoints', async () => {
  const { createServer } = await import('../server/index.js');
  const store = new SqliteStore(fs.mkdtempSync(path.join(os.tmpdir(), 'cf-tp-')));
  const server = createServer(store);
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = (p) => fetch(base + p, { headers: { 'X-Common-Front': '1' } });
  try {
    const page = await get('/transparency');
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type') || '', /text\/html/);
    const html = await page.text();
    assert.match(html, /<h1>Transparency<\/h1>/);
    assert.match(html, /\/js\/transparency\.js/);
    // The clean route and the file both resolve, and the script asset serves as JS.
    assert.equal((await get('/transparency.html')).status, 200);
    const js = await get('/js/transparency.js');
    assert.equal(js.status, 200);
    assert.match(js.headers.get('content-type') || '', /javascript/);
    // The three endpoints the page depends on are public (no auth) and return JSON.
    for (const path of ['/api/transparency', '/api/pulse', '/api/stats']) {
      const r = await get(path);
      assert.equal(r.status, 200, path);
      await r.json();
    }
  } finally {
    server.close();
  }
});

test('operator dashboard: the console bundle carries it, stays reviewer-gated, and the queue payload has the fields it reads', async () => {
  const { createServer } = await import('../server/index.js');
  const store = new SqliteStore(fs.mkdtempSync(path.join(os.tmpdir(), 'cf-dash-')));
  const secret = newTotpSecret();
  store.data.reviewers['dot'] = { username: 'dot', role: 'admin', passwordHash: hashPassword('a-long-test-password'), active: true, totpSecret: encryptSmall(secret) };
  const server = createServer(store);
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    // Gated: the workflow bundle is a 404 without a session.
    assert.equal((await fetch(base + '/api/review/app.js')).status, 404, 'bundle hidden without sign-in');

    const code = totpAt(secret, Math.floor(Date.now() / 30000));
    const login = await fetch(base + '/api/review/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Common-Front': '1' }, body: JSON.stringify({ username: 'dot', password: 'a-long-test-password', code }) });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const authed = (p) => fetch(base + p, { headers: { Cookie: cookie, 'X-Common-Front': '1' } });

    // The signed-in bundle contains the dashboard view and is wired into the router.
    const bundle = await authed('/api/review/app.js');
    assert.equal(bundle.status, 200);
    const js = await bundle.text();
    assert.match(js, /function viewDashboard\(/);
    assert.match(js, /dashboard: viewDashboard/);

    // The queue payload carries every field viewDashboard reads.
    const q = await (await authed('/api/review/queue')).json();
    for (const k of ['onDutyCount', 'staffed', 'coverage', 'reports', 'summaries', 'appeals', 'alerts', 'alertable', 'me']) {
      assert.ok(k in q, `queue payload has ${k}`);
    }
    for (const k of ['role', 'onDuty', 'twoFactor', 'recoveryCodesLeft']) {
      assert.ok(k in q.me, `queue me has ${k}`);
    }
  } finally { server.close(); }
});

test('project/security status is admin-only, carries the running build, and is never public', async () => {
  const { createServer } = await import('../server/index.js');
  const { hashToken } = await import('../server/crypto.js');
  const store = new SqliteStore(fs.mkdtempSync(path.join(os.tmpdir(), 'cf-status-')));
  store.data.reviewers['boss'] = { username: 'boss', role: 'admin', active: true, passwordHash: hashPassword('x-long-password') };
  store.data.reviewers['rev'] = { username: 'rev', role: 'reviewer', active: true, passwordHash: hashPassword('x-long-password') };
  store.data.sessions[hashToken('boss-token')] = D.newSession('boss');
  store.data.sessions[hashToken('rev-token')] = D.newSession('rev');
  const server = createServer(store);
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const as = (tok, p) => fetch(base + p, { headers: { Cookie: `cf_rev=${tok}`, 'X-Common-Front': '1' } });
  try {
    // Not public, and not for ordinary reviewers.
    assert.equal((await fetch(base + '/api/review/status')).status, 401, 'no session -> 401');
    assert.equal((await as('rev-token', '/api/review/status')).status, 403, 'non-admin -> 403');

    // Admin gets the live build + the manifest.
    const r = await as('boss-token', '/api/review/status');
    assert.equal(r.status, 200);
    const d = await r.json();
    assert.ok(typeof d.version === 'string');
    assert.match(d.commit, /^(cf-[0-9A-Za-z]+|dev)$/);
    assert.ok(Array.isArray(d.status.shipped) && d.status.shipped.length > 0);
    assert.ok(d.status.shipped.some((x) => x.pr), 'shipped items carry PR numbers');
    assert.ok(Array.isArray(d.status.open), 'open items present');

    // The admin console bundle carries the view and routes to it.
    const js = await (await as('boss-token', '/api/review/app.js')).text();
    assert.match(js, /async function viewStatus\(/);
    assert.match(js, /status: viewStatus/);
  } finally { server.close(); }
});
