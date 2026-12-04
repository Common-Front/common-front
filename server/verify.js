// SPDX-License-Identifier: AGPL-3.0-or-later
// Automated pre-verification (the "spot-check the passes" path). A submission is matched against
// a bundled, authoritative trusted-orgs dataset. There is NO network I/O here — the server never
// fetches a submitter-supplied URL, so there is no SSRF surface (same reasoning the resources
// module already applies to links). A unique, consistent match lets the pipeline AUTO-STAGE the
// TRUSTED record's own canonical data — never the submitter's fields — with the unverified badge,
// pending a human spot-check. Anything else falls through to the normal default-deny queue.
//
// The dataset is refreshed out-of-band via patch, exactly like the seed directory. It should only
// ever contain organizations that have themselves been verified against two or more authoritative
// sources (its `srcs`), so a match is a strong — but still human-confirmed — signal.

import fs from 'node:fs';

const last10 = (p) => String(p ?? '').replace(/\D/g, '').slice(-10);
const bareHostOf = (url) => {
  try {
    const u = new URL(String(url).trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    const h = u.hostname.toLowerCase().replace(/^www\./, '');
    return h.includes('.') ? h : null;
  } catch { return null; }
};
// A shared social-platform host (instagram.com, facebook.com, …) is NOT a unique identifier —
// the account is in the path, which we drop. So an org whose only web presence is a social
// profile is indexed and matched by PHONE ONLY; the bare social host is never a match key
// (otherwise every instagram.com profile would collide onto one org). Mastodon instances and
// real org domains have unique hostnames and are fine to match on.
const GENERIC_SOCIAL = new Set([
  'facebook.com', 'fb.com', 'instagram.com', 'twitter.com', 'x.com', 'tiktok.com',
  'youtube.com', 'youtu.be', 'bsky.app', 'threads.net', 'linkedin.com',
]);

let _idx = null;
export function trustedIndex() {
  if (_idx) return _idx;
  const byPhone = new Map(), byHost = new Map(), orgs = [];
  try {
    const d = JSON.parse(fs.readFileSync(new URL('./data/trusted-orgs.json', import.meta.url), 'utf8'));
    for (const o of (d.orgs || [])) {
      orgs.push(o);
      const p = last10(o.tel);
      if (p.length === 10) byPhone.set(p, o);
      const h = o.url ? bareHostOf(o.url) : (o.social ? bareHostOf(o.social) : null);
      if (h && !GENERIC_SOCIAL.has(h)) byHost.set(h, o);   // social-only orgs: phone match only
    }
  } catch { /* dataset absent in a bare env — auto-verify simply never fires */ }
  _idx = { byPhone, byHost, orgs };
  return _idx;
}
/** Test hook: drop the memoised index so a test can swap the dataset. */
export function _resetTrustedIndex() { _idx = null; }

/**
 * Return a matched trusted org ONLY when the match is unique and self-consistent:
 *  - at least one of the submission's phone / web-host signals matches a trusted record,
 *  - if BOTH are present they must point to the SAME record (a trusted phone paired with an
 *    attacker-controlled URL therefore fails — the core injection guard), and
 *  - the scope agrees (never auto-stage a national org into a state slot, or vice versa).
 * `host`/`social` are the already-parsed bare hosts the resources module computed.
 */
export function autoVerify({ phone, host, social, scope } = {}, idx = trustedIndex()) {
  const pMatch = phone ? idx.byPhone.get(last10(phone)) : null;
  let hKey = host ? String(host).replace(/^www\./, '') : (social || null);
  if (hKey && GENERIC_SOCIAL.has(hKey)) hKey = null;       // a bare social host is not a unique signal
  const hMatch = hKey ? idx.byHost.get(hKey) : null;
  if (!pMatch && !hMatch) return null;                      // no authoritative signal at all
  if (pMatch && hMatch && pMatch !== hMatch) return null;   // signals disagree → reject
  const org = pMatch || hMatch;
  if (scope && org.scope && scope !== org.scope) return null; // scope mismatch
  return org;
}
