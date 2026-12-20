// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'common-front-test-'));
process.env.MASTER_KEY_HEX = 'a'.repeat(64);

const { Store } = await import('../server/store.js');
const D = await import('../server/domain.js');
const A = await import('../server/alerts.js');
const gh = await import('../shared/geohash.js');
const { scrub } = await import('../shared/scrub.js');
const { config } = await import('../server/config.js');

const freshStore = () => new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'common-front-s-')));
const alice = { username: 'alice', role: 'admin' };
const bob = { username: 'bob', role: 'admin' };
const carol = { username: 'carol', role: 'reviewer' };

function input(over = {}) {
  return {
    firsthand: true, noPrivateIndividuals: true,
    occurredAt: new Date(Date.now() - 10 * 60e3).toISOString(),
    cell: gh.encode(38.9072, -77.0369, 7),
    jurisdiction: 'US-DC',
    landmark: 'near the library',
    salute: {
      size: '6-10', direction: 'N', vehicles: '2-5', equipment: ['tactical-gear', 'nonsense'],
      activity: { category: 'detention-arrest', description: 'Officer Smith detained a man; van plate ABC1234 parked outside.' },
      unit: { kind: 'agency', subjectId: 'ice', markings: 'vests marked POLICE ICE' },
    },
    ...over,
  };
}

test('geohash snaps and coarsens', () => {
  const h = gh.encode(38.9072, -77.0369, 9);
  assert.equal(h.length, 9);
  assert.equal(gh.coarsen(h, 5), h.slice(0, 5));
  const b = gh.bounds(gh.coarsen(h, 5));
  assert.ok(b.south <= 38.9072 && b.north >= 38.9072);
  assert.equal(gh.neighbourhood(gh.coarsen(h, 6)).length, 9);
});

test('scrubber removes names, plates, badges, contacts, addresses', () => {
  const r = scrub('Officer Smith badge #4471 at 123 Main Street, plate ABC1234, call 555-123-4567 or x@y.org');
  for (const bad of ['Smith', '4471', '123 Main', 'ABC1234', '555-123', 'x@y.org']) assert.ok(!r.text.includes(bad), bad);
  assert.ok(r.redactions.length >= 5);
  assert.equal(scrub('Group marched north toward the park.').redactions.length, 0);
});

test('intake minimises: coarse cell, rounded time, scrubbed text, allow-listed fields', () => {
  const s = freshStore();
  const { report, receipt } = D.createReport(s, { ...input(), extra: 'dropped', ip: '1.2.3.4' });
  assert.equal(report.cell.length, config.REPORT_GEOHASH_PRECISION);
  assert.equal(new Date(report.occurredAt).getMinutes() % 15, 0);
  assert.ok(!report.salute.activity.description.includes('Smith'));
  assert.ok(!report.salute.activity.description.includes('ABC1234'));
  assert.deepEqual(report.salute.equipment, ['tactical-gear']);
  assert.equal(report.extra, undefined);
  assert.equal(report.ip, undefined);
  assert.ok(!JSON.stringify(s.data).includes(receipt), 'receipt stored only as hash');
  assert.equal(D.findByReceipt(s, receipt.toLowerCase()).id, report.id);
});

test('intake refuses secondhand reports and reports about private individuals', () => {
  const s = freshStore();
  assert.throws(() => D.createReport(s, input({ firsthand: false })), /firsthand/);
  assert.throws(() => D.createReport(s, input({ noPrivateIndividuals: false })), /private individual/);
});

