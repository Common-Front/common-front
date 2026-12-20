// SPDX-License-Identifier: AGPL-3.0-or-later
// HTTP server. Node built-ins only, so every line that touches user data is in this repo.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config, CATEGORIES, DIRECTIONS, SIZE_BUCKETS, VEHICLE_BUCKETS, EQUIPMENT } from './config.js';
import { openStore } from './store.js';
import * as D from './domain.js';
import * as R from './record.js';
import * as M from './mirror.js';
import * as A from './alerts.js';
import { stripAV } from './avstrip.js';
import { stripImageMetadata } from './imgstrip.js';
import * as V from './volunteers.js';
import * as RS from './resources.js';
import * as CAM from './cameras.js';
import * as GH from './glasshouse.js';
import * as COV from './coverage.js';
import { issueChallenge, verifyPow, sourceKey, hashToken, verifyPassword, hashPassword, decryptEvidence, decryptSmall, verifyTotp, randomId } from './crypto.js';

const ROOT = new URL('..', import.meta.url).pathname;
const STATIC = { '/shared/': path.join(ROOT, 'shared'), '/': path.join(ROOT, 'public') };
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.md': 'text/plain; charset=utf-8',
};
const TILE_URL = process.env.TILE_URL || ''; // e.g. https://tiles.example.org/{z}/{x}/{y}.png (self-host for privacy)
const SOURCE_URL = process.env.SOURCE_URL || 'https://github.com/Common-Front/common-front';

