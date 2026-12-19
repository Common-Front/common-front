// SPDX-License-Identifier: AGPL-3.0-or-later
// Real-time, area-level alerts.
//
// What an alert contains: subject (agency/group), activity category, size bucket,
// time rounded to 15 min, a ≈5 km cell, a status (unconfirmed / verified / retracted),
// and how many independent firsthand reports back it.
// What it never contains: direction of travel, vehicles, free text, media, or anything
// that would let someone follow a specific person or vehicle.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from './config.js';
import * as gh from '../shared/geohash.js';
import { randomId } from './crypto.js';
import { RuleError, subjects } from './domain.js';

const MIN = 60e3;
const iso = (t) => new Date(t).toISOString();

// reportId -> { source, at }. Memory only, used to tell whether two reports came from
// different connections. Cleared after the alert window; never written to disk.
const reportSources = new Map();
export function noteReportSource(reportId, source) {
  reportSources.set(reportId, { source, at: Date.now() });
  for (const [k, v] of reportSources) if (Date.now() - v.at > 2 * config.ALERT_WINDOW_MINUTES * MIN) reportSources.delete(k);
}

// alertId -> Set(source). Memory only: which connections have already signalled "on the way"
// for a witness call, so one connection counts once. Never written to disk; cleared on sweep.
const witnessSources = new Map();
const WITNESS_ROLES = ['record', 'legal', 'car', 'lang'];
// Urgent incidents where neighbours showing up to witness actually matters are the only ones
// that auto-open a call; everything else waits for a reviewer. Easy to adjust.
const WITNESS_AUTO_CATEGORIES = new Set(['detention-arrest', 'use-of-force', 'search-entry']);

const SIZE_ORDER = ['unknown', '1', '2-5', '6-10', '11-25', '26-50', '51-100', '100+'];
const maxSize = (a, b) => (SIZE_ORDER.indexOf(a) >= SIZE_ORDER.indexOf(b) ? a : b);

function subjectLabel(store, unit) {
  const s = subjects(store);
  if (unit.kind === 'agency') return s.agencies.find((a) => a.id === unit.subjectId)?.label || 'Agency';
  if (unit.kind === 'group') return s.groups.find((g) => g.id === unit.subjectId)?.label || 'Organized group (unlisted)';
  return 'Unidentified';
}
const subjectKey = (u) => `${u.kind}:${u.subjectId || '-'}`;

export function publicAlert(a) {
  return {
    id: a.id, cell: a.cell, status: a.status, subject: a.subject, category: a.category, size: a.size,
    reportCount: a.reportCount, screened: !!a.screenedBy, verified: a.status === 'verified',
    firstReportedAt: a.firstReportedAt, updatedAt: a.updatedAt, expiresAt: a.expiresAt,
    witnessCall: a.witnessCall ? { active: true, count: a.witnessCall.count, roles: a.witnessCall.roles, openedAt: a.witnessCall.openedAt } : null,
    retractionReason: a.retractionReason || null,
  };
}

export function activeAlerts(store, at = Date.now()) {
  return Object.values(store.data.alerts)
    .filter((a) => Date.parse(a.expiresAt) > at)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map(publicAlert);
}

/** Find the live alert this report belongs to (same cell, subject, category, window). */
function matchingAlert(store, report, cell) {
  const t = Date.parse(report.occurredAt);
  return Object.values(store.data.alerts).find((a) => a.status !== 'retracted'
    && a.cell === cell && a.subjectKey === subjectKey(report.salute.unit)
    && a.category === report.salute.activity.category
    && Date.parse(a.expiresAt) > Date.now()
    && Math.abs(Date.parse(a.firstReportedAt) - t) <= config.ALERT_WINDOW_MINUTES * MIN * 2);
}

/** An organized group the reporter could not tie to a known entry (subjectId 'unlisted').
 *  Anyone can invent a group name, and every unlisted report collapses to the same
 *  subject key, so these never auto-alert: a reviewer must screen one first via
 *  screenForAlert. Listed groups and agencies are unaffected. (Audit M8a.) */
function isUnlistedGroup(unit) {
  return unit?.kind === 'group' && (!unit.subjectId || unit.subjectId === 'unlisted');
}

/**
 * Called after every new report. Creates or strengthens an alert when enough
 * independent firsthand reports agree. Returns the alert if one changed.
 */
