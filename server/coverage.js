// SPDX-License-Identifier: AGPL-3.0-or-later
// Reviewer-coverage uptime — a privacy-clean record of WHEN at least one reviewer was on duty.
//
// The on-duty set itself (server/index.js `onDuty`) is memory-only and keyed by reviewer. This
// log stores ONLY transitions of the *staffed* boolean (0 <-> >=1 reviewers), never who. It can
// therefore never reveal which volunteer was on at any moment — subpoena-safe by construction —
// only that someone was. It powers an INTERNAL uptime stat for the reviewer rota; nothing here is
// published to the public app (a public coverage timeline would tell adversaries when screening is
// thin, so that remains a deliberate, separate policy decision — see docs/REVIEWER_COVERAGE.md).
//
// Entries: { at: <ms epoch>, on: <bool> }, append-only and pruned to COVERAGE_RETENTION_DAYS.
import { config } from './config.js';

const DAY = 86400e3;

/** Append a transition iff the staffed boolean actually changed. Returns true if it logged. */
export function recordCoverage(store, on, at = Date.now()) {
  const log = (store.data.coverageLog ||= []);
  on = !!on;
  const last = log[log.length - 1];
  if (last && last.on === on) return false;                 // no change — nothing to record
  const t = last ? Math.max(at, last.at) : at;              // never record out of order
  log.push({ at: t, on });
  return true;
}

/**
 * Uptime over each window ending at `now`: the fraction of wall-clock time >=1 reviewer was on.
 * Returns { [days]: { pct, staffedMs, windowMs } } for each requested window (default 1/7/30d).
 */
export function coverageStats(store, now = Date.now(), windows = [1, 7, 30]) {
  const log = store.data.coverageLog || [];
  const out = {};
  for (const days of windows) {
    const start = now - days * DAY;
    let on = false;
    for (const e of log) { if (e.at <= start) on = e.on; else break; }  // state at window start
    let staffedMs = 0, cursor = start;
    for (const e of log) {
      if (e.at <= start) continue;
      if (e.at >= now) break;
      if (on) staffedMs += e.at - cursor;
      cursor = e.at; on = e.on;
    }
    if (on) staffedMs += now - cursor;                       // open interval runs to now
    const windowMs = now - start;
    out[days] = { pct: windowMs ? Math.round((staffedMs / windowMs) * 1000) / 10 : 0, staffedMs, windowMs };
  }
  return out;
}

/** Drop entries older than the retention window, keeping the single anchor that defines the state
 *  at the window boundary (so uptime over the retained window stays correct). Returns # removed. */
export function pruneCoverage(store, now = Date.now(), retentionDays = config.COVERAGE_RETENTION_DAYS) {
  const log = store.data.coverageLog || [];
  if (log.length < 2) return 0;
  const cutoff = now - retentionDays * DAY;
  let anchor = -1;
  for (let i = 0; i < log.length; i++) { if (log[i].at <= cutoff) anchor = i; else break; }
  if (anchor <= 0) return 0;                                 // nothing redundant before the anchor
  store.data.coverageLog = log.slice(anchor);
  return anchor;
}

/**
 * A single lagged, aggregate uptime number for PUBLIC display: the staffed fraction over a window
 * that ENDS `lagHours` ago, so it never reflects the current day's live coverage (which would hand
 * adversaries a map of when screening is thin). Returns null until a full lagged window of history
 * exists — we don't publish a number we can't yet stand behind. { pct (rounded int), days }.
 */
export function publicCoverage(store, now = Date.now(), { lagHours = config.COVERAGE_PUBLIC_LAG_HOURS, windowDays = config.COVERAGE_PUBLIC_WINDOW_DAYS } = {}) {
  const log = store.data.coverageLog || [];
  const end = now - lagHours * 3600e3;
  const start = end - windowDays * DAY;
  if (!log.length || log[0].at > start) return null;      // less than a full lagged window of data
  const pct = coverageStats(store, end, [windowDays])[windowDays].pct;
  return { pct: Math.round(pct), days: windowDays };
}
