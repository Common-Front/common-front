// SPDX-License-Identifier: AGPL-3.0-or-later
// Core rules: intake, review, publication, corrections/appeals, legal holds,
// retention. Pure functions over the Store so they can be tested directly.

import fs from 'node:fs';
import crypto from 'node:crypto';
import { config, SEED_SUBJECTS, CATEGORIES, DIRECTIONS, SIZE_BUCKETS, VEHICLE_BUCKETS, EQUIPMENT } from './config.js';
import { scrub, hasIdentifiers } from '../shared/scrub.js';
import * as gh from '../shared/geohash.js';
import { randomId, newReceipt, hashToken, encryptEvidence, encryptSmall, newRecoveryCode, hashRecoveryCode } from './crypto.js';
import { recordAppend } from './record.js';

export class RuleError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
const must = (cond, msg, status) => { if (!cond) throw new RuleError(msg, status); };

const HOUR = 3600e3, DAY = 24 * HOUR;
const now = () => Date.now();
const iso = (t) => new Date(t).toISOString();
// Public arrival time, floored to STORE_TIME_ROUNDING_MINUTES so the exact millisecond a report,
// upload, correction, withdrawal, appeal or dispute reached the server can't be cross-referenced
// with carrier/ISP/host connection logs to identify the reporter (audit H4). Logic that needs the
// real time (claim staleness, sessions, holds) keeps now(); the incident time keeps roundTime().
const storedAt = () => { const w = config.STORE_TIME_ROUNDING_MINUTES * 60e3; return iso(Math.floor(now() / w) * w); };

// --- Reviewer sessions (audit H5) --------------------------------------------
// A session dies at whichever comes first: idle for REVIEWER_IDLE_TIMEOUT_HOURS, or
// REVIEWER_SESSION_MAX_DAYS old regardless of activity. Opening raw evidence needs a
// fresh authenticator code, good for REVIEWER_EVIDENCE_UNLOCK_MINUTES. Pure helpers so
// the rules can be unit-tested away from the HTTP layer.
const idleMs = () => config.REVIEWER_IDLE_TIMEOUT_HOURS * 3600e3;
const capMs = () => config.REVIEWER_SESSION_MAX_DAYS * 86400e3;
const unlockMs = () => config.REVIEWER_EVIDENCE_UNLOCK_MINUTES * 60e3;

export function newSession(username, t = now()) {
  return { username, createdAt: iso(t), lastSeenAt: iso(t), expiresAt: iso(t + idleMs()) };
}
export function sessionLive(s, t = now()) {
  if (!s) return false;
  if (Date.parse(s.expiresAt) <= t) return false;                          // idle timeout
  if (t - Date.parse(s.createdAt || s.expiresAt) >= capMs()) return false; // absolute cap
  return true;
}
export function touchSession(s, t = now()) { if (!s.createdAt) s.createdAt = iso(t); s.lastSeenAt = iso(t); s.expiresAt = iso(t + idleMs()); }
export function unlockEvidence(s, t = now()) { s.evidenceUnlockedUntil = iso(t + unlockMs()); }
export function evidenceUnlocked(s, t = now()) { return !!(s && s.evidenceUnlockedUntil) && Date.parse(s.evidenceUnlockedUntil) > t; }
export function revokeSessions(store, username) {
  let n = 0;
  for (const [k, s] of Object.entries(store.data.sessions)) if (s.username === username) { delete store.data.sessions[k]; n++; }
  return n;
}
export const sessionCookieMaxAge = () => config.REVIEWER_SESSION_MAX_DAYS * 86400;

// ---- Recovery codes (two-factor fallback) --------------------------------------
// A reviewer who loses their authenticator can sign in by spending a one-time
// recovery code. We store only hashes; the plaintext is shown once at generation.
// Generating replaces any previous set, so old codes stop working immediately.
export const RECOVERY_CODE_COUNT = 10;

export function generateRecoveryCodes(reviewer, n = RECOVERY_CODE_COUNT) {
  const codes = Array.from({ length: n }, () => newRecoveryCode());
  reviewer.recoveryCodes = codes.map((c) => ({ hash: hashRecoveryCode(c), usedAt: null }));
  return codes; // plaintext, caller shows once then discards
}

export const recoveryCodesLeft = (reviewer) =>
  (reviewer?.recoveryCodes || []).reduce((n, e) => n + (e.usedAt ? 0 : 1), 0);

/** Spend one matching unused code. Returns true (and marks it used) or false. */
export function useRecoveryCode(reviewer, code) {
  const list = reviewer?.recoveryCodes;
  if (!Array.isArray(list) || !code) return false;
  const hb = Buffer.from(hashRecoveryCode(code), 'hex');
  for (const entry of list) {
    if (entry.usedAt) continue;
    const eb = Buffer.from(entry.hash, 'hex');
    if (eb.length === hb.length && crypto.timingSafeEqual(eb, hb)) {
      entry.usedAt = iso(now());
      return true;
    }
  }
  return false;
}

