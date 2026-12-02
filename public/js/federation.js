// SPDX-License-Identifier: AGPL-3.0-or-later
// Federation phase 3: CLIENT-SIDE NODE ROUTING (foundation).
//
// Loads the signed registry (cached like meta), folds it to the active nodes, and resolves which
// node is "home" for a given area or cell. This is a pure ON-DEVICE bounds lookup — the user's
// precise location is never sent to a central router to decide routing. See docs/FEDERATION.md
// §§2–3. With a single registered node every lookup returns that node, so behaviour is unchanged
// until a second node is listed; the cross-node request/stream routing is built on top of this.

import { api, kvGet, kvSet } from './util.js';
import { center } from '/shared/geohash.js';

let NODES = [];   // active nodes from the registry (folded)

/** Fold the signed append-only registry into the current set of active nodes. */
export function foldRegistry(reg) {
  const m = new Map();
  for (const e of reg?.entries || []) {
    if (e.event === 'node-added' || e.event === 'node-updated') m.set(e.node.id, { ...e.node, status: 'active' });
    else if (e.event === 'node-distrusted') m.set(e.nodeId, { ...(m.get(e.nodeId) || {}), status: 'distrusted' });
    else if (e.event === 'node-retired') m.set(e.nodeId, { ...(m.get(e.nodeId) || {}), status: 'retired' });
  }
  return [...m.values()].filter((n) => n.status === 'active' && Array.isArray(n.bounds) && n.bounds.length === 4 && n.url);
}

/** Load (and cache) the registry; fall back to the cached copy offline. Returns active nodes. */
export async function loadRegistry() {
  let reg;
  try { reg = await api('/data/registry.json'); kvSet('registry-cache', reg); }
  catch { reg = await kvGet('registry-cache'); }
  NODES = foldRegistry(reg || {});
  return NODES;
}

export const nodes = () => NODES;

const inBounds = ([s, w, n, e], lat, lon) => lat >= s && lat <= n && lon >= w && lon <= e;
const boundsCenter = ([s, w, n, e]) => ({ lat: (s + n) / 2, lon: (w + e) / 2 });
const dist2 = (a, b) => (a.lat - b.lat) ** 2 + (a.lon - b.lon) ** 2;

/** Home node for a lat/lon: among nodes whose bounds contain it, the one whose bounds-centre is
 *  nearest (a deterministic border rule). Returns null if no active node covers the point. */
export function nodeForPoint(lat, lon, list = NODES) {
  const covering = list.filter((n) => inBounds(n.bounds, lat, lon));
  if (covering.length <= 1) return covering[0] || null;
  return covering.slice().sort((a, b) =>
    dist2(boundsCenter(a.bounds), { lat, lon }) - dist2(boundsCenter(b.bounds), { lat, lon }))[0];
}

/** Home node for a geohash cell (resolved by the cell's centre). */
export function nodeForCell(cell, list = NODES) {
  const c = center(cell);
  return nodeForPoint(c.lat, c.lon, list);
}

/** Distinct active nodes that cover any of the given cells — the set to stream from / route to. */
export function nodesForCells(cells, list = NODES) {
  const out = new Map();
  for (const cell of cells) { const n = nodeForCell(cell, list); if (n) out.set(n.id, n); }
  return [...out.values()];
}

/** Normalised origin for a node (no trailing slash). */
export const nodeOrigin = (n) => (n?.url || '').replace(/\/+$/, '');

/** Base origin to use for a cell's node: '' when it's this node (same-origin) or unserved
 *  (falls through to the local node, which answers 'outside the service area' as today),
 *  otherwise the peer node's origin. */
export function routeBase(cell) {
  const n = nodeForCell(cell);
  if (!n) return '';
  const o = nodeOrigin(n);
  return o === location.origin ? '' : o;
}

function baseForNode(n) { const o = nodeOrigin(n); return o === location.origin ? '' : o; }

/** Distinct stream bases for a set of watched-area cell lists: each area's home-node origin
 *  ('' = this node). Returns [''] when nothing is watched, so the serving node is still streamed. */
export function streamBases(cellLists) {
  const bases = new Set();
  for (const cells of cellLists || []) for (const c of cells || []) { const n = nodeForCell(c); if (n) bases.add(baseForNode(n)); }
  if (!bases.size) bases.add('');
  return [...bases];
}

/** True when a point is covered by some active node other than the one serving this app. */
export function coveredElsewhere(lat, lon, selfOrigin, list = NODES) {
  const n = nodeForPoint(lat, lon, list);
  return n && nodeOrigin(n) !== (selfOrigin || '').replace(/\/+$/, '') ? n : null;
}
