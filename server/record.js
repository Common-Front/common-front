// SPDX-License-Identifier: AGPL-3.0-or-later
// Cryptographically verifiable public record: an append-only, hash-chained, Ed25519-signed
// log of PUBLIC-record events only. Zero dependencies (node:crypto). See docs/VERIFIABLE_RECORD.md.
//
// HARD PRIVACY BOUNDARY: only data already public on a summary is ever hashed here — never a
// reporter detail, receipt, IP-derived value, evidence byte or hash, or anything from the audit
// table. recordContent() below is the single allow-list; a test asserts nothing else leaks in.
//
// Events: "published" | "corrected" | "retracted". (Routine dispute open/close is deliberately
// NOT logged and NOT hashed — the transient disputed/aiFlagOpen flags are excluded from the
// canonical form, so the chain tracks substantive record changes only.)

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

export const GENESIS = '0'.repeat(64);
const sha256hex = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

/** Canonical JSON: object keys sorted recursively, arrays in order, no insignificant whitespace.
 *  The verifier MUST use a byte-identical function or hashes won't reproduce. Pinned by a test vector. */
export function canonical(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
}

/** The ONLY fields that enter the chain — the substantive public record as served at
 *  /api/summaries/:id, minus the transient operational flags. This is the privacy allow-list. */
export function recordContent(s) {
  return {
    id: s.id,
    cell: s.cell,
    areaLabel: s.areaLabel,
    jurisdiction: s.jurisdiction,
    date: s.date,
    partOfDay: s.partOfDay,
    subject: { kind: s.subject.kind, label: s.subject.label },
    category: s.category,
    size: s.size,
    equipment: s.equipment,
    direction: s.direction,
    summaryText: s.summaryText,
    verifiedFields: s.verifiedFields,
    corroboration: s.corroboration,
    images: typeof s.images === 'number' ? s.images : (config.PUBLISH_IMAGES ? (s.images?.length || 0) : 0),
    status: s.status,
    corrections: s.corrections,
    publishedAt: s.publishAfter ?? s.publishedAt ?? null,  // publicSummary serves publishAfter as publishedAt
  };
}

export const contentHash = (s) => sha256hex(canonical(recordContent(s)));
export const entryHash = (e) => sha256hex(canonical(e));

// --- signing key (Ed25519). Stored on disk like vapid.json; the private key never leaves. ---
const keyFile = () => path.join(config.DATA_DIR, 'record-key.json');
let _keys = null;
export function signingKeys() {
  if (_keys) return _keys;
  const f = keyFile();
  if (fs.existsSync(f)) { _keys = JSON.parse(fs.readFileSync(f, 'utf8')); return _keys; }
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  _keys = {
    publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    privateKey: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
    since: new Date().toISOString(),
  };
  fs.mkdirSync(config.DATA_DIR, { recursive: true });
  fs.writeFileSync(f, JSON.stringify(_keys), { mode: 0o600 });
  return _keys;
}

function signHead(headHash) {
  const k = signingKeys();
  const priv = crypto.createPrivateKey({ key: Buffer.from(k.privateKey, 'base64'), type: 'pkcs8', format: 'der' });
  const at = new Date().toISOString();
  const sig = crypto.sign(null, Buffer.from(canonical({ head: headHash, at }), 'utf8'), priv).toString('base64');
  return { head: headHash, at, sig, publicKey: k.publicKey };
}

const emptyMeta = () => ({ seq: 0, head: GENESIS, checkpoint: null, keys: [] });

/** Append one public-record event and re-sign the head. Mutates store.data. Returns the entry. */
export function recordAppend(store, event, summary) {
  const m = store.data.recordMeta || (store.data.recordMeta = emptyMeta());
  const seq = m.seq + 1;
  const entry = { seq, at: new Date().toISOString(), event, summaryId: summary.id, contentHash: contentHash(summary), prevHash: m.head };
  store.data.record[seq] = entry;
  m.head = entryHash(entry);
  m.seq = seq;
  m.checkpoint = signHead(m.head);
  if (!m.keys.some((x) => x.publicKey === m.checkpoint.publicKey)) m.keys.push({ publicKey: m.checkpoint.publicKey, since: entry.at });
  return entry;
}

