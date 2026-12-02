// SPDX-License-Identifier: AGPL-3.0-or-later
// Standalone, zero-dependency verifier for the WHOLE Common Front federation (phase 2).
// One command checks the registry and every node's signed record — trusting nothing a server
// says about itself.
//
//   node scripts/verify-federation.mjs <baseUrl> [--registry-key K ...] [--check-mirror]
//
// Steps:
//   1. Fetch <baseUrl>/data/registry.json; verify its hash chain and that its checkpoint carries
//      >= threshold signatures from the PINNED registry signer key(s) (pass with --registry-key,
//      taken out-of-band from docs/FEDERATION.md). Fold it to the active nodes + their recordKeys.
//   2. For each active node, fetch its /api/record/log + /api/record/head, recompute the chain, and
//      verify the head checkpoint is signed by that node's registry-pinned recordKey.
//   3. With --check-mirror, fetch <baseUrl>/api/federation and confirm the base node's mirror of
//      each peer matches that peer's own head and sequence.

import crypto from 'node:crypto';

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
function foldRegistry(entries) {
  const m = new Map();
  for (const e of entries) {
    if (e.event === 'node-added' || e.event === 'node-updated') m.set(e.node.id, { ...e.node, status: 'active' });
    else if (e.event === 'node-distrusted') m.set(e.nodeId, { ...(m.get(e.nodeId) || {}), status: 'distrusted' });
    else if (e.event === 'node-retired') m.set(e.nodeId, { ...(m.get(e.nodeId) || {}), status: 'retired' });
  }
  return m;
}

async function main() {
  const base = (process.argv[2] || '').replace(/\/$/, '');
  const regPins = [];
  for (let i = 3; i < process.argv.length; i++) if (process.argv[i] === '--registry-key') regPins.push(process.argv[++i]);
  const checkMirror = process.argv.includes('--check-mirror');
  if (!base) { console.error('usage: node verify-federation.mjs <baseUrl> [--registry-key K ...] [--check-mirror]'); process.exit(2); }
  const get = async (u) => { const r = await fetch(u); if (!r.ok) throw new Error(u + ' -> ' + r.status); return r.json(); };

  let failures = 0;
  const fail = (m) => { console.error('  FAIL: ' + m); failures++; };

  // 1. registry
  const reg = await get(base + '/data/registry.json');
  const rc = verifyChain(reg.entries || []);
  if (!rc.ok) fail(`registry chain broken at #${rc.at}: ${rc.reason}`);
  else if (rc.head !== reg.head) fail('registry head != recomputed');
  const cp = reg.checkpoint;
  const regTrusted = regPins.length ? regPins.map((k) => ({ publicKey: k })) : (reg.signers || []);
  if (!regPins.length) console.warn('WARNING: no --registry-key pinned; trusting the registry\'s own listed signer keys (not an independent proof).');
  if (!cp || cp.head !== reg.head) fail('registry checkpoint missing or stale');
  else {
    const msg = canonical({ head: cp.head, seq: cp.seq, at: cp.at });
    const seen = new Set(); let valid = 0;
    for (const s of cp.sigs || []) for (const t of regTrusted) { if (seen.has(t.publicKey)) continue; if (sigOk(t.publicKey, msg, s.sig)) { valid++; seen.add(t.publicKey); break; } }
    if (valid < (reg.threshold || 1)) fail(`registry checkpoint has ${valid} valid signature(s); threshold ${reg.threshold || 1}`);
    else console.log(`registry: chain ok (${rc.seq} events), ${valid}/${reg.threshold || 1} signature(s).`);
  }
  const nodes = [...foldRegistry(reg.entries || []).values()].filter((n) => n.status === 'active');

  // 2. each node's record
  for (const n of nodes) {
    try {
      const nb = n.url.replace(/\/$/, '');
      const [log, head] = await Promise.all([get(nb + '/api/record/log?from=1'), get(nb + '/api/record/head')]);
      const chain = verifyChain(log);
      if (!chain.ok) { fail(`${n.id}: record chain broken at #${chain.at}: ${chain.reason}`); continue; }
      if (head.seq === 0 && chain.seq === 0) { console.log(`  ${n.id}: record empty (no events yet).`); continue; }
      if (head.head !== chain.head || head.seq !== chain.seq) { fail(`${n.id}: served head != recomputed chain`); continue; }
      const msg = canonical({ head: head.checkpoint.head, at: head.checkpoint.at });
      if (!sigOk(n.recordKey, msg, head.checkpoint.sig)) { fail(`${n.id}: checkpoint not signed by the registry-pinned record key`); continue; }
      console.log(`  ${n.id}: chain ok (${chain.seq} events), checkpoint signed by pinned key.`);
    } catch (e) { fail(`${n.id}: ${e.message}`); }
  }

  // 3. mirror cross-check
  if (checkMirror) {
    try {
      const fed = await get(base + '/api/federation');
      for (const p of fed.peers || []) {
        const nb = p.url.replace(/\/$/, '');
        const head = await get(nb + '/api/record/head');
        if (p.head !== head.head || p.seq !== head.seq) fail(`mirror of ${p.id} is stale/divergent (base seq ${p.seq}, peer seq ${head.seq})`);
        else if (!p.verified) fail(`base flags ${p.id}: ${(p.problems || []).join('; ')}`);
        else console.log(`  mirror ${p.id}: base holds a faithful copy (seq ${p.seq}).`);
      }
    } catch (e) { fail('mirror check: ' + e.message); }
  }

  if (failures) { console.error(`\nFAIL: ${failures} problem(s) across the federation.`); process.exit(1); }
  console.log(`\nPASS: registry + ${nodes.length} node record(s) verified${checkMirror ? ' + mirrors' : ''}.`);
}
main().catch((e) => { console.error(e); process.exit(1); });