// State names only. Recording rules are NOT looked up per state: one uniform rule,
// at least as strict as every U.S. jurisdiction, applies everywhere (see addEvidence).
export const JURISDICTIONS = JSON.parse(
  fs.readFileSync(new URL('../public/data/jurisdictions.json', import.meta.url), 'utf8'),
);

// The only accepted bases for evidence that contains sound.
//  - open-in-public: recorded openly (not hidden) in a public place, of agency or group activity
//  - all-consented:  everyone whose voice was recorded knew it was being recorded
// Covert recording of conversations and private-place recording are never accepted.
export const AUDIO_BASES = ['open-in-public', 'all-consented'];

export function subjects(store) {
  return store.data.subjects || SEED_SUBJECTS;
}

export function roundTime(t, minutes = config.TIME_ROUNDING_MINUTES) {
  const step = minutes * 60e3;
  return Math.round(t / step) * step;
}

const SALUTE_FIELDS = ['time', 'area', 'size', 'activity', 'unit', 'equipment', 'direction'];

// =====================================================================================
// Intake
// =====================================================================================

/**
 * Validate and minimise a firsthand report. Anything not on the allow-list is dropped.
 * Returns { report, receipt } — the receipt is shown to the reporter once and only its
 * hash is stored.
 */
export function createReport(store, input) {
  must(input && typeof input === 'object', 'Invalid report');
  must(input.firsthand === true, 'Only firsthand reports are accepted. If someone else saw this, ask them to report it themselves.');
  must(input.noPrivateIndividuals === true, 'Reports must be about an agency or organized group, not a private individual.');

  const occurred = Date.parse(input.occurredAt);
  must(Number.isFinite(occurred), 'A time is required');
  must(occurred <= now() + 10 * 60e3, 'The time cannot be in the future');
  must(occurred >= now() - 30 * DAY, 'Reports must be submitted within 30 days of the incident');

  must(gh.isValid(input.cell) && input.cell.length >= 5, 'An approximate area is required');
  const cell = gh.coarsen(input.cell, config.REPORT_GEOHASH_PRECISION);
  must(inServiceArea(cell), `This service covers ${config.SERVICE_AREA_NAME}. That area is outside it.`, 422);

  must(typeof input.jurisdiction === 'string' && JURISDICTIONS[input.jurisdiction] && config.SERVICE_JURISDICTIONS.includes(input.jurisdiction), 'Choose the state or region where this happened');

  const s = input.salute || {};
  must(SIZE_BUCKETS.includes(s.size), 'Choose how many people were involved');
  must(CATEGORIES.some((c) => c.id === s.activity?.category), 'Choose what happened');
  must(DIRECTIONS.includes(s.direction), 'Choose a direction of travel (or "unknown")');
  must(VEHICLE_BUCKETS.includes(s.vehicles ?? 'unknown'), 'Invalid vehicle count');

  const subj = subjects(store);
  const unitKind = s.unit?.kind;
  must(['agency', 'group', 'unknown'].includes(unitKind), 'Choose who was involved');
  let subjectId = null;
  if (unitKind === 'agency') {
    must(subj.agencies.some((a) => a.id === s.unit.subjectId), 'Choose an agency from the list');
    subjectId = s.unit.subjectId;
  } else if (unitKind === 'group') {
    if (s.unit.subjectId && s.unit.subjectId !== 'unlisted') {
      must(subj.groups.some((g) => g.id === s.unit.subjectId), 'Choose a group from the list');
      subjectId = s.unit.subjectId;
    } else subjectId = 'unlisted';
  }

  const description = scrub(String(s.activity?.description || '').slice(0, 2000));
  must(description.text.length >= 20, 'Describe what you saw in at least a sentence');
  const markings = scrub(String(s.unit?.markings || '').slice(0, 300));
  const landmark = scrub(String(input.landmark || '').slice(0, 120));

  const equipment = Array.isArray(s.equipment) ? [...new Set(s.equipment.filter((e) => EQUIPMENT.includes(e)))] : [];

  const receipt = newReceipt();
  const id = randomId();
  const report = {
    id,
    receiptHash: hashToken(receipt),
    createdAt: storedAt(),
    status: 'submitted',
    jurisdiction: input.jurisdiction,
    occurredAt: iso(roundTime(occurred)),
    cell,
    landmark: landmark.text,
    salute: {
      size: s.size,
      activity: { category: s.activity.category, description: description.text },
      unit: { kind: unitKind, subjectId, markings: markings.text },
      equipment,
      vehicles: s.vehicles ?? 'unknown',
      direction: s.direction,
    },
    redactions: mergeRedactions(description.redactions, markings.redactions, landmark.redactions),
    corrections: [],
    evidenceIds: [],
    review: { claimedBy: null, notes: [], fieldVerification: {}, verifiedBy: null, verifiedAt: null, reason: null },
    summaryId: null,
    closedAt: null,
  };
  store.data.reports[id] = report;
  store.bump('reports.received');
  store.audit('public', 'report.create', id);
  return { report, receipt };
}