// --- read helpers for the public endpoints ---
export function log(store, { from = 1, limit = 1000 } = {}) {
  return Object.values(store.data.record).sort((a, b) => a.seq - b.seq).filter((e) => e.seq >= from).slice(0, limit);
}
export function head(store) {
  const m = store.data.recordMeta || emptyMeta();
  return { seq: m.seq, head: m.head, checkpoint: m.checkpoint };
}
export function keys(store) {
  const m = store.data.recordMeta || emptyMeta();
  return { current: signingKeys().publicKey, keys: m.keys };
}

// --- verification (shared by the standalone verifier and the tests) ---
/** Recompute the chain from genesis. Returns {ok, head, seq} or {ok:false, at, reason}. */
export function verifyChain(entries) {
  const sorted = [...entries].sort((a, b) => a.seq - b.seq);
  let prev = GENESIS;
  for (let i = 0; i < sorted.length; i++) {
    const e = sorted[i];
    if (e.seq !== i + 1) return { ok: false, at: e.seq, reason: 'non-contiguous seq' };
    if (e.prevHash !== prev) return { ok: false, at: e.seq, reason: 'prevHash mismatch (tampered or reordered)' };
    prev = entryHash(e);
  }
  return { ok: true, head: prev, seq: sorted.length };
}

/** Verify a checkpoint signature against a PINNED public key (base64 SPKI DER). */
export function verifyCheckpoint(cp, pubBase64) {
  if (!cp || !cp.sig || !cp.head || !cp.at) return false;
  try {
    const pub = crypto.createPublicKey({ key: Buffer.from(pubBase64, 'base64'), type: 'spki', format: 'der' });
    return crypto.verify(null, Buffer.from(canonical({ head: cp.head, at: cp.at }), 'utf8'), pub, Buffer.from(cp.sig, 'base64'));
  } catch { return false; }
}

/** Cross-check the live public summaries against the logged chain (verifier steps 3-4).
 *  liveSummaries = what /api/summaries serves (publicSummary shape). Returns {ok, problems}. */
export function verifyLive(entries, liveSummaries) {
  const problems = [];
  const bySummary = new Map();
  for (const e of [...entries].sort((a, b) => a.seq - b.seq)) {
    (bySummary.get(e.summaryId) || bySummary.set(e.summaryId, []).get(e.summaryId)).push(e);
  }
  const live = new Map(liveSummaries.map((s) => [s.id, s]));
  for (const s of liveSummaries) {
    const evs = bySummary.get(s.id) || [];
    const last = evs[evs.length - 1];
    if (!last) { problems.push({ id: s.id, reason: 'live summary with no log entry' }); continue; }
    if (s.status === 'withdrawn') { if (last.event !== 'retracted') problems.push({ id: s.id, reason: 'withdrawn but no retracted entry' }); continue; }
    if (last.event === 'retracted') { problems.push({ id: s.id, reason: 'served as published but the log says retracted' }); continue; }
    if (contentHash(s) !== last.contentHash) problems.push({ id: s.id, reason: 'live content does not match the logged hash and nothing explains the change' });
  }
  for (const [id, evs] of bySummary) {
    if (evs[evs.length - 1].event === 'retracted') {
      const s = live.get(id);
      if (s && s.status !== 'withdrawn') problems.push({ id, reason: 'retracted in the log but still served as published' });
    }
  }
  return { ok: problems.length === 0, problems };
}

/** Aggregate public-record activity over the last `days` days: counts by event, no identities.
 *  A plain count over the already-public record; powers the transparency display. */
export function recentCounts(store, now = Date.now(), days = 30) {
  const since = now - days * 86400e3;
  const out = { published: 0, corrected: 0, retracted: 0, days };
  for (const e of Object.values(store.data.record || {})) {
    if (e && e.event in out && e.event !== 'days' && Date.parse(e.at) >= since) out[e.event]++;
  }
  return out;
}