test('one uniform recording rule in every state: covert or unspecified audio refused', () => {
  const s = freshStore();
  const mp3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(100)]);
  for (const j of ['US-DC', 'US-MD', 'US-VA']) {
    const { report } = D.createReport(s, input({ jurisdiction: j }));
    for (const bad of ['one-party-participant', 'secret', undefined]) {
      assert.throws(() => D.addEvidence(s, report, { mime: 'audio/mpeg', buf: mp3, consentBasis: bad }), /openly in a public place/);
    }
  }
  // silent video needs no basis
  const { report: rv } = D.createReport(s, input());
  const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmp42'), Buffer.alloc(50)]);
  assert.equal(D.addEvidence(s, rv, { mime: 'video/mp4', buf: mp4, hasAudio: false }).consentBasis, 'no-audio');
  const { report } = D.createReport(s, input({ jurisdiction: 'US-MD' }));
  const ev = D.addEvidence(s, report, { mime: 'audio/mpeg', buf: mp3, consentBasis: 'open-in-public' });
  assert.equal(ev.kind, 'audio');
  // stored encrypted
  assert.ok(!s.readEvidence(ev.id).includes(Buffer.from('ID3')));
});

test('evidence type is checked against file contents', () => {
  const s = freshStore();
  const { report } = D.createReport(s, input());
  assert.throws(() => D.addEvidence(s, report, { mime: 'image/png', buf: Buffer.from('<svg>') }), /do not match/);
});

test('verify → summary → two-person approval → delayed publication', () => {
  const s = freshStore();
  const { report } = D.createReport(s, input());
  D.addEvidence(s, report, { mime: 'image/jpeg', buf: Buffer.from([0xff, 0xd8, 0xff, 0, 1, 2]), metadataStripped: true });
  assert.throws(() => D.decide(s, alice, report, { decision: 'verify' }), /Claim/);
  D.claimReport(s, alice, report, { conflictDeclaration: true });
  D.decide(s, alice, report, { decision: 'verify', basis: 'evidence', fieldVerification: { unit: true, activity: true } });
  assert.throws(() => D.draftSummary(s, alice, { reportIds: [report.id], areaLabel: '123 Main Street', summaryText: 'x'.repeat(50) }), /general area/);
  assert.throws(() => D.draftSummary(s, alice, { reportIds: [report.id], areaLabel: 'Lower Manhattan', summaryText: 'Agent Jones detained a person near the library during the afternoon.' }), /identifying/);
  const sum = D.draftSummary(s, alice, { reportIds: [report.id], areaLabel: 'Lower Manhattan', summaryText: 'Federal immigration agents detained one person outside a public building. Several agents wore tactical gear.' });
  assert.equal(sum.cell.length, config.PUBLIC_GEOHASH_PRECISION);
  assert.throws(() => D.approveSummary(s, alice, sum), /two-person/);
  D.approveSummary(s, carol, sum);
  assert.equal(sum.status, 'published');
  // incident was 10 minutes ago → not visible until the publish delay passes
  assert.equal(D.visibleSummaries(s).length, 0);
  const later = Date.now() + config.PUBLISH_DELAY_HOURS * 3600e3 + 60e3;
  const vis = D.visibleSummaries(s, later);
  assert.equal(vis.length, 1);
  assert.equal(vis[0].verifiedFields.unit, true);
  assert.equal(vis[0].verifiedFields.direction, false);
  for (const k of ['reportIds', 'draftedBy', 'approvedBy', 'verifiers']) assert.equal(vis[0][k], undefined);
});

test('disputes are resolved by an uninvolved reviewer and leave a public correction', () => {
  const s = freshStore();
  const { report } = D.createReport(s, input());
  D.claimReport(s, alice, report, { conflictDeclaration: true });
  D.addEvidence(s, report, { mime: 'image/png', buf: Buffer.from('89504e470d0a1a0a00', 'hex') });
  D.decide(s, alice, report, { decision: 'verify', basis: 'evidence', fieldVerification: { activity: true } });
  const sum = D.draftSummary(s, alice, { reportIds: [report.id], areaLabel: 'Lower Manhattan', summaryText: 'Federal agents detained one person outside a public building in the afternoon.' });
  D.approveSummary(s, carol, sum);
  const a = D.openAppeal(s, { kind: 'dispute', summaryId: sum.id, text: 'This was a state agency, not a federal one; I was there.' });
  assert.equal(sum.disputed, true);
  assert.throws(() => D.resolveAppeal(s, carol, a, { outcome: 'upheld', resolution: 'checked the evidence', correctionText: 'Agency corrected.' }), /not involved/);
  D.resolveAppeal(s, bob, a, { outcome: 'upheld', resolution: 'Evidence shows state vests.', correctionText: 'Correction: the agency was a state agency.' });
  assert.equal(sum.disputed, false);
  assert.equal(sum.corrections.length, 1);
});

