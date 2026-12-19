// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'common-front-atest-'));
process.env.MASTER_KEY_HEX = 'a'.repeat(64);

const { Store } = await import('../server/store.js');
const A = await import('../server/alerts.js');
const gh = await import('../shared/geohash.js');
const { config } = await import('../server/config.js');

const fresh = () => new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'common-front-as-')));
const CELL = gh.encode(38.9072, -77.0369, 7);
const T = config.ASSEMBLY_MIN_COMMITS; // 5
const alice = { username: 'alice', role: 'admin' };
const carol = { username: 'carol', role: 'reviewer' };

// commit n times from distinct connections; returns the last result
function commitN(s, n, kind = 'now', startAt = 0) {
  let r;
  for (let i = 0; i < n; i++) r = A.commitToAssemble(s, CELL, kind, `src-${startAt + i}`);
  return r;
}

test('below threshold: counted privately, nothing surfaces', () => {
  const s = fresh();
  const r = commitN(s, T - 1);
  assert.equal(r.count, T - 1);
  assert.equal(r.surfaced, false);
  assert.equal(r.assembly, null);
  assert.equal(Object.keys(s.data.assemblies).length, 0);
});

test('at threshold: a forming assembly surfaces (unconfirmed), justFormed once', () => {
  const s = fresh();
  const r = commitN(s, T);
  assert.ok(r.assembly, 'assembly formed');
  assert.equal(r.assembly.status, 'forming');
  assert.equal(r.assembly.count, T);
  assert.equal(r.surfaced, true);
  assert.equal(r.justFormed, true);
  // a further commit raises the live count but does not re-form
  const r2 = A.commitToAssemble(s, CELL, 'now', 'src-99');
  assert.equal(r2.count, T + 1);
  assert.equal(r2.justFormed, false);
  assert.equal(r2.assembly.id, r.assembly.id);
});

test('one connection counts once (dedup), so T commits from 1 source never form', () => {
  const s = fresh();
  let r;
  for (let i = 0; i < T + 3; i++) r = A.commitToAssemble(s, CELL, 'now', 'same-src');
  assert.equal(r.count, 1);
  assert.equal(r.assembly, null);
});

test('different windows are different buckets and do not merge', () => {
  const s = fresh();
  commitN(s, T - 1, 'now', 0);
  const r = commitN(s, T - 1, 'hours', 100);
  assert.equal(r.count, T - 1, 'hours bucket is independent of now bucket');
  assert.equal(Object.keys(s.data.assemblies).length, 0);
});

test('reviewer verifies a forming assembly; a retracted one refuses verify', () => {
  const s = fresh();
  const a = commitN(s, T).assembly;
  A.verifyAssembly(s, carol, a);
  assert.equal(a.status, 'verified');
  assert.equal(a.verifiedBy, 'carol');

  const s2 = fresh();
  const b = commitN(s2, T).assembly;
  A.retractAssembly(s2, alice, b, 'looks like a lure');
  assert.equal(b.status, 'retracted');
  assert.equal(b.retractionReason, 'looks like a lure');
  assert.throws(() => A.verifyAssembly(s2, carol, b), /retracted/);
});

test('retract requires a short public reason', () => {
  const s = fresh();
  const a = commitN(s, T).assembly;
  assert.throws(() => A.retractAssembly(s, carol, a, 'no'), /public reason/);
});

test('invalid window or area is rejected', () => {
  const s = fresh();
  assert.throws(() => A.commitToAssemble(s, CELL, 'whenever', 'x'), /window/);
  assert.throws(() => A.commitToAssemble(s, '', 'now', 'x'), /area/);
});

test('activeAssemblies excludes retracted and exposes no identity', () => {
  const s = fresh();
  const a = commitN(s, T).assembly;
  const pub = A.publicAssembly(a);
  assert.ok(pub.count === T && pub.cell && pub.kind === 'now' && pub.status === 'forming');
  for (const leak of ['source', 'sources', 'verifiedBy', 'commits']) assert.ok(!(leak in pub), `leaked ${leak}`);
  assert.equal(JSON.stringify(pub).indexOf('src-'), -1, 'no connection source in the public projection');
  assert.equal(A.activeAssemblies(s).length, 1);
  A.retractAssembly(s, carol, a, 'false alarm');
  assert.equal(A.activeAssemblies(s).length, 0, 'retracted assemblies do not surface');
});