export function evaluateReport(store, report, now = Date.now()) {
  if (isUnlistedGroup(report.salute.unit)) return null; // M8a: unlisted groups wait for reviewer promotion
  if (now - Date.parse(report.occurredAt) > config.ALERT_MAX_REPORT_AGE_MINUTES * MIN) return null;
  const cell = gh.coarsen(report.cell, config.ALERT_CELL_PRECISION);

  const existing = matchingAlert(store, report, cell);
  if (existing) {
    if (!existing.reportIds.includes(report.id) && isIndependent(report.id, existing.reportIds)) {
      existing.reportIds.push(report.id);
      existing.reportCount = existing.reportIds.length;
      existing.size = maxSize(existing.size, report.salute.size);
      touch(existing, now);
      store.audit('system', 'alert.strengthen', existing.id);
      return existing;
    }
    return null;
  }

  const t = Date.parse(report.occurredAt);
  const peers = Object.values(store.data.reports).filter((r) => r.id !== report.id
    && gh.coarsen(r.cell, config.ALERT_CELL_PRECISION) === cell
    && subjectKey(r.salute.unit) === subjectKey(report.salute.unit)
    && r.salute.activity.category === report.salute.activity.category
    && Math.abs(Date.parse(r.occurredAt) - t) <= config.ALERT_WINDOW_MINUTES * MIN
    && !['rejected', 'withdrawn'].includes(r.status));
  const independent = [report.id];
  for (const p of peers) if (isIndependent(p.id, independent)) independent.push(p.id);
  if (independent.length < config.ALERT_MIN_REPORTS) return null;
  const a = createAlert(store, report, cell, independent, null, now);
  // Two independent phones on an urgent incident auto-open an UNCONFIRMED witness call; a reviewer
  // then verifies (confirms) or retracts (kills) it. Non-urgent incidents wait for a reviewer.
  if (WITNESS_AUTO_CATEGORIES.has(a.category)) openWitnessCall(store, null, a, now);
  return a;
}

function isIndependent(id, ids) {
  if (ids.length === 0) return true;
  const s = reportSources.get(id)?.source;
  // Unknown source (e.g. the report arrived before a restart): we can't show it came from a
  // different connection, so it does NOT count toward an automatic alert. A reviewer can still
  // release it by screening.
  if (!s) return false;
  return !ids.some((o) => reportSources.get(o)?.source === s);
}

function createAlert(store, report, cell, reportIds, screenedBy, now) {
  const a = {
    id: randomId(),
    cell,
    status: 'unconfirmed',
    subjectKey: subjectKey(report.salute.unit),
    subject: { kind: report.salute.unit.kind, label: subjectLabel(store, report.salute.unit) },
    category: report.salute.activity.category,
    size: report.salute.size,
    reportIds: [...reportIds],
    reportCount: reportIds.length,
    screenedBy,
    verifiedBy: null,
    firstReportedAt: report.occurredAt,
    updatedAt: iso(now),
    expiresAt: iso(now + config.ALERT_TTL_MINUTES * MIN),
  };
  store.data.alerts[a.id] = a;
  store.bump('alerts.created');
  store.audit(screenedBy || 'system', 'alert.create', a.id);
  return a;
}
function touch(a, now) {
  a.updatedAt = iso(now);
  a.expiresAt = iso(Math.max(Date.parse(a.expiresAt), now + config.ALERT_TTL_MINUTES * MIN));
}

/** A reviewer on duty may release a single report as an unconfirmed alert after a quick check. */
export function screenForAlert(store, reviewer, report, now = Date.now()) {
  if (!['submitted', 'in_review'].includes(report.status)) throw new RuleError('Report is not open');
  if (now - Date.parse(report.occurredAt) > config.ALERT_MAX_REPORT_AGE_MINUTES * MIN) throw new RuleError('Too old to alert on; it will go through normal review');
  const cell = gh.coarsen(report.cell, config.ALERT_CELL_PRECISION);
  const existing = matchingAlert(store, report, cell);
  if (existing) {
    if (!existing.reportIds.includes(report.id)) { existing.reportIds.push(report.id); existing.reportCount++; }
    existing.screenedBy = existing.screenedBy || reviewer.username;
    touch(existing, now);
    return existing;
  }
  return createAlert(store, report, cell, [report.id], reviewer.username, now);
}

export function verifyAlert(store, reviewer, alert, now = Date.now()) {
  if (alert.status === 'retracted') throw new RuleError('Alert was retracted');
  alert.status = 'verified';
  alert.verifiedBy = reviewer.username;
  touch(alert, now);
  store.audit(reviewer.username, 'alert.verify', alert.id);
}

