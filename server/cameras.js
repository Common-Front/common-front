// SPDX-License-Identifier: AGPL-3.0-or-later
// Surveillance-camera map layer.
//
// What we map: FIXED, mass-tracking surveillance that watches everyone's movements —
// automatic license-plate readers (ALPR, incl. Flock), face-recognition cameras,
// traffic-enforcement cameras (red-light/speed), and general CCTV — so people can make an
// informed choice about where they travel.
//
// What we deliberately DO NOT map: gunshot-detection sensors (ShotSpotter / SoundThinking) or
// anything whose purpose is to detect a violent act. This feature is about privacy from
// indiscriminate tracking, never about evading detection of a crime. That boundary is a
// deliberate decision, not an oversight (see docs/CAMERAS.md).
//
// Two sources, both self-hosted (nothing phones home): a periodic import from OpenStreetMap
// (the dataset DeFlock and the EFF Atlas of Surveillance use), and community submissions that a
// reviewer verifies. Cameras are fixed public infrastructure, not people, so — unlike reports —
// they are stored and shown as exact points.

import { config } from './config.js';
import { randomId } from './crypto.js';
import { RuleError } from './domain.js';
import { scrub } from '../shared/scrub.js';

export const CAMERA_TYPES = ['alpr', 'face', 'traffic', 'cctv', 'other'];
const must = (cond, msg, status) => { if (!cond) throw new RuleError(msg, status); };
const now = () => Date.now();
const iso = (t) => new Date(t).toISOString();
const DAY = 86400e3;

export function inArea(lat, lon) {
  const [s, w, n, e] = config.CAMERA_AREA;
  return lat >= s && lat <= n && lon >= w && lon <= e;
}

// Rough metres between two lat/lon points (equirectangular approximation — accurate enough at
// street scale for de-duplicating points a few tens of metres apart).
export function metresBetween(aLat, aLon, bLat, bLon) {
  const R = 6371000, rad = Math.PI / 180;
  const x = (bLon - aLon) * rad * Math.cos(((aLat + bLat) / 2) * rad);
  const y = (bLat - aLat) * rad;
  return Math.sqrt(x * x + y * y) * R;
}

const validCoord = (lat, lon) => Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
const round6 = (n) => Math.round(n * 1e6) / 1e6; // ~0.1 m; avoids spurious precision

// --- Provenance & confidence (Phase 2) ---------------------------------------------------------
// Each camera carries a `sources` map of independent attestations ({ osm:{id,firstSeen,lastSeen},
// community:{by,at}, ... }); `confidence` is derived from it. These helpers also understand legacy
// records that predate `sources` by falling back to the old single `source` field, so the API keeps
// working before the one-time provenance migration runs.
function sourceKinds(cam) {
  if (cam.sources && typeof cam.sources === 'object') { const k = Object.keys(cam.sources); if (k.length) return k; }
  return cam.source ? [cam.source] : [];
}
/** 'reviewer-verified' (a human confirmed it) > 'corroborated' (>=2 independent sources) > 'single'. */
export function cameraConfidence(cam) {
  if (cam.verified) return 'reviewer-verified';
  return sourceKinds(cam).length >= 2 ? 'corroborated' : 'single';
}
/** Add or refresh one source attestation on a camera, lifting a legacy record into the model first. */
function attachSource(cam, kind, info, at) {
  if (!cam.sources || typeof cam.sources !== 'object' || !Object.keys(cam.sources).length) {
    cam.sources = {};
    if (cam.source === 'community') cam.sources.community = { by: cam.addedBy || 'public', at: cam.createdAt };
    else if (cam.source === 'osm') cam.sources.osm = { id: cam.osmId || null, firstSeen: cam.createdAt, lastSeen: cam.createdAt };
  }
  const ex = cam.sources[kind];
  cam.sources[kind] = ex ? { ...ex, ...info, lastSeen: iso(at) } : { ...info, firstSeen: iso(at), lastSeen: iso(at) };
  return cam;
}
/** One-time backfill: give every legacy camera a `sources` map derived from its old fields. */
export function migrateCameraProvenance(store) {
  let n = 0;
  for (const c of Object.values(store.data.cameras)) {
    if (c.sources && typeof c.sources === 'object' && Object.keys(c.sources).length) continue;
    c.sources = {};
    if (c.source === 'community') c.sources.community = { by: c.addedBy || 'public', at: c.createdAt };
    else c.sources.osm = { id: c.osmId || null, firstSeen: c.createdAt, lastSeen: c.createdAt };
    n++;
  }
  return n;
}

