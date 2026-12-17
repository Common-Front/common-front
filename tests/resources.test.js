// SPDX-License-Identifier: AGPL-3.0-or-later
// Community resource contribution pipeline. See docs/CONTRIBUTING_RESOURCES.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-res-test-'));
process.env.MASTER_KEY_HEX = 'a'.repeat(64);

const { Store } = await import('../server/store.js');
const RS = await import('../server/resources.js');

const freshStore = () => new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'cf-res-s-')));
const alice = { username: 'alice', role: 'reviewer' };
const bob = { username: 'bob', role: 'reviewer' };
const admin = { username: 'ada', role: 'admin' };
const threeSrc = ['https://example.org/a', 'https://directory.example/b', 'news citation c'];

function suggestHotline(s, over = {}) {
  return RS.createResourceSubmission(s, {
    category: 'report', scope: 'US-VA', name: 'Example Rapid Response',
    phone: '844-555-0100', url: 'https://example.org', sources: threeSrc, note: 'Report raids here.', ...over,
  });
}

test('phone normalisation and URL sanity', () => {
  assert.equal(RS.normalizePhone('(844) 555-0100'), '18445550100');
  assert.equal(RS.normalizePhone('1-844-555-0100'), '18445550100');
  assert.equal(RS.normalizePhone('12345'), null);
  assert.equal(RS.urlHost('https://aclu.org/x'), 'aclu.org');
  assert.equal(RS.urlHost('http://user:pass@aclu.org'), null); // embedded credentials
  assert.equal(RS.urlHost('https://bit.ly/abc'), null);        // shortener
  assert.equal(RS.urlHost('https://10.0.0.1/x'), null);        // raw IP
  assert.equal(RS.urlHost('ftp://aclu.org'), null);            // non-web scheme
  assert.equal(RS.urlHost('not a url'), null);
});

test('social host allow-list and email sanity', () => {
  assert.equal(RS.socialHost('https://www.instagram.com/someorg'), 'instagram.com');
  assert.equal(RS.socialHost('https://x.com/someorg'), 'x.com');
  assert.equal(RS.socialHost('https://sfba.mastodon.social/@org'), 'sfba.mastodon.social');
  assert.equal(RS.socialHost('https://example.org/someorg'), null); // not a platform
  assert.equal(RS.socialHost('https://bit.ly/abc'), null);          // shortener
  assert.equal(RS.validEmail('Help@Org.Example'), 'help@org.example');
  assert.equal(RS.validEmail('not-an-email'), null);
  assert.equal(RS.validEmail('a@b'), null);
});

test('a resource needs a web presence and a contact', () => {
  const s = freshStore();
  // no web presence (phone only) → rejected
  assert.throws(() => RS.createResourceSubmission(s, { category: 'report', scope: 'US-VA', name: 'Phone Only Org', phone: '844-555-0199', sources: threeSrc }), /web presence/);
  // web presence but no contact → rejected
  assert.throws(() => RS.createResourceSubmission(s, { category: 'legal', scope: 'US-VA', name: 'Site Only Org', url: 'https://siteonly.example', sources: ['https://a.example', 'https://b.example'] }), /way to reach it/);
  // social presence + email is enough (no website, no phone)
  const sub = RS.createResourceSubmission(s, { category: 'legal', scope: 'US-VA', name: 'Social Org', social: 'https://instagram.com/socialorg', email: 'info@socialorg.example', sources: ['https://a.example', 'https://b.example'] });
  assert.equal(sub.status, 'pending');
  assert.equal(sub.socialHost, 'instagram.com');
  assert.equal(sub.email, 'info@socialorg.example');
  // a bad social link is refused
  assert.throws(() => RS.createResourceSubmission(s, { category: 'legal', scope: 'US-MD', name: 'Bad Social Org', social: 'https://example.org/x', email: 'x@y.example', sources: ['https://a.example', 'https://b.example'] }), /recognised platform/);
});

