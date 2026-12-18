// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'common-front-wtest-'));
process.env.MASTER_KEY_HEX = 'a'.repeat(64);

const { Store } = await import('../server/store.js');
const D = await import('../server/domain.js');
const A = await import('../server/alerts.js');
const gh = await import('../shared/geohash.js');

const freshStore = () => new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'common-front-ws-')));
const alice = { username: 'alice', role: 'admin' };
const carol = { username: 'carol', role: 'reviewer' };

function input(over = {}) {
  const cat = over.cat || 'surveillance'; // non-urgent by default -> no auto call
  const o = { ...over }; delete o.cat;
  return {
    firsthand: true, noPrivateIndividuals: true,
    occurredAt: new Date(Date.now() - 10 * 60e3).toISOString(),
    cell: gh.encode(38.9072, -77.0369, 7),
    jurisdiction: 'US-DC', landmark: 'near the library',
    salute: {
      size: '6-10', direction: 'N', vehicles: '2-5', equipment: ['tactical-gear'],
      activity: { category: cat, description: 'activity in progress' },
      unit: { kind: 'agency', subjectId: 'ice', markings: 'vests marked ICE' },
    },
    ...o,
  };
}

// Two independent firsthand reports -> an auto alert (null if the bar isn't met).
function twoPhones(s, cat) {
  const { report: r1 } = D.createReport(s, input({ cat })); A.noteReportSource(r1.id, 'src-1'); A.evaluateReport(s, r1);
  const { report: r2 } = D.createReport(s, input({ cat })); A.noteReportSource(r2.id, 'src-2');
  return A.evaluateReport(s, r2);
}
function verifiedAlert(s) { const a = twoPhones(s, 'surveillance'); assert.ok(a); A.verifyAlert(s, alice, a); return a; }

test('two independent phones on an URGENT incident auto-open an unconfirmed call', () => {
  const s = freshStore();
  const a = twoPhones(s, 'detention-arrest');
  assert.ok(a, 'auto alert from two independent reports');
  assert.equal(a.status, 'unconfirmed');
  assert.ok(a.witnessCall && a.witnessCall.count === 0, 'urgent -> auto witness call');
  assert.equal(a.witnessCall.openedBy, 'system');
  assert.equal(a.witnessCall.auto, true);
});

test('two phones on a NON-urgent incident do NOT auto-open a call', () => {
  const s = freshStore();
  const a = twoPhones(s, 'surveillance');
  assert.ok(a);
  assert.ok(!a.witnessCall, 'non-urgent -> waits for a reviewer');
});

test('a reviewer can open a call manually; a retracted alert refuses', () => {
  const s = freshStore();
  const a = verifiedAlert(s);
  assert.ok(!a.witnessCall);
  A.openWitnessCall(s, carol, a);
  assert.ok(a.witnessCall && a.witnessCall.openedBy === 'carol' && a.witnessCall.auto === false);

  const s2 = freshStore();
  const b = verifiedAlert(s2);
  A.retractAlert(s2, carol, b, 'false alarm');
  assert.throws(() => A.openWitnessCall(s2, carol, b), /retracted/);
});

test('responder signals dedup by connection and tally roles', () => {
  const s = freshStore();
  const a = verifiedAlert(s); A.openWitnessCall(s, carol, a);
  A.recordWitnessSignal(s, a.id, 'conn-A', 'record');
  A.recordWitnessSignal(s, a.id, 'conn-A', 'car'); // same connection again -> ignored
  assert.equal(a.witnessCall.count, 1, 'one connection counts once');
  A.recordWitnessSignal(s, a.id, 'conn-B', 'legal');
  A.recordWitnessSignal(s, a.id, 'conn-C'); // no role chip
  assert.equal(a.witnessCall.count, 3);
  assert.equal(a.witnessCall.roles.record, 1);
  assert.equal(a.witnessCall.roles.legal, 1);
  assert.equal(a.witnessCall.roles.car, 0);
});

test('signals work on an unconfirmed auto call and never extend expiry', () => {
  const s = freshStore();
  const a = twoPhones(s, 'use-of-force'); // auto call, still unconfirmed
  assert.ok(a.witnessCall);
  const before = a.expiresAt;
  A.recordWitnessSignal(s, a.id, 'conn-X', 'record');
  assert.equal(a.witnessCall.count, 1, 'anonymous responder counted on an unconfirmed call');
  assert.equal(a.expiresAt, before, 'a witness signal must not keep the call alive');
});

test('signalling requires an open call', () => {
  const s = freshStore();
  const a = verifiedAlert(s); // verified, non-urgent, no call opened
  assert.throws(() => A.recordWitnessSignal(s, a.id, 'c', 'record'), /No open witness call/);
  assert.throws(() => A.recordWitnessSignal(s, 'nope', 'c', 'record'), /No open witness call/);
});

test('publicAlert exposes the call but never the reviewer who opened it', () => {
  const s = freshStore();
  const a = verifiedAlert(s); A.openWitnessCall(s, carol, a);
  A.recordWitnessSignal(s, a.id, 'conn-A', 'record');
  const pub = A.publicAlert(a);
  assert.ok(pub.witnessCall.active);
  assert.equal(pub.witnessCall.count, 1);
  assert.equal(pub.witnessCall.roles.record, 1);
  assert.ok(!('openedBy' in pub.witnessCall) && !('auto' in pub.witnessCall), 'no opener/auto leak');
  assert.equal(JSON.stringify(pub).indexOf('carol'), -1, 'no reviewer username in the public projection');
});