test('public AI flag is a private reason; a reviewer can revoke the option after deciding', () => {
  const s = freshStore();
  const { report } = D.createReport(s, input());
  D.claimReport(s, alice, report, { conflictDeclaration: true });
  D.addEvidence(s, report, { mime: 'image/png', buf: Buffer.from('89504e470d0a1a0a00', 'hex') });
  D.decide(s, alice, report, { decision: 'verify', basis: 'evidence', fieldVerification: { activity: true } });
  const sum = D.draftSummary(s, alice, { reportIds: [report.id], areaLabel: 'Lower Manhattan', summaryText: 'Federal agents detained one person outside a public building in the afternoon.' });
  D.approveSummary(s, carol, sum);

  // The public can flag it as possible AI. The reason rides on the appeal, never on the public summary.
  const a = D.openAppeal(s, { kind: 'dispute', summaryId: sum.id, text: 'The hands and lighting look AI-generated to me.', reason: 'ai' });
  assert.equal(a.reason, 'ai');
  assert.equal(D.publicSummary(sum).aiFlagOpen, true);
  assert.equal(D.publicSummary(sum).reason, undefined);

  // An uninvolved reviewer decides and revokes the public AI-flag option — independent of outcome.
  D.resolveAppeal(s, bob, a, { outcome: 'denied', resolution: 'Checked the source evidence; it is a genuine photo.', closeAiFlag: true });
  assert.equal(sum.aiFlagOpen, false);
  assert.equal(D.publicSummary(sum).aiFlagOpen, false);

  // Re-flagging as AI is now refused, but other dispute reasons still work.
  assert.throws(() => D.openAppeal(s, { kind: 'dispute', summaryId: sum.id, text: 'I still say it is fake and AI-made.', reason: 'ai' }), /AI flagging is closed/);
  const b = D.openAppeal(s, { kind: 'dispute', summaryId: sum.id, text: 'The area name is wrong; it was one block north of there.', reason: 'inaccurate' });
  assert.equal(b.reason, 'inaccurate');
});

test('reporter appeal of a rejection goes to a different reviewer', () => {
  const s = freshStore();
  const { report } = D.createReport(s, input());
  D.claimReport(s, alice, report, { conflictDeclaration: true });
  D.decide(s, alice, report, { decision: 'reject', reason: 'Not firsthand' });
  const a = D.openAppeal(s, { kind: 'appeal', reportId: report.id, text: 'I was standing across the street the whole time.' });
  assert.throws(() => D.resolveAppeal(s, alice, a, { outcome: 'upheld', resolution: 'reconsidered it' }), /different reviewer/);
  D.resolveAppeal(s, bob, a, { outcome: 'upheld', resolution: 'Reopened for review.' });
  assert.equal(report.status, 'in_review');
});