function mergeRedactions(...lists) {
  const m = new Map();
  for (const l of lists) for (const r of l) m.set(r.type, { ...r, count: (m.get(r.type)?.count || 0) + r.count });
  return [...m.values()];
}

export function inServiceArea(cell) {
  const c = gh.center(cell);
  const [s, w, n, e] = config.SERVICE_AREA;
  return c.lat >= s && c.lat <= n && c.lon >= w && c.lon <= e;
}

export function findByReceipt(store, receipt) {
  const h = hashToken(receipt || '');
  const r = Object.values(store.data.reports).find((x) => x.receiptHash === h);
  must(r, 'No report found for that receipt. It may have been deleted under the retention policy.', 404);
  return r;
}

// Content types we accept, by kind. SVG and other active formats are refused.
const MIME = {
  'image/jpeg': 'image', 'image/png': 'image', 'image/webp': 'image',
  'video/mp4': 'video', 'video/webm': 'video', 'video/quicktime': 'video',
  'audio/mpeg': 'audio', 'audio/mp4': 'audio', 'audio/webm': 'audio', 'audio/ogg': 'audio', 'audio/wav': 'audio',
};

/**
 * Store evidence encrypted. Evidence with sound is accepted only on one of the
 * AUDIO_BASES. This single rule is deliberately stricter than the law in most
 * states, so the app does not depend on a state-by-state legal table.
 */
/** All the checks addEvidence makes, without storing anything. */
export function preflightEvidence(report, { mime, buf, consentBasis, hasAudio }) {
  must(['submitted', 'in_review'].includes(report.status), 'Evidence can only be added while the report is open');
  must(report.evidenceIds.length < config.MAX_EVIDENCE_FILES_PER_REPORT, `At most ${config.MAX_EVIDENCE_FILES_PER_REPORT} files per report`);
  const kind = MIME[mime];
  must(kind, 'Unsupported file type');
  must(buf.length > 0 && buf.length <= config.MAX_EVIDENCE_BYTES, 'File is empty or too large');
  must(magicMatches(mime, buf), 'File contents do not match the declared type');
  const audio = kind === 'audio' || (kind === 'video' && hasAudio !== false);
  if (audio && !AUDIO_BASES.includes(consentBasis)) {
    throw new RuleError('Recordings with sound are accepted only if they were made openly in a public place, or if everyone recorded knew. Otherwise, upload a photo or silent video, or describe what you heard.', 422);
  }
  return { kind, audio };
}

export function addEvidence(store, report, { mime, buf, consentBasis, hasAudio, metadataStripped }) {
  preflightEvidence(report, { mime, buf, consentBasis, hasAudio });
  must(['submitted', 'in_review'].includes(report.status), 'Evidence can only be added while the report is open');
  must(report.evidenceIds.length < config.MAX_EVIDENCE_FILES_PER_REPORT, `At most ${config.MAX_EVIDENCE_FILES_PER_REPORT} files per report`);
  const kind = MIME[mime];
  must(kind, 'Unsupported file type');
  must(buf.length > 0 && buf.length <= config.MAX_EVIDENCE_BYTES, 'File is empty or too large');
  must(magicMatches(mime, buf), 'File contents do not match the declared type');

  const audio = kind === 'audio' || (kind === 'video' && hasAudio !== false);
  if (audio) {
    if (!AUDIO_BASES.includes(consentBasis)) {
      throw new RuleError(
        'Recordings with sound are accepted only if they were made openly in a public place, ' +
        'or if everyone recorded knew. Otherwise, upload a photo or silent video, or describe what you heard.',
        422,
      );
    }
  }

  const id = randomId();
  const { ciphertext, wrappedKey } = encryptEvidence(buf);
  store.writeEvidence(id, ciphertext);
  store.data.evidence[id] = {
    id, reportId: report.id, kind, mime, bytes: buf.length, wrappedKey,
    consentBasis: audio ? consentBasis : 'no-audio',
    metadataStripped: !!metadataStripped,
    createdAt: storedAt(),
    role: 'raw',
  };
  report.evidenceIds.push(id);
  store.audit('public', 'evidence.add', id);
  return store.data.evidence[id];
}

function magicMatches(mime, b) {
  const hex = b.subarray(0, 12).toString('hex');
  switch (mime) {
    case 'image/jpeg': return hex.startsWith('ffd8ff');
    case 'image/png': return hex.startsWith('89504e47');
    case 'image/webp': return hex.startsWith('52494646') && b.subarray(8, 12).toString() === 'WEBP';
    case 'video/mp4': case 'video/quicktime': case 'audio/mp4': return b.subarray(4, 8).toString() === 'ftyp';
    case 'video/webm': case 'audio/webm': return hex.startsWith('1a45dfa3');
    case 'audio/ogg': return b.subarray(0, 4).toString() === 'OggS';
    case 'audio/wav': return b.subarray(0, 4).toString() === 'RIFF';
    case 'audio/mpeg': return hex.startsWith('494433') || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0);
    default: return false;
  }
}

