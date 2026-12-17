// SPDX-License-Identifier: AGPL-3.0-or-later
// Build and sign the Common Front node REGISTRY (federation, phase 1).
//
//   node scripts/sign-registry.mjs [--key PATH] [--id SIGNER_ID] [--offline]
//
// Reads the human-curated public/data/communities.json, pins each active node's published
// record key, and writes an append-only, hash-chained, Ed25519-signed registry to
// public/data/registry.json — verifiable with scripts/verify-registry.mjs the same way the
// public record is. The registry holds NODE METADATA ONLY (no user data), so it is not a
// glasshouse, and running nodes keep working from a cached copy if the registry host is seized.
//
// The signing (private) key lives OUTSIDE the repo (default ~/.common-front/registry-key.json),
// is generated on first run, and must be pinned out-of-band (it is printed once). NEVER commit it.
// Multi-signer ready: the checkpoint carries a list of signatures and the registry records a
// `threshold`; 1-of-1 today, raise it and add signers to require multiple maintainers.
//
// Zero dependencies (node:crypto). canonical()/entryHash() are byte-identical to server/record.js.

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const GENESIS = '0'.repeat(64);
const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');
function canonical(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
}
const entryHash = (e) => sha(canonical(e));

const argVal = (f, d) => { const i = process.argv.indexOf(f); return i >= 0 ? (process.argv[i + 1] ?? d) : d; };
const REPO = path.resolve(process.argv[1], '../..');
const COMM = path.join(REPO, 'public/data/communities.json');
const REG = path.join(REPO, 'public/data/registry.json');
const KEYP = argVal('--key', path.join(os.homedir(), '.common-front', 'registry-key.json'));
const SIGNER_ID = argVal('--id', 'maintainer');
const OFFLINE = process.argv.includes('--offline');

function loadOrMakeKey() {
  if (fs.existsSync(KEYP)) return JSON.parse(fs.readFileSync(KEYP, 'utf8'));
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const k = {
    id: SIGNER_ID,
    publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    privateKey: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
    since: new Date().toISOString(),
  };
  fs.mkdirSync(path.dirname(KEYP), { recursive: true });
  fs.writeFileSync(KEYP, JSON.stringify(k), { mode: 0o600 });
  console.log('\n*** Generated a NEW registry signing key at ' + KEYP);
  console.log('*** PIN THIS PUBLIC KEY out-of-band (commit it to docs/FEDERATION.md); verifiers use it:');
  console.log('    ' + k.publicKey + '\n');
  return k;
}
function sign(priv64, msg) {
  const priv = crypto.createPrivateKey({ key: Buffer.from(priv64, 'base64'), type: 'pkcs8', format: 'der' });
  return crypto.sign(null, Buffer.from(msg, 'utf8'), priv).toString('base64');
}
async function fetchRecordKey(url) {
  const r = await fetch(url.replace(/\/$/, '') + '/api/record/key');
  if (!r.ok) throw new Error('record key HTTP ' + r.status);
  return (await r.json()).current;
}
// Fold the event log into the current node map.
function fold(entries) {
  const m = new Map();
  for (const e of entries) {
    if (e.event === 'node-added' || e.event === 'node-updated') m.set(e.node.id, { ...e.node, status: 'active' });
    else if (e.event === 'node-distrusted') m.set(e.nodeId, { ...(m.get(e.nodeId) || {}), status: 'distrusted' });
    else if (e.event === 'node-retired') m.set(e.nodeId, { ...(m.get(e.nodeId) || {}), status: 'retired' });
  }
  return m;
}
const nodeRecord = (c, recordKey) => ({
  id: c.id, name: c.name, url: c.url, bounds: c.bounds,
  jurisdictions: c.jurisdictions || [], recordKey, since: c.since || null,
});

async function main() {
  const comm = JSON.parse(fs.readFileSync(COMM, 'utf8'));
  const list = comm.communities || [];
  if (!list.every((c) => c.id)) { console.error('Every community entry needs a stable "id" before it can be registered.'); process.exit(2); }
  // The shared name is the network. A node keeps "Common Front" and may add its place
  // ("Common Front Richmond"); it may not rename itself to something else.
  const NAME_OK = /^Common Front( .+)?$/;
  const badName = list.find((c) => (c.status || 'active') !== 'retired' && !NAME_OK.test(String(c.name || '').trim()));
  if (badName) {
    console.error(`Node "${badName.id}" name must be "Common Front" or start with "Common Front " and a place (e.g. "Common Front Richmond"). Got: ${JSON.stringify(badName.name)}`);
    process.exit(2);
  }

  const prev = fs.existsSync(REG) ? JSON.parse(fs.readFileSync(REG, 'utf8')) : { version: 1, threshold: 1, signers: [], entries: [] };
  const key = loadOrMakeKey();
  if (!prev.signers.some((s) => s.publicKey === key.publicKey)) prev.signers.push({ id: key.id, publicKey: key.publicKey, since: key.since });

  const cur = fold(prev.entries);
  let entries = [...prev.entries];
  let head = entries.length ? entryHash(entries[entries.length - 1]) : GENESIS;
  let seq = entries.length;
  const push = (event, payload) => { seq++; const e = { seq, at: new Date().toISOString(), event, ...payload, prevHash: head }; entries.push(e); head = entryHash(e); return e; };

  let changes = 0;
  for (const c of list) {
    const declared = c.status || 'active';
    if (declared === 'distrusted') { if (cur.get(c.id)?.status !== 'distrusted') { push('node-distrusted', { nodeId: c.id }); changes++; } continue; }
    if (declared === 'retired') { if (cur.get(c.id)?.status !== 'retired') { push('node-retired', { nodeId: c.id }); changes++; } continue; }
    // active: pin the record key (fetch unless offline; fall back to the prior pinned value)
    let recordKey = c.recordKey || fold(prev.entries).get(c.id)?.recordKey || null;
    if (!OFFLINE) { try { recordKey = await fetchRecordKey(c.url); } catch (e) { console.warn('WARN ' + c.id + ': ' + e.message + ' — keeping prior record key'); } }
    const rec = nodeRecord(c, recordKey);
    const existing = cur.get(c.id);
    if (!existing || existing.status !== 'active') { push('node-added', { node: rec }); changes++; }
    else { const { status, ...was } = existing; if (canonical(was) !== canonical(rec)) { push('node-updated', { node: rec }); changes++; } }
  }
  // entries removed from communities.json entirely are retired
  for (const [id, n] of cur) if (!list.some((c) => c.id === id) && n.status === 'active') { push('node-retired', { nodeId: id }); changes++; }

  const at = new Date().toISOString();
  const cpMsg = canonical({ head, seq, at });
  const checkpoint = { head, seq, at, sigs: [{ signer: key.id, sig: sign(key.privateKey, cpMsg) }] };
  const out = { version: 1, threshold: prev.threshold || 1, signers: prev.signers, entries, head, checkpoint };
  fs.writeFileSync(REG, JSON.stringify(out, null, 2) + '\n');

  const active = [...fold(entries).values()].filter((n) => n.status === 'active').length;
  console.log(`Wrote ${REG}`);
  console.log(`  ${changes} new event(s) this run; ${entries.length} total; ${active} active node(s); head ${head.slice(0, 12)}…`);
  console.log(`  signed by "${key.id}" (threshold ${out.threshold}/${out.signers.length}).`);
  console.log('  Commit public/data/registry.json. Do NOT commit the signing key.');
}
main().catch((e) => { console.error(e); process.exit(1); });
