// SPDX-License-Identifier: AGPL-3.0-or-later
// All tunable policy lives here so it can be reviewed in one place.
// Every value can be overridden by an environment variable of the same name.

const num = (name, dflt) => {
  const v = process.env[name];
  return v === undefined ? dflt : Number(v);
};

export const config = {
  PORT: num('PORT', 8080),
  // Bind address. Loopback by default so the app is never exposed on a public
  // interface; Caddy proxies to it locally. Set HOST=0.0.0.0 only if you really need it.
  HOST: process.env.HOST || '127.0.0.1',
  DATA_DIR: process.env.DATA_DIR || new URL('../data/', import.meta.url).pathname,

  // ---- Deployment identity -------------------------------------------------
  PUBLIC_ORIGIN: process.env.PUBLIC_ORIGIN || 'https://commonfront.app',
  CONTACT_ADMIN: process.env.CONTACT_ADMIN || 'admin@commonfront.app',
  CONTACT_LEGAL: process.env.CONTACT_LEGAL || 'legal@commonfront.app',
  CONTACT_PRESS: process.env.CONTACT_PRESS || 'pr@commonfront.app',
  CONTACT_DONATE: process.env.CONTACT_DONATE || 'donate@commonfront.app',
  CONTACT_VOLUNTEER: process.env.CONTACT_VOLUNTEER || 'volunteer@commonfront.app',

  // ---- Local details --------------------------------------------------------
  // A guide to recording laws where this copy runs. The default covers the US.
  RECORDING_GUIDE_URL: process.env.RECORDING_GUIDE_URL || 'https://www.rcfp.org/reporters-recording-guide/',

  // ---- Donations (links only; no payment data ever touches this server) -------
  // Leave blank to hide an option. Set these in /etc/common-front/env.
  DONATE_OPEN_COLLECTIVE_URL: process.env.DONATE_OPEN_COLLECTIVE_URL || '',
  DONATE_XMR: process.env.DONATE_XMR || '',   // Monero address
  DONATE_BTC: process.env.DONATE_BTC || '',   // Bitcoin address

  // ---- Coverage area ----------------------------------------------------------
  // Nationwide by default: the box spans the 50 states. "south,west,north,east" in degrees.
  // Reports outside are refused politely. An operator can narrow it with SERVICE_AREA in the env.
  SERVICE_AREA: (process.env.SERVICE_AREA || '18.0,-170.0,72.0,-66.0').split(',').map(Number),
  SERVICE_AREA_NAME: process.env.SERVICE_AREA_NAME || 'the United States',
  SERVICE_JURISDICTIONS: (process.env.SERVICE_JURISDICTIONS || 'US-AL,US-AK,US-AZ,US-AR,US-CA,US-CO,US-CT,US-DE,US-DC,US-FL,US-GA,US-HI,US-ID,US-IL,US-IN,US-IA,US-KS,US-KY,US-LA,US-ME,US-MD,US-MA,US-MI,US-MN,US-MS,US-MO,US-MT,US-NE,US-NV,US-NH,US-NJ,US-NM,US-NY,US-NC,US-ND,US-OH,US-OK,US-OR,US-PA,US-RI,US-SC,US-SD,US-TN,US-TX,US-UT,US-VT,US-VA,US-WA,US-WV,US-WI,US-WY').split(','),
  // Map's empty-state view (before any area is watched): the lower 48, so a new user isn't zoomed out over the Pacific. "south,west,north,east".
  MAP_HOME: (process.env.MAP_HOME || '24.4,-125.0,49.4,-66.9').split(',').map(Number),

  // ---- Federation (phase 2) ---------------------------------------------------
  // How often this node pulls and re-verifies peer records (minutes). Mirroring is read-only
  // and runs only if the registry lists other active nodes. Set MIRROR_ENABLED=0 to disable.
  MIRROR_INTERVAL_MINUTES: num('MIRROR_INTERVAL_MINUTES', 15),

  // ---- Conservative defaults until a lawyer has reviewed the deployment --------
  // Publishing even redacted photos carries privacy and copyright risk. Off by default.
  PUBLISH_IMAGES: process.env.PUBLISH_IMAGES === '1',

  // 32-byte master key (hex) used to wrap per-file evidence keys. REQUIRED in production.
  MASTER_KEY_HEX: process.env.MASTER_KEY_HEX || '',

  // ---- Location coarsening -------------------------------------------------
  // Geohash precision stored for reports (6 ≈ 1.2 km x 0.6 km cell).
  REPORT_GEOHASH_PRECISION: num('REPORT_GEOHASH_PRECISION', 6),
  // Geohash precision shown publicly (5 ≈ 4.9 km x 4.9 km cell).
  PUBLIC_GEOHASH_PRECISION: num('PUBLIC_GEOHASH_PRECISION', 5),
  // Incident times are stored rounded to this many minutes.
  TIME_ROUNDING_MINUTES: num('TIME_ROUNDING_MINUTES', 15),
  // Public ARRIVAL times (report/upload/correction/withdrawal/appeal/dispute submission, and
  // 'public' audit entries) are floored to this window, so an exact server-arrival timestamp can't
  // be matched against carrier/ISP/host connection logs to identify a reporter (audit H4). Logic
  // that needs the real time (claim staleness, sessions, holds) and the incident time are separate.
  STORE_TIME_ROUNDING_MINUTES: num('STORE_TIME_ROUNDING_MINUTES', 240),

  // ---- Publication ----------------------------------------------------------
  // Minimum delay between the incident and public visibility. This is what makes
  // the public map historical documentation rather than an operational alert feed.
  PUBLISH_DELAY_HOURS: num('PUBLISH_DELAY_HOURS', 24),
  // Corroboration window: other firsthand reports within this many hours and the
  // same or adjacent cell count as candidate corroboration.
  CORROBORATION_WINDOW_HOURS: num('CORROBORATION_WINDOW_HOURS', 3),

  // ---- Real-time alerts -------------------------------------------------------
  // Alerts are a separate, ephemeral channel from the delayed public record.
  ALERT_CELL_PRECISION: num('ALERT_CELL_PRECISION', 5),          // ≈4.9 km cells
  ALERT_WINDOW_MINUTES: num('ALERT_WINDOW_MINUTES', 30),         // reports this close in time merge
  ALERT_MIN_REPORTS: num('ALERT_MIN_REPORTS', 2),                // independent reports to auto-alert
  ALERT_MAX_REPORT_AGE_MINUTES: num('ALERT_MAX_REPORT_AGE_MINUTES', 60), // older reports never alert
  ALERT_TTL_MINUTES: num('ALERT_TTL_MINUTES', 120),              // alerts disappear after this
  // ---- Commit-to-assemble (F3 Phase 2): proactive lawful-assembly formation. ----
  // Independent 'I'll show up' commits in a coarse cell + window; at the threshold an
  // UNCONFIRMED 'forming' signal surfaces for a reviewer to confirm or kill. Higher bar than
  // a report alert (honeypot risk). Commits are memory-only, area-scoped, never tied to a person.
  ASSEMBLY_MIN_COMMITS: num('ASSEMBLY_MIN_COMMITS', 5),           // independent commits to surface a forming assembly
  ASSEMBLY_WINDOW_NOW_MIN: num('ASSEMBLY_WINDOW_NOW_MIN', 120),   // 'right now' window length
  ASSEMBLY_WINDOW_HOURS_MIN: num('ASSEMBLY_WINDOW_HOURS_MIN', 300), // 'next few hours'
  ASSEMBLY_WINDOW_EVENING_MIN: num('ASSEMBLY_WINDOW_EVENING_MIN', 600), // 'this evening / later today'
  // Push subscriptions are filed under a very coarse region (3 ≈ 156 km cells) so the
  // server never learns which neighbourhood a subscriber watches. The device filters finely.
  PUSH_REGION_PRECISION: num('PUSH_REGION_PRECISION', 3),

  // ---- Surge capacity (see docs/LOAD_TESTING.md) ----------------------------
  // Max concurrent live-alert (SSE) connections before the server sheds load with a
  // 503 + Retry-After, instead of running to the systemd MemoryMax and being OOM-killed
  // (which drops every open stream at once). Raise after load-testing shows the real ceiling.
  MAX_STREAMS: num('MAX_STREAMS', 15000),
  // Most a single connection may hold at once, so one source can't take every slot and starve the
  // alert feed (audit M6). Generous for shared/NAT'd networks; raise it where many users share an IP.
  MAX_STREAMS_PER_SOURCE: num('MAX_STREAMS_PER_SOURCE', 100),
  // Clients reconnect with jittered backoff; the server also advertises a jittered retry,
  // so a restart doesn't bring everyone back in the same instant (a thundering herd that
  // could re-crash the just-restarted process).
  SSE_RETRY_MIN_MS: num('SSE_RETRY_MIN_MS', 3000),
  SSE_RETRY_MAX_MS: num('SSE_RETRY_MAX_MS', 15000),
  // Web-push fan-out goes out in batches of this many at a time, so one alert to a large
  // area doesn't open thousands of outbound connections at once.
  PUSH_FANOUT_CONCURRENCY: num('PUSH_FANOUT_CONCURRENCY', 150),
  // Home-page counts. Shown as they are below 10, rounded down to tens above that. Raise these
  // floors to hide the line until the numbers are bigger.
  PULSE_MIN_WATCHING: num('PULSE_MIN_WATCHING', 0),
  PULSE_MIN_VERIFIED: num('PULSE_MIN_VERIFIED', 0),
  PUSH_SUBSCRIPTION_DAYS: num('PUSH_SUBSCRIPTION_DAYS', 90),
  VAPID_SUBJECT: process.env.VAPID_SUBJECT || `mailto:${process.env.CONTACT_ADMIN || 'admin@commonfront.app'}`,

  // ---- Retention (days) -----------------------------------------------------
  RETAIN_RAW_EVIDENCE_DAYS: num('RETAIN_RAW_EVIDENCE_DAYS', 14),
  RETAIN_EVIDENCE_AFTER_CLOSE_DAYS: num('RETAIN_EVIDENCE_AFTER_CLOSE_DAYS', 7),
  RETAIN_UNPUBLISHED_REPORT_DAYS: num('RETAIN_UNPUBLISHED_REPORT_DAYS', 30),
  RETAIN_SOURCE_TEXT_AFTER_PUBLISH_DAYS: num('RETAIN_SOURCE_TEXT_AFTER_PUBLISH_DAYS', 90),
  RETAIN_APPEALS_DAYS: num('RETAIN_APPEALS_DAYS', 365),
  RETAIN_AUDIT_DAYS: num('RETAIN_AUDIT_DAYS', 365),
  LEGAL_HOLD_MAX_DAYS: num('LEGAL_HOLD_MAX_DAYS', 180),
  SWEEP_INTERVAL_MINUTES: num('SWEEP_INTERVAL_MINUTES', 60),
  COVERAGE_RETENTION_DAYS: num('COVERAGE_RETENTION_DAYS', 90),  // reviewer-coverage uptime log (server/coverage.js)
  COVERAGE_PUBLIC_WINDOW_DAYS: num('COVERAGE_PUBLIC_WINDOW_DAYS', 30),  // public lagged-aggregate window
  COVERAGE_PUBLIC_LAG_HOURS: num('COVERAGE_PUBLIC_LAG_HOURS', 24),      // ending this many hours ago, never live
  // Database backups (SQLite store). Deleted after this many days, so anything removed by
  // the retention policy is gone from backups too within this window.
  // Reviewer volunteer applications: deleted this many days after they arrive, or
  // RETAIN_VOLUNTEER_AFTER_DECISION_DAYS after an admin accepts or declines, whichever is first.
  RETAIN_VOLUNTEER_DAYS: num('RETAIN_VOLUNTEER_DAYS', 90),
  RETAIN_VOLUNTEER_AFTER_DECISION_DAYS: num('RETAIN_VOLUNTEER_AFTER_DECISION_DAYS', 14),
  // Surveillance-camera map layer (ALPR/Flock, face recognition, traffic enforcement, CCTV).
  // Community submissions awaiting review are dropped after this many days; rejected ones too.
  RETAIN_CAMERA_PENDING_DAYS: num('RETAIN_CAMERA_PENDING_DAYS', 60),
  RETAIN_CAMERA_REJECTED_DAYS: num('RETAIN_CAMERA_REJECTED_DAYS', 30),
  CAMERA_DEDUPE_METERS: num('CAMERA_DEDUPE_METERS', 30), // a new point this close to a same-type one is a duplicate
  // Cameras cover a wider area than live alerts: a surveillance map is useful nationwide, while the
  // alert/coverage model stays regional. Default envelope: CONUS + Alaska, Hawaii, Puerto Rico.
  CAMERA_AREA: (process.env.CAMERA_AREA || '17.5,-170.0,72.0,-64.5').split(',').map(Number),
  CAMERA_AREA_NAME: process.env.CAMERA_AREA_NAME || 'the United States',
  CAMERA_MAX_RESULTS: num('CAMERA_MAX_RESULTS', 4000), // cap on points returned per /api/cameras request

  // White-hat glasshouse + canary tripwire (server/glasshouse.js). Defence only: detect, log, alert.
  GLASSHOUSE_ENABLED: (process.env.GLASSHOUSE_ENABLED ?? '1') !== '0',
  RETAIN_GLASSHOUSE_DAYS: num('RETAIN_GLASSHOUSE_DAYS', 30),
  GLASSHOUSE_MAX_HITS: num('GLASSHOUSE_MAX_HITS', 2000),
  GLASSHOUSE_ALERT_DEDUPE_MINUTES: num('GLASSHOUSE_ALERT_DEDUPE_MINUTES', 60),
  BACKUP_RETENTION_DAYS: num('BACKUP_RETENTION_DAYS', 7),
  BACKUP_INTERVAL_HOURS: num('BACKUP_INTERVAL_HOURS', 24),

  // ---- Abuse controls -------------------------------------------------------
  MAX_REPORTS_PER_SOURCE_PER_DAY: num('MAX_REPORTS_PER_SOURCE_PER_DAY', 5),
  // Community resource suggestions (see docs/CONTRIBUTING_RESOURCES.md). Default-deny for new orgs:
  // nothing a submitter sends is published until two reviewers confirm it against sources — except a
  // unique trusted-orgs match, which auto-stages with the unverified badge (RESOURCE_AUTOVERIFY).
  RESOURCE_MIN_SOURCES: num('RESOURCE_MIN_SOURCES', 2),          // authoritative sources a submission must cite
  RESOURCE_MIN_SOURCES_HOTLINE: num('RESOURCE_MIN_SOURCES_HOTLINE', 3), // a phone hotline is the highest-harm case
  // Volume-anomaly pre-screen: more than this many pending suggestions from one source key
  // (or naming one region) flags the queue for a poisoning attempt and holds the extras.
  RESOURCE_ANOMALY_PENDING_PER_SOURCE: num('RESOURCE_ANOMALY_PENDING_PER_SOURCE', 3),
  RESOURCE_ANOMALY_PENDING_PER_REGION: num('RESOURCE_ANOMALY_PENDING_PER_REGION', 12),
  // Automated pre-verification (server/verify.js): a clean, non-duplicate, unflagged suggestion that
  // uniquely matches the authoritative trusted-orgs dataset is auto-staged with the UNVERIFIED badge,
  // pending a human spot-check. Kill switch (set to '0' to route everything to the full queue) and the
  // window after which an unconfirmed auto-staged entry auto-expires out of the public directory.
  RESOURCE_AUTOVERIFY: process.env.RESOURCE_AUTOVERIFY !== '0',
  RESOURCE_AUTOSTAGE_EXPIRE_DAYS: num('RESOURCE_AUTOSTAGE_EXPIRE_DAYS', 7),
  // Rejected/flagged suggestions are kept this long (so a reviewer can see history and
  // dedupe resubmissions), then swept. Published community resources are kept until retracted.
  RETAIN_RESOURCE_SUBMISSION_DAYS: num('RETAIN_RESOURCE_SUBMISSION_DAYS', 120),
  RESOURCE_REVERIFY_DAYS: num('RESOURCE_REVERIFY_DAYS', 180),  // nudge reviewers to re-check a published resource after this long
  MAX_EVIDENCE_BYTES: num('MAX_EVIDENCE_BYTES', 25 * 1024 * 1024),
  MAX_EVIDENCE_FILES_PER_REPORT: num('MAX_EVIDENCE_FILES_PER_REPORT', 3),
  POW_DIFFICULTY_BITS: num('POW_DIFFICULTY_BITS', 18),
  // Reviewer sessions (audit H5). A session ends at whichever comes first: no activity for
  // REVIEWER_IDLE_TIMEOUT_HOURS, or REVIEWER_SESSION_MAX_DAYS since login regardless of activity.
  // Opening raw evidence needs a fresh authenticator code, which unlocks it for
  // REVIEWER_EVIDENCE_UNLOCK_MINUTES; after that, the next raw open asks for a new code.
  REVIEWER_IDLE_TIMEOUT_HOURS: num('REVIEWER_IDLE_TIMEOUT_HOURS', 8),
  REVIEWER_SESSION_MAX_DAYS: num('REVIEWER_SESSION_MAX_DAYS', 7),
  REVIEWER_EVIDENCE_UNLOCK_MINUTES: num('REVIEWER_EVIDENCE_UNLOCK_MINUTES', 10),
  DUTY_PRESENCE_MINUTES: num('DUTY_PRESENCE_MINUTES', 15),       // on-duty reviewer counts as reachable if seen within this (or has a live push sub)
  REVIEWER_PUSH_TTL_MINUTES: num('REVIEWER_PUSH_TTL_MINUTES', 30),
  // Reviewer two-factor: required by default in production.
  REQUIRE_TOTP: process.env.REQUIRE_TOTP ? process.env.REQUIRE_TOTP === '1' : process.env.NODE_ENV === 'production',
  // Per-connection limits (memory only, keyed by the daily-rotating source key).
  LIMITS: {
    pow: [120, 3600e3], status: [120, 3600e3], push: [30, 3600e3], dispute: [5, 86400e3], evidence: [20, 3600e3], volunteer: [3, 86400e3], v1: [3600, 3600e3], // public read API: generous per-connection cap, throttles bulk scraping
    login: [10, 600e3], // per-connection cap on sign-in attempts; failures also throttle the source (audit M2)
    resource: [6, 86400e3], // community resource suggestions + dispute reports, per connection per day
    camera: [10, 86400e3], // community surveillance-camera submissions, per connection per day
  },
};

