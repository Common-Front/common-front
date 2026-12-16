// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store, SqliteStore } from '../server/store.js';
import { applySeedManifest } from '../server/cameras.js';

test('applySeedManifest: merges NDJSON, keyed by state, latest wins, bad lines skipped', () => {
  const store = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'cf-sm-')), { skipLoad: true });
  const nd = [
    '{"state":"washington","status":"ok","at":"2026-12-16T00:00:00Z","scanned":1200,"added":1200}',
    '{"state":"nevada","status":"download-failed","at":"2026-12-16T00:01:00Z"}',
    '   ',                                   // blank line
    'not json at all',                       // malformed
    '{"status":"ok","at":"x"}',              // missing state
    '{"state":"washington","status":"ok","at":"2026-12-16T00:05:00Z","scanned":1300,"added":100}', // newer WA
  ].join('\n');
  const n = applySeedManifest(store, nd);
  assert.equal(n, 3); // WA(old), NV, WA(new) — 3 valid records applied
  assert.equal(Object.keys(store.data.seedManifest).length, 2); // washington, nevada
  assert.equal(store.data.seedManifest.washington.scanned, 1300); // latest WA won
  assert.equal(store.data.seedManifest.washington.at, '2026-12-16T00:05:00Z');
  assert.equal(store.data.seedManifest.nevada.status, 'download-failed');
});

test('seedManifest persists across a SQLite store reopen', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-sm-db-'));
  const s = new SqliteStore(dir);
  applySeedManifest(s, '{"state":"utah","status":"ok","at":"2026-12-16T12:00:00Z","scanned":42,"added":40,"updated":2,"skipped":0}\n');
  s.save();
  const reopened = new SqliteStore(dir);
  assert.equal(reopened.data.seedManifest.utah.status, 'ok');
  assert.equal(reopened.data.seedManifest.utah.added, 40);
  assert.equal(reopened.data.seedManifest.utah.at, '2026-12-16T12:00:00Z');
});