test('retention crypto-shreds evidence and deletes stale reports unless on a two-admin hold', () => {
  const s = freshStore();
  const { report: r1 } = D.createReport(s, input());
  const { report: r2 } = D.createReport(s, input());
  const ev1 = D.addEvidence(s, r1, { mime: 'image/png', buf: Buffer.from('89504e470d0a1a0a00', 'hex') });
  const ev2 = D.addEvidence(s, r2, { mime: 'image/png', buf: Buffer.from('89504e470d0a1a0a00', 'hex') });
  const h = D.proposeHold(s, alice, { targetId: r2.id, reason: 'Preservation letter received from counsel', days: 60 });
  assert.throws(() => D.confirmHold(s, alice, h), /second admin/);
  D.confirmHold(s, bob, h);
  const out = D.sweep(s, Date.now() + (Math.max(config.RETAIN_RAW_EVIDENCE_DAYS, config.RETAIN_UNPUBLISHED_REPORT_DAYS) + 1) * 86400e3);
  assert.equal(s.data.evidence[ev1.id], undefined);
  assert.ok(!fs.existsSync(s.evidencePath(ev1.id)));
  assert.ok(s.data.evidence[ev2.id], 'held evidence kept');
  assert.ok(out.evidence >= 1);
  assert.equal(s.data.reports[r1.id], undefined, 'stale unreviewed report deleted');
  assert.ok(s.data.reports[r2.id]);
});

test('withdrawal deletes the report and its evidence immediately', () => {
  const s = freshStore();
  const { report } = D.createReport(s, input());
  const ev = D.addEvidence(s, report, { mime: 'image/png', buf: Buffer.from('89504e470d0a1a0a00', 'hex') });
  D.withdrawReport(s, report);
  assert.equal(s.data.reports[report.id], undefined);
  assert.equal(s.data.evidence[ev.id], undefined);
});

// ---------------------------------------------------------------- real-time alerts

test('one report does not alert; a second independent report in the same cell does', () => {
  const s = freshStore();
  const { report: r1 } = D.createReport(s, input());
  A.noteReportSource(r1.id, 'src-1');
  assert.equal(A.evaluateReport(s, r1), null);
  const { report: r2 } = D.createReport(s, input());
  A.noteReportSource(r2.id, 'src-1'); // same connection → not independent
  assert.equal(A.evaluateReport(s, r2), null);
  const { report: r3 } = D.createReport(s, input());
  A.noteReportSource(r3.id, 'src-2');
  const a = A.evaluateReport(s, r3);
  assert.ok(a);
  assert.equal(a.status, 'unconfirmed');
  assert.equal(a.reportCount, 2);
  assert.equal(a.cell.length, config.ALERT_CELL_PRECISION);
  const pub = A.publicAlert(a);
  for (const k of ['direction', 'vehicles', 'description', 'reportIds', 'equipment']) assert.equal(pub[k], undefined, k);
});

test('old reports never alert; reviewer screening releases a single report', () => {
  const s = freshStore();
  const old = D.createReport(s, input({ occurredAt: new Date(Date.now() - 3 * 3600e3).toISOString() })).report;
  assert.throws(() => A.screenForAlert(s, carol, old), /Too old/);
  const { report } = D.createReport(s, input({ salute: { ...input().salute, unit: { kind: 'group', subjectId: 'unlisted' }, activity: { category: 'hate-rally', description: 'About twenty people marched with banners and chanted slogans.' } } }));
  const a = A.screenForAlert(s, carol, report);
  assert.equal(a.reportCount, 1);
  assert.equal(A.publicAlert(a).screened, true);
  A.verifyAlert(s, alice, a);
  assert.equal(A.activeAlerts(s)[0].verified, true);
  A.retractAlert(s, bob, a, 'Duplicate of an earlier, unrelated event');
  assert.equal(A.activeAlerts(s)[0].status, 'retracted');
  assert.equal(A.activeAlerts(s, Date.now() + (config.ALERT_TTL_MINUTES + 1) * 60e3).length, 0);
});

test('unlisted-group reports never auto-alert, even when independent reports agree (M8a)', () => {
  const s = freshStore();
  const mk = (src) => {
    const { report } = D.createReport(s, input({ salute: { ...input().salute,
      unit: { kind: 'group', subjectId: 'unlisted' },
      activity: { category: 'hate-rally', description: 'About twenty people marched with banners and chanted slogans.' } } }));
    A.noteReportSource(report.id, src);
    return report;
  };
  // Three reports from three distinct connections in the same cell/category/window:
  // this would auto-alert for a listed subject, but must not for an unlisted group.
  const r1 = mk('u-1'); assert.equal(A.evaluateReport(s, r1), null);
  const r2 = mk('u-2'); assert.equal(A.evaluateReport(s, r2), null);
  const r3 = mk('u-3'); assert.equal(A.evaluateReport(s, r3), null);
  assert.equal(A.activeAlerts(s).length, 0);
  // A reviewer can still promote one by hand.
  const a = A.screenForAlert(s, carol, r3);
  assert.equal(a.reportCount, 1);
  assert.equal(A.publicAlert(a).screened, true);
});