// Subject categories. A report must be about an organization's conduct, never
// about a private individual. Admins maintain these lists in data/subjects.json;
// these are only seed values. Every hate-group entry must cite a public source.
export const SEED_SUBJECTS = {
  // Grouped for the picker. Public institutions only.
  agencies: [
    // Federal
    { id: 'ice', group: 'Federal', label: 'U.S. Immigration and Customs Enforcement (ICE)' },
    { id: 'cbp', group: 'Federal', label: 'U.S. Customs and Border Protection (CBP)' },
    { id: 'fbi', group: 'Federal', label: 'Federal Bureau of Investigation (FBI)' },
    { id: 'us-marshals', group: 'Federal', label: 'U.S. Marshals Service' },
    { id: 'atf', group: 'Federal', label: 'Bureau of Alcohol, Tobacco, Firearms and Explosives (ATF)' },
    { id: 'dea', group: 'Federal', label: 'Drug Enforcement Administration (DEA)' },
    { id: 'us-park-police', group: 'Federal', label: 'U.S. Park Police' },
    { id: 'us-capitol-police', group: 'Federal', label: 'U.S. Capitol Police' },
    { id: 'secret-service', group: 'Federal', label: 'U.S. Secret Service' },
    { id: 'fps', group: 'Federal', label: 'Federal Protective Service' },
    { id: 'national-guard', group: 'Federal', label: 'National Guard (any state or DC)' },
    { id: 'military', group: 'Federal', label: 'Active-duty military' },
    { id: 'other-federal', group: 'Federal', label: 'Other federal agency' },
    // State or local — generic roles that apply in every state. The reporter's
    // area supplies the state; the specific department can be named in
    // "Markings" or the description when the reporter saw it.
    { id: 'state-police', group: 'State or local', label: 'State police or highway patrol' },
    { id: 'county-sheriff', group: 'State or local', label: "County sheriff's office" },
    { id: 'local-police', group: 'State or local', label: 'City, town, or county police' },
    { id: 'transit-police', group: 'State or local', label: 'Transit or transportation police' },
    { id: 'campus-police', group: 'State or local', label: 'Campus, school, or hospital police' },
    { id: 'corrections', group: 'State or local', label: 'Corrections, jail, or probation officers' },
    { id: 'other-state-local', group: 'State or local', label: 'Other state or local agency' },
    // Fallbacks
    { id: 'other-government', group: 'Other', label: 'Other government agency' },
    { id: 'unknown-official', group: 'Other', label: 'Unidentified, appeared official' },
  ],
  // Intentionally empty: an operator must add entries with a citation
  // (e.g. a court record or a recognized research organization's listing).
  groups: [],
};

