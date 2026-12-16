// SPDX-License-Identifier: AGPL-3.0-or-later
// Surveillance-camera map layer (OSM seed + community submissions). See docs/CAMERAS.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-cam-test-'));
process.env.MASTER_KEY_HEX = 'a'.repeat(64);
process.env.POW_DIFFICULTY_BITS = '4';

const { Store } = await import('../server/store.js');
const CAM = await import('../server/cameras.js');
const { createServer } = await import('../server/index.js');
const { hashToken } = await import('../server/crypto.js');
const D = await import('../server/domain.js');
import crypto from 'node:crypto';

const freshStore = () => new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'cf-cam-s-')));
const rev = { username: 'rhea', role: 'reviewer' };
// Baltimore, inside SERVICE_AREA [38.40,-78.25,39.80,-76.30]
const LAT = 39.29, LON = -76.61;

test('a community suggestion is pending, unverified, point-exact, with a scrubbed note', () => {
  const s = freshStore();
  const c = CAM.suggestCamera(s, { lat: LAT, lon: LON, type: 'alpr', note: 'Pole-mounted Flock at the corner' }, { sourceHmac: 'k' });
  assert.equal(c.status, 'pending');
  assert.equal(c.verified, false);
  assert.equal(c.source, 'community');
  assert.equal(c.srcKey, 'k');
  assert.equal(c.lat, 39.29); // exact point: cameras are infrastructure, not people
  assert.ok(c.note.length > 0);
  assert.equal(CAM.publicCameras(s).length, 0, 'not public until verified');
  assert.equal(CAM.pendingCameras(s).length, 1);
});

test('rejects out-of-area, bad coordinates, and unknown types', () => {
  const s = freshStore();
  assert.throws(() => CAM.suggestCamera(s, { lat: 51.5, lon: -0.12, type: 'alpr' }, {}), /outside/i); // London
  assert.throws(() => CAM.suggestCamera(s, { lat: 999, lon: 0, type: 'alpr' }, {}), /location/i);
  assert.throws(() => CAM.suggestCamera(s, { lat: LAT, lon: LON, type: 'bogus' }, {}), /type/i);
});

test('near-duplicate of the same type is refused; a different type or a far point is allowed', () => {
  const s = freshStore();
  CAM.suggestCamera(s, { lat: LAT, lon: LON, type: 'alpr' }, {});
  assert.throws(() => CAM.suggestCamera(s, { lat: LAT + 0.00005, lon: LON, type: 'alpr' }, {}), /already mapped/); // ~5.5 m
  assert.equal(CAM.suggestCamera(s, { lat: LAT, lon: LON, type: 'face' }, {}).type, 'face', 'different type at same spot ok');
  assert.equal(CAM.suggestCamera(s, { lat: LAT + 0.01, lon: LON, type: 'alpr' }, {}).type, 'alpr', 'same type ~1.1 km away ok');
});

test('verify publishes; reject takes down (including an already-published point)', () => {
  const s = freshStore();
  const c = CAM.suggestCamera(s, { lat: LAT, lon: LON, type: 'cctv' }, {});
  CAM.verifyCamera(s, rev, c);
  assert.equal(c.status, 'published');
  assert.equal(c.verified, true);
  const pub = CAM.publicCameras(s);
  assert.equal(pub.length, 1);
  assert.equal(pub[0].srcKey, undefined, 'public payload never leaks the source HMAC');
  CAM.rejectCamera(s, rev, c, 'bad point');
  assert.equal(CAM.publicCameras(s).length, 0);
  assert.throws(() => CAM.verifyCamera(s, rev, c), /pending/, 'a rejected camera cannot be re-verified');
});

test('OSM import upserts by osmId, dedupes, never resurrects a rejected point', () => {
  const s = freshStore();
  assert.deepEqual(CAM.importOsmCameras(s, [{ lat: LAT, lon: LON, type: 'alpr', osmId: 'n1' }]), { added: 1, updated: 0, skipped: 0 });
  let r = CAM.importOsmCameras(s, [{ lat: LAT + 0.00001, lon: LON, type: 'alpr', osmId: 'n1' }]);
  assert.equal(r.added, 0); assert.equal(r.updated, 1);
  assert.equal(CAM.importOsmCameras(s, [{ lat: 51.5, lon: -0.12, type: 'alpr', osmId: 'n2' }]).skipped, 1);
  const pub = CAM.publicCameras(s);
  assert.equal(pub.length, 1);
  assert.equal(pub[0].verified, false);
  assert.equal(pub[0].source, 'osm');
  const cam = Object.values(s.data.cameras).find((c) => c.osmId === 'n1');
  CAM.rejectCamera(s, rev, cam);
  assert.equal(CAM.importOsmCameras(s, [{ lat: LAT, lon: LON, type: 'alpr', osmId: 'n1' }]).skipped, 1);
  assert.equal(CAM.publicCameras(s).length, 0);
});

