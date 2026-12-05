// SPDX-License-Identifier: AGPL-3.0-or-later
// Community resource contributions. See docs/CONTRIBUTING_RESOURCES.md.
//
// The principle: a submission is a CLAIM TO VERIFY, never trusted on arrival. New organizations are
// default-deny — nothing a submitter sends is published until two reviewers confirm it against two
// or more authoritative sources they re-find themselves. One narrow exception (option B, see
// server/verify.js): a submission that uniquely matches the vetted trusted-orgs dataset is
// auto-staged with the UNVERIFIED badge, carrying only that vetted record's own data (never the
// submitter's), pending a human spot-check, and it auto-expires if unconfirmed — so even then the
// public sees "unverified", not a trusted entry. Fail safe: a wrong hotline during a raid is
// catastrophic, so when in doubt we don't publish.
//
// This module stays small on purpose: proof-of-work, scrub, per-connection rate limiting, the
// reviewer queue/console, the two-person rule and the audit log already exist for reports; here
// we wire them to a new input type and add the pre-screen filters and the denylist. Published
// community entries live in the store (node:sqlite), so a reviewer can publish without a git
// commit; they are merged with the seed JSON (public/data/kyr-resources.json) at serve time.
//
// Provenance: every reviewer action is written to each entry's reviewLog AND the store audit log
// (actor, action, target). Folding resource publishes into the Ed25519 public record is a later
// step — that chain is deliberately summary-only today (see server/record.js).

import fs from 'node:fs';
import { config } from './config.js';
import { scrub } from '../shared/scrub.js';
import { encryptSmall, randomId } from './crypto.js';
import { RuleError, JURISDICTIONS } from './domain.js';
import { autoVerify } from './verify.js';

const DAY = 86400e3;
const iso = (t = Date.now()) => new Date(t).toISOString();
const must = (cond, msg, status) => { if (!cond) throw new RuleError(msg, status); };

export const RESOURCE_CATEGORIES = ['report', 'legal', 'kyr', 'detention'];
export const RESOURCE_THREATS = ['immigration', 'police', 'hate'];
const DISPUTE_REASONS = ['wrong-number', 'not-reachable', 'hostile', 'outdated', 'other'];
// Submission lifecycle: pending → verified → published (two-person), or rejected/flagged. An
// 'autostaged' submission was machine-matched to the trusted-orgs dataset and staged provisionally
// (its community record carries the unverified badge until a human confirms or it expires).
const STATUSES = ['pending', 'verified', 'published', 'rejected', 'flagged', 'autostaged'];

// URL shorteners and redirectors hide the real destination — a classic way to smuggle a
// hostile link past a quick glance. We can't safely resolve arbitrary URLs from the server
// (SSRF), so the reviewer re-finds the org's real site; at submission we reject obvious
// obfuscation: shorteners, raw IPs, embedded credentials, non-web schemes.
const SHORTENERS = new Set([
  'bit.ly', 'tinyurl.com', 't.co', 'goo.gl', 'ow.ly', 'is.gd', 'buff.ly', 'rebrand.ly',
  'cutt.ly', 'shorturl.at', 'rb.gy', 'tiny.cc', 'bit.do', 'soo.gd', 's.id', 'lnkd.in',
  't.ly', 'short.io', 'tr.im', 'qr.ae', 'adf.ly', 'bl.ink',
]);

// Org words that mark a name as an organization rather than a person, so the private-individual
// heuristic doesn't flag a legitimately two-word org like "Ayuda DC".
const ORG_WORDS = /\b(center|centre|coalition|project|network|legal|law|aid|rights|immigrant|immigration|defense|defence|guild|committee|hotline|line|services?|service|clinic|union|alliance|foundation|justice|community|association|assoc|council|org|organization|inc|llc|firm|lawyers?|attorneys?|advocates?|advocacy|group|institute|society|fund|federation|ministry|church|mosque|temple|sanctuary|solidarity|mutual|collective|front|watch|nonprofit|ngo|caucus|chapter|department|office|bureau|hub|resource|support|relief|rescue|refugee|detention|bond|freedom|liberties?|liberty|first|united|response|rapid|help|house|hope|neighbou?rs?|families|family|people|together|welcome|safe|bridge|works|action|power|voice|dream|rising|forward|defenders?)\b/i;
// Phrasing that suggests a private person is being submitted as a "resource".
const PERSONAL_PHRASING = /\b(my (friend|cousin|brother|sister|mom|dad|mother|father|uncle|aunt|neighbou?r|boyfriend|girlfriend|partner|buddy|guy|lawyer)|call me|text me|dm me|message me|contact me|reach me|my (number|cell|phone)|i can help|personally|whatsapp me)\b/i;

