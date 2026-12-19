// SPDX-License-Identifier: AGPL-3.0-or-later
// Minimal JSON-file store with atomic writes. Fine for a single small
// deployment and easy to audit; swap for PostgreSQL for anything larger.
// Evidence ciphertext lives in DATA_DIR/evidence/, never in the JSON file.

import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

const EMPTY = () => ({
  reports: {},     // id -> report
  evidence: {},    // id -> { id, reportId|summaryId, kind, mime, bytes, wrappedKey, ... }
  summaries: {},   // id -> public summary
  appeals: {},     // id -> appeal/dispute
  reviewers: {},   // username -> { username, role, passwordHash, active }
  sessions: {},    // tokenHash -> { username, expiresAt }
  holds: {},       // id -> legal hold
  alerts: {},      // id -> ephemeral real-time alert (deleted 24h after expiry)
  assemblies: {},  // id -> ephemeral commit-to-assemble bucket (F3 Phase 2); no identity, deleted 24h after expiry
  pushSubs: {},    // id -> { endpoint, regions[], createdAt, renewedAt }
  reviewerPushSubs: {}, // id -> { endpoint, keys, username, createdAt } — reviewer device push for the on-duty buzz
  volunteers: {},  // id -> reviewer application (contact details encrypted), short retention
  resourceSubmissions: {}, // id -> community resource suggestion awaiting review (default-deny)
  communityResources: {},  // id -> published, reviewer-verified community resource (public directory)
  cameras: {},     // id -> surveillance camera (ALPR/face/traffic/CCTV): OSM-seeded or community-submitted, reviewer-verified
  glasshouse: {},    // id -> glasshouse hit (attacker telemetry only, never user data; retained RETAIN_GLASSHOUSE_DAYS)
  denylist: { blockedNumbers: [], blockedDomains: [] }, // numbers/domains a reviewer flagged as malicious
  audit: [],       // { at, actor, action, target } — never content
  counters: {},    // transparency counters, e.g. { 'reports.received': 12 }
  subjects: null,  // admin-maintained agency/group lists
  record: {},      // verifiable public record: seq -> chained log entry (append-only, never pruned)
  recordMeta: { seq: 0, head: '0000000000000000000000000000000000000000000000000000000000000000', checkpoint: null, keys: [] },
  glasshouseMeta: { canaries: [], lastAlertAt: null }, // per-node canary tokens + last alert time (not in the repo)
  mirror: {},      // federation: read-only mirror of peers' records, keyed `${nodeId}:${seq}`
  mirrorMeta: {},  // nodeId -> { url, recordKey, seq, head, checkpoint, pinned, problems, lastPulledAt }
  coverageLog: [],  // reviewer-coverage uptime: [{ at, on }] staffed-boolean transitions only (no identities)
  seedManifest: {}, // state -> { at, status, scanned, added, updated, skipped }: last seed outcome per state (gates retirement)
});

export class Store {
  constructor(dir = config.DATA_DIR, { skipLoad = false } = {}) {
    this.dir = dir;
    this.file = path.join(dir, 'db.json');
    this.evidenceDir = path.join(dir, 'evidence');
    fs.mkdirSync(this.evidenceDir, { recursive: true, mode: 0o700 });
    this.data = EMPTY();
    if (!skipLoad && fs.existsSync(this.file)) {
      this.data = { ...EMPTY(), ...JSON.parse(fs.readFileSync(this.file, 'utf8')) };
    }
  }