test('sweep deletes stale pending and rejected; counts reflect state', () => {
  const s = freshStore();
  const old = Date.now() - 365 * 86400e3;
  CAM.suggestCamera(s, { lat: LAT, lon: LON, type: 'alpr' }, {}, old); // stale pending
  const keep = CAM.suggestCamera(s, { lat: LAT + 0.01, lon: LON, type: 'cctv' }, {}); // fresh pending
  CAM.verifyCamera(s, rev, keep);
  const before = CAM.cameraCounts(s);
  assert.equal(before.published, 1);
  assert.equal(before.pending, 1);
  assert.equal(CAM.sweepCameras(s).deleted, 1);
  assert.equal(CAM.cameraCounts(s).pending, 0);
});

test('classifyOsmTags maps OSM surveillance tags; gunshot sensors are not cameras', () => {
  assert.equal(CAM.classifyOsmTags({ man_made: 'surveillance', 'surveillance:type': 'ALPR', manufacturer: 'Flock Safety' }), 'alpr');
  assert.equal(CAM.classifyOsmTags({ 'surveillance:type': 'camera', 'camera:type': 'facial_recognition' }), 'face');
  assert.equal(CAM.classifyOsmTags({ highway: 'speed_camera' }), 'traffic');
  assert.equal(CAM.classifyOsmTags({ man_made: 'surveillance', 'surveillance:zone': 'traffic' }), 'traffic');
  assert.equal(CAM.classifyOsmTags({ man_made: 'surveillance', 'surveillance:type': 'camera' }), 'cctv');
  assert.equal(CAM.classifyOsmTags({ man_made: 'surveillance' }), 'cctv');
  assert.equal(CAM.classifyOsmTags({ amenity: 'bench' }), 'other');
});

test('nationwide: accepts points across the US; bbox and limit bound the response', () => {
  const s = freshStore();
  const dc = CAM.suggestCamera(s, { lat: 39.29, lon: -76.61, type: 'alpr' }, {});
  const la = CAM.suggestCamera(s, { lat: 34.05, lon: -118.24, type: 'alpr' }, {}); // Los Angeles — now in area
  CAM.verifyCamera(s, rev, dc); CAM.verifyCamera(s, rev, la);
  assert.equal(CAM.publicCameras(s).length, 2, 'both coasts are published');
  const near = CAM.publicCameras(s, { bbox: [38, -78, 40, -75] }); // a box around DC
  assert.equal(near.length, 1);
  assert.equal(near[0].lat, 39.29);
  assert.equal(CAM.publicCameras(s, { limit: 1 }).length, 1, 'limit caps the result');
});

test('OSM import keeps distinct nearby nodes (dedupe is by OSM id, not distance)', () => {
  const s = freshStore();
  const r = CAM.importOsmCameras(s, [
    { lat: 39.29000, lon: -76.61000, type: 'alpr', osmId: 'n1' },
    { lat: 39.29003, lon: -76.61000, type: 'alpr', osmId: 'n2' }, // ~3 m away, a different node
  ]);
  assert.equal(r.added, 2, 'two real OSM nodes near each other both import');
  assert.equal(CAM.publicCameras(s).length, 2);
});

