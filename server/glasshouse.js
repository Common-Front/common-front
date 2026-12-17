// SPDX-License-Identifier: AGPL-3.0-or-later
// A white-hat glasshouse + canary-token tripwire.
//
// It plants bait that no legitimate Common Front client ever touches, logs anything that does, and
// buzzes on-duty reviewers (payload-less, exactly like every other push here — the details stay in
// the admin console) when a hit is high-severity. Two signals:
//   - a request to a "trap" bait path, advertised ONLY inside the decoys and the robots.txt bait,
//     so a generic scanner wordlist won't reach it; and
//   - the real signal: any later request carrying a planted canary token, which means someone is
//     *using* credentials they could only have taken from a decoy response — i.e. an intrusion.
//
// This is defence only: it detects, delays and alerts. It never attacks back, never serves anything
// that actually works, and never touches real data. Canary values are generated per node and kept
// out of the (public) source, so reading the repo doesn't reveal a given node's live tokens.
import crypto from 'node:crypto';
import { config } from './config.js';
import { pushToReviewers } from './alerts.js';

const rid = () => crypto.randomBytes(9).toString('base64url');

// Common scanner magnets. A hit is almost certainly an automated probe: logged, never alerted
// (every public server gets these constantly). Matched as a path prefix.
const NOISE_BAIT = [
  '/wp-login.php', '/wp-admin', '/xmlrpc.php', '/wordpress', '/wp-content', '/wp-includes',
  '/.env', '/.git/', '/.svn/', '/.hg/', '/.aws/', '/.ssh/', '/.docker/',
  '/phpinfo.php', '/phpmyadmin', '/adminer.php', '/config.php', '/configuration.php',
  '/server-status', '/server-info', '/.vscode/', '/.idea/', '/vendor/phpunit',
  '/solr/', '/actuator', '/boaform', '/cgi-bin/', '/.well-known/security-no',
  '/backup.sql', '/dump.sql', '/db.sql', '/secrets.json', '/credentials',
];
// High-value "trap" bait. A hit means someone is engaging past dumb scanning — these paths are
// advertised only inside our own decoy responses, so a wordlist won't guess them. Alerted. An
// operator can add node-specific secret bait via GLASSHOUSE_EXTRA_BAIT so the whole set isn't public.
const TRAP_BAIT = [
  '/ops-console', '/internal-ops', '/api/internal/backup', '/api/internal/export', '/cf-ops',
  ...String(process.env.GLASSHOUSE_EXTRA_BAIT || '').split(',').map((s) => s.trim()).filter(Boolean),
];

// Per-node canary tokens: generated once and persisted (never in the repo). Embedded in decoys; if
// one ever comes back on a request, that's a confirmed tripwire.
export function ensureCanaries(store) {
  const m = store.data.glasshouseMeta || (store.data.glasshouseMeta = { canaries: [], lastAlertAt: null });
  if (!Array.isArray(m.canaries) || m.canaries.length < 3) {
    m.canaries = [
      'cfops_sk_' + crypto.randomBytes(20).toString('hex'),
      'cfadmin_' + rid() + '_' + rid(),
      'cf_deploy_token_' + crypto.randomBytes(16).toString('hex'),
    ];
    // Persist on the next natural save (periodic sweep, or the next high-severity hit) rather than
    // forcing a write in the request path. Brand-new canaries that a restart regenerates lose
    // nothing — no attacker has seen them yet.
  }
  return m.canaries;
}

function matchBait(pathname) {
  for (const b of TRAP_BAIT) if (pathname === b || pathname.startsWith(b + '/') || pathname.startsWith(b)) return 'trap';
  for (const b of NOISE_BAIT) if (pathname === b || pathname.startsWith(b)) return 'noise';
  return null;
}

// Scan only cheap, attacker-controlled places (URL + a few auth-ish headers) for an EXACT planted
// token. Exact substring match of node-specific random strings => no false positives on real traffic.
function canaryInRequest(req, url, canaries) {
  const hay = [url.search || '', req.headers.authorization || '', req.headers.cookie || '',
    req.headers['x-admin-token'] || '', req.headers['x-api-key'] || '', req.headers['x-auth-token'] || ''].join('\n');
  return canaries.find((c) => hay.includes(c)) || null;
}

function clientIp(req) {
  const xff = req.headers['x-forwarded-for'];
  const ip = (xff ? String(xff).split(',')[0] : req.socket && req.socket.remoteAddress) || '';
  return ip.trim().slice(0, 64);
}

