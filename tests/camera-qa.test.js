// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildStateIndex, assignState, scanCameras, classifyAlpr } from '../server/camera-qa.js';

// A tiny synthetic "country": one square state ZZ covering lon/lat [-1,1].
const FAKE = {
  source: 'test', tolDeg: 0, generated: 'test',
  states: { ZZ: { name: 'Zedland', bbox: [-1, -1, 1, 1], rings: [[[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]]] } },
};
const idx = buildStateIndex(FAKE);

test('assignState: containment, vertex-snap, and clear outside', () => {
  assert.equal(assignState(idx, 0.2, 0.2), 'ZZ');        // inside
  assert.equal(assignState(idx, 1.03, 1.03), 'ZZ');      // just outside a corner → snaps
  assert.equal(assignState(idx, 1.5, 1.5), null);        // too far → unassigned
  assert.equal(assignState(idx, NaN, 0), null);          // invalid
});

test('scanCameras: tallies coverage, confidence, and integrity', () => {
  const cams = {
    a: { id: 'a', lat: 0.2, lon: 0.2, type: 'alpr', status: 'published', source: 'osm' },           // ZZ, single
    b: { id: 'b', lat: 0.5, lon: 0.5, type: 'cctv', status: 'published', verified: true },           // ZZ, reviewer-verified
    c: { id: 'c', lat: 0.2, lon: 0.2, type: 'alpr', status: 'published', source: 'osm' },           // exact dup of a
    e: { id: 'e', lat: 50, lon: 50, type: 'alpr', status: 'published', source: 'osm' },             // unassigned
    f: { id: 'f', lat: 0, lon: 0, type: 'alpr', status: 'published', source: 'osm' },               // invalid (null island)
    g: { id: 'g', lat: 0.2, lon: 0.2, type: 'alpr', status: 'pending', source: 'osm' },             // not published
    h: { id: 'h', lat: 0.6, lon: 0.6, type: 'alpr', status: 'published', sources: { osm: {}, community: {} } }, // corroborated
  };
  const r = scanCameras(cams, idx);
  assert.equal(r.total, 7);
  assert.equal(r.published, 6);                 // g excluded
  assert.equal(r.byType.alpr, 5);
  assert.equal(r.byType.cctv, 1);
  assert.equal(r.byConfidence.reviewerVerified, 1);
  assert.equal(r.byConfidence.corroborated, 1);
  assert.equal(r.byConfidence.single, 4);
  assert.equal(r.perState.ZZ.total, 4);         // a, b, c, h (e unassigned, f invalid)
  assert.equal(r.unassigned, 1);                // e
  assert.equal(r.integrity.invalidCoords.length, 1);
  assert.deepEqual(r.integrity.invalidCoords, ['f']);
  assert.equal(r.integrity.exactDupGroups, 1);  // a & c
  assert.equal(r.integrity.exactDupExtra, 1);
  assert.equal(r.integrity.tightClusterCells, 1);
  assert.equal(r.integrity.tightClusterCameras, 2);
});

test('classifyAlpr: below / in-range / above the published band', () => {
  assert.equal(classifyAlpr(50000).band, 'below');
  assert.equal(classifyAlpr(125000).band, 'in-range');
  assert.equal(classifyAlpr(250000).band, 'above');
});

test('real boundary asset assigns known US cities correctly', () => {
  const b = JSON.parse(fs.readFileSync(new URL('../geodata/us-states-boundaries.json', import.meta.url), 'utf8'));
  const ri = buildStateIndex(b);
  assert.equal(Object.keys(b.states).length, 51); // 50 states + DC
  assert.equal(assignState(ri, 37.7749, -122.4194), 'CA'); // San Francisco
  assert.equal(assignState(ri, 40.7128, -74.006), 'NY');   // New York City
  assert.equal(assignState(ri, 38.9072, -77.0369), 'DC');  // Washington DC
  assert.equal(assignState(ri, 25.7617, -80.1918), 'FL');  // Miami (coastal snap)
  assert.equal(assignState(ri, 30, -50), null);            // mid-Atlantic
});