export function addCorrection(store, report, text) {
  must(!['withdrawn'].includes(report.status), 'This report was withdrawn');
  const t = scrub(String(text || '').slice(0, 1000));
  must(t.text.length >= 5, 'Write the correction');
  report.corrections.push({ at: storedAt(), text: t.text });
  store.audit('public', 'report.correction', report.id);
  return t;
}

/** Withdrawal deletes immediately, including evidence. Published summaries are re-reviewed. */
export function withdrawReport(store, report) {
  for (const eid of report.evidenceIds) store.destroyEvidence(eid);
  if (report.summaryId && store.data.summaries[report.summaryId]) {
    const s = store.data.summaries[report.summaryId];
    s.reportIds = s.reportIds.filter((x) => x !== report.id);
    s.sourceWithdrawn = (s.sourceWithdrawn || 0) + 1;
    if (s.reportIds.length === 0 && s.status !== 'withdrawn') {
      s.status = 'withdrawn';
      s.corrections.push({ at: storedAt(), text: 'Withdrawn: the source report was withdrawn by its reporter.' });
    } else {
      s.needsRereview = true;
    }
  }
  delete store.data.reports[report.id];
  store.bump('reports.withdrawn');
  store.audit('public', 'report.withdraw', report.id);
}

// =====================================================================================
// Review
// =====================================================================================

export const CLAIM_STALE_HOURS = 24;
/** A claim nobody has acted on for a day can be taken over by any reviewer. */
export const canTakeOver = (report) => !report.review.claimedAt || Date.now() - Date.parse(report.review.claimedAt) > CLAIM_STALE_HOURS * HOUR;

export function claimReport(store, reviewer, report, { conflictDeclaration }) {
  must(conflictDeclaration === true, 'Confirm you have no personal connection to the people, place, or groups involved');
  must(['submitted', 'in_review'].includes(report.status), 'Report is not open');
  const prev = report.review.claimedBy;
  if (prev && prev !== reviewer.username) {
    // Taking over someone else's claim: admins any time; anyone once the claim is stale.
    must(reviewer.role === 'admin' || canTakeOver(report), `Claimed by ${prev}. Anyone can take it over ${CLAIM_STALE_HOURS} hours after the claim; an admin can sooner.`, 403);
  }
  report.status = 'in_review';
  report.review.claimedBy = reviewer.username;
  report.review.claimedAt = new Date().toISOString();
  store.audit(reviewer.username, prev && prev !== reviewer.username ? 'report.takeover' : 'report.claim', prev && prev !== reviewer.username ? `${report.id} from ${prev}` : report.id);
}

/** Other firsthand reports nearby in space and time — candidate corroboration. */
export function candidateCorroboration(store, report) {
  const near = new Set(gh.neighbourhood(report.cell));
  const t = Date.parse(report.occurredAt);
  const w = config.CORROBORATION_WINDOW_HOURS * HOUR;
  return Object.values(store.data.reports)
    .filter((r) => r.id !== report.id && near.has(r.cell) && Math.abs(Date.parse(r.occurredAt) - t) <= w)
    .map((r) => ({
      id: r.id, status: r.status, occurredAt: r.occurredAt, cell: r.cell,
      category: r.salute.activity.category, unit: r.salute.unit, size: r.salute.size,
      direction: r.salute.direction, hasEvidence: r.evidenceIds.length > 0,
    }));
}

/**
 * decision: 'verify' | 'not_verified' | 'reject'
 * fieldVerification: which SALUTE fields the reviewer could confirm from evidence or
 * independent firsthand reports. Only those get the verified icon.
 */
export function decide(store, reviewer, report, { decision, fieldVerification = {}, basis, note, reason }) {
  must(report.review.claimedBy === reviewer.username, 'Claim the report first');
  must(['verify', 'not_verified', 'reject'].includes(decision), 'Unknown decision');
  if (note) report.review.notes.push({ by: reviewer.username, at: iso(now()), text: scrub(String(note).slice(0, 2000)).text });

  if (decision === 'verify') {
    const fv = {};
    for (const f of SALUTE_FIELDS) fv[f] = fieldVerification[f] === true;
    must(Object.values(fv).some(Boolean), 'Mark at least one field as verified');
    must(['evidence', 'independent-reports', 'both', 'public-record'].includes(basis), 'State the basis for verification');
    if (basis === 'independent-reports' || basis === 'both') {
      const others = candidateCorroboration(store, report).filter((c) => c.status !== 'rejected');
      must(others.length >= 1, 'No independent firsthand reports nearby to corroborate with');
    }
    if (basis === 'evidence' || basis === 'both') must(report.evidenceIds.length > 0, 'This report has no evidence');
    report.status = 'verified';
    report.review.fieldVerification = fv;
    report.review.basis = basis;
    report.review.verifiedBy = reviewer.username;
    report.review.verifiedAt = iso(now());
    store.bump('reports.verified');
  } else {
    must(typeof reason === 'string' && reason.length >= 3, 'Give a reason; the reporter can see it and appeal');
    report.status = decision === 'reject' ? 'rejected' : 'not_verified';
    report.review.reason = scrub(reason.slice(0, 500)).text;
    report.closedAt = iso(now());
    store.bump(decision === 'reject' ? 'reports.rejected' : 'reports.not_verified');
  }
  store.audit(reviewer.username, `report.${decision}`, report.id);
}