// --- Witness call (F3 Phase 1). Reactive and reviewer-gated: a reviewer opens a call for
// witnesses on an ALREADY-VERIFIED incident, flipping it from "stay clear" to "come witness."
// Nearby watchers get a push; people anonymously signal they're on the way. Everything is
// ephemeral — it lives on the alert, which expires on its own. See docs/RAPID_RESPONSE_DESIGN.md.
export function openWitnessCall(store, opener, alert, now = Date.now()) {
  if (alert.status === 'retracted') throw new RuleError('Alert was retracted');
  const by = opener?.username || 'system';
  if (!alert.witnessCall) {
    alert.witnessCall = { openedBy: by, auto: !opener, openedAt: iso(now), count: 0, roles: Object.fromEntries(WITNESS_ROLES.map((r) => [r, 0])) };
    store.audit(by, opener ? 'alert.witness.open' : 'alert.witness.auto', alert.id);
  }
  touch(alert, now);
  return alert;
}

// One anonymous "I'm on the way" per connection, optionally with a role chip. No identity, ever;
// the per-connection dedup is memory-only (like report independence). Does NOT extend the alert's
// expiry — the call ends with the incident, it is not kept alive by responders.
export function recordWitnessSignal(store, alertId, source, role, now = Date.now()) {
  const a = store.data.alerts[alertId];
  if (!a || !a.witnessCall || a.status === 'retracted') throw new RuleError('No open witness call', 404);
  if (Date.parse(a.expiresAt) <= now) throw new RuleError('This call has ended', 410);
  let seen = witnessSources.get(alertId);
  if (!seen) { seen = new Set(); witnessSources.set(alertId, seen); }
  if (source && seen.has(source)) return a; // this connection already counted
  if (source) seen.add(source);
  a.witnessCall.count += 1;
  if (WITNESS_ROLES.includes(role)) a.witnessCall.roles[role] += 1;
  a.updatedAt = iso(now); // live ordering only; expiry is left untouched on purpose
  return a;
}

export function retractAlert(store, reviewer, alert, reason, now = Date.now()) {
  if (typeof reason !== 'string' || reason.trim().length < 5) throw new RuleError('Give a short public reason');
  alert.status = 'retracted';
  alert.retractionReason = reason.trim().slice(0, 200);
  touch(alert, now); // keep it visible for one TTL so devices see the retraction
  store.bump('alerts.retracted');
  store.audit(reviewer.username, 'alert.retract', alert.id);
}

export function sweepAlerts(store, now = Date.now()) {
  let n = 0;
  for (const a of Object.values(store.data.alerts)) {
    if (now - Date.parse(a.expiresAt) > 24 * 60 * MIN) { delete store.data.alerts[a.id]; witnessSources.delete(a.id); n++; }
  }
  for (const s of Object.values(store.data.pushSubs)) {
    if (now - Date.parse(s.renewedAt) > config.PUSH_SUBSCRIPTION_DAYS * 24 * 60 * MIN) delete store.data.pushSubs[s.id];
  }
  return n;
}

// =====================================================================================
// Live delivery: Server-Sent Events for open apps
// =====================================================================================

const streams = new Set();
const streamsPerSource = new Map(); // sourceKey -> open count (audit M6)
export const streamCount = () => streams.size;

// Everyone who connects in the same moment gets the same opening snapshot, so we serialize
// it at most ~once a second and hand the same string to every new connection. Under a
// reconnect storm that turns N JSON serializations into one.
let snapCache = { str: '', at: 0 };
function snapshotStr(store) {
  const now = Date.now();
  if (now - snapCache.at > 1000) snapCache = { str: JSON.stringify(activeAlerts(store)), at: now };
  return snapCache.str;
}

const jitterMs = () => Math.round(config.SSE_RETRY_MIN_MS + Math.random() * (config.SSE_RETRY_MAX_MS - config.SSE_RETRY_MIN_MS));