export function createServer(store = openStore()) {
  const reportsToday = new Map(); // sourceKey -> count (memory only)
  let reportsDay = '';
  // Offline-queue replays carry an X-Idempotency-Key; a repeat within the window returns the same
  // receipt instead of creating a second report (memory only, bounded, swept). See docs/OFFLINE_REPORT_QUEUE.md.
  const idempotency = new Map(); // key -> { response, at }
  const IDEMPOTENCY_WINDOW_MS = 48 * 3600e3;
  const loginFailures = new Map(); // sourceKey -> { n, until }: failed sign-ins throttle the SOURCE,
  // not the account, so an attacker can't lock a reviewer out by spamming their username (audit M2).
  // A throwaway password hash, computed once. Verifying against it on the
  // no-such-user / disabled-user path makes every sign-in attempt take the same
  // time, so response timing can't be used to enumerate valid usernames.
  const DUMMY_PASSWORD_HASH = hashPassword(randomId(18));
  // Generic sliding-window limiter, memory only.
  const hits = new Map();
  function limit(req, name) {
    const [max, win] = config.LIMITS[name];
    const k = `${name}:${sourceKey(clientIp(req))}`;
    const now = Date.now();
    const arr = (hits.get(k) || []).filter((t) => now - t < win);
    if (arr.length >= max) throw new D.RuleError('Too many requests from this connection. Please wait and try again.', 429);
    arr.push(now); hits.set(k, arr);
    if (hits.size > 50000) for (const [kk, v] of hits) if (!v.some((t) => now - t < 86400e3)) hits.delete(kk);
  }
  // Duty is a persistent per-reviewer flag (store.data.reviewers[u].onDuty), set by the reviewer's
  // explicit toggle and cleared only on toggle-off or logout — so a reviewer stays on duty with the
  // phone closed. A reviewer counts toward the PUBLIC "staffed" signal only while REACHABLE: a live
  // reviewer push subscription, or the console active within DUTY_PRESENCE_MINUTES.
  const recentMs = (ts, within, now) => { const t = Date.parse(ts || 0); return !!t && (now - t) <= within; };
  const reachable = (r, now) => recentMs(r.lastSeenAt, config.DUTY_PRESENCE_MINUTES * 60e3, now)
    || Object.values(store.data.reviewerPushSubs || {}).some((s) => s.username === r.username);
  const staffed = () => {
    const now = Date.now();
    const on = Object.values(store.data.reviewers).some((r) => r.onDuty && reachable(r, now));
    if (COV.recordCoverage(store, on, now)) store.save();
    return on;
  };
  // How many reviewers are on duty AND reachable right now. Console-only (an exact live count
  // is never exposed publicly); derived in memory from existing state, never stored.
  const staffedCount = () => {
    const now = Date.now();
    return Object.values(store.data.reviewers).filter((r) => r.onDuty && reachable(r, now)).length;
  };

  const tileOrigin = TILE_URL ? new URL(TILE_URL.replace(/\{[a-z]\}/g, '0')).origin : '';
  // Federation: allow the client to reach peer nodes (reports + live stream) listed in our
  // registry. Computed at startup; adding a node means redeploying/restarting this node.
  const peerConnect = M.peers().map((pr) => pr.url.replace(/\/$/, '')).join(' ');
  const securityHeaders = {
    'Content-Security-Policy': [
      "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
      `img-src 'self' blob: data:${tileOrigin ? ' ' + tileOrigin : ''}`,
      "media-src 'self' blob:", `connect-src 'self'${peerConnect ? ' ' + peerConnect : ''}`, "worker-src 'self'",
      "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
    ].join('; '),
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Permissions-Policy': 'geolocation=(self), camera=(self), microphone=(self), interest-cohort=()',
    'Strict-Transport-Security': 'max-age=63072000; includeSubDomains',
  };

  function send(res, status, body, headers = {}) {
    const isBuf = Buffer.isBuffer(body);
    const payload = isBuf ? body : JSON.stringify(body);
    res.writeHead(status, {
      ...securityHeaders,
      'Content-Type': isBuf ? 'application/octet-stream' : 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...headers,
    });
    res.end(payload);
  }

  function readBody(req, limit) {
    return new Promise((resolve, reject) => {
      const chunks = []; let n = 0;
      req.on('data', (c) => {
        n += c.length;
        if (n > limit) { reject(new D.RuleError('Request too large', 413)); req.destroy(); return; }
        chunks.push(c);
      });
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', reject);
    });
  }
  async function json(req) {
    const buf = await readBody(req, 128 * 1024);
    try { return JSON.parse(buf.toString('utf8') || '{}'); } catch { throw new D.RuleError('Invalid JSON'); }
  }

  function clientIp(req) {
    if (process.env.TRUST_PROXY === '1') return String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    return req.socket.remoteAddress;
  }

  function sessionOf(req) {
    const m = /(?:^|;\s*)cf_rev=([A-Za-z0-9_-]+)/.exec(req.headers.cookie || '');
    return m ? store.data.sessions[hashToken(m[1])] : null;
  }

  function reviewer(req) {
    const m = /(?:^|;\s*)cf_rev=([A-Za-z0-9_-]+)/.exec(req.headers.cookie || '');
    if (!m) throw new D.RuleError('Sign in required', 401);
    const s = store.data.sessions[hashToken(m[1])];
    // A session ends at whichever comes first: idle for REVIEWER_IDLE_TIMEOUT_HOURS, or
    // REVIEWER_SESSION_MAX_DAYS since login regardless of activity (audit H5).
    if (!D.sessionLive(s)) throw new D.RuleError('Session expired', 401);
    const r = store.data.reviewers[s.username];
    if (!r || !r.active) throw new D.RuleError('Account disabled', 403);
    // Slide the idle window forward on activity (throttled ~5 min); the absolute cap is NOT slid.
    // Keeps r.lastSeenAt fresh for presence too.
    const _now = Date.now(), _seen = Date.parse(s.lastSeenAt || 0);
    if (!_seen || _now - _seen > 5 * 60e3) {
      r.lastSeenAt = new Date(_now).toISOString();
      D.touchSession(s, _now);
      store.save();
    }
    // CSRF: state-changing reviewer requests must carry a custom header (cookie is SameSite=Strict too).
    if (req.method !== 'GET' && req.headers['x-common-front'] !== '1') throw new D.RuleError('Missing request header', 403);
    return r;
  }

  // ---- shared public views + /api/v1 helpers (see docs/PUBLIC_API.md) --------------------------
  const V1_CORS = { 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin', 'Access-Control-Expose-Headers': 'Link, ETag', Vary: 'Origin' };
  const pulseView = () => {
    const round = (n, floor) => (n < floor ? null : n < 10 ? n : Math.floor(n / 10) * 10);
    const now = Date.now();
    return {
      staffed: staffed(),
      watching: round(Object.keys(store.data.pushSubs).length, config.PULSE_MIN_WATCHING),
      verified: round(Object.values(store.data.summaries).filter((x) => x.status === 'published' && Date.parse(x.publishAfter) <= now).length, config.PULSE_MIN_VERIFIED),
    };
  };
  // Glasshouse counters are internal-only and must never appear on any public endpoint.
  // Admins see glasshouse activity via the gated /api/review/glasshouse view. The legacy
  // 'honeypot.' prefix is filtered too, for stores written before the rename.
  const isInternalCounter = (k) => k.startsWith('glasshouse.') || k.startsWith('honeypot.');
  const publicCounters = (c) => Object.fromEntries(Object.entries(c).filter(([k]) => !isInternalCounter(k)));
  const transparencyView = () => ({
    counters: publicCounters(store.data.counters),
    open: {
      reports: Object.values(store.data.reports).filter((r) => ['submitted', 'in_review', 'under_appeal'].includes(r.status)).length,
      appeals: Object.values(store.data.appeals).filter((a) => a.status === 'open').length,
      activeLegalHolds: Object.values(store.data.holds).filter((h) => h.confirmedBy).length,
      resourceSuggestions: Object.values(store.data.resourceSubmissions).filter((s) => ['pending', 'verified'].includes(s.status)).length,
    },
    communityResources: Object.values(store.data.communityResources).filter((r) => r.status === 'published').length,
    ...(() => { const c = CAM.cameraCounts(store); return { cameras: c.published, cameraConfidence: c.byConfidence }; })(),
    storedEvidenceFiles: Object.values(store.data.evidence).filter((e) => e.role === 'raw').length,
    coverage: COV.publicCoverage(store),
    recordActivity: R.recentCounts(store),
    record: R.head(store),
  });
  // Allow-listed config only — never dumps config or process.env.
  const policyView = () => ({
    serviceArea: { bounds: config.SERVICE_AREA, mapHome: config.MAP_HOME, name: config.SERVICE_AREA_NAME, jurisdictions: config.SERVICE_JURISDICTIONS },
    alerts: { cellKm: '\u22484.9 \u00d7 4.9 km', windowMinutes: config.ALERT_WINDOW_MINUTES, minReports: config.ALERT_MIN_REPORTS, ttlMinutes: config.ALERT_TTL_MINUTES, maxReportAgeMinutes: config.ALERT_MAX_REPORT_AGE_MINUTES },
    policy: { publishDelayHours: config.PUBLISH_DELAY_HOURS, reportCellKm: '\u22481.2 \u00d7 0.6 km', publicCellKm: '\u22484.9 \u00d7 4.9 km', timeRoundingMinutes: config.TIME_ROUNDING_MINUTES, publishImages: config.PUBLISH_IMAGES },
    license: 'AGPL-3.0-or-later',
  });
  const summaryImage = (pp, res, extra = {}) => {
    const s = store.data.summaries[pp.id];
    if (!config.PUBLISH_IMAGES || !s || s.status !== 'published' || Date.parse(s.publishAfter) > Date.now()) throw new D.RuleError('Not found', 404);
    const eid = s.images[Number(pp.n)];
    const ev = eid && store.data.evidence[eid];
    if (!ev || ev.role !== 'redacted') throw new D.RuleError('Not found', 404);
    send(res, 200, decryptEvidence(store.readEvidence(eid), ev.wrappedKey), { 'Content-Type': ev.mime, 'Cache-Control': 'public, max-age=3600', ...extra });
  };
  const sendV1 = (req, res, body, extra = {}) => {
    const payload = JSON.stringify(body);
    const etag = '"' + crypto.createHash('sha1').update(payload).digest('hex').slice(0, 16) + '"';
    const headers = { ...V1_CORS, 'Cache-Control': 'public, max-age=30', ETag: etag, ...extra };
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, { ...securityHeaders, ...headers }); return res.end(); }
    send(res, 200, body, headers);
  };
  const routes = [];
  const on = (method, pattern, handler) => {
    const keys = [];
    const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([A-Za-z0-9_-]+)'; }) + '$');
    routes.push({ method, re, keys, handler });
  };

  // ------------------------------------------------------------------ public API
  on('GET', '/api/meta', () => ({
    categories: CATEGORIES, directions: DIRECTIONS, sizes: SIZE_BUCKETS, vehicles: VEHICLE_BUCKETS, equipment: EQUIPMENT,
    subjects: { agencies: D.subjects(store).agencies, groups: D.subjects(store).groups.map(({ id, label, source }) => ({ id, label, source })) },
    tileUrl: TILE_URL, sourceUrl: SOURCE_URL,
    contacts: { admin: config.CONTACT_ADMIN, legal: config.CONTACT_LEGAL, press: config.CONTACT_PRESS, donate: config.CONTACT_DONATE, volunteer: config.CONTACT_VOLUNTEER },
    serviceArea: { bounds: config.SERVICE_AREA, mapHome: config.MAP_HOME, name: config.SERVICE_AREA_NAME, custom: !!process.env.SERVICE_AREA_NAME && !process.env.SERVICE_AREA_NAME.startsWith('the Washington–Baltimore'), jurisdictions: config.SERVICE_JURISDICTIONS },
    cameraArea: { bounds: config.CAMERA_AREA, name: config.CAMERA_AREA_NAME },
    recordingGuideUrl: config.RECORDING_GUIDE_URL,
    donate: { openCollective: config.DONATE_OPEN_COLLECTIVE_URL, xmr: config.DONATE_XMR, btc: config.DONATE_BTC },
    volunteer: { languages: V.VOLUNTEER_LANGS, retainDays: config.RETAIN_VOLUNTEER_DAYS },
    vapidPublicKey: A.vapidKeys().pub,
    alerts: {
      cellKm: '≈4.9 × 4.9 km', windowMinutes: config.ALERT_WINDOW_MINUTES, minReports: config.ALERT_MIN_REPORTS,
      ttlMinutes: config.ALERT_TTL_MINUTES, maxReportAgeMinutes: config.ALERT_MAX_REPORT_AGE_MINUTES,
      pushRegionPrecision: config.PUSH_REGION_PRECISION,
    },
    policy: {
      publishDelayHours: config.PUBLISH_DELAY_HOURS,
      reportCellKm: '≈1.2 × 0.6 km', publicCellKm: '≈4.9 × 4.9 km',
      timeRoundingMinutes: config.TIME_ROUNDING_MINUTES,
      retention: {
        rawEvidenceDays: config.RETAIN_RAW_EVIDENCE_DAYS,
        evidenceAfterCloseDays: config.RETAIN_EVIDENCE_AFTER_CLOSE_DAYS,
        unpublishedReportDays: config.RETAIN_UNPUBLISHED_REPORT_DAYS,
        sourceTextAfterPublishDays: config.RETAIN_SOURCE_TEXT_AFTER_PUBLISH_DAYS,
        appealsDays: config.RETAIN_APPEALS_DAYS,
        auditDays: config.RETAIN_AUDIT_DAYS,
        legalHoldMaxDays: config.LEGAL_HOLD_MAX_DAYS,
      },
      publishImages: config.PUBLISH_IMAGES,
      maxEvidenceBytes: config.MAX_EVIDENCE_BYTES,
      maxEvidenceFiles: config.MAX_EVIDENCE_FILES_PER_REPORT,
    },
  }));

  on('GET', '/api/pow', (req) => { limit(req, 'pow'); return issueChallenge(); });

  on('POST', '/api/reports', async (req) => {
    const body = await json(req);
    if (!verifyPow(body.pow?.challenge, body.pow?.nonce)) throw new D.RuleError('Anti-spam check failed. Please try again.', 429);
    const idemKey = String(req.headers['x-idempotency-key'] || '').slice(0, 64);
    if (idemKey) {
      const hit = idempotency.get(idemKey);
      if (hit && Date.now() - hit.at < IDEMPOTENCY_WINDOW_MS) return hit.response; // replay: same receipt, no new report
    }
    const day = new Date().toISOString().slice(0, 10);
    if (day !== reportsDay) { reportsDay = day; reportsToday.clear(); }
    const k = sourceKey(clientIp(req));
    const n = (reportsToday.get(k) || 0) + 1;
    if (n > config.MAX_REPORTS_PER_SOURCE_PER_DAY) throw new D.RuleError('Daily report limit reached from this connection.', 429);
    const { report, receipt } = D.createReport(store, body);
    reportsToday.set(k, n);
    A.noteReportSource(report.id, k);
    const alert = A.evaluateReport(store, report);
    store.save();
    A.pushToReviewers(store).then(() => store.save()).catch(() => {}); // buzz on-duty reviewers: a new report needs screening
    if (alert) emit(alert);
    const response = { id: report.id, receipt, redactions: report.redactions, status: report.status };
    if (idemKey) {
      idempotency.set(idemKey, { response, at: Date.now() });
      if (idempotency.size > 5000) { // bound memory: drop expired, then oldest if still over
        const cutoff = Date.now() - IDEMPOTENCY_WINDOW_MS;
        for (const [key, v] of idempotency) if (v.at < cutoff) idempotency.delete(key);
        while (idempotency.size > 5000) idempotency.delete(idempotency.keys().next().value);
      }
    }
    return response;
  });

  function emit(alert) {
    A.broadcast(alert);
    A.pushAlert(store, alert).then(() => store.save()).catch(() => {});
  }

  // ------------------------------------------------------------------ real-time alerts
  on('GET', '/api/alerts/active', () => A.activeAlerts(store));
  on('GET', '/api/assemblies/active', () => A.activeAssemblies(store));
  // Anonymous "I'll show up" for a coarse area + window (F3 Phase 2). Proof-of-work + per-connection
  // dedup; no account, no identity, never persisted per person. Below the threshold nothing surfaces
  // (the count is private momentum); at the threshold a forming assembly broadcasts, and the first
  // crossing pushes to watchers. See docs/RAPID_RESPONSE_DESIGN.md.
  on('POST', '/api/assemblies/commit', async (req) => {
    limit(req, 'commit');
    const body = await json(req);
    if (!verifyPow(body.pow?.challenge, body.pow?.nonce)) throw new D.RuleError('Anti-spam check failed. Please try again.', 429);
    const r = A.commitToAssemble(store, body.cell, body.kind, sourceKey(clientIp(req)));
    if (r.surfaced && r.assembly) {
      store.save();
      A.broadcastAssembly(r.assembly);
      if (r.justFormed) A.pushAlert(store, r.assembly).then(() => store.save()).catch(() => {});
    }
    return { count: r.count, threshold: r.threshold, assembly: r.assembly ? A.publicAssembly(r.assembly) : null };
  });
  on('GET', '/api/alerts/staffing', () => ({ staffed: staffed() }));
  // Home-page numbers. Rounded down to the nearest 10 once past 10, so the count doesn't
  // tick up the moment one particular person subscribes.
  on('GET', '/api/pulse', () => pulseView());
  on('GET', '/api/alerts/stream', (req, p, res) => { A.openStream(req, res, store, securityHeaders, sourceKey(clientIp(req))); });
  // Anonymous "I'm on the way" to an open witness call. Proof-of-work + per-connection dedup;
  // no account, no identity. The live count is broadcast to open apps over the alert stream.
  on('POST', '/api/alerts/:id/witness', async (req, p) => {
    limit(req, 'witness');
    const body = await json(req);
    if (!verifyPow(body.pow?.challenge, body.pow?.nonce)) throw new D.RuleError('Anti-spam check failed. Please try again.', 429);
    const a = A.recordWitnessSignal(store, p.id, sourceKey(clientIp(req)), body.role);
    store.save(); A.broadcast(a); return A.publicAlert(a);
  });
  on('POST', '/api/push/subscribe', async (req) => {
    limit(req, 'push');
    const b = await json(req);
    A.subscribe(store, { endpoint: b.endpoint, regions: b.regions }); store.save();
    return { ok: true };
  });
  on('POST', '/api/push/unsubscribe', async (req) => {
    limit(req, 'push');
    const b = await json(req); A.unsubscribe(store, b.endpoint); store.save(); return { ok: true };
  });

  const byReceipt = (req) => { limit(req, 'status'); return D.findByReceipt(store, req.headers['x-receipt']); };

  on('POST', '/api/status/evidence', async (req) => {
    const r = byReceipt(req);
    limit(req, 'evidence');
    let buf = await readBody(req, config.MAX_EVIDENCE_BYTES + 1024);
    const mime = String(req.headers['content-type'] || '').split(';')[0].trim();
    const hasAudio = req.headers['x-has-audio'] !== 'false';
    // Never trust the client's claim that it stripped metadata; the server strips and
    // sets this itself. Images and A/V are the only accepted kinds, and both strip below.
    let metadataStripped = false;
    D.preflightEvidence(r, { mime, buf, consentBasis: req.headers['x-consent-basis'], hasAudio }); // reject early, before any stripping
    if (/^image\//.test(mime)) {
      // Strip EXIF/GPS/XMP/IPTC/ICC server-side, in addition to the client's canvas re-encode.
      // Fail closed if the bytes can't be stripped, rather than store an image with hidden data.
      try { buf = stripImageMetadata(buf, mime); }
      catch { throw new D.RuleError("Couldn't safely strip hidden data from that image. Try a JPEG or PNG, or describe what you saw instead.", 422); }
      metadataStripped = true;
    } else if (/^(video|audio)\//.test(mime)) {
      const clean = await stripAV(buf, mime, { dropAudio: mime.startsWith('video/') && !hasAudio });
      // Fail closed: reporters are told video/audio metadata is removed before anything is stored.
      // If stripping can't run (e.g. ffmpeg unavailable), refuse the file rather than store it raw.
      if (!clean) throw new D.RuleError("Can't safely strip hidden data from video or audio right now. Upload a photo or describe what you saw instead.", 503);
      buf = clean; metadataStripped = true;
    }
    // The report may have been withdrawn while we were stripping above (the await yields).
    // If so, its evidence was already crypto-shredded — don't resurrect an orphan blob.
    if (!store.data.reports[r.id]) throw new D.RuleError('This report is no longer open.', 409);
    const ev = D.addEvidence(store, r, { mime, buf, consentBasis: req.headers['x-consent-basis'], hasAudio, metadataStripped });
    store.save();
    return { id: ev.id, kind: ev.kind, bytes: ev.bytes };
  });
  on('GET', '/api/status', (req) => D.reporterView(byReceipt(req)));
  on('POST', '/api/status/correction', async (req) => {
    const r = byReceipt(req); const b = await json(req);
    const t = D.addCorrection(store, r, b.text); store.save();
    return { ok: true, redactions: t.redactions };
  });
  on('POST', '/api/status/appeal', async (req) => {
    const r = byReceipt(req); const b = await json(req);
    D.openAppeal(store, { kind: 'appeal', reportId: r.id, text: b.text }); store.save();
    return { ok: true };
  });
  on('POST', '/api/status/withdraw', (req) => {
    const r = byReceipt(req);
    for (const a of Object.values(store.data.alerts)) {
      if (!a.reportIds.includes(r.id)) continue;
      a.reportIds = a.reportIds.filter((x) => x !== r.id);
      a.reportCount = a.reportIds.length;
      if (a.reportCount === 0 && a.status !== 'retracted') {
        A.retractAlert(store, { username: 'system' }, a, 'The report behind this alert was withdrawn.');
      }
      A.broadcast(a);
    }
    D.withdrawReport(store, r); store.save();
    return { ok: true };
  });

  on('GET', '/api/summaries', () => D.visibleSummaries(store));
  on('GET', '/api/summaries/:id', (req, p) => {
    const s = D.visibleSummaries(store).find((x) => x.id === p.id);
    if (!s) throw new D.RuleError('Not found', 404);
    return s;
  });
  on('GET', '/api/summaries/:id/image/:n', (req, p, res) => summaryImage(p, res));
  on('POST', '/api/summaries/:id/dispute', async (req, p) => {
    limit(req, 'dispute');
    const b = await json(req);
    if (!verifyPow(b.pow?.challenge, b.pow?.nonce)) throw new D.RuleError('Anti-spam check failed', 429);
    D.openAppeal(store, { kind: 'dispute', summaryId: p.id, text: b.text, contact: b.contact, reason: b.reason }); store.save();
    return { ok: true };
  });
  on('POST', '/api/volunteer', async (req) => {
    limit(req, 'volunteer');
    const b = await json(req);
    if (!verifyPow(b.pow?.challenge, b.pow?.nonce)) throw new D.RuleError('Anti-spam check failed. Please try again.', 429);
    V.createVolunteer(store, b); store.save();
    return { ok: true };
  });

  // ------------------------------------------------------------------ community resources
  // Published, reviewer-verified community resources, merged with the seed JSON on the client.
  on('GET', '/api/resources/community', () => RS.communityDirectory(store));
  // Surveillance-camera map layer: published points, and a PoW-gated community submission.
  // Viewport serving: the map asks for the box it's showing (?bbox=s,w,n,e), clamped to the camera
  // area and capped, so a nationwide dataset never ships in one response.
  const camBbox = (req) => {
    const v = (new URL(req.url, 'http://x').searchParams.get('bbox') || '').split(',').map(Number);
    if (v.length !== 4 || v.some((x) => !Number.isFinite(x))) return null;
    const [as, aw, an, ae] = config.CAMERA_AREA;
    return [Math.max(v[0], as), Math.max(v[1], aw), Math.min(v[2], an), Math.min(v[3], ae)];
  };
  on('GET', '/api/cameras', (req) => CAM.publicCameras(store, { bbox: camBbox(req) }));
  on('POST', '/api/cameras/suggest', async (req) => {
    limit(req, 'camera');
    const b = await json(req);
    if (!verifyPow(b.pow?.challenge, b.pow?.nonce)) throw new D.RuleError('Anti-spam check failed. Please try again.', 429);
    CAM.suggestCamera(store, b, { sourceHmac: sourceKey(clientIp(req)) }); store.save();
    return { ok: true };
  });
  // Suggest a resource. Default-deny for new orgs: this enters the reviewer queue and nothing is
  // published until two reviewers confirm it. The exception is automated pre-verification: a unique
  // match to the vetted trusted-orgs dataset auto-stages with the unverified badge (server/verify.js).
  // PoW + per-connection daily cap throttle bots and floods.
  on('POST', '/api/resources/suggest', async (req) => {
    limit(req, 'resource');
    const b = await json(req);
    if (!verifyPow(b.pow?.challenge, b.pow?.nonce)) throw new D.RuleError('Anti-spam check failed. Please try again.', 429);
    RS.createResourceSubmission(store, b, { sourceHmac: sourceKey(clientIp(req)) }); store.save();
    return { ok: true };
  });
  // Report a problem with a published community resource (community policing).
  on('POST', '/api/resources/:id/dispute', async (req, p) => {
    limit(req, 'resource');
    const b = await json(req);
    if (!verifyPow(b.pow?.challenge, b.pow?.nonce)) throw new D.RuleError('Anti-spam check failed. Please try again.', 429);
    RS.disputeResource(store, { resourceId: p.id, text: b.text, reason: b.reason }); store.save();
    return { ok: true };
  });

  on('GET', '/api/stats', () => D.stats(store));
  on('GET', '/api/transparency', () => transparencyView());

  // Verifiable public record (all public, no auth). See docs/VERIFIABLE_RECORD.md.
  on('GET', '/api/record/log', (req) => R.log(store, { from: Number(new URL(req.url, 'http://x').searchParams.get('from')) || 1 }));
  on('GET', '/api/record/head', () => R.head(store));
  on('GET', '/api/record/key', () => R.keys(store));

  // Federation (phase 2): read-only mirror of peer records + status. See docs/FEDERATION.md.
  on('GET', '/api/federation', () => M.federationStatus(store));
  on('GET', '/api/federation/:id/log', (req, p) => M.mirroredLog(store, p.id, Number(new URL(req.url, 'http://x').searchParams.get('from')) || 1));

  // ------------------------------------------------------------------ public API v1 (read-only)
  // Thin, versioned aliases over the public* projections. Same coarsening, delay and redaction as
  // the app; nothing new exposed. CORS + caching + rate limit added by the dispatcher. See docs/PUBLIC_API.md.
  on('GET', '/api/v1/alerts/active', () => A.activeAlerts(store));
  on('GET', '/api/v1/alerts/staffing', () => ({ staffed: staffed() }));
  on('GET', '/api/v1/pulse', () => pulseView());
  on('GET', '/api/v1/summaries', (req, p, res) => {
    const u = new URL(req.url, 'http://x');
    const limit = Math.min(500, Math.max(1, Number(u.searchParams.get('limit')) || 200));
    const before = u.searchParams.get('before');
    const all = D.visibleSummaries(store);
    const start = before ? ((i) => (i >= 0 ? i + 1 : all.length))(all.findIndex((s) => s.id === before)) : 0;
    const page = all.slice(start, start + limit);
    const more = page.length > 0 && start + limit < all.length;
    sendV1(req, res, page, more ? { Link: `</api/v1/summaries?before=${page[page.length - 1].id}&limit=${limit}>; rel="next"` } : {});
  });
  on('GET', '/api/v1/summaries/:id', (req, p) => { const s = D.visibleSummaries(store).find((x) => x.id === p.id); if (!s) throw new D.RuleError('Not found', 404); return s; });
  on('GET', '/api/v1/summaries/:id/image/:n', (req, p, res) => summaryImage(p, res, V1_CORS));
  on('GET', '/api/v1/resources/community', () => RS.communityDirectory(store));
  on('GET', '/api/v1/cameras', (req) => CAM.publicCameras(store, { bbox: camBbox(req) }));
  on('GET', '/api/v1/stats', () => D.stats(store));
  on('GET', '/api/v1/transparency', () => transparencyView());
  on('GET', '/api/v1/record/head', () => R.head(store));
  on('GET', '/api/v1/record/log', (req) => {
    const u = new URL(req.url, 'http://x');
    const from = Number(u.searchParams.get('from')) || 1;
    const limit = Math.min(1000, Math.max(1, Number(u.searchParams.get('limit')) || 1000));
    return R.log(store, { from, limit });
  });
  on('GET', '/api/v1/record/key', () => R.keys(store));
  on('GET', '/api/v1/federation', () => M.federationStatus(store));
  on('GET', '/api/v1/federation/:id/log', (req, p) => M.mirroredLog(store, p.id, Number(new URL(req.url, 'http://x').searchParams.get('from')) || 1));
  on('GET', '/api/v1/policy', () => policyView());

  // ------------------------------------------------------------------ reviewer API
  on('POST', '/api/review/login', async (req, p, res) => {
    limit(req, 'login'); // per-connection cap, so one source can't brute-force or lock out accounts at will
    const b = await json(req);
    const u = String(b.username || '');
    // Throttle failures by SOURCE, not by account (audit M2): a per-username lockout let an
    // attacker lock out a real reviewer just by knowing their username and failing on purpose.
    const src = sourceKey(clientIp(req));
    const f = loginFailures.get(src) || { n: 0, until: 0 };
    if (f.until > Date.now()) throw new D.RuleError('Too many attempts from this connection. Try again later.', 429);
    const r = store.data.reviewers[u];
    const fail = (msg = 'Invalid username, password or code') => {
      f.n++; if (f.n >= 5) { f.until = Date.now() + 15 * 60e3; f.n = 0; }
      loginFailures.set(src, f);
      throw new D.RuleError(msg, 401);
    };
    // Constant-time: always run exactly one password verification. When the user is
    // missing or disabled, verify against a dummy hash so timing doesn't reveal which
    // usernames are real (which would otherwise tell an attacker which accounts to lock).
    const pw = String(b.password || '');
    const passwordOk = (r && r.active)
      ? verifyPassword(pw, r.passwordHash)
      : (verifyPassword(pw, DUMMY_PASSWORD_HASH), false);
    if (!passwordOk) fail();
    if (r.totpSecret) {
      let step = -1;
      try { step = verifyTotp(decryptSmall(r.totpSecret), b.code, r.totpLastStep ?? -1); } catch { step = -1; }
      if (step >= 0) {
        r.totpLastStep = step; // a code can't be reused
      } else if (D.useRecoveryCode(r, b.code)) {
        // Recovery codes are hashed independently of the master key, so they still work here.
        store.audit(u, 'session.recovery_code_used', `${D.recoveryCodesLeft(r)} left`);
      } else {
        fail();
      }
    } else if (config.REQUIRE_TOTP) {
      throw new D.RuleError('Two-factor sign-in is required. Ask an admin to run: node server/cli.js enroll-totp ' + u, 403);
    }
    loginFailures.delete(src);
    const token = randomId(32);
    store.data.sessions[hashToken(token)] = D.newSession(u);
    r.lastSeenAt = new Date().toISOString();
    store.audit(u, 'session.login', '-'); store.save();
    const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
    send(res, 200, { username: u, role: r.role }, {
      'Set-Cookie': `cf_rev=${token}; HttpOnly; SameSite=Strict; Path=/api/review; Max-Age=${D.sessionCookieMaxAge()}${secure}`,
    });
  });
  on('POST', '/api/review/logout', (req, p, res) => {
    const m = /cf_rev=([A-Za-z0-9_-]+)/.exec(req.headers.cookie || '');
    if (m) {
      const sess = store.data.sessions[hashToken(m[1])];
      const who = sess && store.data.reviewers[sess.username];
      if (who && who.onDuty) { who.onDuty = false; store.audit(who.username, 'duty.off', 'logout'); }
      delete store.data.sessions[hashToken(m[1])];
    }
    staffed(); // records a coverage transition if this ended the last on-duty reviewer
    store.save();
    send(res, 200, { ok: true }, { 'Set-Cookie': 'cf_rev=; Path=/api/review; Max-Age=0' });
  });
  on('POST', '/api/review/logout-all', (req, p, res) => {
    const me = reviewer(req);
    const n = D.revokeSessions(store, me.username);
    if (me.onDuty) { me.onDuty = false; store.audit(me.username, 'duty.off', 'logout-all'); }
    store.audit(me.username, 'session.logout_all', `${n} session(s)`);
    staffed(); store.save();
    send(res, 200, { ok: true, ended: n }, { 'Set-Cookie': 'cf_rev=; Path=/api/review; Max-Age=0' });
  });
  // Step-up re-auth before raw evidence (audit H5): a fresh TOTP code (or password if the
  // reviewer has no TOTP) unlocks raw-evidence viewing for REVIEWER_EVIDENCE_UNLOCK_MINUTES.
  on('POST', '/api/review/evidence-unlock', async (req, p, res) => {
    const me = reviewer(req);
    const s = sessionOf(req);
    const code = String((await json(req)).code || '');
    let ok = false;
    if (me.totpSecret) {
      let step = -1;
      try { step = verifyTotp(decryptSmall(me.totpSecret), code, me.totpLastStep ?? -1); } catch { step = -1; }
      if (step >= 0) { me.totpLastStep = step; ok = true; } // single-use, like login
    } else {
      ok = verifyPassword(code, me.passwordHash);
    }
    if (!ok) { store.audit(me.username, 'evidence.unlock_failed', '-'); store.save(); throw new D.RuleError('Wrong code', 403); }
    D.unlockEvidence(s);
    store.audit(me.username, 'evidence.unlock', '-'); store.save();
    return { ok: true, until: s.evidenceUnlockedUntil };
  });
  on('GET', '/api/review/me', (req) => { const r = reviewer(req); return { username: r.username, role: r.role, onDuty: !!r.onDuty, twoFactor: !!r.totpSecret, recoveryCodesLeft: D.recoveryCodesLeft(r) }; });
  // Live reviewer presence for the console header. GET → the auth path refreshes the caller's
  // lastSeenAt (throttled), so an open console keeps its reviewer counted. Count only, no identities.
  on('GET', '/api/review/presence', (req) => { reviewer(req); return { count: staffedCount(), staffed: staffed() }; });
  // The reviewer workflow bundle for the /console/ app. It lives outside the public static
  // tree and is served only to a signed-in reviewer — a 404 (not 401) to everyone else, so its
  // existence isn't confirmable and the reviewer workflow/endpoints are never public.
  on('GET', '/api/review/app.js', (req, p, res) => {
    try { reviewer(req); } catch { return send(res, 404, { error: 'Not found' }); }
    res.writeHead(200, { ...securityHeaders, 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
    fs.createReadStream(path.join(ROOT, 'server', 'console-app.js')).pipe(res);
  });
  // Regenerate one-time recovery codes. Requires the current password (re-auth),
  // returns the fresh codes exactly once, and invalidates any previous set.
  on('POST', '/api/review/recovery-codes', async (req) => {
    const me = reviewer(req); const b = await json(req);
    if (!verifyPassword(String(b.current || ''), me.passwordHash)) throw new D.RuleError('Current password is wrong', 403);
    if (!me.totpSecret) throw new D.RuleError('Turn on two-factor sign-in before generating recovery codes', 400);
    const codes = D.generateRecoveryCodes(me);
    store.audit(me.username, 'recovery_codes.generate', `${codes.length} issued`); store.save();
    return { codes };
  });
  on('POST', '/api/review/password', async (req) => {
    const me = reviewer(req); const b = await json(req);
    if (!verifyPassword(String(b.current || ''), me.passwordHash)) throw new D.RuleError('Current password is wrong', 403);
    const next = String(b.next || '');
    if (next.length < 14) throw new D.RuleError('New password must be at least 14 characters');
    me.passwordHash = hashPassword(next);
    // End every other session for this reviewer.
    const mine = /cf_rev=([A-Za-z0-9_-]+)/.exec(req.headers.cookie || '')?.[1];
    for (const [k, s] of Object.entries(store.data.sessions)) if (s.username === me.username && k !== hashToken(mine)) delete store.data.sessions[k];
    store.audit(me.username, 'password.change', '-'); store.save();
    return { ok: true };
  });
  on('POST', '/api/review/duty', async (req) => {
    const me = reviewer(req); const b = await json(req);
    const was = !!me.onDuty;
    me.onDuty = !!b.on;
    if (me.onDuty) me.onDutySince = new Date().toISOString();
    if (was !== me.onDuty) store.audit(me.username, me.onDuty ? 'duty.on' : 'duty.off', '-');
    store.save();
    return { onDuty: me.onDuty, staffed: staffed() };
  });
  on('POST', '/api/review/push/subscribe', async (req) => {
    const me = reviewer(req); const b = await json(req);
    A.reviewerSubscribe(store, me.username, b); store.save();
    return { ok: true };
  });
  on('POST', '/api/review/push/unsubscribe', async (req) => {
    reviewer(req); const b = await json(req);
    A.reviewerUnsubscribe(store, b.endpoint); store.save();
    return { ok: true };
  });
  on('GET', '/api/review/summaries/:id/image/:n', (req, p, res) => {
    const me = reviewer(req);
    const s = store.data.summaries[p.id]; const eid = s?.images[Number(p.n)];
    const ev = eid && store.data.evidence[eid];
    if (!ev) throw new D.RuleError('Not found', 404);
    store.audit(me.username, 'summary.image.view', p.id);
    send(res, 200, decryptEvidence(store.readEvidence(eid), ev.wrappedKey), { 'Content-Type': ev.mime, 'Cache-Control': 'no-store, private' });
  });

  const reviewReport = (r) => ({
    ...r, receiptHash: undefined, canTakeOver: D.canTakeOver(r),
    evidence: r.evidenceIds.map((id) => {
      const e = store.data.evidence[id];
      return e && { id, kind: e.kind, mime: e.mime, bytes: e.bytes, consentBasis: e.consentBasis, metadataStripped: e.metadataStripped, createdAt: e.createdAt };
    }).filter(Boolean),
  });

  on('GET', '/api/review/queue', (req) => {
    const me = reviewer(req);
    const reports = Object.values(store.data.reports)
      .filter((r) => r.status !== 'published')
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((r) => ({ id: r.id, status: r.status, createdAt: r.createdAt, occurredAt: r.occurredAt, jurisdiction: r.jurisdiction,
        category: r.salute.activity.category, unit: r.salute.unit, claimedBy: r.review.claimedBy, evidence: r.evidenceIds.length, summaryId: r.summaryId, verifiedBy: r.review.verifiedBy }));
    const summaries = Object.values(store.data.summaries)
      .filter((s) => s.status === 'pending_approval' || s.needsRereview)
      .map((s) => ({ ...s, canApprove: s.draftedBy !== me.username && !s.verifiers.includes(me.username) }));
    const appeals = Object.values(store.data.appeals).filter((a) => a.status === 'open').map((a) => ({ ...a, contact: a.contact ? '(provided)' : null }));
    const alertable = Object.values(store.data.reports)
      .filter((r) => ['submitted', 'in_review'].includes(r.status)
        && Date.now() - Date.parse(r.occurredAt) <= config.ALERT_MAX_REPORT_AGE_MINUTES * 60e3
        && !Object.values(store.data.alerts).some((a) => a.reportIds.includes(r.id)))
      .map((r) => r.id);
    const alerts = Object.values(store.data.alerts).filter((a) => Date.parse(a.expiresAt) > Date.now());
    const assemblies = Object.values(store.data.assemblies).filter((a) => Date.parse(a.expiresAt) > Date.now());
    return { me: { username: me.username, role: me.role, onDuty: !!me.onDuty, twoFactor: !!me.totpSecret, recoveryCodesLeft: D.recoveryCodesLeft(me) }, staffed: staffed(), onDutyCount: staffedCount(), coverage: COV.coverageStats(store, Date.now()), reports, summaries, appeals, alerts, assemblies, alertable };
  });
  on('GET', '/api/review/reports/:id', (req, p) => {
    reviewer(req);
    const r = store.data.reports[p.id]; if (!r) throw new D.RuleError('Not found', 404);
    return { report: reviewReport(r), corroboration: D.candidateCorroboration(store, r) };
  });
  on('POST', '/api/review/reports/:id/claim', async (req, p) => {
    const me = reviewer(req); const b = await json(req);
    const r = store.data.reports[p.id]; if (!r) throw new D.RuleError('Not found', 404);
    D.claimReport(store, me, r, b); store.save(); return { ok: true };
  });
  on('POST', '/api/review/reports/:id/decision', async (req, p) => {
    const me = reviewer(req); const b = await json(req);
    const r = store.data.reports[p.id]; if (!r) throw new D.RuleError('Not found', 404);
    D.decide(store, me, r, b); store.save(); return { ok: true, status: r.status };
  });
  on('GET', '/api/review/evidence/:id', (req, p, res) => {
    const me = reviewer(req);
    const reason = new URL(req.url, 'http://x').searchParams.get('reason') || '';
    if (reason.length < 3) throw new D.RuleError('Give a reason for opening raw evidence; it is logged', 400);
    // Raw evidence needs a fresh authenticator code within the unlock window (audit H5). The
    // console catches this marker and prompts for a code, then retries.
    if (!D.evidenceUnlocked(sessionOf(req))) throw new D.RuleError('evidence_unlock_required', 403);
    const ev = store.data.evidence[p.id]; if (!ev || !ev.wrappedKey) throw new D.RuleError('Not found or already deleted', 404);
    store.audit(me.username, 'evidence.open', `${p.id}:${reason.slice(0, 80)}`); store.save();
    send(res, 200, decryptEvidence(store.readEvidence(p.id), ev.wrappedKey), {
      'Content-Type': ev.mime, 'Content-Disposition': 'inline', 'Cache-Control': 'no-store, private',
    });
  });
  on('POST', '/api/review/reports/:id/screen-alert', (req, p) => {
    const me = reviewer(req);
    const r = store.data.reports[p.id]; if (!r) throw new D.RuleError('Not found', 404);
    const a = A.screenForAlert(store, me, r); store.save(); emit(a); return A.publicAlert(a);
  });
  on('POST', '/api/review/alerts/:id/verify', (req, p) => {
    const me = reviewer(req);
    const a = store.data.alerts[p.id]; if (!a) throw new D.RuleError('Not found', 404);
    A.verifyAlert(store, me, a); store.save(); emit(a); return A.publicAlert(a);
  });
  on('POST', '/api/review/alerts/:id/witness', (req, p) => {
    const me = reviewer(req);
    const a = store.data.alerts[p.id]; if (!a) throw new D.RuleError('Not found', 404);
    A.openWitnessCall(store, me, a); store.save(); emit(a); return A.publicAlert(a);
  });
  on('POST', '/api/review/assemblies/:id/verify', (req, p) => {
    const me = reviewer(req);
    const a = store.data.assemblies[p.id]; if (!a) throw new D.RuleError('Not found', 404);
    A.verifyAssembly(store, me, a); store.save(); A.broadcastAssembly(a);
    A.pushAlert(store, a).then(() => store.save()).catch(() => {});
    return A.publicAssembly(a);
  });
  on('POST', '/api/review/assemblies/:id/retract', async (req, p) => {
    const me = reviewer(req); const b = await json(req);
    const a = store.data.assemblies[p.id]; if (!a) throw new D.RuleError('Not found', 404);
    A.retractAssembly(store, me, a, b.reason); store.save(); A.broadcastAssembly(a);
    return A.publicAssembly(a);
  });
  on('POST', '/api/review/alerts/:id/retract', async (req, p) => {
    const me = reviewer(req); const b = await json(req);
    const a = store.data.alerts[p.id]; if (!a) throw new D.RuleError('Not found', 404);
    A.retractAlert(store, me, a, b.reason); store.save(); A.broadcast(a); return A.publicAlert(a);
  });
  on('POST', '/api/review/summaries', async (req) => {
    const me = reviewer(req); const b = await json(req);
    const s = D.draftSummary(store, me, b); store.save(); return s;
  });
  on('POST', '/api/review/summaries/:id/image', async (req, p) => {
    const me = reviewer(req);
    const s = store.data.summaries[p.id]; if (!s) throw new D.RuleError('Not found', 404);
    const mime = String(req.headers['content-type'] || '').split(';')[0];
    let buf = await readBody(req, 5 * 1024 * 1024 + 1024);
    // This image gets PUBLISHED, so strip its metadata server-side too (audit M9); never trust the
    // console's canvas re-encode. Fail closed if the bytes can't be confidently stripped.
    try { buf = stripImageMetadata(buf, mime); }
    catch { throw new D.RuleError("Couldn't strip hidden data from the redacted image; re-export it as PNG or JPEG.", 422); }
    D.addRedactedImage(store, me, s, buf, mime, req.headers['x-source-evidence']);
    store.save(); return { ok: true };
  });
  on('POST', '/api/review/summaries/:id/approve', (req, p) => {
    const me = reviewer(req);
    const s = store.data.summaries[p.id]; if (!s) throw new D.RuleError('Not found', 404);
    D.approveSummary(store, me, s); store.save(); return { ok: true, publishAfter: s.publishAfter };
  });
  on('POST', '/api/review/summaries/:id/withdraw', async (req, p) => {
    const me = reviewer(req); const b = await json(req);
    const s = store.data.summaries[p.id]; if (!s) throw new D.RuleError('Not found', 404);
    D.withdrawSummary(store, me, s, b.reason); store.save(); return { ok: true };
  });
  on('POST', '/api/review/appeals/:id/resolve', async (req, p) => {
    const me = reviewer(req); const b = await json(req);
    const a = store.data.appeals[p.id]; if (!a) throw new D.RuleError('Not found', 404);
    D.resolveAppeal(store, me, a, b); store.save(); return { ok: true };
  });
  on('POST', '/api/review/holds', async (req) => {
    const me = reviewer(req); const b = await json(req);
    const h = D.proposeHold(store, me, b); store.save(); return h;
  });
  on('POST', '/api/review/holds/:id/confirm', (req, p) => {
    const me = reviewer(req);
    const h = store.data.holds[p.id]; if (!h) throw new D.RuleError('Not found', 404);
    D.confirmHold(store, me, h); store.save(); return h;
  });
  const admin = (req) => { const me = reviewer(req); if (me.role !== 'admin') throw new D.RuleError('Admins only', 403); return me; };
  on('GET', '/api/review/volunteers', (req) => {
    const me = admin(req);
    store.audit(me.username, 'volunteer.list', '-'); store.save();
    return V.listVolunteers(store);
  });
  on('POST', '/api/review/volunteers/:id/status', async (req, p) => {
    const me = admin(req); const b = await json(req);
    const v = store.data.volunteers[p.id]; if (!v) throw new D.RuleError('Not found', 404);
    V.setVolunteerStatus(store, me, v, b.status); store.save(); return { ok: true };
  });
  on('POST', '/api/review/volunteers/:id/delete', (req, p) => {
    const me = admin(req);
    const v = store.data.volunteers[p.id]; if (!v) throw new D.RuleError('Not found', 404);
    V.deleteVolunteer(store, me, v); store.save(); return { ok: true };
  });
  on('GET', '/api/review/audit', (req) => {
    const me = reviewer(req);
    if (me.role !== 'admin') throw new D.RuleError('Admins only', 403);
    return store.data.audit.slice(-500).reverse();
  });
  // Admin-only project / security status (dashboard C). Combines the live running build
  // (version + the deploy-stamped commit from sw.js) with the committed audit-status manifest.
  // Admin-gated on purpose: it enumerates known, still-open security gaps, which must never be public.
  on('GET', '/api/review/status', (req) => {
    admin(req);
    let version = 'unknown', commit = 'dev', status = null;
    try { version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version; } catch { /* keep default */ }
    try { const sw = fs.readFileSync(path.join(ROOT, 'public', 'sw.js'), 'utf8'); commit = (sw.match(/const VERSION = '(cf-[0-9A-Za-z]+)'/) || [])[1] || 'dev'; } catch { /* keep default */ }
    try { status = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'project-status.json'), 'utf8')); } catch { /* manifest optional */ }
    return { version, commit, status, generatedAt: new Date().toISOString() };
  });

  // ------------------------------------------------------------------ community resources (reviewer)
  // Surveillance-camera review: pending community submissions, verify/reject (reject also takes
  // down a bad published point).
  on('GET', '/api/review/cameras', (req) => { reviewer(req); return { pending: CAM.pendingCameras(store), published: CAM.publicCameras(store, { limit: 200 }), counts: CAM.cameraCounts(store) }; });
  const cam = (p) => { const c = store.data.cameras[p.id]; if (!c) throw new D.RuleError('Not found', 404); return c; };
  on('POST', '/api/review/cameras/:id/verify', (req, p) => { const me = reviewer(req); CAM.verifyCamera(store, me, cam(p)); store.save(); return { ok: true }; });
  on('POST', '/api/review/cameras/:id/reject', async (req, p) => { const me = reviewer(req); const b = await json(req); CAM.rejectCamera(store, me, cam(p), b.reason); store.save(); return { ok: true }; });
  on('GET', '/api/review/resources', (req) => {
    reviewer(req);
    return { submissions: RS.listSubmissions(store), community: RS.listCommunityResources(store), denylist: RS.listDenylist(store) };
  });
  const resSub = (p) => { const s = store.data.resourceSubmissions[p.id]; if (!s) throw new D.RuleError('Not found', 404); return s; };
  const resPub = (p) => { const r = store.data.communityResources[p.id]; if (!r) throw new D.RuleError('Not found', 404); return r; };
  on('POST', '/api/review/resources/:id/verify', async (req, p) => {
    const me = reviewer(req); const b = await json(req);
    RS.verifyResourceSubmission(store, me, resSub(p), b); store.save(); return { ok: true };
  });
  on('POST', '/api/review/resources/:id/publish', (req, p) => {
    const me = reviewer(req);
    const r = RS.publishResourceSubmission(store, me, resSub(p)); store.save(); return { ok: true, id: r.id };
  });
  on('POST', '/api/review/resources/:id/reject', async (req, p) => {
    const me = reviewer(req); const b = await json(req);
    RS.rejectResourceSubmission(store, me, resSub(p), b.reason); store.save(); return { ok: true };
  });
  on('POST', '/api/review/resources/:id/flag', async (req, p) => {
    const me = reviewer(req); const b = await json(req);
    RS.flagResourceSubmission(store, me, resSub(p), b.reason); store.save(); return { ok: true };
  });
  on('POST', '/api/review/community/:id/confirm', (req, p) => {
    const me = reviewer(req);
    RS.confirmAutostage(store, me, resPub(p)); store.save(); return { ok: true };
  });
  on('POST', '/api/review/community/:id/retract', async (req, p) => {
    const me = reviewer(req); const b = await json(req);
    RS.retractResource(store, me, resPub(p), b.reason, { malicious: b.malicious === true }); store.save(); return { ok: true };
  });
  on('POST', '/api/review/community/:id/reverify', (req, p) => {
    const me = reviewer(req); RS.markReverified(store, me, resPub(p)); store.save(); return { ok: true };
  });
  on('POST', '/api/review/community/:id/dispute-resolve', async (req, p) => {
    const me = reviewer(req); const b = await json(req);
    RS.resolveResourceDispute(store, me, resPub(p), b); store.save(); return { ok: true };
  });
  on('POST', '/api/review/denylist/remove', async (req) => {
    const me = admin(req); const b = await json(req);
    RS.removeFromDenylist(store, me, { number: b.number, host: b.host }); store.save(); return { ok: true };
  });

  on('GET', '/api/review/glasshouse', (req) => { admin(req); return GH.glasshouseLog(store); });

  // ------------------------------------------------------------------ static files
  function serveStatic(req, res) {
    let urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (urlPath === '/' || urlPath === '') urlPath = '/index.html';
    // The reviewer console is now its own installable app at /console/.
    if (urlPath.startsWith('/go/')) {
      // Same-origin proxy for the few outbound links, so no third-party origin ships in client code.
      // Fixed allowlist only — never an arbitrary target, so this can't become an open redirect.
      const dest = { '/go/eff': 'https://ssd.eff.org', '/go/translate': 'https://github.com/Common-Front/common-front/blob/main/docs/TRANSLATING.md' }[urlPath];
      if (dest) { res.writeHead(302, { ...securityHeaders, Location: dest }); return res.end(); }
      res.writeHead(404, securityHeaders); return res.end();
    }
    if (urlPath === '/review' || urlPath === '/review/' || urlPath === '/review.html') { res.writeHead(302, { ...securityHeaders, Location: '/console/' }); return res.end(); }
    if (urlPath === '/console' || urlPath === '/console/') urlPath = '/console/index.html';
    // Transparency is now an in-app view; keep the old URL working as a redirect.
    if (urlPath === '/transparency' || urlPath === '/transparency/') { res.writeHead(302, { ...securityHeaders, Location: '/#/transparency' }); return res.end(); }
    // The in-browser record verifier is now an in-app view; keep the old URL working.
    if (urlPath === '/verify' || urlPath === '/verify/' || urlPath === '/verify.html') { res.writeHead(302, { ...securityHeaders, Location: '/#/verify' }); return res.end(); }
    const prefix = urlPath.startsWith('/shared/') ? '/shared/' : '/';
    const base = STATIC[prefix];
    const file = path.normalize(path.join(base, urlPath.slice(prefix.length)));
    if (!file.startsWith(base) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      // SPA fallback for client routes — the console shell inside /console/, the public app elsewhere.
      if (!path.extname(urlPath)) return serveFile(res, path.join(STATIC['/'], urlPath.startsWith('/console/') ? 'console/index.html' : 'index.html'), req);
      return send(res, 404, { error: 'Not found' });
    }
    serveFile(res, file, req);
  }
  function serveFile(res, file, req) {
    const ext = path.extname(file);
    const st = fs.statSync(file);
    // Validator from size+mtime: an unchanged file 304s (cheap), and a redeploy
    // (mtime changes) is fetched fresh. 'no-cache' means cache-but-revalidate every
    // load, so deploys and asset swaps appear immediately; the service worker still
    // provides the offline fallback.
    const etag = `"${st.size.toString(16)}-${Math.round(st.mtimeMs).toString(16)}"`;
    if (req && req.headers['if-none-match'] === etag) {
      res.writeHead(304, { ...securityHeaders, ETag: etag, 'Cache-Control': 'no-cache' });
      return res.end();
    }
    res.writeHead(200, {
      ...securityHeaders,
      'Content-Type': TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      ETag: etag,
      'Last-Modified': new Date(st.mtimeMs).toUTCString(),
    });
    fs.createReadStream(file).pipe(res);
  }

  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    // Glasshouse tripwire: catch recon on bait paths and any use of a planted canary token first.
    if (await GH.handle(store, req, res, url)) return;
    if (url.pathname.startsWith('/api/')) {
      // Federation: allow cross-origin API calls ONLY from other nodes listed in our registry,
      // so a client served by a peer node can report to / read from this one. Never a wildcard.
      const reqOrigin = req.headers.origin;
      const allowed = reqOrigin && M.peers().some((p) => p.url.replace(/\/$/, '') === reqOrigin) ? reqOrigin : null;
      if (allowed) {
        res.setHeader('Access-Control-Allow-Origin', allowed);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Receipt, X-Consent-Basis, X-Has-Audio, X-Metadata-Stripped');
        res.setHeader('Access-Control-Max-Age', '600');
      }
      if (url.pathname.startsWith('/api/v1/')) { res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Vary', 'Origin'); }
      if (req.method === 'OPTIONS') {
        if (url.pathname.startsWith('/api/v1/')) { res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Max-Age': '600', Vary: 'Origin' }); return res.end(); }
        res.writeHead(allowed ? 204 : 403); return res.end();
      }
    }
    if (!url.pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'Method not allowed' });
      return serveStatic(req, res);
    }
    for (const rt of routes) {
      if (rt.method !== req.method) continue;
      const m = rt.re.exec(url.pathname);
      if (!m) continue;
      const params = Object.fromEntries(rt.keys.map((k, i) => [k, m[i + 1]]));
      try {
        if (url.pathname.startsWith('/api/v1/')) limit(req, 'v1');
        const out = await rt.handler(req, params, res);
        if (out !== undefined && !res.headersSent) {
          if (url.pathname.startsWith('/api/v1/')) sendV1(req, res, out);
          else send(res, 200, out);
        }
      } catch (e) {
        if (e instanceof D.RuleError) return send(res, e.status, { error: e.message });
        console.error('[common-front] internal error:', e.message); // never log request bodies
        send(res, 500, { error: 'Internal error' });
      }
      return;
    }
    send(res, 404, { error: 'Not found' });
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  // A stray rejected promise is logged and the process keeps serving; a truly
  // uncaught exception leaves the process in an unknown state, so we log and exit
  // and let systemd (Restart=on-failure) bring it back clean.
  process.on('unhandledRejection', (e) => console.error('[common-front] unhandled rejection:', e?.stack || e?.message || e));
  process.on('uncaughtException', (e) => { console.error('[common-front] uncaught exception:', e?.stack || e?.message || e); process.exit(1); });
  const store = openStore();
  const server = createServer(store);
  if (COV.recordCoverage(store, false)) store.save(); // close any coverage interval left open by a restart
  if (store.backup) {
    const runBackup = () => { try { const b = store.backup(); console.log(`[common-front] backup written; ${b.pruned} expired backup(s) removed`); } catch (e) { console.error('[common-front] backup failed:', e.message); } };
    setInterval(runBackup, config.BACKUP_INTERVAL_HOURS * 3600e3).unref();
  }
  const runSweep = () => { try { D.sweep(store); A.sweepAlerts(store); A.sweepAssemblies(store); V.sweepVolunteers(store); RS.sweepResources(store); CAM.sweepCameras(store); GH.sweepGlasshouse(store); COV.pruneCoverage(store, Date.now()); store.save(); } catch (e) { console.error('[common-front] sweep failed:', e.message); } };
  runSweep();
  setInterval(runSweep, config.SWEEP_INTERVAL_MINUTES * 60e3).unref();
  M.startMirror(store);
  server.listen(config.PORT, config.HOST, () => console.log(`[common-front] listening on http://${config.HOST}:${config.PORT}`));
}