const PARTS_OF_DAY = [[5, 'early morning'], [9, 'morning'], [12, 'afternoon'], [17, 'evening'], [21, 'night']];
export function partOfDay(isoTime, tz = 'UTC') {
  const h = Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: tz }).format(new Date(isoTime)));
  let label = 'night';
  for (const [start, l] of PARTS_OF_DAY) if (h >= start) label = l;
  return label;
}

/**
 * Draft a public summary from one or more verified reports. The text is written
 * by a reviewer, not copied from the reporter, and must pass the identifier check.
 */
export function draftSummary(store, reviewer, { reportIds, areaLabel, summaryText, timeZone = 'UTC' }) {
  must(Array.isArray(reportIds) && reportIds.length >= 1, 'Choose the verified reports this summary covers');
  const reports = reportIds.map((id) => store.data.reports[id]);
  must(reports.every((r) => r && r.status === 'verified' && !r.summaryId), 'All reports must be verified and not already summarised');

  const text = String(summaryText || '').trim();
  must(text.length >= 40 && text.length <= 1500, 'Summary must be 40–1500 characters');
  must(!hasIdentifiers(text), 'The summary still contains identifying details (names, numbers, plates, addresses, handles). Remove them.');
  const label = String(areaLabel || '').trim();
  must(label.length >= 3 && label.length <= 60 && !hasIdentifiers(label), 'Give a general area name (neighbourhood or town), not an address');

  const primary = reports[0];
  // A field is verified on the summary only if it was verified on at least one report.
  const verifiedFields = {};
  for (const f of SALUTE_FIELDS) verifiedFields[f] = reports.some((r) => r.review.fieldVerification[f]);
  const earliest = Math.min(...reports.map((r) => Date.parse(r.occurredAt)));

  const subj = subjects(store);
  const u = primary.salute.unit;
  const subjectLabel = u.kind === 'agency' ? subj.agencies.find((a) => a.id === u.subjectId)?.label
    : u.kind === 'group' ? (subj.groups.find((g) => g.id === u.subjectId)?.label || 'Unlisted organized group')
    : 'Unidentified';

  const s = {
    id: randomId(),
    status: 'pending_approval',
    reportIds: reports.map((r) => r.id),
    cell: gh.coarsen(primary.cell, config.PUBLIC_GEOHASH_PRECISION),
    areaLabel: label,
    jurisdiction: primary.jurisdiction,
    date: iso(earliest).slice(0, 10),
    partOfDay: partOfDay(iso(earliest), timeZone),
    subject: { kind: u.kind, id: u.subjectId, label: subjectLabel },
    category: primary.salute.activity.category,
    size: primary.salute.size,
    equipment: [...new Set(reports.flatMap((r) => r.salute.equipment))],
    direction: primary.salute.direction,
    summaryText: text,
    verifiedFields,
    corroboration: {
      firsthandReports: reports.length,
      evidenceReviewed: reports.some((r) => r.evidenceIds.length > 0),
      basis: [...new Set(reports.map((r) => r.review.basis))],
    },
    images: [],
    draftedBy: reviewer.username,
    approvedBy: null,
    verifiers: [...new Set(reports.map((r) => r.review.verifiedBy))],
    occurredAt: iso(earliest),
    publishAfter: null,
    publishedAt: null,
    corrections: [],
    disputed: false,
    aiFlagOpen: true, // may the public flag this summary as possible AI? reviewers can revoke after a decision.
    createdAt: iso(now()),
  };
  store.data.summaries[s.id] = s;
  for (const r of reports) r.summaryId = s.id;
  store.audit(reviewer.username, 'summary.draft', s.id);
  return s;
}

/** Attach a reviewer-redacted still image (produced in the review console). */
export function addRedactedImage(store, reviewer, summary, buf, mime, sourceEvidenceId) {
  must(config.PUBLISH_IMAGES, 'Publishing photos is turned off on this deployment (PUBLISH_IMAGES). Describe what the evidence shows in the summary text instead.', 403);
  must(summary.status === 'pending_approval', 'Images can only be added before approval');
  must(['image/png', 'image/jpeg'].includes(mime) && magicMatches(mime, buf), 'Redacted images must be PNG or JPEG');
  must(buf.length <= 5 * 1024 * 1024, 'Image too large');
  must(summary.images.length < 2, 'At most two images per summary');
  const id = randomId();
  const { ciphertext, wrappedKey } = encryptEvidence(buf);
  store.writeEvidence(id, ciphertext);
  store.data.evidence[id] = {
    id, summaryId: summary.id, kind: 'image', mime, bytes: buf.length, wrappedKey,
    role: 'redacted', redactedBy: reviewer.username, sourceEvidenceId: sourceEvidenceId || null, createdAt: iso(now()),
  };
  summary.images.push(id);
  store.audit(reviewer.username, 'summary.image', summary.id);
}