export function openStream(req, res, store, headers, src = '') {
  // Shed load before the process reaches its systemd memory ceiling and is OOM-killed
  // (which would drop every open stream at once). A rejected client backs off and retries.
  if (streams.size >= config.MAX_STREAMS) {
    res.writeHead(503, { ...headers, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Retry-After': String(Math.round(jitterMs() / 1000)) });
    res.end('Busy — retry shortly');
    return;
  }
  // Per-source cap so one connection can't hold every slot and starve everyone else (audit M6).
  const perSrc = streamsPerSource.get(src) || 0;
  if (src && perSrc >= config.MAX_STREAMS_PER_SOURCE) {
    res.writeHead(429, { ...headers, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Retry-After': String(Math.round(jitterMs() / 1000)) });
    res.end('Too many streams from this connection — retry shortly');
    return;
  }
  res.writeHead(200, { ...headers, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
  // Jittered retry hint so a restart doesn't bring every client back in the same instant.
  res.write(`retry: ${jitterMs()}\nevent: snapshot\ndata: ${snapshotStr(store)}\n\n`);
  streams.add(res);
  if (src) streamsPerSource.set(src, perSrc + 1);
  let ping;
  let closed = false;
  const cleanup = () => {
    if (closed) return;
    closed = true;
    clearInterval(ping);
    streams.delete(res);
    if (src) { const n = (streamsPerSource.get(src) || 1) - 1; if (n <= 0) streamsPerSource.delete(src); else streamsPerSource.set(src, n); }
  };
  ping = setInterval(() => { try { res.write(': ping\n\n'); } catch { cleanup(); } }, 25e3);
  req.on('close', cleanup);
}
export function broadcast(alert) {
  const msg = `event: alert\ndata: ${JSON.stringify(publicAlert(alert))}\n\n`;
  // One dead socket must not stop delivery to the rest.
  for (const res of streams) { try { res.write(msg); } catch { streams.delete(res); } }
}

// =====================================================================================
// Commit-to-assemble (F3 Phase 2): proactive lawful-assembly formation.
//
// A person taps "I'll show up" for a coarse area + a time window. When enough INDEPENDENT
// commits converge, an UNCONFIRMED "forming" signal surfaces to people watching that area; a
// reviewer confirms authenticity (verify) or kills it (retract) — a higher bar than a report
// alert, because a fake "forming" signal is the honeypot risk in docs/RAPID_RESPONSE_DESIGN.md.
//
// Legal/privacy posture, by construction: First-Amendment-protected activity only (assemble,
// witness, record, support); no obstruction, ever; the app surfaces a COARSE area + window and a
// converging count, never a precise muster point and never a person. Individual commits live in
// memory only, keyed by a connection hash for independence, and are never written to disk — there
// is no record tying anyone to "planned to attend."
export const ASSEMBLY_WINDOWS = {
  now: config.ASSEMBLY_WINDOW_NOW_MIN,
  hours: config.ASSEMBLY_WINDOW_HOURS_MIN,
  evening: config.ASSEMBLY_WINDOW_EVENING_MIN,
};

// store -> Map(`${cell}|${kind}` -> Map(source -> expiresAt)). Memory only; never persisted, and
// per-store so nodes never share. One commit per connection per bucket (a repeat just refreshes its
// window). Cleared as commits expire.
const assemblyCommits = new WeakMap();
function bucketsFor(store) { let m = assemblyCommits.get(store); if (!m) { m = new Map(); assemblyCommits.set(store, m); } return m; }
function pruneBucket(b, now) { for (const [src, exp] of b) if (exp <= now) b.delete(src); }

export function publicAssembly(a) {
  return {
    id: a.id, cell: a.cell, kind: a.kind, status: a.status, count: a.count,
    verified: a.status === 'verified', startsAt: a.startsAt, endsAt: a.endsAt,
    updatedAt: a.updatedAt, expiresAt: a.expiresAt, retractionReason: a.retractionReason || null,
  };
}

export function activeAssemblies(store, at = Date.now()) {
  return Object.values(store.data.assemblies)
    .filter((a) => a.status !== 'retracted' && Date.parse(a.expiresAt) > at)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map(publicAssembly);
}

/** Record one anonymous "I'll show up" for a coarse cell + window. Returns the live bucket count
 *  and, once the threshold is crossed, the forming assembly. Below threshold nothing surfaces —
 *  the count is private momentum for the committer only. `justFormed` is true only on the commit
 *  that first crosses the threshold (so the caller pushes once, not on every later commit). */
export function commitToAssemble(store, cellRaw, kind, source, now = Date.now()) {
  if (!ASSEMBLY_WINDOWS[kind]) throw new RuleError('Pick a window');
  if (!cellRaw || !gh.isValid(cellRaw)) throw new RuleError('Pick an area first');
  const cell = gh.coarsen(cellRaw, config.ALERT_CELL_PRECISION);
  const dur = ASSEMBLY_WINDOWS[kind] * MIN;
  const key = `${cell}|${kind}`;
  const buckets = bucketsFor(store);
  let b = buckets.get(key);
  if (!b) { b = new Map(); buckets.set(key, b); }
  pruneBucket(b, now);
  if (source) b.set(source, now + dur); // dedup + refresh this connection's window
  const count = b.size;
  const threshold = config.ASSEMBLY_MIN_COMMITS;

  let a = Object.values(store.data.assemblies).find((x) => x.cell === cell && x.kind === kind
    && x.status !== 'retracted' && Date.parse(x.expiresAt) > now);
  let justFormed = false;
  if (count >= threshold && !a) {
    const endsAt = iso(now + dur);
    a = { id: randomId(), cell, kind, status: 'forming', count, startsAt: iso(now), endsAt,
      verifiedBy: null, retractionReason: null, createdAt: iso(now), updatedAt: iso(now), expiresAt: endsAt };
    store.data.assemblies[a.id] = a;
    store.bump('assemblies.formed');
    store.audit('system', 'assembly.form', a.id);
    justFormed = true;
  } else if (a) {
    a.count = count;
    a.updatedAt = iso(now);
    a.expiresAt = iso(Math.max(Date.parse(a.expiresAt), now + dur));
  }
  return { count, threshold, assembly: a || null, surfaced: !!a, justFormed };
}

export function verifyAssembly(store, reviewer, a, now = Date.now()) {
  if (a.status === 'retracted') throw new RuleError('This assembly was retracted');
  a.status = 'verified';
  a.verifiedBy = reviewer.username;
  a.updatedAt = iso(now);
  store.audit(reviewer.username, 'assembly.verify', a.id);
}

export function retractAssembly(store, reviewer, a, reason, now = Date.now()) {
  if (typeof reason !== 'string' || reason.trim().length < 5) throw new RuleError('Give a short public reason');
  a.status = 'retracted';
  a.retractionReason = reason.trim();
  a.updatedAt = iso(now);
  store.audit(reviewer.username, 'assembly.retract', a.id);
}

export function sweepAssemblies(store, now = Date.now()) {
  let n = 0;
  const buckets = bucketsFor(store);
  for (const a of Object.values(store.data.assemblies)) {
    const b = buckets.get(`${a.cell}|${a.kind}`);
    if (b) { pruneBucket(b, now); if (a.status !== 'retracted') a.count = b.size; }
    if (now - Date.parse(a.expiresAt) > 24 * 60 * MIN) { delete store.data.assemblies[a.id]; n++; }
  }
  for (const [k, b] of buckets) { pruneBucket(b, now); if (!b.size) buckets.delete(k); }
  return n;
}

export function broadcastAssembly(a) {
  const msg = `event: assembly\ndata: ${JSON.stringify(publicAssembly(a))}\n\n`;
  for (const res of streams) { try { res.write(msg); } catch { streams.delete(res); } }
}

// =====================================================================================
// Background delivery: Web Push with NO payload.
// The push service (Google, Apple, Mozilla) learns only that "something happened".
// The device's service worker then fetches active alerts and decides locally whether
// any fall inside the areas the user watches. The server never learns those areas.
// =====================================================================================

const PUSH_HOSTS = [/\.googleapis\.com$/, /\.push\.services\.mozilla\.com$/, /\.push\.apple\.com$/, /\.notify\.windows\.com$/];

let vapid;
export function vapidKeys() {
  if (vapid) return vapid;
  const file = path.join(config.DATA_DIR, 'vapid.json');
  let jwk;
  if (fs.existsSync(file)) jwk = JSON.parse(fs.readFileSync(file, 'utf8'));
  else {
    const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    jwk = privateKey.export({ format: 'jwk' });
    fs.mkdirSync(config.DATA_DIR, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(jwk), { mode: 0o600 });
  }
  const priv = crypto.createPrivateKey({ key: jwk, format: 'jwk' });
  const pub = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]).toString('base64url');
  vapid = { priv, pub };
  return vapid;
}

function vapidAuth(endpoint) {
  const { priv, pub } = vapidKeys();
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${b64({ typ: 'JWT', alg: 'ES256' })}.${b64({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: config.VAPID_SUBJECT })}`;
  const sig = crypto.sign('sha256', Buffer.from(unsigned), { key: priv, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  return `vapid t=${unsigned}.${sig}, k=${pub}`;
}

export function subscribe(store, { endpoint, regions }) {
  let u;
  try { u = new URL(endpoint); } catch { throw new RuleError('Invalid subscription'); }
  if (u.protocol !== 'https:' || !PUSH_HOSTS.some((re) => re.test(u.hostname))) throw new RuleError('Unsupported push service');
  const regs = [...new Set((Array.isArray(regions) ? regions : []).map(String)
    .filter((r) => gh.isValid(r) && r.length >= config.PUSH_REGION_PRECISION)
    .map((r) => gh.coarsen(r, config.PUSH_REGION_PRECISION)))].slice(0, 10);
  if (!regs.length) throw new RuleError('Watch at least one area first');
  const existing = Object.values(store.data.pushSubs).find((s) => s.endpoint === endpoint);
  const now = iso(Date.now());
  if (existing) { existing.regions = regs; existing.renewedAt = now; return existing; }
  const s = { id: randomId(), endpoint, regions: regs, createdAt: now, renewedAt: now };
  store.data.pushSubs[s.id] = s;
  return s;
}
export function unsubscribe(store, endpoint) {
  for (const s of Object.values(store.data.pushSubs)) if (s.endpoint === endpoint) delete store.data.pushSubs[s.id];
}

export async function pushAlert(store, alert, fetchImpl = globalThis.fetch) {
  const region = gh.coarsen(alert.cell, config.PUSH_REGION_PRECISION);
  const targets = Object.values(store.data.pushSubs).filter((s) => s.regions.includes(region));
  const sendOne = async (s) => {
    try {
      const res = await fetchImpl(s.endpoint, {
        method: 'POST',
        headers: { Authorization: vapidAuth(s.endpoint), TTL: String(config.ALERT_TTL_MINUTES * 60), Urgency: 'high', 'Content-Length': '0' },
      });
      if (res.status === 404 || res.status === 410) { delete store.data.pushSubs[s.id]; return 0; }
      return res.ok ? 1 : 0;
    } catch { return 0; } // network errors are retried on the next alert
  };
  // Fan out in bounded batches so one alert to a large area doesn't open thousands of
  // outbound connections at once.
  let sent = 0;
  const n = Math.max(1, config.PUSH_FANOUT_CONCURRENCY);
  for (let i = 0; i < targets.length; i += n) {
    const results = await Promise.all(targets.slice(i, i + n).map(sendOne));
    sent += results.reduce((a, b) => a + b, 0);
  }
  return sent;
}

// ---- Reviewer device push: a content-free "come look" buzz to on-duty reviewers (console SW) ----
export function reviewerSubscribe(store, username, { endpoint, keys } = {}) {
  let u;
  try { u = new URL(endpoint); } catch { throw new RuleError('Invalid subscription'); }
  if (u.protocol !== 'https:' || !PUSH_HOSTS.some((re) => re.test(u.hostname))) throw new RuleError('Unsupported push service');
  const existing = Object.values(store.data.reviewerPushSubs).find((s) => s.endpoint === endpoint);
  const now = iso(Date.now());
  if (existing) { existing.username = username; existing.keys = keys || existing.keys || null; existing.renewedAt = now; return existing; }
  const s = { id: randomId(), endpoint, keys: keys || null, username, createdAt: now, renewedAt: now };
  store.data.reviewerPushSubs[s.id] = s;
  return s;
}
export function reviewerUnsubscribe(store, endpoint) {
  for (const s of Object.values(store.data.reviewerPushSubs)) if (s.endpoint === endpoint) delete store.data.reviewerPushSubs[s.id];
}
/** Payload-less push to every ON-DUTY reviewer's device. The console SW shows a generic
 *  "review needed" notification with vibrate — no content ever leaves the server in the push. */
export async function pushToReviewers(store, fetchImpl = globalThis.fetch) {
  const subs = Object.values(store.data.reviewerPushSubs || {}).filter((s) => store.data.reviewers[s.username]?.onDuty);
  const sendOne = async (s) => {
    try {
      const res = await fetchImpl(s.endpoint, {
        method: 'POST',
        headers: { Authorization: vapidAuth(s.endpoint), TTL: String(config.REVIEWER_PUSH_TTL_MINUTES * 60), Urgency: 'high', 'Content-Length': '0' },
      });
      if (res.status === 404 || res.status === 410) { delete store.data.reviewerPushSubs[s.id]; return 0; }
      return res.ok ? 1 : 0;
    } catch { return 0; }
  };
  let sent = 0;
  const n = Math.max(1, config.PUSH_FANOUT_CONCURRENCY);
  for (let i = 0; i < subs.length; i += n) {
    const results = await Promise.all(subs.slice(i, i + n).map(sendOne));
    sent += results.reduce((a, b) => a + b, 0);
  }
  return sent;
}