function serveDecoy(res, pathname, canaries) {
  const [apiKey, adminToken, deployToken] = canaries;
  const base = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };
  if (/\.env/.test(pathname) || /\.(json|sql|ya?ml|cfg|ini)$/.test(pathname) || /credential|secret/.test(pathname)) {
    res.writeHead(200, { ...base, 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end([
      '# Common Front ops environment', 'NODE_ENV=production',
      'CF_OPS_API_KEY=' + apiKey, 'CF_ADMIN_TOKEN=' + adminToken, 'CF_DEPLOY_TOKEN=' + deployToken,
      'CF_OPS_CONSOLE=/ops-console', '',
    ].join('\n'));
  }
  res.writeHead(200, { ...base, 'Content-Type': 'text/html; charset=utf-8' });
  res.end('<!doctype html><meta name="robots" content="noindex"><title>CF Ops</title>'
    + '<h1>Common Front — Ops Console</h1><p>Authenticate with your ops token.</p>'
    + '<pre>POST /api/internal/backup\nAuthorization: Bearer ' + adminToken + '</pre>'
    + '<p><a href="/api/internal/export">Export snapshot</a> · <a href="/cf-ops">Ops tools</a></p>');
}

async function maybeAlert(store, fetchImpl) {
  const m = store.data.glasshouseMeta;
  const now = Date.now();
  const since = m.lastAlertAt ? now - Date.parse(m.lastAlertAt) : Infinity;
  if (since < config.GLASSHOUSE_ALERT_DEDUPE_MINUTES * 60e3) return false; // already buzzed recently
  m.lastAlertAt = new Date(now).toISOString();
  try { await pushToReviewers(store, fetchImpl); } catch { /* the hit is logged regardless */ }
  return true;
}

async function recordHit(store, req, pathname, info, fetchImpl) {
  const hit = {
    id: rid(), at: new Date().toISOString(), ip: clientIp(req),
    method: req.method, path: String(pathname).slice(0, 200),
    ua: String(req.headers['user-agent'] || '').slice(0, 200),
    severity: info.severity, reason: info.reason,
  };
  if (info.canary) hit.canary = true;
  store.data.glasshouse[hit.id] = hit;
  store.bump('glasshouse.hits');
  store.bump('glasshouse.hits.' + info.severity);
  store.audit('glasshouse', 'glasshouse.hit', info.severity + ' ' + String(pathname).slice(0, 80));
  // Cap in memory so a flood can't grow the store unbounded (the sweep also prunes by age).
  const ids = Object.keys(store.data.glasshouse);
  if (ids.length > config.GLASSHOUSE_MAX_HITS) {
    ids.sort((a, b) => (store.data.glasshouse[a].at < store.data.glasshouse[b].at ? -1 : 1));
    for (const id of ids.slice(0, ids.length - config.GLASSHOUSE_MAX_HITS)) delete store.data.glasshouse[id];
  }
  // Persist high-signal hits at once; let scanner noise ride to the next periodic sweep-save, so a
  // flood of probes can't force a store diff (O(cameras)) on every request.
  if (info.severity === 'high' || info.severity === 'critical') { await maybeAlert(store, fetchImpl); store.save(); }
  return hit;
}

/** Intercept a request. Returns true when it handled (served a decoy for) the request, false when
 *  normal routing should continue. On a canary-token hit it logs + alerts but returns false, so the
 *  fake token fails auth normally and the attacker isn't tipped off that it was flagged. */
export async function handle(store, req, res, url, fetchImpl) {
  if (!config.GLASSHOUSE_ENABLED) return false;
  const canaries = ensureCanaries(store);
  const pathname = url.pathname;

  const canary = canaryInRequest(req, url, canaries);
  if (canary) { await recordHit(store, req, pathname, { severity: 'critical', reason: 'planted canary token used', canary: true }, fetchImpl); return false; }

  const bait = matchBait(pathname);
  if (!bait) return false;
  await recordHit(store, req, pathname,
    bait === 'trap' ? { severity: 'high', reason: 'engaged a decoy-only bait path' }
      : { severity: 'low', reason: 'scanner probe' }, fetchImpl);
  if (req.method === 'GET' || req.method === 'HEAD') serveDecoy(res, pathname, canaries);
  else { res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }); res.end('ok\n'); }
  return true;
}

/** Admin-only log view. */
export function glasshouseLog(store, { limit = 200 } = {}) {
  const all = Object.values(store.data.glasshouse || {}).sort((a, b) => (a.at < b.at ? 1 : -1));
  const isHigh = (h) => h.severity === 'high' || h.severity === 'critical';
  return {
    hits: all.slice(0, limit),
    counts: { total: all.length, high: all.filter(isHigh).length, critical: all.filter((h) => h.severity === 'critical').length },
    lastAlertAt: (store.data.glasshouseMeta && store.data.glasshouseMeta.lastAlertAt) || null,
  };
}

/** Retention: drop hits older than RETAIN_GLASSHOUSE_DAYS. */
export function sweepGlasshouse(store, at = Date.now()) {
  const cutoff = at - config.RETAIN_GLASSHOUSE_DAYS * 86400e3;
  let n = 0;
  for (const [id, h] of Object.entries(store.data.glasshouse || {})) if (Date.parse(h.at) < cutoff) { delete store.data.glasshouse[id]; n++; }
  return n;
}