test('parseImportElements reads Overpass JSON, GeoJSON, and plain arrays; ignores junk', () => {
  const ov = CAM.parseImportElements({ elements: [
    { type: 'node', id: 5, lat: 39.1, lon: -76.7, tags: { man_made: 'surveillance', 'surveillance:type': 'ALPR' } },
    { type: 'node', id: 6, lat: 39.2, lon: -76.8, tags: { highway: 'speed_camera' } },
  ] });
  assert.equal(ov.length, 2);
  assert.deepEqual(ov[0], { lat: 39.1, lon: -76.7, type: 'alpr', osmId: 'n5' });
  assert.equal(ov[1].type, 'traffic');
  const gj = CAM.parseImportElements({ type: 'FeatureCollection', features: [
    { type: 'Feature', id: 'n9', geometry: { type: 'Point', coordinates: [-76.6, 39.3] }, properties: { man_made: 'surveillance', 'camera:type': 'facial_recognition' } },
  ] });
  assert.equal(gj.length, 1);
  assert.equal(gj[0].type, 'face');
  assert.equal(gj[0].osmId, 'n9');
  assert.deepEqual([gj[0].lat, gj[0].lon], [39.3, -76.6]);
  const pa = CAM.parseImportElements([{ lat: 39.0, lon: -76.5, type: 'cctv', osmId: null }]);
  assert.equal(pa.length, 1); assert.equal(pa[0].type, 'cctv');
  assert.deepEqual(CAM.parseImportElements(null), []);
  assert.deepEqual(CAM.parseImportElements({ error: 'banned' }), []); // an Overpass error object yields no points
});

test('parseImportElements captures the OSM id that osmium --add-unique-id emits, wherever it lands', () => {
  // `osmium export --add-unique-id=type_id` stamps each feature with its id (e.g. "n42"); depending
  // on the osmium version it appears as a top-level "id" or in properties as "@id" or "id". All
  // three must become osmId, so re-seeds dedupe by id instead of leaving every point unlinked.
  const base = { type: 'Feature', geometry: { type: 'Point', coordinates: [-76.6, 39.3] }, properties: { man_made: 'surveillance' } };
  assert.equal(CAM.parseImportElements({ features: [{ ...base, id: 'n42' }] })[0].osmId, 'n42');
  assert.equal(CAM.parseImportElements({ features: [{ ...base, properties: { ...base.properties, '@id': 'n43' } }] })[0].osmId, 'n43');
  assert.equal(CAM.parseImportElements({ features: [{ ...base, properties: { ...base.properties, id: 'n44' } }] })[0].osmId, 'n44');
  // Regression guard: with no --add-unique-id, osmium emits no id and osmId is null — the symptom
  // the seed script's flag fixes at the source.
  assert.equal(CAM.parseImportElements({ features: [base] })[0].osmId, null);
});

test('HTTP: public list, PoW-gated suggest, reviewer-gated verify, publish round-trip', async () => {
  const store = freshStore();
  store.data.reviewers['boss'] = { username: 'boss', role: 'admin', active: true, passwordHash: 'x' };
  store.data.sessions[hashToken('boss-tok')] = D.newSession('boss');
  const server = createServer(store);
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const H = { 'Content-Type': 'application/json', 'X-Common-Front': '1' };
  const get = (p, h = {}) => fetch(base + p, { headers: { ...H, ...h } });
  const post = (p, b, h = {}) => fetch(base + p, { method: 'POST', headers: { ...H, ...h }, body: JSON.stringify(b) });
  const solve = (ch) => { for (let i = 0; ; i++) { const n = String(i); if (crypto.createHash('sha256').update(`${ch}:${n}`).digest('hex')[0] === '0') return n; } };
  try {
    assert.equal((await get('/api/cameras')).status, 200);
    assert.equal((await post('/api/cameras/suggest', { lat: LAT, lon: LON, type: 'alpr' })).status, 429, 'suggest without PoW is refused');
    const { challenge } = await (await get('/api/pow')).json();
    assert.equal((await post('/api/cameras/suggest', { lat: LAT, lon: LON, type: 'alpr', note: 'Flock', pow: { challenge, nonce: solve(challenge) } })).status, 200);
    assert.equal((await get('/api/review/cameras')).status, 401, 'reviewer list requires a session');
    const q = await (await get('/api/review/cameras', { Cookie: 'cf_rev=boss-tok' })).json();
    assert.equal(q.pending.length, 1);
    const id = q.pending[0].id;
    assert.equal((await post(`/api/review/cameras/${id}/verify`, {})).status, 401);
    assert.equal((await post(`/api/review/cameras/${id}/verify`, {}, { Cookie: 'cf_rev=boss-tok' })).status, 200);
    const pub = await (await get('/api/cameras')).json();
    assert.equal(pub.length, 1);
    assert.equal(pub[0].verified, true);
    const faraway = await (await get('/api/cameras?bbox=33,-119,35,-117')).json(); // LA box, nothing there
    assert.equal(faraway.length, 0, 'bbox query excludes points outside the box');
  } finally { server.close(); }
});

