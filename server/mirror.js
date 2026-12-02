// SPDX-License-Identifier: AGPL-3.0-or-later
// Federation phase 2: RECORD MIRRORING. On a timer, pull each peer node's signed public
// record, verify it (hash chain + the peer's checkpoint signed by the key PINNED for that
// node in the registry), and hold a READ-ONLY mirror. A node never re-signs another node's
// data; the network-wide record is simply the union of per-node signed logs. See
// docs/FEDERATION.md §4.
//
// PRIVACY (non-negotiable): only the already-public record and node metadata cross the wire.
// The record contains no reporter data, evidence, addresses, or precise locations, so mirroring
// cannot leak any of those — there is nothing of the kind to pull.

import fs from 'node:fs';
import { config } from './config.js';
import { GENESIS, verifyChain, verifyCheckpoint } from './record.js';

const REGISTRY = new URL('../public/data/registry.json', import.meta.url).pathname;

/** Fold the signed registry into the set of ACTIVE peers (excluding this node). */
export function peers() {
  let reg;
  try { reg = JSON.parse(fs.readFileSync(REGISTRY, 'utf8')); } catch { return []; }
  const nodes = new Map();
  for (const e of reg.entries || []) {
    if (e.event === 'node-added' || e.event === 'node-updated') nodes.set(e.node.id, { ...e.node, status: 'active' });
    else if (e.event === 'node-distrusted') nodes.set(e.nodeId, { ...(nodes.get(e.nodeId) || {}), status: 'distrusted' });
    else if (e.event === 'node-retired') nodes.set(e.nodeId, { ...(nodes.get(e.nodeId) || {}), status: 'retired' });
  }
  const self = (config.PUBLIC_ORIGIN || '').replace(/\/$/, '');
  return [...nodes.values()].filter((n) => n.status === 'active' && n.recordKey && n.url
    && n.url.replace(/\/$/, '') !== self);
}

const meta = (store, id) => (store.data.mirrorMeta[id] ||= { seq: 0, head: GENESIS, checkpoint: null, pinned: null, problems: [], lastPulledAt: null });

/** Pull + verify one peer's full record; store the verified mirror or record the problem.
 *  fetchImpl is injectable for tests. Returns { id, ok, seq, problems }. */
export async function pullPeer(store, peer, fetchImpl = fetch) {
  const m = meta(store, peer.id);
  m.url = peer.url; m.recordKey = peer.recordKey; m.lastPulledAt = new Date().toISOString();
  const base = peer.url.replace(/\/$/, '');
  const get = async (p) => { const r = await fetchImpl(base + p); if (!r.ok) throw new Error(p + ' HTTP ' + r.status); return r.json(); };
  try {
    const [logEntries, head] = await Promise.all([get('/api/record/log?from=1'), get('/api/record/head')]);
    const chain = verifyChain(logEntries);
    if (!chain.ok) throw new Error(`chain broken at #${chain.at}: ${chain.reason}`);
    if (!head || head.head !== chain.head || head.seq !== chain.seq) throw new Error('served head does not match the recomputed chain');
    if (chain.seq === 0) {   // empty record: nothing published yet, nothing signed to verify
      for (const k of Object.keys(store.data.mirror)) if (k.startsWith(peer.id + ':')) delete store.data.mirror[k];
      m.seq = 0; m.head = GENESIS; m.checkpoint = null; m.problems = [];
      return { id: peer.id, ok: true, seq: 0, problems: [] };
    }
    if (!verifyCheckpoint(head.checkpoint, peer.recordKey)) throw new Error('checkpoint not signed by the registry-pinned record key');
    // rollback / equivocation guard against the last pinned checkpoint we accepted
    if (m.pinned && chain.seq < m.pinned.seq) throw new Error(`rollback: peer head seq ${chain.seq} < pinned ${m.pinned.seq}`);
    if (m.pinned && chain.seq >= m.pinned.seq) {
      const prefix = verifyChain(logEntries.slice(0, m.pinned.seq));
      if (prefix.ok && prefix.head !== m.pinned.head) throw new Error('equivocation: history before the pinned checkpoint changed');
    }
    // accept: replace this peer's mirrored entries wholesale (read-only copy)
    for (const k of Object.keys(store.data.mirror)) if (k.startsWith(peer.id + ':')) delete store.data.mirror[k];
    for (const e of logEntries) store.data.mirror[`${peer.id}:${e.seq}`] = e;
    m.seq = chain.seq; m.head = chain.head; m.checkpoint = head.checkpoint; m.problems = [];
    m.pinned = { seq: chain.seq, head: chain.head, at: head.checkpoint?.at || new Date().toISOString() };
    return { id: peer.id, ok: true, seq: chain.seq, problems: [] };
  } catch (e) {
    m.problems = [String(e.message || e)];
    return { id: peer.id, ok: false, seq: m.seq, problems: m.problems };
  }
}

export async function pullAll(store, fetchImpl = fetch) {
  const ps = peers();
  const results = [];
  for (const p of ps) results.push(await pullPeer(store, p, fetchImpl));
  if (ps.length) store.save();
  return results;
}

export function federationStatus(store) {
  return {
    self: { origin: config.PUBLIC_ORIGIN },
    peers: peers().map((p) => {
      const m = store.data.mirrorMeta[p.id] || {};
      return {
        id: p.id, url: p.url, seq: m.seq || 0, head: m.head || GENESIS,
        verified: !!m.lastPulledAt && (!m.problems || !m.problems.length),
        problems: m.problems || [], lastPulledAt: m.lastPulledAt || null,
      };
    }),
  };
}

export function mirroredLog(store, id, from = 1) {
  return Object.entries(store.data.mirror)
    .filter(([k]) => k.startsWith(id + ':'))
    .map(([, e]) => e).sort((a, b) => a.seq - b.seq).filter((e) => e.seq >= from);
}

let timer = null;
export function startMirror(store) {
  if (process.env.MIRROR_ENABLED === '0') return;
  const mins = Number(process.env.MIRROR_INTERVAL_MINUTES || config.MIRROR_INTERVAL_MINUTES || 15);
  const run = () => pullAll(store).then((r) => { if (r.length) console.log('[mirror] pulled ' + r.length + ' peer(s): ' + r.map((x) => x.id + (x.ok ? ' ok' : ' FLAG')).join(', ')); })
    .catch((e) => console.error('[mirror]', e.message));
  setTimeout(run, 10_000);           // first run shortly after boot
  timer = setInterval(run, Math.max(1, mins) * 60_000);
  if (timer.unref) timer.unref();
}
