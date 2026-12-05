// SPDX-License-Identifier: AGPL-3.0-or-later
// Zero-dependency Node client for the Common Front public API (/api/v1).
// It wraps the read endpoints and RE-VERIFIES the signed record, so you trust the cryptography,
// not this server. Pair it with scripts/verify-record.mjs (imported below). Pin the record public
// key out-of-band (from the repo / README), never from the server you are checking — that
// independence is what makes the proof meaningful.
//
//   import { createClient } from './clients/common-front.mjs';
//   const cf = createClient('https://commonfront.app', { pinnedKey: '<BASE64>' });
//   const proof = await cf.verifiedRecord();   // throws if the signed chain doesn't verify
import { verifyChain, verifyCheckpoint, verifyLive } from '../scripts/verify-record.mjs';

export function createClient(base, { pinnedKey = null, fetchImpl = fetch } = {}) {
  const root = String(base).replace(/\/$/, '') + '/api/v1';
  const get = async (path) => {
    const r = await fetchImpl(root + path);
    if (!r.ok) throw new Error(`GET ${path} -> HTTP ${r.status}`);
    return r.json();
  };
  // Follow Link: rel="next" cursors (the server returns relative paths).
  const getPaged = async (path) => {
    const out = [];
    let r = await fetchImpl(root + path);
    for (;;) {
      if (!r.ok) throw new Error(`GET ${path} -> HTTP ${r.status}`);
      out.push(...(await r.json()));
      const link = r.headers.get('link');
      const m = link && /<([^>]+)>\s*;\s*rel="next"/.exec(link);
      if (!m) return out;
      r = await fetchImpl(new URL(m[1], root + '/').toString());
    }
  };
  // Fetch the whole signed log, verify the hash chain, and (with a key) the checkpoint signature.
  const verifiedRecord = async () => {
    const head = await get('/record/head');
    const entries = [];
    for (let from = 1; ;) {
      const page = await get('/record/log?from=' + from);
      if (!page.length) break;
      entries.push(...page);
      from = page[page.length - 1].seq + 1;
      if (page.length < 1000) break;
    }
    const chain = verifyChain(entries);
    if (!chain.ok) throw new Error(`record chain invalid at seq ${chain.at}: ${chain.reason}`);
    if (chain.head !== head.head) throw new Error('record head does not match the verified chain');
    const key = pinnedKey || (await get('/record/key')).current;
    return { ok: true, seq: chain.seq, head: chain.head, checkpointVerified: verifyCheckpoint(head.checkpoint, key), pinned: !!pinnedKey, entries };
  };
  const verifiedSummaries = async () => {
    const rec = await verifiedRecord();
    const summaries = await getPaged('/summaries');
    return { summaries, record: { seq: rec.seq, head: rec.head, checkpointVerified: rec.checkpointVerified }, liveCheck: verifyLive(rec.entries, summaries) };
  };
  return {
    policy: () => get('/policy'),
    stats: () => get('/stats'),
    transparency: () => get('/transparency'),
    pulse: () => get('/pulse'),
    staffing: () => get('/alerts/staffing'),
    alertsActive: () => get('/alerts/active'),
    resources: () => get('/resources/community'),
    summary: (id) => get('/summaries/' + encodeURIComponent(id)),
    summaries: () => getPaged('/summaries'),
    recordHead: () => get('/record/head'),
    recordKey: () => get('/record/key'),
    recordLog: (from = 1) => get('/record/log?from=' + from),
    verifiedRecord,
    verifiedSummaries,
  };
}