/** Two-person rule: the approver must not have drafted the summary or verified its reports. */
export function approveSummary(store, reviewer, summary) {
  must(summary.status === 'pending_approval', 'Summary is not awaiting approval');
  must(reviewer.username !== summary.draftedBy, 'A different reviewer must approve (two-person rule)');
  must(!summary.verifiers.includes(reviewer.username), 'The approver cannot be a reviewer who verified the source reports');
  must(!hasIdentifiers(summary.summaryText), 'Summary contains identifying details');
  summary.status = 'published';
  summary.approvedBy = reviewer.username;
  summary.publishAfter = iso(Math.max(now(), Date.parse(summary.occurredAt) + config.PUBLISH_DELAY_HOURS * HOUR));
  summary.publishedAt = iso(now());
  for (const id of summary.reportIds) {
    const r = store.data.reports[id];
    if (r) { r.status = 'published'; r.closedAt = iso(now()); }
  }
  store.bump('summaries.published');
  store.audit(reviewer.username, 'summary.approve', summary.id);
  recordAppend(store, 'published', summary);
}

export function withdrawSummary(store, reviewer, summary, reason) {
  must(typeof reason === 'string' && reason.length >= 5, 'A public reason is required');
  recordAppend(store, 'retracted', summary);   // hash the last public form, before withdrawal mutates it
  summary.status = 'withdrawn';
  summary.corrections.push({ at: iso(now()), text: `Withdrawn: ${scrub(reason).text}` });
  for (const id of summary.images) store.destroyEvidence(id);
  summary.images = [];
  store.bump('summaries.withdrawn');
  store.audit(reviewer.username, 'summary.withdraw', summary.id);
}

// =====================================================================================
// Disputes, corrections and appeals
// =====================================================================================

/** kind: 'dispute' (anyone, on a published summary) | 'appeal' (reporter, on a decision) */
const DISPUTE_REASONS = ['ai', 'inaccurate', 'identifies', 'other'];
export function openAppeal(store, { kind, summaryId, reportId, text, contact, reason }) {
  must(['dispute', 'appeal'].includes(kind), 'Unknown request');
  const t = scrub(String(text || '').slice(0, 2000));
  must(t.text.length >= 20, 'Explain what is wrong in at least a sentence');
  // Disputes carry a private reason code, seen only by reviewers — never a public badge or count.
  const why = kind === 'dispute' ? (DISPUTE_REASONS.includes(reason) ? reason : 'other') : null;
  if (kind === 'dispute') {
    const s = store.data.summaries[summaryId];
    must(s && s.status === 'published', 'Summary not found', 404);
    // Once reviewers close AI flagging on a summary, the public can no longer flag it as AI.
    must(why !== 'ai' || s.aiFlagOpen !== false, 'AI flagging is closed for this summary', 409);
    s.disputed = true;
  } else {
    const r = store.data.reports[reportId];
    must(r && ['rejected', 'not_verified'].includes(r.status), 'Only rejected or unverified reports can be appealed');
    r.status = 'under_appeal';
    r.closedAt = null;
  }
  const a = {
    id: randomId(), kind, summaryId: summaryId || null, reportId: reportId || null,
    text: t.text, reason: why, contact: contact ? encryptSmall(String(contact).slice(0, 200)) : null,
    status: 'open', createdAt: storedAt(), resolvedAt: null, resolvedBy: null, resolution: null,
  };
  store.data.appeals[a.id] = a;
  store.bump(`appeals.${kind}`);
  store.audit('public', `appeal.open.${kind}`, a.id);
  return a;
}

/**
 * Independent resolution: the resolver must not have drafted, approved, or verified
 * anything they are judging.
 */