test('private-individual heuristic flags people, not orgs', () => {
  assert.equal(RS.looksLikePerson('Jane Doe', ''), true);
  assert.equal(RS.looksLikePerson('Maria Lopez', ''), true);
  assert.equal(RS.looksLikePerson('PODER Virginia', ''), false);
  assert.equal(RS.looksLikePerson('Just Neighbors', ''), false);
  assert.equal(RS.looksLikePerson('Ayuda', 'call me, i can help'), true); // personal phrasing
});

test('a hotline needs three sources; two is rejected', () => {
  const s = freshStore();
  assert.throws(() => suggestHotline(s, { sources: ['a', 'b'] }), /at least 3 sources/);
  const sub = suggestHotline(s);
  assert.equal(sub.status, 'pending');
  assert.equal(sub.phone, '18445550100');
});

test('a non-hotline resource (web + email, no phone) needs only two sources', () => {
  const s = freshStore();
  const sub = RS.createResourceSubmission(s, { category: 'kyr', scope: 'US-MD', name: 'Rights Guide Org', url: 'https://rightsguide.example', email: 'info@rightsguide.example', sources: ['https://a.example', 'https://b.example'] });
  assert.equal(sub.status, 'pending');
  assert.equal(sub.phone, null);
  assert.equal(sub.email, 'info@rightsguide.example');
});

test('category and place are validated', () => {
  const s = freshStore();
  assert.throws(() => RS.createResourceSubmission(s, { category: 'nonsense', scope: 'US-VA', name: 'X Org', url: 'https://x.example', phone: '844-555-0111', sources: threeSrc }), /kind of help/);
  assert.throws(() => RS.createResourceSubmission(s, { category: 'legal', scope: 'US-ZZ', name: 'X Org', url: 'https://x.example', email: 'x@y.example', sources: ['https://a.example', 'https://b.example'] }), /where this applies/i);
});

test('national scope requires a threat', () => {
  const s = freshStore();
  assert.throws(() => RS.createResourceSubmission(s, { category: 'legal', scope: 'national', name: 'Nationwide Legal Org', url: 'https://nat.example', email: 'info@nat.example', sources: ['https://a.example', 'https://b.example'] }), /threat/);
  const sub = RS.createResourceSubmission(s, { category: 'legal', scope: 'national', threat: 'immigration', name: 'Nationwide Legal Org', url: 'https://nat.example', email: 'info@nat.example', sources: ['https://a.example', 'https://b.example'] });
  assert.equal(sub.threat, 'immigration');
});

test('default-deny two-person pipeline: verify then a different reviewer publishes', () => {
  const s = freshStore();
  const sub = suggestHotline(s);
  // cannot publish before verification
  assert.throws(() => RS.publishResourceSubmission(s, bob, sub), /verified by a reviewer/);
  // verification requires independence + sources + number confirmation for a hotline
  assert.throws(() => RS.verifyResourceSubmission(s, alice, sub, { sources: threeSrc, numberConfirmed: true, independent: false }), /independently/);
  assert.throws(() => RS.verifyResourceSubmission(s, alice, sub, { sources: ['x'], numberConfirmed: true, independent: true }), /3\+ authoritative sources/);
  assert.throws(() => RS.verifyResourceSubmission(s, alice, sub, { sources: threeSrc, numberConfirmed: false, independent: true }), /number reaches/);
  RS.verifyResourceSubmission(s, alice, sub, { sources: threeSrc, numberConfirmed: true, independent: true });
  assert.equal(sub.status, 'verified');
  // two-person rule: the verifier cannot also publish
  assert.throws(() => RS.publishResourceSubmission(s, alice, sub), /different reviewer/);
  const r = RS.publishResourceSubmission(s, bob, sub);
  assert.equal(sub.status, 'published');
  assert.equal(r.status, 'published');
  assert.equal(r.community, true);
  const dir = RS.communityDirectory(s);
  assert.equal(dir.states['US-VA'].length, 1);
  assert.equal(dir.states['US-VA'][0].tel, '18445550100');
  assert.equal(dir.states['US-VA'][0].verified, true);
});

