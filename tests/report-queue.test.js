// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isNetworkError, pruneQueue, addEntry, flushQueue, MAX_TRIES } from '../public/js/report-queue.js';

test('isNetworkError: only genuine connectivity failures queue', () => {
  assert.equal(isNetworkError(new TypeError('Failed to fetch')), true);
  const server = Object.assign(new Error('bad'), { fromServer: true, status: 422 });
  assert.equal(isNetworkError(server), false);
});

test('pruneQueue drops aged-out and try-exhausted entries', () => {
  const now = 1_700_000_000_000;
  const q = [
    { id: 'fresh', createdAt: now - 1000, tries: 0 },
    { id: 'old', createdAt: now - 49 * 3600e3, tries: 0 },
    { id: 'exhausted', createdAt: now - 1000, tries: MAX_TRIES },
  ];
  const r = pruneQueue(q, now);
  assert.deepEqual(r.kept.map((e) => e.id), ['fresh']);
  assert.equal(r.droppedAge.length, 1);
  assert.equal(r.droppedTries.length, 1);
});

test('addEntry drops evidence over the byte cap but keeps the text report', () => {
  const big = { id: 'a', createdAt: Date.now(), files: [{ blob: { size: 50 * 1024 * 1024 }, mime: 'image/jpeg' }] };
  const { queue, droppedEvidence } = addEntry([], big, { maxBytes: 40 * 1024 * 1024 });
  assert.equal(droppedEvidence, true);
  assert.equal(queue[0].files.length, 0);
  // under the cap: evidence kept
  const small = { id: 'b', createdAt: Date.now(), files: [{ blob: { size: 1024 }, mime: 'image/jpeg' }] };
  assert.equal(addEntry([], small).droppedEvidence, false);
});

test('flushQueue sends newest-first, removes sent, calls onSent', async () => {
  let store = [{ id: 'a', createdAt: 1, files: [] }, { id: 'b', createdAt: 2, files: [] }];
  const order = [];
  const res = await flushQueue({
    getQueue: () => store, setQueue: (q) => { store = q; },
    sendEntry: async (e) => { order.push(e.id); },
    onSent: async (e) => { e._done = true; },
    now: () => 1000,
  });
  assert.deepEqual(order, ['b', 'a']);  // newest first
  assert.equal(store.length, 0);
  assert.equal(res.sent, 2);
});

test('flushQueue stops at the first failure and bumps tries without removing', async () => {
  let store = [{ id: 'a', createdAt: 2, files: [], tries: 0 }, { id: 'b', createdAt: 1, files: [], tries: 0 }];
  const tried = [];
  const res = await flushQueue({
    getQueue: () => store, setQueue: (q) => { store = q; },
    sendEntry: async (e) => { tried.push(e.id); throw new Error('server down'); },
    now: () => 1000,
  });
  assert.deepEqual(tried, ['a']);       // attempted newest, then stopped
  assert.equal(res.sent, 0);
  assert.equal(res.failed, 1);
  assert.equal(store.length, 2);        // nothing removed
  assert.equal(store.find((e) => e.id === 'a').tries, 1);
});

test('flushQueue persists partial progress via saveProgress', async () => {
  let store = [{ id: 'a', createdAt: 1, receipt: null, files: [{ blob: { size: 1 } }, { blob: { size: 1 } }] }];
  const snapshots = [];
  await flushQueue({
    getQueue: () => store, setQueue: (q) => { store = q; snapshots.push(JSON.parse(JSON.stringify(store))); },
    sendEntry: async (e, saveProgress) => {
      e.receipt = 'R'; await saveProgress();               // report sent
      e.files = e.files.slice(1); await saveProgress();    // one blob sent
      e.files = e.files.slice(1); await saveProgress();    // last blob sent
    },
    now: () => 1000,
  });
  // saw the receipt set and the files drain to zero before removal
  assert.ok(snapshots.some((s) => s[0] && s[0].receipt === 'R' && s[0].files.length === 1));
  assert.equal(store.length, 0);
});