test('Phase 2a: new writes carry a sources map and confidence tier', () => {
  const s = freshStore();
  CAM.importOsmCameras(s, [{ lat: 39.29, lon: -76.61, type: 'alpr', osmId: 'n100' }]);
  const cam = Object.values(s.data.cameras).find((c) => c.osmId === 'n100');
  assert.ok(cam.sources && cam.sources.osm && cam.sources.osm.id === 'n100');
  assert.equal(CAM.cameraConfidence(cam), 'single');
  const cm = CAM.suggestCamera(s, { lat: 40.0, lon: -75.0, type: 'cctv' });
  assert.ok(cm.sources && cm.sources.community);
  assert.equal(CAM.cameraConfidence(cm), 'single');
  CAM.verifyCamera(s, { username: 'rev' }, cm);
  assert.equal(CAM.cameraConfidence(cm), 'reviewer-verified');
});

test('Phase 2a: an OSM import near a community point corroborates it instead of adding a duplicate', () => {
  const s = freshStore();
  const cm = CAM.suggestCamera(s, { lat: 39.2900, lon: -76.6100, type: 'alpr' });
  assert.equal(CAM.cameraConfidence(cm), 'single');
  const before = Object.keys(s.data.cameras).length;
  const res = CAM.importOsmCameras(s, [{ lat: 39.29003, lon: -76.6100, type: 'alpr', osmId: 'n200' }]); // ~3 m
  assert.equal(Object.keys(s.data.cameras).length, before, 'no new camera created');
  assert.equal(res.updated, 1);
  assert.ok(cm.sources.osm && cm.sources.community, 'both attestations present');
  assert.equal(CAM.cameraConfidence(cm), 'corroborated');
});

test('Phase 2a: two distinct OSM nodes within range stay separate', () => {
  const s = freshStore();
  CAM.importOsmCameras(s, [{ lat: 39.29, lon: -76.61, type: 'alpr', osmId: 'n1' }]);
  const res = CAM.importOsmCameras(s, [{ lat: 39.29003, lon: -76.61, type: 'alpr', osmId: 'n2' }]); // ~3 m, different node
  assert.equal(res.added, 1, 'distinct osmId -> new camera, not merged');
  assert.equal(Object.keys(s.data.cameras).length, 2);
});

test('Phase 2a: migrateCameraProvenance backfills legacy records and helpers read legacy too', () => {
  const s = freshStore();
  s.data.cameras.leg = { id: 'leg', lat: 39.29, lon: -76.61, type: 'alpr', source: 'osm', status: 'published', verified: false, osmId: 'n9', createdAt: new Date().toISOString() };
  assert.equal(CAM.cameraConfidence(s.data.cameras.leg), 'single'); // legacy fallback before migration
  assert.equal(CAM.migrateCameraProvenance(s), 1);
  assert.equal(s.data.cameras.leg.sources.osm.id, 'n9');
  assert.equal(CAM.migrateCameraProvenance(s), 0); // idempotent
});

test('Phase 2a: publicCameras exposes a confidence tier', () => {
  const s = freshStore();
  CAM.importOsmCameras(s, [{ lat: 39.29, lon: -76.61, type: 'alpr', osmId: 'n5' }]);
  const pub = CAM.publicCameras(s);
  assert.equal(pub.length, 1);
  assert.equal(pub[0].confidence, 'single');
});

test('Phase 2d: /api/transparency exposes the camera confidence breakdown', async () => {
  const store = freshStore();
  CAM.importOsmCameras(store, [{ lat: 39.29, lon: -76.61, type: 'alpr', osmId: 'n1' }]);
  const server = createServer(store);
  await new Promise((r) => server.listen(0, r));
  try {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/transparency`, { headers: { 'X-Common-Front': '1' } });
    const t = await r.json();
    assert.equal(t.cameras, 1);
    assert.ok(t.cameraConfidence && typeof t.cameraConfidence.single === 'number' && typeof t.cameraConfidence.corroborated === 'number' && typeof t.cameraConfidence.reviewerVerified === 'number');
    assert.equal(t.cameraConfidence.single, 1);
  } finally { server.close(); }
});