export function resolveAppeal(store, reviewer, appeal, { outcome, resolution, correctionText, closeAiFlag }) {
  must(appeal.status === 'open', 'Already resolved');
  must(['upheld', 'denied'].includes(outcome), 'Unknown outcome');
  must(typeof resolution === 'string' && resolution.length >= 10, 'Explain the outcome');
  const res = scrub(resolution.slice(0, 1000)).text;

  if (appeal.kind === 'dispute') {
    const s = store.data.summaries[appeal.summaryId];
    must(s, 'Summary no longer exists');
    must(![s.draftedBy, s.approvedBy, ...s.verifiers].includes(reviewer.username), 'Disputes must be resolved by a reviewer not involved in the original summary');
    if (outcome === 'upheld') {
      must(correctionText && !hasIdentifiers(correctionText), 'Write a public correction without identifying details');
      s.corrections.push({ at: storedAt(), text: correctionText.trim().slice(0, 600) });
      recordAppend(store, 'corrected', s);
    }
    const others = Object.values(store.data.appeals).some((x) => x.id !== appeal.id && x.summaryId === s.id && x.status === 'open');
    s.disputed = others;
    // A reviewer who has made a decision can revoke the public's "flag as AI" option for this
    // summary, so it can't be re-flagged to manufacture doubt. Independent of upheld/denied.
    if (closeAiFlag && s.aiFlagOpen !== false) { s.aiFlagOpen = false; store.audit(reviewer.username, 'summary.aiflag.close', s.id); }
  } else {
    const r = store.data.reports[appeal.reportId];
    must(r, 'Report no longer exists');
    must(r.review.claimedBy !== reviewer.username, 'Appeals must be decided by a different reviewer');
    if (outcome === 'upheld') {
      r.status = 'in_review';
      r.review.claimedBy = null;
      r.review.notes.push({ by: reviewer.username, at: iso(now()), text: `Appeal upheld: ${res}` });
    } else {
      r.status = 'not_verified';
      r.closedAt = iso(now());
    }
  }
  appeal.status = outcome;
  appeal.resolution = res;
  appeal.resolvedBy = reviewer.username;
  appeal.resolvedAt = iso(now());
  appeal.contact = null; // no longer needed
  store.audit(reviewer.username, `appeal.${outcome}`, appeal.id);
}

// =====================================================================================
// Legal holds (two admins, time-limited)
// =====================================================================================

export function proposeHold(store, admin, { targetId, reason, days }) {
  must(admin.role === 'admin', 'Admins only', 403);
  must(store.data.reports[targetId] || store.data.summaries[targetId], 'Unknown target');
  const d = Math.min(Number(days) || 0, config.LEGAL_HOLD_MAX_DAYS);
  must(d >= 1, 'Hold length required');
  must(typeof reason === 'string' && reason.length >= 10, 'A documented reason is required (e.g. a preservation request or pending litigation)');
  const h = { id: randomId(), targetId, reason: reason.slice(0, 500), days: d, proposedBy: admin.username, confirmedBy: null, expiresAt: null, createdAt: iso(now()) };
  store.data.holds[h.id] = h;
  store.audit(admin.username, 'hold.propose', h.id);
  return h;
}
export function confirmHold(store, admin, hold) {
  must(admin.role === 'admin', 'Admins only', 403);
  must(!hold.confirmedBy, 'Already confirmed');
  must(admin.username !== hold.proposedBy, 'A second admin must confirm');
  hold.confirmedBy = admin.username;
  hold.expiresAt = iso(now() + hold.days * DAY);
  store.bump('holds.confirmed');
  store.audit(admin.username, 'hold.confirm', hold.id);
}
function onHold(store, at, ...ids) {
  const t = at;
  return Object.values(store.data.holds).some((h) => h.confirmedBy && Date.parse(h.expiresAt) > t && ids.includes(h.targetId));
}

// =====================================================================================
// Retention
// =====================================================================================

