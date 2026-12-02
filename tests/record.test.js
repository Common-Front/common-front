// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-record-test-'));
process.env.MASTER_KEY_HEX = 'a'.repeat(64);

const { Store } = await import('../server/store.js');
const D = await import('../server/domain.js');
const R = await import('../server/record.js');
const gh = await import('../shared/geohash.js');
const { config } = await import('../server/config.js');

const freshStore = () => new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'cf-record-s-')));
const alice = { username: 'alice', role: 'admin' };
const carol = { username: 'carol', role: 'reviewer' };
const dave = { username: 'dave', role: 'reviewer' };

function input(over = {}) {
  return {
    firsthand: true, noPrivateIndividuals: true,
    occurredAt: new Date(Date.now() - 10 * 60e3).toISOString(),
    cell: gh.encode(38.9072, -77.0369, 7), jurisdiction: 'US-DC', landmark: 'near the library',
    salute: { size: '6-10', direction: 'N', vehicles: '2-5', equipment: ['tactical-gear'],
      activity: { category: 'detention-arrest', description: 'Agents detained a person outside a public building.' },
      unit: { kind: 'agency', subjectId: 'ice' } },
    ...over,
  };
}
function publish(s) {
  const { report } = D.createReport(s, input());
  D.claimReport(s, alice, report, { conflictDeclaration: true });
  D.addEvidence(s, report, { mime: 'image/jpeg', buf: Buffer.from([0xff, 0xd8, 0xff, 0, 1, 2]), metadataStripped: true });
  D.decide(s, alice, report, { decision: 'verify', basis: 'evidence', fieldVerification: { unit: true, activity: true } });
  const sum = D.draftSummary(s, alice, { reportIds: [report.id], areaLabel: 'Lower Manhattan', summaryText: 'Federal immigration agents detained one person outside a public building. Several agents wore tactical gear.' });
  D.approveSummary(s, carol, sum);
  return sum;
}

test('canonical serialization is stable (pinned vector)', () => {
  const v = { b: 2, a: [3, { y: 1, x: 2 }], c: 'he said "hi"' };
  assert.equal(R.canonical(v), '{"a":[3,{"x":2,"y":1}],"b":2,"c":"he said \\"hi\\""}');
});

test('approving a summary appends a published entry; chain verifies', () => {
  const s = freshStore();
  const sum = publish(s);
  const entries = R.log(s);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].event, 'published');
  assert.equal(entries[0].summaryId, sum.id);
  assert.equal(entries[0].prevHash, R.GENESIS);
  const v = R.verifyChain(entries);
  assert.ok(v.ok);
  assert.equal(R.head(s).head, v.head);
});

test('checkpoint signature verifies against the published key; a wrong key fails', () => {
  const s = freshStore();
  publish(s);
  const { checkpoint } = R.head(s);
  assert.ok(R.verifyCheckpoint(checkpoint, R.keys(s).current));
  const other = crypto.generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  assert.ok(!R.verifyCheckpoint(checkpoint, other));
});

test('tampering with, deleting, or reordering any entry fails verification', () => {
  const s = freshStore();
  publish(s); publish(s);
  const entries = R.log(s);
  assert.equal(entries.length, 2);
  assert.ok(R.verifyChain(entries).ok);
  const tamper = entries.map((e) => ({ ...e })); tamper[0].contentHash = 'de'.repeat(32);
  assert.ok(!R.verifyChain(tamper).ok);
  assert.ok(!R.verifyChain([entries[1]]).ok);                 // deleted first -> non-contiguous
  const swap = entries.map((e) => ({ ...e })); swap[0].seq = 2; swap[1].seq = 1;
  assert.ok(!R.verifyChain(swap).ok);                         // reordered seq -> chain breaks
});

test('a correction appends a new entry and leaves the prior entry unchanged', () => {
  const s = freshStore();
  const sum = publish(s);
  const firstHash = R.entryHash(R.log(s)[0]);
  const a = D.openAppeal(s, { kind: 'dispute', summaryId: sum.id, text: 'This was a state agency, not federal; I was present.' });
  D.resolveAppeal(s, dave, a, { outcome: 'upheld', resolution: 'reviewed the evidence', correctionText: 'Agency corrected to a state agency.' });
  const after = R.log(s);
  assert.equal(after.length, 2);
  assert.equal(after[1].event, 'corrected');
  assert.equal(R.entryHash(after[0]), firstHash);
  assert.ok(R.verifyChain(after).ok);
});

test('a retraction preserves the last published hash and adds a retracted entry', () => {
  const s = freshStore();
  const sum = publish(s);
  const published = R.log(s)[0];
  D.withdrawSummary(s, carol, sum, 'Duplicate of another report');
  const after = R.log(s);
  assert.equal(after.length, 2);
  assert.equal(after[1].event, 'retracted');
  assert.equal(after[1].contentHash, published.contentHash);
  assert.ok(R.verifyChain(after).ok);
});

test('privacy: a log entry carries only allow-listed fields, nothing private', () => {
  const s = freshStore();
  publish(s);
  const e = R.log(s)[0];
  assert.deepEqual(Object.keys(e).sort(), ['at', 'contentHash', 'event', 'prevHash', 'seq', 'summaryId']);
  const sum = Object.values(s.data.summaries)[0];
  const content = R.recordContent(sum);
  for (const forbidden of ['reportIds', 'draftedBy', 'approvedBy', 'verifiers', 'disputed', 'aiFlagOpen', 'reports', 'receipt']) {
    assert.ok(!(forbidden in content), forbidden + ' must not be in record content');
  }
});

test('live summaries hash-match the chain; a silent edit is flagged', () => {
  const s = freshStore();
  publish(s);
  const later = Date.now() + config.PUBLISH_DELAY_HOURS * 3600e3 + 60e3;
  const live = D.visibleSummaries(s, later);
  assert.equal(live.length, 1);
  assert.ok(R.verifyLive(R.log(s), live).ok, 'honest live content reproduces the logged hash');
  const tampered = live.map((x) => ({ ...x })); tampered[0].summaryText += ' [silently altered]';
  assert.ok(!R.verifyLive(R.log(s), tampered).ok, 'a silent content change with no logged entry is caught');
});

test('the standalone verifier stays byte-identical to the server (no drift)', async () => {
  const V = await import('../scripts/verify-record.mjs');
  const vec = { b: 2, a: [3, { y: 1, x: 2 }], c: 'he said "hi"', d: null, e: [] };
  assert.equal(V.canonical(vec), R.canonical(vec));
  const s = freshStore();
  publish(s);
  const sum = Object.values(s.data.summaries)[0];
  assert.equal(V.canonical(V.recordContent(sum)), R.canonical(R.recordContent(sum)));
});