test('dedupe: same number cannot be suggested twice, nor if already published', () => {
  const s = freshStore();
  suggestHotline(s);
  assert.throws(() => suggestHotline(s, { name: 'Copycat' }), /already been suggested/);
  // publish it, then a fresh attempt is told it's already in the directory
  const sub = Object.values(s.data.resourceSubmissions)[0];
  RS.verifyResourceSubmission(s, alice, sub, { sources: threeSrc, numberConfirmed: true, independent: true });
  RS.publishResourceSubmission(s, bob, sub);
  assert.throws(() => suggestHotline(s, { name: 'Copycat2' }), /already in the directory/);
});

test('flag-as-malicious adds to the denylist and blocks resubmission', () => {
  const s = freshStore();
  const sub = suggestHotline(s);
  RS.flagResourceSubmission(s, alice, sub, 'glasshouse number');
  assert.equal(sub.status, 'flagged');
  assert.deepEqual(RS.listDenylist(s).blockedNumbers, ['18445550100']);
  // a new suggestion with the denylisted number is refused without revealing why
  assert.throws(() => suggestHotline(s, { name: 'Retry' }), /can’t be accepted/);
  // admin can remove it
  RS.removeFromDenylist(s, admin, { number: '18445550100' });
  assert.deepEqual(RS.listDenylist(s).blockedNumbers, []);
});

test('community dispute must be resolved by an uninvolved reviewer; retraction pulls it', () => {
  const s = freshStore();
  const sub = suggestHotline(s);
  RS.verifyResourceSubmission(s, alice, sub, { sources: threeSrc, numberConfirmed: true, independent: true });
  const r = RS.publishResourceSubmission(s, bob, sub);
  RS.disputeResource(s, { resourceId: r.id, text: 'The number now forwards to someone hostile.', reason: 'wrong-number' });
  assert.equal(r.disputed, true);
  // neither the verifier (alice) nor the publisher (bob) may resolve it
  assert.throws(() => RS.resolveResourceDispute(s, bob, r, { note: 'x' }), /not verify or publish/);
  assert.throws(() => RS.resolveResourceDispute(s, alice, r, { note: 'x' }), /not verify or publish/);
  RS.resolveResourceDispute(s, admin, r, { note: 'confirmed bad', retract: true, reason: 'Number no longer reaches the org', malicious: true });
  assert.equal(r.status, 'retracted');
  assert.equal(RS.communityDirectory(s).states['US-VA'], undefined); // gone from the directory
  assert.deepEqual(RS.listDenylist(s).blockedNumbers, ['18445550100']); // malicious → denylisted
});

test('reject closes a suggestion and keeps it out of the directory', () => {
  const s = freshStore();
  const sub = suggestHotline(s);
  RS.rejectResourceSubmission(s, alice, sub, 'Could not confirm the number against any source');
  assert.equal(sub.status, 'rejected');
  assert.equal(Object.keys(RS.communityDirectory(s).states).length, 0);
});

test('retention sweep drops closed submissions after the window, keeps pending', () => {
  const s = freshStore();
  const keep = suggestHotline(s);
  const drop = RS.createResourceSubmission(s, { category: 'legal', scope: 'US-DC', name: 'Old Rejected Org', url: 'https://old.example', email: 'info@old.example', sources: ['https://a.example', 'https://b.example'] });
  RS.rejectResourceSubmission(s, alice, drop, 'not confirmable');
  // backdate the rejected one past the retention window
  drop.createdAt = new Date(Date.now() - 400 * 86400e3).toISOString(); // past RETAIN_RESOURCE_SUBMISSION_DAYS
  const n = RS.sweepResources(s);
  assert.equal(n, 1);
  assert.ok(s.data.resourceSubmissions[keep.id], 'pending suggestion is kept');
  assert.ok(!s.data.resourceSubmissions[drop.id], 'old rejected suggestion is swept');
});

// ------------------------------------------------------------------ automated pre-verification (B)
const V = await import('../server/verify.js');

