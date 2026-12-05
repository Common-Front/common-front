// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as A from '../server/alerts.js';

const mkStore = () => ({ data: { reviewerPushSubs: {}, reviewers: {} } });
const EP = (x) => `https://fcm.googleapis.com/fcm/send/${x}`;

test('reviewerSubscribe validates the push host and dedupes by endpoint', () => {
  const s = mkStore();
  assert.throws(() => A.reviewerSubscribe(s, 'alice', { endpoint: 'https://evil.example/x' }), /Unsupported/);
  A.reviewerSubscribe(s, 'alice', { endpoint: EP('a'), keys: { p256dh: 'k', auth: 'z' } });
  assert.equal(Object.keys(s.data.reviewerPushSubs).length, 1);
  const again = A.reviewerSubscribe(s, 'bob', { endpoint: EP('a') }); // same endpoint -> update, not add
  assert.equal(Object.keys(s.data.reviewerPushSubs).length, 1);
  assert.equal(again.username, 'bob', 'ownership follows the latest subscribe');
});

test('reviewerUnsubscribe removes by endpoint', () => {
  const s = mkStore();
  A.reviewerSubscribe(s, 'alice', { endpoint: EP('a') });
  A.reviewerUnsubscribe(s, EP('a'));
  assert.equal(Object.keys(s.data.reviewerPushSubs).length, 0);
});

test('pushToReviewers buzzes only ON-DUTY reviewers and prunes dead subscriptions', async () => {
  const s = mkStore();
  s.data.reviewers = {
    alice: { username: 'alice', onDuty: true },
    bob: { username: 'bob', onDuty: false },
    carol: { username: 'carol', onDuty: true },
  };
  A.reviewerSubscribe(s, 'alice', { endpoint: EP('alice') });
  A.reviewerSubscribe(s, 'bob', { endpoint: EP('bob') });
  A.reviewerSubscribe(s, 'carol', { endpoint: EP('carol') });
  const calls = [];
  const fakeFetch = async (url) => { calls.push(url); const dead = url.includes('carol'); return { status: dead ? 410 : 201, ok: !dead }; };
  const sent = await A.pushToReviewers(s, fakeFetch);
  assert.ok(!calls.some((u) => u.includes('bob')), 'off-duty reviewer is never pushed');
  assert.ok(calls.some((u) => u.includes('alice')) && calls.some((u) => u.includes('carol')));
  assert.equal(sent, 1, 'alice delivered; carol 410 does not count');
  assert.ok(!Object.values(s.data.reviewerPushSubs).some((x) => x.endpoint.includes('carol')), 'dead subscription pruned');
});