// A near-duplicate: a camera of the same type within CAMERA_DEDUPE_METERS that isn't rejected.
function nearDuplicate(store, lat, lon, type, exceptId = null) {
  return Object.values(store.data.cameras).find((c) => c.id !== exceptId && c.type === type && c.status !== 'rejected'
    && metresBetween(lat, lon, c.lat, c.lon) <= config.CAMERA_DEDUPE_METERS);
}

/** Community submission -> pending. A claim to verify, never trusted on arrival. */
export function suggestCamera(store, input, { sourceHmac = '' } = {}, at = now()) {
  must(input && typeof input === 'object', 'Invalid submission');
  const lat = Number(input.lat), lon = Number(input.lon);
  must(validCoord(lat, lon), 'A valid location is required');
  must(inArea(lat, lon), `The camera map covers ${config.CAMERA_AREA_NAME}. That location is outside it.`, 422);
  const type = String(input.type || '');
  must(CAMERA_TYPES.includes(type), 'Choose a camera type');
  must(!nearDuplicate(store, lat, lon, type), 'A camera of that type is already mapped there (or is awaiting review).', 409);
  const note = scrub(String(input.note || '').slice(0, 280)).text;
  const cam = {
    id: randomId(), lat: round6(lat), lon: round6(lon), type,
    source: 'community', status: 'pending', verified: false,
    note, osmId: null, addedBy: 'public', srcKey: sourceHmac || null,
    sources: { community: { by: 'public', at: iso(at) } },
    createdAt: iso(at), verifiedBy: null, verifiedAt: null, rejectedReason: null,
  };
  store.data.cameras[cam.id] = cam;
  store.bump('cameras.suggested');
  store.audit('public', 'camera.suggest', cam.id);
  return cam;
}

/**
 * Bulk upsert from an OpenStreetMap import. Each item: { lat, lon, type, osmId, note? }.
 * OSM points are shown immediately (source 'osm', verified false) so the map isn't empty — a
 * reviewer can confirm or remove them. Re-running updates existing points by osmId, never
 * resurrects a reviewer-rejected point, and skips near-duplicates.
 */