test('autoVerify: unique+consistent match, injection guard, scope guard', () => {
  const orgP = { name: 'ByPhone', scope: 'US-CA' };
  const orgH = { name: 'ByHost', scope: 'US-CA' };
  const idx = { byPhone: new Map([['4082901144', orgP]]), byHost: new Map([['evil.example', orgH]]) };
  assert.equal(V.autoVerify({ phone: '408-290-1144', scope: 'US-CA' }, idx), orgP, 'phone-only match');
  assert.equal(V.autoVerify({ host: 'evil.example', scope: 'US-CA' }, idx), orgH, 'host-only match');
  // trusted phone paired with a URL that resolves to a DIFFERENT trusted org → reject (injection guard)
  assert.equal(V.autoVerify({ phone: '408-290-1144', host: 'evil.example', scope: 'US-CA' }, idx), null);
  assert.equal(V.autoVerify({ phone: '408-290-1144', scope: 'US-VA' }, idx), null, 'scope mismatch');
  assert.equal(V.autoVerify({ phone: '999-999-9999', scope: 'US-CA' }, idx), null, 'no signal');
  assert.equal(V.autoVerify({}, idx), null, 'nothing to match');
});

test('submission matching the trusted dataset auto-stages the trusted record, unverified', () => {
  const s = freshStore();
  // Santa Clara County RRN is in server/data/trusted-orgs.json (408-290-1144, US-CA).
  const sub = RS.createResourceSubmission(s, {
    category: 'report', scope: 'US-CA', name: 'submitter typed name',
    phone: '408-290-1144', url: 'https://www.amigoscenter.com/rapidresponsenetwork',
    sources: threeSrc, note: 'please add',
  });
  assert.equal(sub.status, 'autostaged');
  const recs = Object.values(s.data.communityResources);
  assert.equal(recs.length, 1);
  const r = recs[0];
  assert.equal(r.status, 'autostaged');
  assert.equal(r.verified, false);
  assert.equal(r.name, 'Santa Clara County Rapid Response Network', 'stages the TRUSTED name, not the submitter string');
  assert.ok(r.autoExpireAt);
  const dir = RS.communityDirectory(s);
  const e = (dir.states['US-CA'] || []).find((x) => x.id === r.id);
  assert.ok(e, 'auto-staged entry is served in the directory');
  assert.equal(e.verified, false, 'served with the unverified badge');
});

test('non-matching and scope-mismatched submissions go to the normal queue, not public', () => {
  const s = freshStore();
  const miss = RS.createResourceSubmission(s, {
    category: 'report', scope: 'US-TX', name: 'Unknown Org',
    phone: '844-555-0199', url: 'https://nowhere.example', sources: threeSrc,
  });
  assert.equal(miss.status, 'pending');
  // trusted phone but wrong scope → not auto-staged
  const scoped = RS.createResourceSubmission(s, {
    category: 'report', scope: 'US-VA', name: 'Santa Clara in wrong state',
    phone: '408-290-1144', url: 'https://x.example', sources: threeSrc,
  });
  assert.equal(scoped.status, 'pending');
  assert.equal(Object.values(s.data.communityResources).length, 0, 'nothing public');
});

test('confirmAutostage publishes + verifies; sweep expires an unconfirmed entry', () => {
  const s = freshStore();
  RS.createResourceSubmission(s, {
    category: 'report', scope: 'US-CA', name: 'add santa clara', phone: '408-290-1144',
    url: 'https://www.amigoscenter.com/rapidresponsenetwork', sources: threeSrc,
  });
  const r = Object.values(s.data.communityResources)[0];
  RS.confirmAutostage(s, alice, r);
  assert.equal(r.status, 'published');
  assert.equal(r.verified, true);
  assert.equal(RS.communityDirectory(s).states['US-CA'].find((x) => x.id === r.id).verified, true);

  // a second, separate auto-staged entry that is never confirmed should expire out of the directory
  const s2 = freshStore();
  RS.createResourceSubmission(s2, {
    category: 'report', scope: 'US-CA', name: 'add kern', phone: '661-432-2230',
    url: 'http://www.rapidresponsekern.com', sources: threeSrc,
  });
  const r2 = Object.values(s2.data.communityResources)[0];
  assert.equal(r2.status, 'autostaged');
  RS.sweepResources(s2, Date.parse(r2.autoExpireAt) + 1000);
  assert.equal(r2.status, 'expired');
  assert.ok(!(RS.communityDirectory(s2).states['US-CA'] || []).some((x) => x.id === r2.id), 'expired entry is no longer served');
});