const text = (v, max, field, required = false) => {
  const s = String(v ?? '').normalize('NFKC').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u2028-\u202E]/g, '').trim();
  if (required && !s) throw new RuleError(`${field} is required`);
  if (s.length > max) throw new RuleError(`${field} is too long (max ${max} characters)`);
  return s;
};

/** Normalise a North American number to 10 or 11 (leading 1) digits, or null if it isn't one. */
export function normalizePhone(raw) {
  const d = String(raw ?? '').replace(/[^\d]/g, '');
  if (d.length === 10) return '1' + d;        // store as 11-digit E.164-ish (US/CA country code 1)
  if (d.length === 11 && d[0] === '1') return d;
  return null;
}
const displayPhone = (d11) => `1-${d11.slice(1, 4)}-${d11.slice(4, 7)}-${d11.slice(7)}`;

/** Parse a submitted URL and return its lower-cased hostname, or null if it fails sanity checks. */
export function urlHost(raw) {
  let u;
  try { u = new URL(String(raw).trim()); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (u.username || u.password) return null;                 // embedded credentials
  const host = u.hostname.toLowerCase();
  if (!host.includes('.')) return null;                      // not a real host
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return null;     // raw IPv4
  if (host.endsWith('.')) return null;
  if (SHORTENERS.has(host) || SHORTENERS.has(host.replace(/^www\./, ''))) return null;
  return host;
}

// A confirmed social-media presence can stand in for (or sit alongside) a website. Major
// platforms only, by host allow-list; Mastodon is federated, so any mastodon.* instance counts.
// The reviewer still confirms it's the organization's real, current account during review.
const SOCIAL_HOSTS = new Set([
  'facebook.com', 'fb.com', 'instagram.com', 'twitter.com', 'x.com', 'tiktok.com',
  'youtube.com', 'youtu.be', 'bsky.app', 'threads.net', 'linkedin.com', 'mastodon.social',
]);
/** Return the bare host of a submitted social URL if it's on a recognised platform, else null. */
export function socialHost(raw) {
  const h = urlHost(raw);
  if (!h) return null;
  const bare = h.replace(/^www\./, '');
  if (SOCIAL_HOSTS.has(bare) || /(^|\.)mastodon\./.test(bare)) return bare;
  return null;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Return a normalised email if it's a plausible single address, else null. */
export function validEmail(raw) {
  const s = String(raw ?? '').trim().toLowerCase();
  return EMAIL_RE.test(s) && s.length <= 254 ? s : null;
}

// --- the seed directory (public/data/kyr-resources.json), read once, for dedupe against the
//     resources already shipped. We only need its phone digits and URL hosts. -----------------
let _seedIndex = null;
function seedIndex() {
  if (_seedIndex) return _seedIndex;
  const phones = new Set(), hosts = new Set();
  try {
    const d = JSON.parse(fs.readFileSync(new URL('../public/data/kyr-resources.json', import.meta.url), 'utf8'));
    const all = [...(d.national || []), ...Object.values(d.states || {}).flat()];
    for (const r of all) {
      if (r.tel) { const p = normalizePhone(r.tel); if (p) phones.add(p); }
      if (r.url) { const h = urlHost(r.url); if (h) hosts.add(h.replace(/^www\./, '')); }
    }
  } catch { /* seed missing in a bare test env — dedupe just won't cover it */ }
  _seedIndex = { phones, hosts };
  return _seedIndex;
}
const bareHost = (h) => (h ? h.replace(/^www\./, '') : h);

/** Does a person's name look like a private individual rather than an org? */
export function looksLikePerson(name, note) {
  if (ORG_WORDS.test(name)) return false;
  if (PERSONAL_PHRASING.test(`${name} ${note || ''}`)) return true;
  // Two or three plain capitalised words, nothing org-like: "Jane Doe", "John Q Public".
  return /^[A-Z][a-z'’-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][a-z'’-]+){1,2}$/.test(name.trim());
}

// =====================================================================================
// Submission (public) — low barrier, no account. Guards: PoW + rate limit live at the
// route; scrub, caps, format checks, dedupe, denylist and the private-individual guard here.
// =====================================================================================

export function createResourceSubmission(store, body, { sourceHmac = '' } = {}) {
  must(body && typeof body === 'object', 'Invalid suggestion');
  const category = String(body.category || '');
  must(RESOURCE_CATEGORIES.includes(category), 'Choose what kind of help this is (report, legal, know-your-rights, or detention)');

  const scope = String(body.scope || '');
  const national = scope === 'national';
  must(national || JURISDICTIONS[scope], 'Choose where this applies (nationwide or a US state)');
  let threat = null;
  if (national) {
    threat = String(body.threat || '');
    must(RESOURCE_THREATS.includes(threat), 'For a nationwide resource, choose which threat it helps with (immigration, police, or hate)');
  }

  const name = text(body.name, 120, 'Organization name', true);
  must(name.length >= 3, 'Give the organization’s name');
  const note = scrub(text(body.note, 600, 'Note')).text; // free text: strip any stray identifiers
  const rawPhone = text(body.phone, 40, 'Phone');
  const rawUrl = text(body.url, 300, 'Link');
  const rawSocial = text(body.social, 300, 'Social link');
  const rawEmail = text(body.email, 254, 'Email');

  // Web presence: a current website OR a confirmed social-media presence (either or both).
  const host = rawUrl ? urlHost(rawUrl) : null;
  if (rawUrl && !host) throw new RuleError('That website link can’t be used — give the organization’s own https:// site, not a shortened or redirect link.');
  const social = rawSocial ? socialHost(rawSocial) : null;
  if (rawSocial && !social) throw new RuleError('That social link isn’t a recognised platform — use a Facebook, Instagram, X, TikTok, YouTube, Bluesky, Threads, LinkedIn or Mastodon profile URL.');
  must(host || social, 'A resource needs a web presence: a current website or a confirmed social-media profile (or both).');

  // Contact: a phone number OR an email (either or both).
  const phone = rawPhone ? normalizePhone(rawPhone) : null;
  if (rawPhone && !phone) throw new RuleError('That phone number doesn’t look like a 10-digit US number. Leave it blank if there isn’t one.');
  const email = rawEmail ? validEmail(rawEmail) : null;
  if (rawEmail && !email) throw new RuleError('That email address doesn’t look right. Leave it blank if there isn’t one.');
  must(phone || email, 'A resource needs a way to reach it: a phone number or an email (or both).');

  // Two or more authoritative sources are required (three for a phone hotline — the highest-harm case).
  const sources = (Array.isArray(body.sources) ? body.sources : [])
    .map((s) => text(s, 300, 'Source')).filter(Boolean).slice(0, 5);
  const minSources = phone ? config.RESOURCE_MIN_SOURCES_HOTLINE : config.RESOURCE_MIN_SOURCES;
  must(sources.length >= minSources,
    phone ? `A phone hotline needs at least ${minSources} sources that confirm the number (its official site, a legal-aid or government directory). This is the highest-harm case, so we check it hardest.`
          : `Give at least ${minSources} sources a reviewer can check (official site, a directory, a reputable nonprofit listing).`);

  // --- Pre-screen -------------------------------------------------------------------
  const dl = store.data.denylist || { blockedNumbers: [], blockedDomains: [] };
  // Denylist: a known-bad or reviewer-flagged number/domain. Refuse without revealing why.
  if ((phone && dl.blockedNumbers.includes(phone)) || (host && dl.blockedDomains.includes(bareHost(host))) || (social && dl.blockedDomains.includes(social))) {
    store.bump('resources.rejected_prescreen');
    throw new RuleError('This suggestion can’t be accepted.', 422);
  }

  const subs = Object.values(store.data.resourceSubmissions);
  const pub = Object.values(store.data.communityResources);
  const seed = seedIndex();
  const samePhone = (p) => phone && p === phone;
  const sameHost = (h) => host && bareHost(h || '') === bareHost(host);
  const sameSocial = (sh) => social && sh && sh === social;   // `social` is this submission's bare social host
  const sameEmail = (e) => email && e && String(e).toLowerCase() === email;
  const matches = (o) => samePhone(o.phone ?? o.tel) || sameHost(o.host ?? urlHost(o.url || '')) || sameSocial(o.socialHost) || sameEmail(o.email);
  // Already live (seed or community)? Tell the submitter plainly — that's not sensitive.
  const inDirectory = (phone && seed.phones.has(phone)) || (host && seed.hosts.has(bareHost(host)))
    || pub.some((r) => (r.status === 'published' || r.status === 'autostaged') && matches(r));
  must(!inDirectory, 'That resource is already in the directory. Thanks — nothing to add.');
  // Already waiting in the queue?
  const pending = subs.filter((s) => s.status === 'pending' || s.status === 'verified');
  must(!pending.some(matches), 'That resource has already been suggested and is waiting for review. Thanks.');
  // Resubmission of something a reviewer already rejected or flagged: refuse, don't re-queue it.
  must(!subs.some((s) => (s.status === 'rejected' || s.status === 'flagged') && matches(s)), 'This suggestion can’t be accepted.', 422);

  const flags = [];
  if (looksLikePerson(name, note)) flags.push('private-individual');
  // Volume anomaly: many pending from one connection or one region → flag for a poisoning attempt.
  if (sourceHmac && pending.filter((s) => s.sourceHmac === sourceHmac).length >= config.RESOURCE_ANOMALY_PENDING_PER_SOURCE) flags.push('volume-source');
  if (pending.filter((s) => s.scope === scope).length >= config.RESOURCE_ANOMALY_PENDING_PER_REGION) flags.push('volume-region');

  const sub = {
    id: randomId(9),
    status: 'pending',
    createdAt: iso(),
    sourceHmac: sourceHmac || null,        // daily-salted HMAC (never a raw IP); for anomaly detection, dropped on publish
    scope, threat, category, name, note,
    phone, phoneDisplay: phone ? displayPhone(phone) : null,
    email,
    url: host ? String(rawUrl).trim() : null,
    host,
    social: social ? String(rawSocial).trim() : null,
    socialHost: social,
    sources,
    submitterContact: body.contact ? encryptSmall(text(body.contact, 200, 'Contact')) : null,
    flags,
    verifiedBy: null, verifiedAt: null, verifiedSources: null,
    publishedId: null,
    reviewLog: [{ at: iso(), by: 'public', action: 'submitted', note: flags.length ? `pre-screen flags: ${flags.join(', ')}` : '' }],
  };
  store.data.resourceSubmissions[sub.id] = sub;
  store.bump('resources.suggested');
  store.audit('public', 'resource.suggest', sub.id);

  // Automated pre-verification: a clean (unflagged, non-duplicate) suggestion that uniquely and
  // consistently matches the authoritative trusted-orgs dataset is auto-staged with the unverified
  // badge for a human spot-check, instead of waiting on the full two-person research pass. Nothing
  // the submitter typed goes public — stageTrusted publishes the trusted record's own canonical data.
  if (config.RESOURCE_AUTOVERIFY && flags.length === 0) {
    const org = autoVerify({ phone, host, social, scope });
    if (org) {
      const r = stageTrusted(store, org, sub.id);
      sub.status = 'autostaged';
      sub.publishedId = r.id;
      sub.reviewLog.push(logEntry('auto', 'autostaged', `matched trusted-orgs dataset; staged ${r.id} unverified, pending human confirm`));
      store.audit('auto', 'resource.autostage', `${sub.id}:${r.id}`);
    }
  }
  return sub;
}

// =====================================================================================
// Reviewer queue + the two-person pipeline
// =====================================================================================

/** Queue view for reviewers. Contact stays sealed; only presence is shown. */
export function listSubmissions(store) {
  return Object.values(store.data.resourceSubmissions)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((s) => ({
      id: s.id, status: s.status, createdAt: s.createdAt, scope: s.scope, threat: s.threat,
      category: s.category, name: s.name, note: s.note, phoneDisplay: s.phoneDisplay, email: s.email, url: s.url, social: s.social,
      sources: s.sources, flags: s.flags, hasContact: !!s.submitterContact,
      verifiedBy: s.verifiedBy, verifiedAt: s.verifiedAt, reviewLog: s.reviewLog,
    }));
}

export function listCommunityResources(store) {
  return Object.values(store.data.communityResources)
    .sort((a, b) => (b.publishedAt || '').localeCompare(a.publishedAt || ''))
    .map((r) => ({ ...r, reverifyDue: isReverifyDue(r) }));
}

export function listDenylist(store) {
  const dl = store.data.denylist || { blockedNumbers: [], blockedDomains: [] };
  return { blockedNumbers: [...dl.blockedNumbers], blockedDomains: [...dl.blockedDomains] };
}

const logEntry = (by, action, note) => ({ at: iso(), by, action, note: note || '' });

/**
 * First reviewer: independently re-find the org and confirm it against two or more
 * authoritative sources (not the submitter's, taken on faith). For a hotline, confirm the
 * number reaches the claimed org. This is the real wall against plausible fakes.
 */
export function verifyResourceSubmission(store, reviewer, sub, { sources, note, numberConfirmed, independent }) {
  must(sub.status === 'pending', 'Only a pending suggestion can be verified');
  must(independent === true, 'Confirm you re-found this independently and have no connection to the organization');
  const found = (Array.isArray(sources) ? sources : []).map((s) => text(s, 300, 'Source')).filter(Boolean).slice(0, 5);
  const minSources = sub.phone ? config.RESOURCE_MIN_SOURCES_HOTLINE : config.RESOURCE_MIN_SOURCES;
  must(found.length >= minSources, `Record the ${minSources}+ authoritative sources you used to confirm this.`);
  if (sub.phone) must(numberConfirmed === true, 'Confirm the phone number reaches the organization (a malicious number is the highest-harm attack).');
  sub.status = 'verified';
  sub.verifiedBy = reviewer.username;
  sub.verifiedAt = iso();
  sub.verifiedSources = found;
  sub.reviewLog.push(logEntry(reviewer.username, 'verified', [sub.phone ? 'number confirmed' : null, note ? scrub(String(note).slice(0, 500)).text : null].filter(Boolean).join('; ')));
  store.audit(reviewer.username, 'resource.verify', sub.id);
}

/**
 * Second reviewer (two-person rule for new orgs): a different reviewer approves before publish,
 * so one duped or compromised reviewer can't push an entry live alone. Publishing writes a
 * verified community resource into the store, merged with the seed at serve time.
 */
export function publishResourceSubmission(store, reviewer, sub) {
  must(sub.status === 'verified', 'A suggestion must be verified by a reviewer before it can be published');
  must(reviewer.username !== sub.verifiedBy, 'A different reviewer must approve (two-person rule for new organizations)');
  const r = {
    id: randomId(9),
    status: 'published',
    community: true,
    scope: sub.scope,
    threat: sub.scope === 'national' ? sub.threat : null,
    type: sub.category,
    name: sub.name,
    tel: sub.phone,
    display: sub.phoneDisplay,
    email: sub.email,
    url: sub.url,
    social: sub.social,
    socialHost: sub.socialHost,
    note: sub.note,
    verified: true,
    submissionId: sub.id,
    verifiedBy: sub.verifiedBy,
    publishedBy: reviewer.username,
    publishedAt: iso(),
    sources: sub.verifiedSources || sub.sources,
    disputed: false,
    disputes: [],
    reviewLog: [...sub.reviewLog, logEntry(reviewer.username, 'published', '')],
  };
  store.data.communityResources[r.id] = r;
  sub.status = 'published';
  sub.publishedId = r.id;
  sub.sourceHmac = null; // no longer needed once it's public
  sub.reviewLog.push(logEntry(reviewer.username, 'published', `as ${r.id}`));
  store.bump('resources.published');
  store.audit(reviewer.username, 'resource.publish', `${sub.id}:${r.id}`);
  return r;
}

/**
 * Auto-stage a trusted-orgs record provisionally (option B). It enters the public directory
 * immediately with the UNVERIFIED badge and auto-expires if no reviewer confirms it within the
 * window (see sweepResources). Only the authoritative record's own fields are staged — never the
 * submitter's — so a submission can surface WHICH trusted org to add but cannot inject content.
 */
function stageTrusted(store, org, submissionId) {
  const tel = org.tel ? normalizePhone(org.tel) : null;
  const r = {
    id: randomId(9),
    status: 'autostaged',
    community: true,
    autostaged: true,
    scope: org.scope,
    threat: org.scope === 'national' ? (org.threat || 'immigration') : null,
    type: org.type,
    name: org.name,
    tel,
    display: org.display || (tel ? displayPhone(tel) : null),
    email: org.email || null,
    url: org.url || null,
    social: org.social || null,
    socialHost: org.social ? socialHost(org.social) : null,
    note: org.note || null,
    verified: false,                       // → unverified badge in the public directory
    autoExpireAt: iso(Date.now() + config.RESOURCE_AUTOSTAGE_EXPIRE_DAYS * DAY),
    submissionId,
    verifiedBy: 'auto',
    sources: org.srcs || [],
    disputed: false,
    disputes: [],
    reviewLog: [logEntry('auto', 'autostaged', 'matched trusted-orgs dataset; unverified until a reviewer confirms')],
  };
  store.data.communityResources[r.id] = r;
  store.bump('resources.autostaged');
  return r;
}

/** Human spot-check confirms an auto-staged entry → it becomes a normal verified, published resource. */
export function confirmAutostage(store, reviewer, r) {
  must(r.status === 'autostaged', 'Only an auto-staged resource can be confirmed');
  r.status = 'published';
  r.verified = true;
  r.autostaged = false;
  r.autoExpireAt = null;
  r.publishedBy = reviewer.username;
  r.publishedAt = iso();
  r.reviewLog.push(logEntry(reviewer.username, 'confirmed', 'human spot-check confirmed the auto-staged entry'));
  store.bump('resources.published');
  store.audit(reviewer.username, 'resource.autostage.confirm', r.id);
  return r;
}

export function rejectResourceSubmission(store, reviewer, sub, reason) {
  must(['pending', 'verified'].includes(sub.status), 'Only an open suggestion can be rejected');
  const why = text(reason, 300, 'Reason', true);
  sub.status = 'rejected';
  sub.sourceHmac = null;
  sub.reviewLog.push(logEntry(reviewer.username, 'rejected', why));
  store.bump('resources.rejected');
  store.audit(reviewer.username, 'resource.reject', sub.id);
}

/** Flag a suggestion as malicious → its number/domain feeds the denylist and future pre-screens. */
export function flagResourceSubmission(store, reviewer, sub, reason) {
  must(['pending', 'verified'].includes(sub.status), 'Only an open suggestion can be flagged');
  sub.status = 'flagged';
  sub.sourceHmac = null;
  sub.reviewLog.push(logEntry(reviewer.username, 'flagged-malicious', text(reason, 300, 'Reason')));
  addToDenylist(store, { number: sub.phone, host: sub.host, social: sub.socialHost });
  store.bump('resources.flagged');
  store.audit(reviewer.username, 'resource.flag', sub.id);
}

function addToDenylist(store, { number, host, social }) {
  const dl = store.data.denylist || (store.data.denylist = { blockedNumbers: [], blockedDomains: [] });
  if (number && !dl.blockedNumbers.includes(number)) dl.blockedNumbers.push(number);
  for (const d of [bareHost(host), social]) if (d && !dl.blockedDomains.includes(d)) dl.blockedDomains.push(d);
}

export function removeFromDenylist(store, admin, { number, host }) {
  const dl = store.data.denylist || { blockedNumbers: [], blockedDomains: [] };
  if (number) dl.blockedNumbers = dl.blockedNumbers.filter((n) => n !== number);
  if (host) dl.blockedDomains = dl.blockedDomains.filter((d) => d !== bareHost(host));
  store.audit(admin.username, 'resource.denylist.remove', number || bareHost(host) || '-');
}

// =====================================================================================
// Published resources: community policing (dispute), retraction
// =====================================================================================

/** Anyone can report a problem with a published community resource (reuse the dispute idea). */
export function disputeResource(store, { resourceId, text: body, reason }) {
  const r = store.data.communityResources[resourceId];
  must(r && r.status === 'published', 'Resource not found', 404);
  const t = scrub(String(body || '').slice(0, 1000)).text;
  must(t.length >= 10, 'Explain the problem in at least a sentence');
  const why = DISPUTE_REASONS.includes(reason) ? reason : 'other';
  r.disputes.push({ at: iso(), text: t, reason: why, status: 'open' });
  r.disputed = true;
  store.bump('resources.disputed');
  store.audit('public', 'resource.dispute', resourceId);
}

/** Independent reviewer resolves a dispute; may retract if the resource proves bad. */
export function resolveResourceDispute(store, reviewer, r, { note, retract, reason, malicious }) {
  must(r.disputes.some((d) => d.status === 'open'), 'No open dispute on this resource');
  must(reviewer.username !== r.publishedBy && reviewer.username !== r.verifiedBy, 'Disputes must be resolved by a reviewer who did not verify or publish this resource');
  for (const d of r.disputes) if (d.status === 'open') { d.status = 'resolved'; d.resolvedBy = reviewer.username; d.resolvedAt = iso(); }
  r.reviewLog.push(logEntry(reviewer.username, 'dispute-resolved', text(note, 300, 'Note')));
  if (retract) return retractResource(store, reviewer, r, reason || 'Resolved a dispute by retracting the resource.', { malicious });
  r.disputed = false;
  store.audit(reviewer.username, 'resource.dispute.resolve', r.id);
}

/** Pull a published resource. Fast retraction is the backstop for anything that slips through. */
export function isReverifyDue(r, now = Date.now()) {
  if (r.status !== 'published') return false;
  const base = Date.parse(r.lastReverifiedAt || r.publishedAt || r.verifiedAt || 0);
  return base ? (now - base > config.RESOURCE_REVERIFY_DAYS * DAY) : false;
}

/** A reviewer re-checked a published resource against current sources — resets its staleness clock. */
export function markReverified(store, reviewer, r) {
  must(r.status === 'published', 'Only a published resource can be re-verified');
  r.lastReverifiedAt = iso();
  r.reviewLog.push(logEntry(reviewer.username, 'reverified', 're-checked against current sources'));
  store.bump('resources.reverified');
  store.audit(reviewer.username, 'resource.reverify', r.id);
}

export function retractResource(store, reviewer, r, reason, { malicious = false } = {}) {
  must(r.status === 'published' || r.status === 'autostaged', 'Only a published or auto-staged resource can be retracted');
  const why = text(reason, 300, 'Reason', true);
  r.status = 'retracted';
  r.disputed = false;
  r.retractedBy = reviewer.username;
  r.retractedAt = iso();
  r.retractionReason = why;
  r.reviewLog.push(logEntry(reviewer.username, malicious ? 'retracted-malicious' : 'retracted', why));
  if (malicious) addToDenylist(store, { number: r.tel, host: r.host || urlHost(r.url || ''), social: r.socialHost });
  store.bump('resources.retracted');
  store.audit(reviewer.username, 'resource.retract', r.id);
}

// =====================================================================================
// Public directory — published community resources, in the Help-page entry shape, merged
// with the seed JSON on the client. Grouped national (by threat) + by state.
// =====================================================================================

export function communityDirectory(store) {
  const national = [], states = {};
  for (const r of Object.values(store.data.communityResources)) {
    // Published (human-confirmed) → verified badge. Auto-staged (machine-matched, pending a human
    // spot-check) → unverified badge. Everything else (retracted, expired) is not served.
    if (r.status !== 'published' && r.status !== 'autostaged') continue;
    const e = {
      id: r.id, community: true, name: r.name, type: r.type,
      verified: r.status === 'published' && r.verified !== false,
      note: r.note || undefined, url: r.url || undefined, social: r.social || undefined,
      tel: r.tel || undefined, display: r.display || undefined, email: r.email || undefined,
    };
    if (r.scope === 'national') { e.threat = r.threat || 'immigration'; national.push(e); }
    else (states[r.scope] || (states[r.scope] = [])).push(e);
  }
  return { national, states };
}

// =====================================================================================
// Retention — called from the sweep. Rejected/flagged/published submission records are
// dropped after the retention window (the published community resource lives on separately);
// pending and verified stay until a reviewer acts. The denylist is kept indefinitely.
// =====================================================================================

export function sweepResources(store, at = Date.now()) {
  let n = 0;
  const cutoff = config.RETAIN_RESOURCE_SUBMISSION_DAYS * DAY;
  for (const s of Object.values(store.data.resourceSubmissions)) {
    if (['rejected', 'flagged', 'published', 'autostaged'].includes(s.status) && at - Date.parse(s.createdAt) > cutoff) {
      delete store.data.resourceSubmissions[s.id]; n++;
    }
  }
  // Fail-safe: an auto-staged entry no reviewer has confirmed within the window drops out of the
  // public directory. Provisional, machine-only trust is never allowed to linger indefinitely.
  for (const r of Object.values(store.data.communityResources)) {
    if (r.status === 'autostaged' && r.autoExpireAt && at > Date.parse(r.autoExpireAt)) {
      r.status = 'expired';
      r.expiredAt = iso(at);
      r.reviewLog.push(logEntry('auto', 'expired', 'auto-staged entry expired unconfirmed; removed from the public directory'));
      store.bump('resources.autostage_expired');
      store.audit('auto', 'resource.autostage.expire', r.id);
      n++;
    }
  }
  return n;
}
