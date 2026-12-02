// SPDX-License-Identifier: AGPL-3.0-or-later
// Standalone, zero-dependency verifier for a Common Front node REGISTRY (federation, phase 1).
// Anyone can save this one file and run it; it trusts nothing the server says about itself.
//
//   node scripts/verify-registry.mjs <baseUrl|file> [PINNED_SIGNER_KEY ...] [--check-nodes]
//
// Pin the registry signer key(s) out-of-band (from docs/FEDERATION.md), not from the server you
// are checking — that is what makes the proof independent. With no pinned keys it still checks the
// hash chain and verifies the checkpoint against the registry's own listed keys, with a loud
// warning. --check-nodes additionally re-fetches each active node's /api/record/key and confirms
// the pinned recordKey still matches what that node serves.

import crypto from 'node:crypto';
import fs from 'node:fs';

const GENESIS = '0'.repeat(64);
const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');
function canonical(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
}
const entryHash = (e) => sha(canonical(e));
function verifyChain(entries) {
  let prev = GENESIS;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (e.seq !== i + 1) return { ok: false, at: e.seq, reason: 'non-contiguous seq' };
    if (e.prevHash !== prev) return { ok: false, at: e.seq, reason: 'prevHash mismatch (tampered or reordered)' };
    prev = entryHash(e);
  }
  return { ok: true, head: prev, seq: entries.length };
}
function sigOk(pub64, msg, sig64) {
  try {
    const pub = crypto.createPublicKey({ key: Buffer.from(pub64, 'base64'), type: 'spki', format: 'der' });
    return crypto.verify(null, Buffer.from(msg, 'utf8'), pub, Buffer.from(sig64, 'base64'));
  } catch { return false; }
}
function fold(entries) {
  const m = new Map();
  for (const e of entries) {
    if (e.event === 'node-added' || e.event === 'node-updated') m.set(e.node.id, { ...e.node, status: 'active' });
    else if (e.event === 'node-distrusted') m.set(e.nodeId, { ...(m.get(e.nodeId) || {}), status: 'distrusted' });
    else if (e.event === 'node-retired') m.set(e.nodeId, { ...(m.get(e.nodeId) || {}), status: 'retired' });
  }
  return m;
}

async function main() {
  const src = process.argv[2];
  const pins = process.argv.slice(3).filter((a) => !a.startsWith('--'));
  const checkNodes = process.argv.includes('--check-nodes');
  if (!src) { console.error('usage: node verify-registry.mjs <baseUrl|file> [pinnedSignerKey ...] [--check-nodes]'); process.exit(2); }

  const reg = /^https?:\/\//.test(src)
    ? await (await fetch(src.replace(/\/$/, '') + '/data/registry.json')).json()
    : JSON.parse(fs.readFileSync(src, 'utf8'));
  const fail = (m) => { console.error('FAIL: ' + m); process.exit(1); };

  const chain = verifyChain(reg.entries || []);
  if (!chain.ok) fail(`registry chain broken at event #${chain.at}: ${chain.reason}`);
  if (chain.head !== reg.head) fail('registry head does not match the recomputed chain head');

  const cp = reg.checkpoint;
  if (!cp || cp.head !== reg.head) fail('checkpoint missing or not signed over the current head');
  const msg = canonical({ head: cp.head, seq: cp.seq, at: cp.at });

  const trusted = pins.length ? pins.map((k) => ({ publicKey: k })) : (reg.signers || []);
  if (!pins.length) console.warn("WARNING: no pinned signer keys given; verifying against the registry's own listed keys (not an independent proof).");
  const seen = new Set();
  let valid = 0;
  for (const s of cp.sigs || []) {
    for (const t of trusted) {
      if (seen.has(t.publicKey)) continue;
      if (sigOk(t.publicKey, msg, s.sig)) { valid++; seen.add(t.publicKey); break; }
    }
  }
  const threshold = reg.threshold || 1;
  if (valid < threshold) fail(`checkpoint has ${valid} valid signature(s) from ${pins.length ? 'pinned' : 'listed'} signers; threshold is ${threshold}`);

  const nodes = fold(reg.entries || []);
  const active = [...nodes.values()].filter((n) => n.status === 'active');

  if (checkNodes) {
    for (const n of active) {
      try {
        const live = (await (await fetch(n.url.replace(/\/$/, '') + '/api/record/key')).json()).current;
        if (live !== n.recordKey) console.error(`  MISMATCH ${n.id}: live record key does not match the pinned one`);
        else console.log(`  ok ${n.id}: record key matches`);
      } catch (e) { console.warn(`  WARN ${n.id}: ${e.message}`); }
    }
  }
  console.log(`PASS: chain ok (${chain.seq} events), ${valid}/${threshold} signature(s), ${active.length} active node(s).`);
}
main().catch((e) => { console.error(e); process.exit(1); });
