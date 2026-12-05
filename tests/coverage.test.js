// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as COV from '../server/coverage.js';

const mkStore = () => ({ data: { coverageLog: [] } });
const H = 3600e3, D = 86400e3;

test('recordCoverage logs only boolean transitions, in order, with no identities', () => {
  const s = mkStore();
  assert.equal(COV.recordCoverage(s, true, 1000), true);
  assert.equal(COV.recordCoverage(s, true, 2000), false, 'no change is not logged');
  assert.equal(COV.recordCoverage(s, false, 3000), true);
  assert.deepEqual(s.data.coverageLog, [{ at: 1000, on: true }, { at: 3000, on: false }]);
  for (const e of s.data.coverageLog) assert.deepEqual(Object.keys(e).sort(), ['at', 'on'], 'only {at,on} — no username');
  COV.recordCoverage(s, true, 2500);                         // out-of-order ts is clamped forward
  assert.ok(s.data.coverageLog.at(-1).at >= 3000);
});

test('coverageStats computes the uptime fraction over a window', () => {
  const now = 100 * D, s = mkStore();
  s.data.coverageLog = [{ at: now - 24 * H, on: true }, { at: now - 12 * H, on: false }, { at: now, on: false }];
  assert.equal(COV.coverageStats(s, now, [1])['1'].pct, 50);
});

test('coverageStats carries state from before the window and counts an open interval to now', () => {
  const now = 100 * D, s = mkStore();
  s.data.coverageLog = [{ at: now - 10 * D, on: true }];     // on since before the window, still on
  assert.equal(COV.coverageStats(s, now, [1])['1'].pct, 100);
});

test('pruneCoverage keeps the anchor that defines state at the window boundary', () => {
  const now = 100 * D, s = mkStore();
  s.data.coverageLog = [
    { at: now - 200 * D, on: true }, { at: now - 150 * D, on: false },
    { at: now - 100 * D, on: true }, { at: now - 10 * D, on: false },
  ];
  const removed = COV.pruneCoverage(s, now, 90);
  assert.ok(removed >= 1);
  assert.equal(s.data.coverageLog[0].at, now - 100 * D, 'the last entry before the cutoff is retained as anchor');
});

test('empty log yields 0% and never crashes', () => {
  const s = mkStore();
  assert.equal(COV.coverageStats(s, Date.now(), [30])['30'].pct, 0);
  assert.equal(COV.pruneCoverage(s, Date.now(), 90), 0);
});

import * as REC from '../server/record.js';

test('publicCoverage is a lagged aggregate, null until a full window of history exists', () => {
  const now = 100 * D, s = mkStore();
  s.data.coverageLog = [{ at: now - 5 * D, on: true }];           // only 5 days → not enough
  assert.equal(COV.publicCoverage(s, now, { lagHours: 24, windowDays: 30 }), null);
  s.data.coverageLog = [{ at: now - 60 * D, on: true }];          // on the whole lagged window
  const pc = COV.publicCoverage(s, now, { lagHours: 24, windowDays: 30 });
  assert.equal(pc.days, 30);
  assert.equal(pc.pct, 100);
});

test('recentCounts tallies record events in the window and ignores older ones', () => {
  const now = Date.parse('2026-06-15T00:00:00Z');
  const iso = (d) => new Date(now - d * 86400e3).toISOString();
  const s = { data: { record: {
    1: { event: 'published', at: iso(1) }, 2: { event: 'published', at: iso(2) },
    3: { event: 'corrected', at: iso(3) }, 4: { event: 'retracted', at: iso(5) },
    5: { event: 'published', at: iso(40) },                        // older than 30d → excluded
  } } };
  const c = REC.recentCounts(s, now, 30);
  assert.deepEqual({ p: c.published, c: c.corrected, r: c.retracted }, { p: 2, c: 1, r: 1 });
});