export function importOsmCameras(store, items, at = now()) {
  let added = 0, updated = 0, skipped = 0;
  const byOsm = new Map(Object.values(store.data.cameras).filter((c) => c.osmId).map((c) => [c.osmId, c]));
  for (const it of items || []) {
    const lat = Number(it.lat), lon = Number(it.lon);
    const type = CAMERA_TYPES.includes(it.type) ? it.type : 'cctv';
    if (!validCoord(lat, lon) || !inArea(lat, lon)) { skipped++; continue; }
    const osmId = it.osmId != null ? String(it.osmId) : null;
    let existing = osmId && byOsm.get(osmId);
    if (!existing) {
      // Corroborate a nearby point of ANOTHER source (e.g. a community submission) by attaching an
      // osm attestation to it — but keep two distinct OSM nodes within range apart (two real cameras
      // on one pole have different osmIds), so this only merges when one side has no osm id.
      const near = nearDuplicate(store, lat, lon, type);
      if (near && (!osmId || !near.osmId)) existing = near;
    }
    if (existing) {
      if (existing.status === 'rejected') { skipped++; continue; } // a reviewer rejected it; don't resurrect
      if (existing.status === 'retired') { existing.status = 'published'; existing.retiredAt = null; existing.retiredReason = null; } // reappeared in OSM: reinstate
      existing.lat = round6(lat); existing.lon = round6(lon); existing.type = type;
      if (osmId && !existing.osmId) existing.osmId = osmId;
      attachSource(existing, 'osm', { id: osmId || (existing.sources && existing.sources.osm && existing.sources.osm.id) || null }, at);
      if (osmId) byOsm.set(osmId, existing);
      updated++; continue;
    }
    const cam = {
      id: randomId(), lat: round6(lat), lon: round6(lon), type,
      source: 'osm', status: 'published', verified: false,
      note: it.note ? scrub(String(it.note).slice(0, 280)).text : '',
      osmId, addedBy: 'osm', srcKey: null,
      sources: { osm: { id: osmId, firstSeen: iso(at), lastSeen: iso(at) } },
      createdAt: iso(at), verifiedBy: null, verifiedAt: null, rejectedReason: null,
    };
    store.data.cameras[cam.id] = cam;
    if (osmId) byOsm.set(osmId, cam);
    added++;
  }
  if (added) store.bump('cameras.imported', added);
  store.audit('osm', 'camera.import', `added:${added} updated:${updated} skipped:${skipped}`);
  return { added, updated, skipped };
}

/** Public map layer: published cameras as exact points. Carries no submitter/source-key info. */
// Map raw OpenStreetMap tags to one of our five categories. Exported so the import CLI and its
// test agree on the mapping. Gunshot sensors are not surveillance cameras and never map here.
export function classifyOsmTags(tags) {
  const t = tags || {};
  const st = String(t['surveillance:type'] || '').toLowerCase();
  const man = String(t.manufacturer || '').toLowerCase();
  const camt = String(t['camera:type'] || '').toLowerCase();
  const zone = String(t['surveillance:zone'] || t.surveillance || '').toLowerCase();
  if (t.highway === 'speed_camera' || t.enforcement) return 'traffic';
  if (st === 'alpr' || camt === 'alpr' || /flock/.test(man)) return 'alpr';
  if (/fac(e|ial)/.test(st) || /fac(e|ial)/.test(camt)) return 'face';
  if (zone === 'traffic') return 'traffic';
  if (st === 'camera' || camt || t.man_made === 'surveillance') return 'cctv';
  return 'other';
}
// Parse an import file's already-parsed JSON into import items. Accepts Overpass JSON
// ({ elements }), a GeoJSON FeatureCollection ({ features }), or a plain array of
// { lat, lon, type, osmId }. Exported so the import CLI and its tests share one parser.
export function parseImportElements(raw) {
  const feats = Array.isArray(raw) ? raw : ((raw && (raw.elements || raw.features)) || []);
  const items = [];
  for (const f of feats) {
    if (!f) continue;
    if (f.tags) { // Overpass element (node, or way/relation with a computed center)
      const ll = f.lat != null ? f : f.center;
      if (ll && ll.lat != null && ll.lon != null) items.push({ lat: ll.lat, lon: ll.lon, type: classifyOsmTags(f.tags), osmId: f.id != null ? `n${f.id}` : null });
      continue;
    }
    if (f.lat != null && f.lon != null && !f.geometry) { items.push({ lat: f.lat, lon: f.lon, type: f.type || 'other', osmId: f.osmId ?? null, note: f.note }); continue; }
    const g = f.geometry; // GeoJSON Point feature
    if (!g || g.type !== 'Point' || !Array.isArray(g.coordinates)) continue;
    const [lon, lat] = g.coordinates;
    const tags = f.properties || {};
    const id = f.id ?? tags['@id'] ?? tags.id ?? null;
    items.push({ lat, lon, type: classifyOsmTags(tags), osmId: id != null ? String(id) : null });
  }
  return items;
}
export function publicCameras(store, { bbox = null, limit = config.CAMERA_MAX_RESULTS } = {}) {
  let out = Object.values(store.data.cameras).filter((c) => c.status === 'published');
  if (bbox) { const [s, w, n, e] = bbox; out = out.filter((c) => c.lat >= s && c.lat <= n && c.lon >= w && c.lon <= e); }
  return out.slice(0, limit).map((c) => ({ id: c.id, lat: c.lat, lon: c.lon, type: c.type, verified: c.verified, confidence: cameraConfidence(c), source: c.source, note: c.note || undefined }));
}

