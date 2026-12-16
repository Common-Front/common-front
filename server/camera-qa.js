// SPDX-License-Identifier: AGPL-3.0-or-later
// Camera data QA: assign cameras to US states (point-in-polygon against the committed
// Natural Earth boundary asset), tally per-state coverage by type + confidence, run an
// integrity scan (invalid coords, exact-coordinate duplicates, tight clusters, out-of-US),
// and compare the nationwide ALPR total against published baselines. Pure functions so the
// logic is unit-testable without the live store; the CLI (scripts/camera-qa-report.mjs)
// wires in the real store and boundary file.
import { cameraConfidence } from './cameras.js';

const round6 = (n) => Math.round(n * 1e6) / 1e6;

// Published nationwide ALPR camera baselines (for a sanity band, not per-state ground truth).
// All are themselves OSM-derived or survey snapshots, so treat as order-of-magnitude checks.
export const ALPR_BASELINES = [
  { name: 'Pew Research (2024 OSM snapshot)', count: 109577 },
  { name: 'maxintel OSM snapshot', count: 116655 },
  { name: 'DeFlock (OSM-derived, range)', low: 119000, high: 143000 },
];

export function alprBaselineBand() {
  const lows = [], highs = [];
  for (const b of ALPR_BASELINES) { lows.push(b.low ?? b.count); highs.push(b.high ?? b.count); }
  return { low: Math.min(...lows), high: Math.max(...highs) };
}

export function classifyAlpr(count) {
  const { low, high } = alprBaselineBand();
  if (count < low * 0.8) return { band: 'below', note: 'notably below published snapshots — possible ingest gap' };
  if (count > high * 1.2) return { band: 'above', note: 'notably above published snapshots — check for duplicates' };
  return { band: 'in-range', note: 'within the published range' };
}

// Ray-casting even-odd test against one ring.
function inRing(lon, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
    if (((yi > lat) !== (yj > lat)) && (lon < (xj - xi) * (lat - yi) / ((yj - yi) || 1e-12) + xi)) inside = !inside;
  }
  return inside;
}

// Build a fast lookup structure from the boundary payload's `states` map.
export function buildStateIndex(boundaries) {
  const entries = Object.entries(boundaries.states).map(([postal, s]) => ({
    postal, name: s.name, bbox: s.bbox, rings: s.rings,
  }));
  return { entries, snapDeg: 0.1 };
}

// Assign a (lat, lon) to a US state postal code, or null if clearly outside.
// Containment first; then a bounded nearest-vertex snap (~11km) to recover points that fall
// just offshore of the coarse coastline (e.g. downtown Miami on Biscayne Bay).
export function assignState(index, lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  for (const s of index.entries) {
    const [a, b, c, d] = s.bbox;
    if (lon < a || lon > c || lat < b || lat > d) continue;
    let crosses = 0;
    for (const ring of s.rings) if (inRing(lon, lat, ring)) crosses++;
    if (crosses % 2 === 1) return s.postal;
  }
  const snap = index.snapDeg, snapSq = snap * snap;
  let best = null, bestD = snapSq;
  for (const s of index.entries) {
    const [a, b, c, d] = s.bbox;
    if (lon < a - snap || lon > c + snap || lat < b - snap || lat > d + snap) continue;
    for (const ring of s.rings) for (const pt of ring) {
      const dx = pt[0] - lon, dy = pt[1] - lat, dd = dx * dx + dy * dy;
      if (dd < bestD) { bestD = dd; best = s.postal; }
    }
  }
  return best;
}

function validCoord(c) {
  return Number.isFinite(c.lat) && Number.isFinite(c.lon) &&
    Math.abs(c.lat) <= 90 && Math.abs(c.lon) <= 180 && !(c.lat === 0 && c.lon === 0);
}