test('a duplicate of an auto-staged entry is refused', () => {
  const s = freshStore();
  RS.createResourceSubmission(s, {
    category: 'report', scope: 'US-CA', name: 'add santa clara', phone: '408-290-1144',
    url: 'https://www.amigoscenter.com/rapidresponsenetwork', sources: threeSrc,
  });
  assert.throws(() => RS.createResourceSubmission(s, {
    category: 'report', scope: 'US-CA', name: 'dupe', phone: '408-290-1144',
    url: 'https://www.amigoscenter.com/rapidresponsenetwork', sources: threeSrc,
  }), /already/i);
});

test('social-only trusted orgs match by phone, never by a shared social host', () => {
  // Boyle Heights IRN (323-805-1049) is social-only (instagram.com/...) in the dataset.
  V._resetTrustedIndex();
  const byPhone = V.autoVerify({ phone: '323-805-1049', scope: 'US-CA' });
  assert.ok(byPhone && /Boyle Heights/.test(byPhone.name), 'matches its unique phone');
  // A bare shared social host must never match an org (the handle, not the host, is the identifier).
  assert.equal(V.autoVerify({ host: 'instagram.com', scope: 'US-CA' }), null);
  assert.equal(V.autoVerify({ social: 'instagram.com', scope: 'US-CA' }), null);
});

test('website-only NATIONAL org in the dataset auto-stages with no phone (CAIR)', () => {
  const s = freshStore();
  V._resetTrustedIndex();
  const sub = RS.createResourceSubmission(s, {
    category: 'report', scope: 'national', threat: 'hate', name: 'submitter typed name',
    url: 'https://www.cair.com/report-an-incident', email: 'info@cair.example',
    sources: threeSrc, note: 'please add',
  });
  assert.equal(sub.status, 'autostaged');
  const r = Object.values(s.data.communityResources)[0];
  assert.equal(r.status, 'autostaged');
  assert.equal(r.verified, false);
  assert.equal(r.tel, null, 'a website-only org stages with no phone');
  assert.equal(r.scope, 'national');
  assert.ok(/CAIR/.test(r.name), 'stages the TRUSTED record, not the submitter string');
});

test('website-only STATE org auto-stages by host, served unverified (Mountain State Justice, WV)', () => {
  const s = freshStore();
  V._resetTrustedIndex();
  const sub = RS.createResourceSubmission(s, {
    category: 'legal', scope: 'US-WV', name: 'submitter typed',
    url: 'https://mountainstatejustice.org', email: 'info@msj.example', sources: threeSrc,
  });
  assert.equal(sub.status, 'autostaged');
  const r = Object.values(s.data.communityResources)[0];
  assert.equal(r.tel, null);
  assert.equal(r.name, 'Mountain State Justice');
  const e = (RS.communityDirectory(s).states['US-WV'] || []).find((x) => x.id === r.id);
  assert.ok(e, 'served in the WV directory');
  assert.equal(e.verified, false, 'with the unverified badge');
});

test('isReverifyDue flags a stale published resource; markReverified resets the clock', () => {
  const s = freshStore();
  RS.createResourceSubmission(s, { category: 'report', scope: 'US-CA', name: 'add santa clara',
    phone: '408-290-1144', url: 'https://www.amigoscenter.com/rapidresponsenetwork', sources: threeSrc });
  const r = Object.values(s.data.communityResources)[0];
  RS.confirmAutostage(s, alice, r);
  assert.equal(r.status, 'published');
  r.publishedAt = new Date(Date.now() - 400 * 86400e3).toISOString();   // ~400 days old → due
  assert.equal(RS.isReverifyDue(r), true);
  RS.markReverified(s, alice, r);
  assert.equal(RS.isReverifyDue(r), false, 're-verify resets the staleness clock');
  assert.ok(r.lastReverifiedAt);
  assert.equal(RS.listCommunityResources(s).find((x) => x.id === r.id).reverifyDue, false);
});
