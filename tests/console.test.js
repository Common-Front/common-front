// SPDX-License-Identifier: AGPL-3.0-or-later
// The reviewer console is a separate installable app at /console/, and the reviewer
// workflow bundle is served only to a signed-in reviewer. These tests lock in both the
// app delivery and the OPSEC separation (no reviewer workflow on the public surface).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-console-'));
process.env.MASTER_KEY_HEX = 'c'.repeat(64);
process.env.POW_DIFFICULTY_BITS = '8';

const { createServer } = await import('../server/index.js');
const { Store } = await import('../server/store.js');
const { hashPassword } = await import('../server/crypto.js');

let server, base;
before(async () => {
  const store = new Store();
  store.data.reviewers.rev = { username: 'rev', role: 'reviewer', passwordHash: hashPassword('a-long-test-password'), active: true };
  server = createServer(store);
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const login = async () => {
  const r = await fetch(base + '/api/review/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'rev', password: 'a-long-test-password' }) });
  return r.headers.get('set-cookie').split(';')[0];
};

test('the console app shell is a public, installable PWA', async () => {
  const idx = await fetch(base + '/console/');
  assert.equal(idx.status, 200);
  assert.match(idx.headers.get('content-type'), /text\/html/);
  const html = await idx.text();
  assert.match(html, /\/console\/shell\.js/);
  assert.match(html, /\/console\/manifest\.webmanifest/);

  const man = await fetch(base + '/console/manifest.webmanifest');
  assert.equal(man.status, 200);
  const m = JSON.parse(await man.text());
  assert.equal(m.scope, '/console/');
  assert.equal(m.start_url, '/console/');

  const sw = await fetch(base + '/console/sw.js');
  assert.equal(sw.status, 200);
  assert.match(sw.headers.get('content-type'), /javascript/);

  // The shell holds only sign-in + loader, not the workflow.
  const shell = await (await fetch(base + '/console/shell.js')).text();
  assert.match(shell, /Reviewer sign in/);
  assert.match(shell, /\/api\/review\/app\.js/);
  assert.doesNotMatch(shell, /viewQueue|Live alerts|redactor/);
});

test('the reviewer workflow bundle is gated: 404 without a session, served with one', async () => {
  const anon = await fetch(base + '/api/review/app.js');
  assert.equal(anon.status, 404, 'unauthenticated must not get the bundle (and a 404, not 401)');

  const cookie = await login();
  const authed = await fetch(base + '/api/review/app.js', { headers: { Cookie: cookie } });
  assert.equal(authed.status, 200);
  assert.match(authed.headers.get('content-type'), /javascript/);
  assert.equal(authed.headers.get('cache-control'), 'no-store');
  const js = await authed.text();
  assert.match(js, /viewQueue/);        // workflow is present
  assert.match(js, /Live alerts/);
  assert.doesNotMatch(js, /Reviewer sign in/); // login lives in the shell, not here
});

test('the old /review path redirects to the console app', async () => {
  for (const p of ['/review', '/review.html']) {
    const r = await fetch(base + p, { redirect: 'manual' });
    assert.equal(r.status, 302, `${p} should redirect`);
    assert.equal(r.headers.get('location'), '/console/');
  }
});

test('no reviewer code remains on the public static surface', async () => {
  assert.equal((await fetch(base + '/js/review.js')).status, 404, 'old public workflow file must be gone');
  const pubIndex = await (await fetch(base + '/')).text();
  assert.doesNotMatch(pubIndex, /review|console/i, 'public app must not link the reviewer console');
});