// Full scan over a camera map (id -> camera). Only published cameras are tallied for coverage;
// integrity is checked over all published records.
export function scanCameras(cameras, index) {
  const all = Object.values(cameras);
  const published = all.filter((c) => c.status === 'published');

  const perState = {};
  const byType = {};
  const byConfidence = { single: 0, corroborated: 0, reviewerVerified: 0 };
  let unassigned = 0;
  const invalidCoords = [];
  const coordCells = new Map();   // exact round6 coord -> count (duplicate detection)
  const tightCells = new Map();   // ~11m grid cell -> count (tight-cluster detection)

  for (const c of published) {
    byType[c.type] = (byType[c.type] || 0) + 1;
    const tier = cameraConfidence(c);
    if (tier === 'reviewer-verified') byConfidence.reviewerVerified++;
    else if (tier === 'corroborated') byConfidence.corroborated++;
    else byConfidence.single++;

    if (!validCoord(c)) { invalidCoords.push(c.id); continue; }

    const key = `${round6(c.lat)},${round6(c.lon)}`;
    coordCells.set(key, (coordCells.get(key) || 0) + 1);
    const gk = `${Math.round(c.lat / 1e-4)},${Math.round(c.lon / 1e-4)}`; // ~11m cell
    tightCells.set(gk, (tightCells.get(gk) || 0) + 1);

    const st = assignState(index, c.lat, c.lon);
    if (!st) { unassigned++; continue; }
    const row = perState[st] || (perState[st] = { total: 0, byType: {}, byConfidence: { single: 0, corroborated: 0, reviewerVerified: 0 } });
    row.total++;
    row.byType[c.type] = (row.byType[c.type] || 0) + 1;
    if (tier === 'reviewer-verified') row.byConfidence.reviewerVerified++;
    else if (tier === 'corroborated') row.byConfidence.corroborated++;
    else row.byConfidence.single++;
  }

  let exactDupGroups = 0, exactDupExtra = 0;
  for (const n of coordCells.values()) if (n > 1) { exactDupGroups++; exactDupExtra += n - 1; }
  let tightClusterCells = 0, tightClusterCameras = 0;
  for (const n of tightCells.values()) if (n > 1) { tightClusterCells++; tightClusterCameras += n; }

  return {
    total: all.length,
    published: published.length,
    byType,
    byConfidence,
    perState,
    unassigned,
    integrity: {
      invalidCoords,
      exactDupGroups,
      exactDupExtra,          // redundant cameras beyond one-per-exact-coordinate
      tightClusterCells,      // grid cells (~11m) holding >1 camera
      tightClusterCameras,
    },
    alpr: { count: byType.alpr || 0, ...classifyAlpr(byType.alpr || 0) },
  };
}

// --- Stale-camera retirement (gated on the per-state seed manifest) ---------------------------
// An OSM-sourced camera is "stale" when the latest *successful* seed of its state did not refresh
// it — i.e. its sources.osm.lastSeen predates that seed (beyond a small grace for clock skew). This
// keys off the manifest timestamp, never calendar days, so it is immune to an irregular seed
// cadence: it only ever fires when a seed genuinely ran and genuinely did not find the camera.
// Exemptions: reviewer-verified cameras, community-only submissions, points outside the US, and any
// camera without OSM freshness data. States whose latest seed is not `ok` are gated out entirely,
// and a per-state cap aborts a state where more than maxRetirePct would retire (a partial seed must
// never mass-retire).
function osmLastSeen(c) {
  return (c.sources && c.sources.osm && c.sources.osm.lastSeen) || null;
}

export function findStaleCameras(store, index, opts = {}) {
  const graceMs = (opts.graceDays ?? 1) * 86400000;
  const maxPct = opts.maxRetirePct ?? 0.5;
  const manifest = store.data.seedManifest || {};
  const byState = {};
  for (const c of Object.values(store.data.cameras || {})) {
    if (c.status !== 'published') continue;
    const isOsm = !!(c.sources && c.sources.osm) || c.source === 'osm';
    if (!isOsm) continue;          // community-only submission: exempt
    if (c.verified) continue;      // reviewer-verified: exempt
    const st = assignState(index, c.lat, c.lon);
    if (!st) continue;             // outside the US / unassigned: never retire
    const row = byState[st] || (byState[st] = { osmPublished: 0, candidates: [] });
    row.osmPublished++;
    const mf = manifest[st];
    if (!mf || mf.status !== 'ok' || !mf.at) continue; // gate: no confirmed-successful seed
    const seedAt = Date.parse(mf.at);
    if (Number.isNaN(seedAt)) continue;
    const ls = osmLastSeen(c);
    if (!ls) continue;             // no OSM freshness data: can't tell, don't retire
    const lsMs = Date.parse(ls);
    if (Number.isNaN(lsMs)) continue;
    if (lsMs < seedAt - graceMs) row.candidates.push(c.id);
  }
  const result = { retire: [], skippedStates: [], gatedStates: [], perState: {} };
  for (const [st, row] of Object.entries(byState)) {
    const mf = manifest[st];
    const gated = !(mf && mf.status === 'ok' && mf.at);
    const n = row.candidates.length;
    const pct = row.osmPublished ? n / row.osmPublished : 0;
    result.perState[st] = { osmPublished: row.osmPublished, candidates: n, pct, gated };
    if (gated) { result.gatedStates.push(st); continue; }
    if (n === 0) continue;
    if (pct > maxPct) { result.skippedStates.push({ state: st, candidates: n, osmPublished: row.osmPublished, pct }); continue; }
    result.retire.push(...row.candidates);
  }
  return result;
}

// Mark the given camera ids retired (hidden from the public map + counts, not deleted — reviewers
// keep them, and a reappearance in a later OSM seed reinstates them). Only published cameras move.
export function retireCameras(store, ids, at = Date.now()) {
  const when = new Date(at).toISOString();
  let n = 0;
  for (const id of ids) {
    const c = store.data.cameras[id];
    if (!c || c.status !== 'published') continue;
    c.status = 'retired';
    c.retiredAt = when;
    c.retiredReason = 'absent from latest OSM seed';
    n++;
  }
  return n;
}