test('push subscriptions store only a coarse region and reject non-push hosts', async () => {
  const s = freshStore();
  assert.throws(() => A.subscribe(s, { endpoint: 'https://evil.example/x', regions: ['dr5ru'] }), /Unsupported/);
  const sub = A.subscribe(s, { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', regions: ['dr5ru7', 'dr5rs'] });
  assert.deepEqual(sub.regions, ['dr5']);
  const calls = [];
  const fakeFetch = async (url, opts) => { calls.push({ url, opts }); return { ok: true, status: 201 }; };
  const sent = await A.pushAlert(s, { cell: 'dr5ru' }, fakeFetch);
  assert.equal(sent, 1);
  assert.match(calls[0].opts.headers.Authorization, /^vapid t=.+\..+\..+, k=/);
  assert.equal(calls[0].opts.body, undefined, 'no payload is sent to the push service');
  assert.equal(await A.pushAlert(s, { cell: '9q8yy' }, fakeFetch), 0, 'other regions not pushed');
});

test('coverage area: US reports across states are accepted; non-US or missing-jurisdiction reports refused; photos not published by default', () => {
  const s = freshStore();
  // Outside the US (London) is still refused by the service-area box.
  assert.throws(() => D.createReport(s, input({ cell: gh.encode(51.5074, -0.1278, 6), jurisdiction: 'US-NY' })), /outside/);
  // A US location with no jurisdiction chosen is still refused.
  assert.throws(() => D.createReport(s, input({ cell: gh.encode(40.7128, -74.006, 6), jurisdiction: undefined })), /Choose the state/);
  // Service is nationwide: reports from across the country are accepted.
  for (const [lat, lon, j] of [[40.7128, -74.006, 'US-NY'], [34.0522, -118.2437, 'US-CA'], [29.7604, -95.3698, 'US-TX'], [41.8781, -87.6298, 'US-IL'], [38.9072, -77.0369, 'US-DC'], [39.2904, -76.6122, 'US-MD']]) {
    assert.ok(D.createReport(s, input({ cell: gh.encode(lat, lon, 6), jurisdiction: j })).report, `${lat},${lon}`);
  }
  assert.equal(config.PUBLISH_IMAGES, false);
});

test('H4: public arrival times are floored to the store window; logic/reviewer times stay exact', () => {
  const s = freshStore();
  const W = config.STORE_TIME_ROUNDING_MINUTES * 60e3;
  const { report } = D.createReport(s, input());
  assert.equal(Date.parse(report.createdAt) % W, 0, 'report.createdAt floored to the window');
  const age = Date.now() - Date.parse(report.createdAt);
  assert.ok(age >= 0 && age < W, 'report.createdAt is the current window');
  assert.equal(Date.parse(report.occurredAt) % (config.TIME_ROUNDING_MINUTES * 60e3), 0, 'occurredAt still rounded to TIME_ROUNDING_MINUTES');
  const ev = D.addEvidence(s, report, { mime: 'image/png', buf: Buffer.from('89504e470d0a1a0a00', 'hex') });
  assert.equal(Date.parse(ev.createdAt) % W, 0, 'evidence.createdAt floored');
  D.addCorrection(s, report, 'A correction with enough text.');
  assert.equal(Date.parse(report.corrections.at(-1).at) % W, 0, 'correction.at floored');
  const pub = s.data.audit.filter((a) => a.actor === 'public');
  assert.ok(pub.length >= 2, 'public audit entries exist');
  for (const a of pub) assert.equal(Date.parse(a.at) % W, 0, `public audit ${a.action} floored`);
  s.audit('carol', 'test.action', report.id);
  assert.ok(Date.now() - Date.parse(s.data.audit.at(-1).at) < 60e3, 'reviewer audit entry keeps the exact time');
  D.claimReport(s, carol, report, { conflictDeclaration: true });
  assert.ok(Date.now() - Date.parse(report.review.claimedAt) < 60e3, 'claimedAt stays exact for staleness logic');
});

test('scrubber catches uncued and lowercase names, keeps agencies/places/common words', () => {
  const out = (t) => scrub(t).text;
  const caught = (t) => /\[name removed\]/.test(scrub(t).text);
  // Recall: names the old title-only rule missed.
  for (const t of [
    'named maria lopez outside',          // cue + lowercase name
    'Maria Lopez said they ran',          // uncued, capitalized
    'maria lopez said they ran',          // uncued, lowercase
    'spoke to John Smith briefly',        // uncued mid-sentence
    'his name is David Chen',             // "name is X"
    'goes by Hector that night',          // "goes by X"
    'a man, Maria Kowalski, filmed it',   // known given + unknown surname
  ]) assert.ok(caught(t), `should catch a name in: ${t}`);
  assert.ok(!out('maria lopez said they ran').includes('lopez'), 'surname actually removed');
  // Precision: must not redact agencies, place names, directions, or common words.
  for (const t of [
    'Group marched north toward the park.',
    'ICE agents at Federal Plaza',
    'North Gate near downtown',
    'Mason County sheriff office',
    'Grace Church on the corner',
    'two vans by Thomas Street',
    'Victoria Park at noon',
    'a blue Honda sedan',
  ]) assert.ok(!caught(t), `should NOT redact: ${t}`);
});

test('H5: reviewer sessions expire on idle and at the hard cap; evidence unlock is time-boxed', () => {
  const t0 = Date.parse('2026-06-01T00:00:00Z');
  const hr = 3600e3, day = 86400e3, min = 60e3;
  const idle = config.REVIEWER_IDLE_TIMEOUT_HOURS, cap = config.REVIEWER_SESSION_MAX_DAYS, unlock = config.REVIEWER_EVIDENCE_UNLOCK_MINUTES;
  const s = D.newSession('alice', t0);
  assert.equal(s.username, 'alice');
  assert.ok(D.sessionLive(s, t0 + hr), 'live while fresh');
  assert.ok(D.sessionLive(s, t0 + (idle - 0.5) * hr), 'live just before idle timeout');
  assert.ok(!D.sessionLive(s, t0 + idle * hr), 'idle timeout ends the session');
  // Activity slides the idle window.
  D.touchSession(s, t0 + (idle - 1) * hr);
  assert.ok(D.sessionLive(s, t0 + (idle + 0.5) * hr), 'activity extended the idle window');
  // ...but never past the absolute cap.
  D.touchSession(s, t0 + cap * day - min);
  assert.ok(!D.sessionLive(s, t0 + cap * day), 'absolute cap ends the session despite activity');
  // Evidence step-up window.
  assert.ok(!D.evidenceUnlocked(s, t0), 'raw evidence locked by default');
  D.unlockEvidence(s, t0);
  assert.ok(D.evidenceUnlocked(s, t0 + (unlock - 1) * min), 'unlocked within the window');
  assert.ok(!D.evidenceUnlocked(s, t0 + unlock * min), 'relocks after the window');
  // Sign out everywhere revokes all of one reviewer's sessions, not others'.
  const store = freshStore();
  store.data.sessions = { a1: { username: 'alice' }, a2: { username: 'alice' }, b1: { username: 'bob' } };
  assert.equal(D.revokeSessions(store, 'alice'), 2);
  assert.deepEqual(Object.keys(store.data.sessions), ['b1']);
});

test('M4: the sweep eventually deletes a report in every terminal/abandoned status, and keeps active ones', () => {
  const old = new Date(Date.now() - 400 * 864e5).toISOString(); // older than every retention window
  const s = freshStore();
  s.data.reports = {
    r_sub:    { id: 'r_sub',    status: 'submitted',    createdAt: old, evidenceIds: [] },
    r_rev:    { id: 'r_rev',    status: 'in_review',    createdAt: old, evidenceIds: [] },
    r_ver:    { id: 'r_ver',    status: 'verified',     createdAt: old, evidenceIds: [] },
    r_nv:     { id: 'r_nv',     status: 'not_verified', createdAt: old, closedAt: old, evidenceIds: [] },
    r_pub:    { id: 'r_pub',    status: 'published',    createdAt: old, closedAt: old, evidenceIds: [] },
    r_draft:  { id: 'r_draft',  status: 'verified',     createdAt: old, summaryId: 'sum_draft', evidenceIds: [] },
    r_appeal: { id: 'r_appeal', status: 'under_appeal', createdAt: old, closedAt: null, evidenceIds: [] },
  };
  s.data.summaries = { sum_draft: { id: 'sum_draft', status: 'pending_approval', createdAt: old, reportIds: ['r_draft'] } };
  s.data.appeals = {
    a_open:     { id: 'a_open',     status: 'open',   kind: 'reporter', reportId: 'r_appeal', createdAt: old },
    a_resolved: { id: 'a_resolved', status: 'denied', resolvedAt: old },
  };
  D.sweep(s);
  assert.deepEqual(Object.keys(s.data.reports), [], 'every report status is swept');
  assert.deepEqual(Object.keys(s.data.summaries), [], 'abandoned draft summary is swept');
  assert.deepEqual(Object.keys(s.data.appeals), [], 'resolved and abandoned-open appeals are swept');

  // Active items (fresh) must be preserved.
  const a = freshStore();
  const fresh = new Date().toISOString();
  a.data.reports = { r: { id: 'r', status: 'under_appeal', createdAt: fresh, closedAt: null, evidenceIds: [] } };
  a.data.summaries = { d: { id: 'd', status: 'pending_approval', createdAt: fresh, reportIds: ['r'] } };
  a.data.appeals = { o: { id: 'o', status: 'open', kind: 'reporter', reportId: 'r', createdAt: fresh } };
  D.sweep(a);
  assert.ok(a.data.reports.r && a.data.summaries.d && a.data.appeals.o, 'active report, draft and open appeal are kept');
});

test('M6: one source cannot hold more than MAX_STREAMS_PER_SOURCE alert streams', () => {
  const store = freshStore();
  const mk = () => {
    let statusCode = 0, onClose = null;
    const res = { writeHead: (s) => { statusCode = s; return res; }, write: () => {}, end: () => {} };
    const req = { on: (ev, cb) => { if (ev === 'close') onClose = cb; } };
    return { req, res, close: () => onClose && onClose(), get status() { return statusCode; } };
  };
  const cap = config.MAX_STREAMS_PER_SOURCE;
  const open = [];
  try {
    for (let i = 0; i < cap; i++) { const c = mk(); A.openStream(c.req, c.res, store, {}, 'srcA'); assert.equal(c.status, 200); open.push(c); }
    const over = mk(); A.openStream(over.req, over.res, store, {}, 'srcA');
    assert.equal(over.status, 429, 'the one over the per-source cap is rejected');
    const other = mk(); A.openStream(other.req, other.res, store, {}, 'srcB'); open.push(other);
    assert.equal(other.status, 200, 'a different source is still allowed');
    // Closing one from srcA frees a slot for srcA again.
    open[0].close();
    const again = mk(); A.openStream(again.req, again.res, store, {}, 'srcA'); open.push(again);
    assert.equal(again.status, 200, 'a freed slot lets the source reconnect');
  } finally {
    for (const c of open) c.close(); // clear ping intervals so the test exits cleanly
  }
});
