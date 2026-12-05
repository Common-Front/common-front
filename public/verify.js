// SPDX-License-Identifier: AGPL-3.0-or-later
// In-browser verifier for the Common Front public record — a Web Crypto port of
// scripts/verify-record.mjs. It re-walks the Ed25519-signed hash chain and checks every live
// summary against it, entirely in your browser; nothing is sent anywhere. For an INDEPENDENT
// proof, paste the public key published in the repo (out-of-band), not the server's served key.
const GENESIS = '0'.repeat(64);
const enc = new TextEncoder();
const $ = (id) => document.getElementById(id);
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
async function sha256hex(str) { return hex(await crypto.subtle.digest('SHA-256', enc.encode(str))); }
function canonical(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
}
function recordContent(s) {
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
function b64bytes(b64) { const s = atob(b64.trim()); const a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a; }
async function verifyChain(entries) {
  const sorted = [...entries].sort((a, b) => a.seq - b.seq);
  let prev = GENESIS;
  for (let i = 0; i < sorted.length; i++) {
    const e = sorted[i];
    if (e.seq !== i + 1) return { ok: false, at: e.seq, reason: 'non-contiguous seq' };
    if (e.prevHash !== prev) return { ok: false, at: e.seq, reason: 'prevHash mismatch (tampered or reordered)' };
    prev = await entryHash(e);
  }
  return { ok: true, head: prev, seq: sorted.length };
}
async function verifyLive(entries, summaries) {
  const problems = [];
  const by = new Map();
  for (const e of [...entries].sort((a, b) => a.seq - b.seq)) { if (!by.has(e.summaryId)) by.set(e.summaryId, []); by.get(e.summaryId).push(e); }
  const live = new Map(summaries.map((s) => [s.id, s]));
  for (const s of summaries) {
    const evs = by.get(s.id) || []; const last = evs[evs.length - 1];
    if (!last) { problems.push(s.id + ': live but not in the log'); continue; }
    if (s.status === 'withdrawn') { if (last.event !== 'retracted') problems.push(s.id + ': withdrawn but no retracted entry'); continue; }
    if (last.event === 'retracted') { problems.push(s.id + ': served as published but the log says retracted'); continue; }
    if ((await contentHash(s)) !== last.contentHash) problems.push(s.id + ': live content does not match the logged hash');
  }
  for (const [id, evs] of by) if (evs[evs.length - 1].event === 'retracted') { const s = live.get(id); if (s && s.status !== 'withdrawn') problems.push(id + ': retracted in the log but still served'); }
  return { ok: problems.length === 0, problems };
}
const getJson = async (p) => { const r = await fetch(p, { cache: 'no-store' }); if (!r.ok) throw new Error(p + ' -> ' + r.status); return r.json(); };
function add(cls, text) { const p = document.createElement('p'); p.className = cls; p.textContent = text; $('out').appendChild(p); }
async function run() {
  $('out').innerHTML = '';
  if (!(window.crypto && crypto.subtle && crypto.subtle.importKey)) return add('bad', 'This browser has no Web Crypto. Use the command-line verifier instead.');
  const pinned = $('pin').value.trim();
  add('muted', 'Fetching the record…');
  let log, head, keyInfo, summaries;
  try { [log, head, keyInfo, summaries] = await Promise.all([getJson('/api/record/log'), getJson('/api/record/head'), getJson('/api/record/key').catch(() => null), getJson('/api/summaries')]); }
  catch (e) { $('out').innerHTML = ''; return add('bad', 'Could not fetch the record: ' + e.message); }
  $('out').innerHTML = '';
  if (!head || head.seq === 0) return add('ok', 'The record is empty — no public-record events have been published yet.');

  const chain = await verifyChain(log);
  if (!chain.ok) return add('bad', 'FAIL — chain broken at seq ' + chain.at + ' (' + chain.reason + ').');
  if (chain.head !== head.head || chain.seq !== head.seq) return add('bad', 'FAIL — the recomputed head does not match the published head.');
  add('ok', '✓ ' + chain.seq + ' entries form one unbroken hash chain.');

  const pub = pinned || (keyInfo && keyInfo.current);
  if (!pub) return add('bad', 'FAIL — no public key available to check the signature.');
  let key;
  try { key = await crypto.subtle.importKey('spki', b64bytes(pub), { name: 'Ed25519' }, false, ['verify']); }
  catch (e) { return add('bad', 'This browser cannot verify Ed25519 keys (' + e.message + '). Try the latest Chrome, Safari or Firefox, or the command-line verifier.'); }
  const cp = head.checkpoint || {};
  const sigOk = cp.sig && cp.head && cp.at && await crypto.subtle.verify('Ed25519', key, b64bytes(cp.sig), enc.encode(canonical({ head: cp.head, at: cp.at }))).catch(() => false);
  if (!sigOk) return add('bad', 'FAIL — the signed checkpoint does not verify against the ' + (pinned ? 'pinned' : 'served') + ' key.');
  if (cp.head !== chain.head) return add('bad', 'FAIL — the signed checkpoint head does not match the chain.');
  add('ok', '✓ The checkpoint is validly signed' + (pinned ? ' by your pinned key.' : ' by the served key.'));
  if (!pinned) add('warn', 'Note: this used the key the server served. For an independent proof, paste the key published in the repo above and re-run.');

  const liveCheck = await verifyLive(log, summaries);
  if (!liveCheck.ok) { add('bad', 'FAIL — live content does not reconcile with the log:'); liveCheck.problems.forEach((p) => add('bad', '• ' + p)); return; }
  add('ok', '✓ All ' + summaries.length + ' live summaries reconcile with the log.');
  add('pass', 'PASS — the public record is intact, signed, and matches what the app is serving.');
  add('muted', 'Head ' + chain.head.slice(0, 24) + '… · checkpoint signed ' + cp.at);
  if (keyInfo && keyInfo.current) add('muted', 'Served key fingerprint: ' + (await sha256hex(keyInfo.current)).slice(0, 32) + '…');
}
$('run').onclick = run;
run();