export function sweep(store, at = now()) {
  const c = config;
  const out = { evidence: 0, reports: 0, summaries: 0, appeals: 0, audit: 0, sessions: 0, holds: 0 };
  const age = (t) => (t ? at - Date.parse(t) : 0);

  for (const ev of Object.values(store.data.evidence)) {
    if (ev.role !== 'raw') continue; // redacted, published derivatives follow their summary
    const r = store.data.reports[ev.reportId];
    if (r && onHold(store, at, r.id, r.summaryId)) continue;
    const expired = age(ev.createdAt) > c.RETAIN_RAW_EVIDENCE_DAYS * DAY
      || (r?.closedAt && age(r.closedAt) > c.RETAIN_EVIDENCE_AFTER_CLOSE_DAYS * DAY)
      || !r;
    if (expired) {
      store.destroyEvidence(ev.id);
      if (r) r.evidenceIds = r.evidenceIds.filter((x) => x !== ev.id);
      out.evidence++;
    }
  }

  // Abandoned draft summaries (never approved or rejected): release their source reports back to
  // the normal report rules, then drop the draft. Published/withdrawn summaries are the public
  // record and are kept. (audit M4)
  for (const sum of Object.values(store.data.summaries)) {
    if (sum.status === 'pending_approval' && age(sum.createdAt) > c.RETAIN_UNPUBLISHED_REPORT_DAYS * DAY) {
      for (const id of sum.reportIds || []) { const r = store.data.reports[id]; if (r && r.summaryId === sum.id) r.summaryId = null; }
      delete store.data.summaries[sum.id]; out.summaries++;
    }
  }
  // Appeals: resolved ones after RETAIN_APPEALS_DAYS, and an abandoned OPEN appeal after the same
  // window. If an abandoned open report-appeal left a report parked in 'under_appeal', release it to
  // a terminal state (dated from when it entered appeal) so the report rules below delete it. (audit M4)
  for (const a of Object.values(store.data.appeals)) {
    const stale = a.status === 'open'
      ? age(a.createdAt) > c.RETAIN_APPEALS_DAYS * DAY
      : age(a.resolvedAt) > c.RETAIN_APPEALS_DAYS * DAY;
    if (!stale) continue;
    if (a.status === 'open' && a.reportId) {
      const r = store.data.reports[a.reportId];
      if (r && r.status === 'under_appeal') { r.status = 'not_verified'; r.closedAt = a.createdAt; }
    }
    if (a.status === 'open' && a.summaryId) {
      const sm = store.data.summaries[a.summaryId];
      if (sm) sm.disputed = Object.values(store.data.appeals).some((x) => x.id !== a.id && x.summaryId === sm.id && x.status === 'open');
    }
    delete store.data.appeals[a.id]; out.appeals++;
  }
  for (const r of Object.values(store.data.reports)) {
    if (onHold(store, at, r.id, r.summaryId)) continue;
    let del = false;
    if (['rejected', 'not_verified'].includes(r.status) && age(r.closedAt) > c.RETAIN_UNPUBLISHED_REPORT_DAYS * DAY) del = true;
    if (['submitted', 'in_review', 'verified'].includes(r.status) && !r.summaryId && age(r.createdAt) > c.RETAIN_UNPUBLISHED_REPORT_DAYS * DAY) del = true;
    if (r.status === 'published' && age(r.closedAt) > c.RETAIN_SOURCE_TEXT_AFTER_PUBLISH_DAYS * DAY) del = true;
    if (del) {
      for (const eid of r.evidenceIds) store.destroyEvidence(eid);
      const s = r.summaryId && store.data.summaries[r.summaryId];
      if (s) s.reportIds = s.reportIds.filter((x) => x !== r.id); // summary keeps its counts
      delete store.data.reports[r.id];
      out.reports++;
    }
  }

  const before = store.data.audit.length;
  store.data.audit = store.data.audit.filter((e) => age(e.at) <= c.RETAIN_AUDIT_DAYS * DAY);
  out.audit = before - store.data.audit.length;

  for (const [k, s] of Object.entries(store.data.sessions)) if (Date.parse(s.expiresAt) < at) { delete store.data.sessions[k]; out.sessions++; }
  for (const h of Object.values(store.data.holds)) {
    if ((h.expiresAt && Date.parse(h.expiresAt) < at) || (!h.confirmedBy && age(h.createdAt) > 7 * DAY)) { delete store.data.holds[h.id]; out.holds++; }
  }
  store.bump('deleted.evidence', out.evidence);
  store.bump('deleted.reports', out.reports);
  store.bump('deleted.summaries', out.summaries);
  store.audit('system', 'retention.sweep', JSON.stringify(out));
  return out;
}

// =====================================================================================
// Public views — the only shapes that ever leave the server without a reviewer login
// =====================================================================================

export function publicSummary(s) {
  return {
    id: s.id, cell: s.cell, areaLabel: s.areaLabel, jurisdiction: s.jurisdiction,
    date: s.date, partOfDay: s.partOfDay, subject: { kind: s.subject.kind, label: s.subject.label },
    category: s.category, size: s.size, equipment: s.equipment, direction: s.direction,
    summaryText: s.summaryText, verifiedFields: s.verifiedFields, corroboration: s.corroboration,
    images: config.PUBLISH_IMAGES ? s.images.length : 0, status: s.status, corrections: s.corrections, disputed: s.disputed,
    aiFlagOpen: s.aiFlagOpen !== false,
    publishedAt: s.publishAfter,
  };
}

export function visibleSummaries(store, at = now()) {
  return Object.values(store.data.summaries)
    .filter((s) => (s.status === 'published' || s.status === 'withdrawn') && s.publishAfter && Date.parse(s.publishAfter) <= at)
    .sort((a, b) => b.date.localeCompare(a.date))
    .map(publicSummary);
}

/** Aggregate accountability statistics: verified incidents by subject and month. */
export function stats(store) {
  const rows = new Map();
  for (const s of visibleSummaries(store)) {
    if (s.status !== 'published') continue;
    const key = `${s.subject.label}|${s.date.slice(0, 7)}`;
    const r = rows.get(key) || { subject: s.subject.label, kind: s.subject.kind, month: s.date.slice(0, 7), incidents: 0, categories: {} };
    r.incidents++;
    r.categories[s.category] = (r.categories[s.category] || 0) + 1;
    rows.set(key, r);
  }
  return [...rows.values()].sort((a, b) => b.month.localeCompare(a.month) || b.incidents - a.incidents);
}

export function reporterView(r) {
  return {
    status: r.status, createdAt: r.createdAt, occurredAt: r.occurredAt, cell: r.cell, landmark: r.landmark,
    salute: r.salute, redactions: r.redactions, corrections: r.corrections,
    evidenceCount: r.evidenceIds.length,
    fieldVerification: r.review.fieldVerification,
    reason: r.review.reason,
    summaryId: r.status === 'published' ? r.summaryId : null,
  };
}