  save() {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  bump(counter, n = 1) {
    this.data.counters[counter] = (this.data.counters[counter] || 0) + n;
  }

  audit(actor, action, target) {
    // 'public' audit entries (report.create, evidence.add, corrections, withdrawals, appeals,
    // disputes) are floored to STORE_TIME_ROUNDING_MINUTES so a timestamp kept for a year can't
    // identify a reporter via external connection logs (audit H4). Reviewer/admin actions keep the
    // exact time. SqliteStore.audit() calls super, so both stores get the same value.
    let at = new Date().toISOString();
    if (actor === 'public') { const w = config.STORE_TIME_ROUNDING_MINUTES * 60e3; at = new Date(Math.floor(Date.now() / w) * w).toISOString(); }
    this.data.audit.push({ at, actor, action, target });
  }

  evidencePath(id) {
    if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error('bad id');
    return path.join(this.evidenceDir, id + '.bin');
  }
  writeEvidence(id, buf) { fs.writeFileSync(this.evidencePath(id), buf, { mode: 0o600 }); }
  readEvidence(id) { return fs.readFileSync(this.evidencePath(id)); }
  /** Crypto-shred: drop the wrapped key first, then the ciphertext. */
  destroyEvidence(id) {
    const ev = this.data.evidence[id];
    if (ev) { ev.wrappedKey = null; delete this.data.evidence[id]; }
    try { fs.unlinkSync(this.evidencePath(id)); } catch { /* already gone */ }
  }
}

// =====================================================================================
// SQLite store (default when available: Node ≥ 22.13 ships node:sqlite).
// Same in-memory interface as Store, but writes are incremental and transactional,
// and it can make point-in-time backups that expire automatically.
// =====================================================================================
import { createRequire } from 'node:module';

const KEYED = ['reports', 'evidence', 'summaries', 'appeals', 'reviewers', 'sessions', 'holds', 'alerts', 'assemblies', 'pushSubs', 'reviewerPushSubs', 'volunteers', 'resourceSubmissions', 'communityResources', 'cameras', 'glasshouse', 'record', 'mirror'];

function loadSqlite() {
  try {
    const origEmit = process.emitWarning;
    process.emitWarning = (w, ...a) => (String(w).includes('SQLite') ? undefined : origEmit.call(process, w, ...a));
    const mod = createRequire(import.meta.url)('node:sqlite');
    process.emitWarning = origEmit;
    return mod;
  } catch { return null; }
}

export class SqliteStore extends Store {
  constructor(dir = config.DATA_DIR, sqlite = loadSqlite()) {
    super(dir, { skipLoad: true });
    this.dbFile = path.join(dir, 'common-front.sqlite');
    this.db = new sqlite.DatabaseSync(this.dbFile);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA secure_delete = ON;          -- overwrite deleted rows instead of leaving them in free pages
      CREATE TABLE IF NOT EXISTS docs (coll TEXT NOT NULL, id TEXT NOT NULL, doc TEXT NOT NULL, PRIMARY KEY (coll, id));
      CREATE TABLE IF NOT EXISTS audit (seq INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, actor TEXT, action TEXT, target TEXT);
      CREATE INDEX IF NOT EXISTS audit_at ON audit(at);
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);`);
    this.last = Object.fromEntries(KEYED.map((c) => [c, new Map()]));
    this.pendingAudit = [];
    this.lastMeta = {};
    this.#load();
    this.#migrateJson();
  }

  #load() {
    for (const row of this.db.prepare('SELECT coll, id, doc FROM docs').all()) {
      if (!this.data[row.coll]) continue;
      this.data[row.coll][row.id] = JSON.parse(row.doc);
      this.last[row.coll].set(row.id, row.doc);
    }
    this.data.audit = this.db.prepare('SELECT at, actor, action, target FROM audit ORDER BY seq').all().map((r) => ({ ...r }));
    for (const row of this.db.prepare('SELECT key, value FROM meta').all()) {
      this.data[row.key] = JSON.parse(row.value);
      this.lastMeta[row.key] = row.value;
    }
  }

  /** One-time import of a JSON-file store, then the plaintext file is removed. */
  #migrateJson() {
    if (!fs.existsSync(this.file)) return;
    const old = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    if (Object.values(this.last).some((m) => m.size)) throw new Error('Both db.json and a SQLite database exist; resolve manually');
    for (const k of Object.keys(old)) if (k in this.data) this.data[k] = old[k];
    this.pendingAudit = [...(old.audit || [])];
    this.save();
    fs.rmSync(this.file);
    console.log('[common-front] migrated db.json into SQLite and removed the JSON file');
  }

  audit(actor, action, target) {
    super.audit(actor, action, target);
    this.pendingAudit.push(this.data.audit.at(-1));
  }

  save() {
    const up = this.db.prepare('INSERT INTO docs (coll, id, doc) VALUES (?, ?, ?) ON CONFLICT(coll, id) DO UPDATE SET doc = excluded.doc');
    const del = this.db.prepare('DELETE FROM docs WHERE coll = ? AND id = ?');
    this.db.exec('BEGIN');
    try {
      for (const c of KEYED) {
        const seen = new Set();
        for (const [id, obj] of Object.entries(this.data[c])) {
          seen.add(id);
          const doc = JSON.stringify(obj);
          if (this.last[c].get(id) !== doc) { up.run(c, id, doc); this.last[c].set(id, doc); }
        }
        for (const id of [...this.last[c].keys()]) if (!seen.has(id)) { del.run(c, id); this.last[c].delete(id); }
      }
      const ins = this.db.prepare('INSERT INTO audit (at, actor, action, target) VALUES (?, ?, ?, ?)');
      for (const e of this.pendingAudit) ins.run(e.at, e.actor, e.action, String(e.target ?? ''));
      this.pendingAudit = [];
      // Mirror retention: the sweep drops old audit entries from memory; drop them on disk too.
      const oldest = this.data.audit[0]?.at;
      if (oldest) this.db.prepare('DELETE FROM audit WHERE at < ?').run(oldest); else this.db.exec('DELETE FROM audit');
      for (const k of ['counters', 'subjects', 'denylist', 'recordMeta', 'glasshouseMeta', 'mirrorMeta', 'coverageLog', 'seedManifest']) {
        const v = JSON.stringify(this.data[k]);
        if (this.lastMeta[k] !== v) {
          this.db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v);
          this.lastMeta[k] = v;
        }
      }
      this.db.exec('COMMIT');
    } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }

  /**
   * Point-in-time copy of the database (not the evidence files). Old copies are deleted
   * after `keepDays`, so a deletion is complete everywhere within the retention period
   * plus keepDays. Evidence ciphertext is intentionally not backed up.
   */
  backup(keepDays = config.BACKUP_RETENTION_DAYS) {
    const dir = path.join(this.dir, 'backups');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const name = `db-${new Date().toISOString().replace(/[:.]/g, '-')}.sqlite`;
    const target = path.join(dir, name);
    this.db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
    fs.chmodSync(target, 0o600);
    let pruned = 0;
    for (const f of fs.readdirSync(dir)) {
      const p = path.join(dir, f);
      if (Date.now() - fs.statSync(p).mtimeMs > keepDays * 86400e3) { fs.rmSync(p); pruned++; }
    }
    return { file: target, pruned };
  }
}

/** Prefer SQLite; fall back to the JSON file store on older Node versions. */
export function openStore(dir = config.DATA_DIR) {
  const sqlite = process.env.STORE === 'json' ? null : loadSqlite();
  if (sqlite) return new SqliteStore(dir, sqlite);
  console.warn('[common-front] node:sqlite unavailable; using the JSON file store (fine for testing, not for production)');
  return new Store(dir);
}