export function pendingCameras(store) {
  return Object.values(store.data.cameras)
    .filter((c) => c.status === 'pending')
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((c) => ({ id: c.id, lat: c.lat, lon: c.lon, type: c.type, note: c.note || '', createdAt: c.createdAt }));
}

export function verifyCamera(store, reviewer, cam, at = now()) {
  must(cam && cam.status === 'pending', 'Only a pending camera can be verified');
  cam.status = 'published'; cam.verified = true; cam.verifiedBy = reviewer.username; cam.verifiedAt = iso(at);
  store.bump('cameras.verified');
  store.audit(reviewer.username, 'camera.verify', cam.id);
  return cam;
}

/** Reject a pending submission, or take down a bad published point (a false positive). */
export function rejectCamera(store, reviewer, cam, reason = '', at = now()) {
  must(cam && (cam.status === 'pending' || cam.status === 'published'), 'Camera is not reviewable');
  cam.status = 'rejected'; cam.rejectedReason = String(reason || '').slice(0, 200);
  cam.verifiedBy = reviewer.username; cam.verifiedAt = iso(at);
  store.bump('cameras.rejected');
  store.audit(reviewer.username, 'camera.reject', cam.id);
  return cam;
}

/** Retention: drop abandoned pending submissions and old rejected rows. */
export function sweepCameras(store, at = now()) {
  let deleted = 0;
  for (const [id, c] of Object.entries(store.data.cameras)) {
    const age = (at - Date.parse(c.createdAt)) / DAY;
    if ((c.status === 'pending' && age > config.RETAIN_CAMERA_PENDING_DAYS)
      || (c.status === 'rejected' && age > config.RETAIN_CAMERA_REJECTED_DAYS)) {
      delete store.data.cameras[id]; deleted++;
    }
  }
  if (deleted) store.bump('deleted.cameras', deleted);
  return { deleted };
}

/** Counts for the transparency view and the console dashboard. */
export function cameraCounts(store) {
  const all = Object.values(store.data.cameras);
  return {
    published: all.filter((c) => c.status === 'published').length,
    pending: all.filter((c) => c.status === 'pending').length,
    fromOsm: all.filter((c) => c.status === 'published' && c.source === 'osm').length,
    communityVerified: all.filter((c) => c.status === 'published' && c.source === 'community').length,
    byConfidence: (() => { const pub = all.filter((c) => c.status === 'published'); const b = { single: 0, corroborated: 0, reviewerVerified: 0 };
      for (const c of pub) { const t = cameraConfidence(c); if (t === 'reviewer-verified') b.reviewerVerified++; else if (t === 'corroborated') b.corroborated++; else b.single++; } return b; })(),
  };
}

// Merge a seed-run manifest (NDJSON, one {state,status,at,...} record per line) into
// store.data.seedManifest, keyed by state with the latest record winning. Malformed lines are
// skipped. Returns the number of records applied. The retirement gate reads this map to confirm a
// state's most recent seed succeeded before retiring any of its cameras.
export function applySeedManifest(store, ndjsonText) {
  store.data.seedManifest = store.data.seedManifest || {};
  let n = 0;
  for (const line of String(ndjsonText).split('\n')) {
    const t = line.trim();
    if (!t) continue;
    let rec;
    try { rec = JSON.parse(t); } catch { continue; }
    if (!rec || typeof rec.state !== 'string' || !rec.state) continue;
    store.data.seedManifest[rec.state] = rec;
    n++;
  }
  return n;
}