export const CATEGORIES = [
  { id: 'use-of-force', label: 'Use of force' },
  { id: 'detention-arrest', label: 'Detention or arrest' },
  { id: 'search-entry', label: 'Search or entry' },
  { id: 'intimidation', label: 'Intimidation or threats' },
  { id: 'surveillance', label: 'Visible surveillance of a gathering' },
  { id: 'unidentified-agents', label: 'Agents without visible identification' },
  { id: 'hate-rally', label: 'Organized hate rally or march' },
  { id: 'hate-flyering', label: 'Hate flyers, graffiti, or banners' },
  { id: 'harassment', label: 'Organized harassment' },
  { id: 'other', label: 'Other' },
];

export const DIRECTIONS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW', 'stationary', 'unknown'];
export const SIZE_BUCKETS = ['1', '2-5', '6-10', '11-25', '26-50', '51-100', '100+', 'unknown'];
export const VEHICLE_BUCKETS = ['0', '1', '2-5', '6-10', '10+', 'unknown'];
export const EQUIPMENT = [
  'uniforms-marked', 'uniforms-unmarked', 'tactical-gear', 'face-coverings',
  'visible-firearms', 'less-lethal', 'marked-vehicles', 'unmarked-vehicles',
  'flags-banners', 'shields', 'drones', 'other',
];
