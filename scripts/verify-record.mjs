// SPDX-License-Identifier: AGPL-3.0-or-later
// Standalone, zero-dependency verifier for a Common Front public record.
// Anyone can save this one file and run it; it trusts nothing the server says about itself.
//
//   node scripts/verify-record.mjs https://commonfront.app [PINNED_PUBLIC_KEY_BASE64]
//
// Pin the public key out-of-band (from the repo / README), not from the server you're checking —
// that's what makes the proof independent. Without a pinned key it still checks the chain and the
// live content, and verifies the checkpoint against the server-served key with a loud warning.

import crypto from 'node:crypto';

const GENESIS = '0'.repeat(64);
const sha256hex = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

// --- MUST stay byte-identical to server/record.js (a test asserts this) ---
export function canonical(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
}
export function recordContent(s) {
  return {
    id: s.id, cell: s.cell, areaLabel: s.areaLabel, jurisdiction: s.jurisdiction,
    date: s.date, partOfDay: s.partOfDay, subject: { kind: s.subject.kind, label: s.subject.label },
    category: s.category, size: s.size, equipment: s.equipment, direction: s.direction,
    summaryText: s.summaryText, verifiedFields: s.verifiedFields, corroboration: s.corroboration,
    images: typeof s.images === 'number' ? s.images : (s.images?.length || 0),
    status: s.status, corrections: s.corrections, publishedAt: s.publishAfter ?? s.publishedAt ?? null,
  };
}
const contentHash = (s) => sha256hex(canonical(recordContent(s)));
const entryHash = (e) => sha256hex(canonical(e));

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
export function verifyCheckpoint(cp, pubBase64) {
  if (!cp || !cp.sig || !cp.head || !cp.at) return false;
  try {
    const pub = crypto.createPublicKey({ key: Buffer.from(pubBase64, 'base64'), type: 'spki', format: 'der' });
    return crypto.verify(null, Buffer.from(canonical({ head: cp.head, at: cp.at }), 'utf8'), pub, Buffer.from(cp.sig, 'base64'));
  } catch { return false; }
}
export function verifyLive(entries, liveSummaries) {
  const problems = [];
  const by = new Map();
  for (const e of [...entries].sort((a, b) => a.seq - b.seq)) (by.get(e.summaryId) || by.set(e.summaryId, []).get(e.summaryId)).push(e);
  const live = new Map(liveSummaries.map((s) => [s.id, s]));
  for (const s of liveSummaries) {
    const evs = by.get(s.id) || []; const last = evs[evs.length - 1];
    if (!last) { problems.push(s.id + ': live but not in the log'); continue; }
    if (s.status === 'withdrawn') { if (last.event !== 'retracted') problems.push(s.id + ': withdrawn but no retracted entry'); continue; }
    if (last.event === 'retracted') { problems.push(s.id + ': served as published but the log says retracted'); continue; }
    if (contentHash(s) !== last.contentHash) problems.push(s.id + ': live content does not match the logged hash and nothing explains it');
  }
  for (const [id, evs] of by) if (evs[evs.length - 1].event === 'retracted') { const s = live.get(id); if (s && s.status !== 'withdrawn') problems.push(id + ': retracted in the log but still served'); }
  return { ok: problems.length === 0, problems };
}

async function main() {
  const base = (process.argv[2] || '').replace(/\/$/, '');
  const pinned = process.argv[3] || null;
  if (!base) { console.error('usage: node verify-record.mjs <baseUrl> [pinnedPublicKeyBase64]'); process.exit(2); }
  const get = async (p) => { const r = await fetch(base + p); if (!r.ok) throw new Error(p + ' -> ' + r.status); return r.json(); };

  const [log, head, keyInfo, summaries] = await Promise.all([
    get('/api/record/log'), get('/api/record/head'), get('/api/record/key').catch(() => null), get('/api/summaries'),
  ]);
  const fail = (m) => { console.error('FAIL: ' + m); process.exit(1); };
  if (head.seq === 0) { console.log('PASS: the record is empty (no public-record events published yet).'); return; }

  const chain = verifyChain(log);
  if (!chain.ok) fail('chain broken at seq ' + chain.at + ' (' + chain.reason + ')');
  if (chain.head !== head.head || chain.seq !== head.seq) fail('recomputed head does not match /api/record/head');

  const pub = pinned || keyInfo?.current;
  if (!pinned) console.warn('WARNING: no pinned key given; verifying against the server-served key. Pin it out-of-band for an independent proof.');
  if (!pub || !verifyCheckpoint(head.checkpoint, pub)) fail('checkpoint signature does not verify against the ' + (pinned ? 'pinned' : 'served') + ' key');
  if (head.checkpoint.head !== chain.head) fail('signed checkpoint head does not match the recomputed head');

  const liveCheck = verifyLive(log, summaries);
  if (!liveCheck.ok) fail('live content vs. log:\n  - ' + liveCheck.problems.join('\n  - '));

  console.log('PASS: ' + chain.seq + ' chained entries, head ' + chain.head.slice(0, 16) + '…, checkpoint signed ' + head.checkpoint.at + (pinned ? ' (key pinned)' : '') + '; ' + summaries.length + ' live summaries all reconcile.');
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error('FAIL: ' + e.message); process.exit(1); });
