// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../server/store.js';
import { buildStateIndex, findStaleCameras, retireCameras } from '../server/camera-qa.js';
import { importOsmCameras } from '../server/cameras.js';

// Two square states: ZZ over [-1,1], YY over [2,4].
const FAKE = {
  source: 'test', tolDeg: 0, generated: 'test',
  states: {
    ZZ: { name: 'Zed', bbox: [-1, -1, 1, 1], rings: [[[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]]] },
    YY: { name: 'Why', bbox: [2, 2, 4, 4], rings: [[[2, 2], [4, 2], [4, 4], [2, 4], [2, 2]]] },
  },
};
const idx = buildStateIndex(FAKE);
const T = '2026-12-16T00:00:00Z';
const daysBefore = (d) => new Date(Date.parse(T) - d * 86400000).toISOString();
const freshStore = () => new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'cf-rt-')), { skipLoad: true });
const osm = (id, lat, lon, lastSeen, extra = {}) => ({ id, lat, lon, type: 'alpr', status: 'published', source: 'osm', sources: lastSeen ? { osm: { id, lastSeen } } : undefined, ...extra });

test('findStaleCameras: only OSM cameras absent from the latest successful seed, with exemptions', () => {
  const store = freshStore();
  store.data.seedManifest = { ZZ: { status: 'ok', at: T } }; // YY has no manifest -> gated
  store.data.cameras = {
    s1: osm('s1', 0.2, 0.2, daysBefore(10)),                 // stale -> candidate
    s2: osm('s2', 0.3, 0.3, T),                              // fresh -> no
    s3: osm('s3', 0.4, 0.4, daysBefore(10), { verified: true }), // reviewer-verified -> exempt
    s4: { id: 's4', lat: 0.5, lon: 0.5, type: 'alpr', status: 'published', source: 'community' }, // community -> exempt
    s5: { id: 's5', lat: 0.6, lon: 0.6, type: 'alpr', status: 'published', source: 'osm' },        // osm, no lastSeen -> no
    s6: osm('s6', 3, 3, daysBefore(10)),                     // stale but YY ungated -> gated, not retired
  };
  const r = findStaleCameras(store, idx, { graceDays: 1 });
  assert.deepEqual(r.retire, ['s1']);
  assert.ok(r.gatedStates.includes('YY'));
  assert.equal(r.perState.ZZ.candidates, 1);
  assert.equal(r.perState.YY.gated, true);
});

test('findStaleCameras: per-state cap aborts a state where too many would retire', () => {
  const store = freshStore();
  store.data.seedManifest = { ZZ: { status: 'ok', at: T } };
  store.data.cameras = {
    a: osm('a', 0.1, 0.1, daysBefore(10)),
    b: osm('b', 0.2, 0.2, daysBefore(10)),
    c: osm('c', 0.3, 0.3, daysBefore(10)),
    d: osm('d', 0.4, 0.4, T), // fresh
  };
  const r = findStaleCameras(store, idx, { graceDays: 1, maxRetirePct: 0.5 });
  assert.equal(r.retire.length, 0);                  // 3/4 = 75% > cap -> nothing retired
  assert.equal(r.skippedStates.length, 1);
  assert.equal(r.skippedStates[0].state, 'ZZ');
  assert.equal(r.skippedStates[0].candidates, 3);
});

test('retireCameras: only published move to retired; count returned', () => {
  const store = freshStore();
  store.data.cameras = {
    p: osm('p', 0, 0, T), q: osm('q', 0.1, 0.1, T, { status: 'rejected' }),
  };
  const n = retireCameras(store, ['p', 'q', 'missing'], Date.parse(T));
  assert.equal(n, 1);
  assert.equal(store.data.cameras.p.status, 'retired');
  assert.equal(store.data.cameras.p.retiredReason, 'absent from latest OSM seed');
  assert.equal(store.data.cameras.q.status, 'rejected'); // untouched
});

test('a retired camera is reinstated when it reappears in an OSM seed', () => {
  const store = freshStore();
  store.data.cameras = {
    z: { id: 'z', lat: 39.29, lon: -76.61, type: 'alpr', status: 'retired', source: 'osm', osmId: 'n9', retiredAt: T, retiredReason: 'absent from latest OSM seed', sources: { osm: { id: 'n9', lastSeen: daysBefore(40) } } },
  };
  importOsmCameras(store, [{ lat: 39.29, lon: -76.61, type: 'alpr', osmId: 'n9' }]);
  assert.equal(store.data.cameras.z.status, 'published');
  assert.equal(store.data.cameras.z.retiredAt, null);
});
