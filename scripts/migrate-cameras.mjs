// SPDX-License-Identifier: AGPL-3.0-or-later
// Publish cameras from a staging store into the live store, idempotently and safely.
//
// A bulk seed runs against a private staging DATA_DIR (so it never contends with the running
// server). This copies its cameras into the live store, deduplicated by OSM id — and by
// coordinate+type for points that carry no id — and INSERT-ONLY: it never deletes or overwrites a
// camera already in the live store, so community submissions and reviewer decisions (verified or
// rejected) are preserved. Re-running is a no-op for points already published.
//
// Restart the service afterwards so it loads the new points (seed-cameras.sh does this for you):
//
//   SRC=/path/to/staging/common-front.sqlite \
//   DATA_DIR=/var/lib/common-front \
//   node scripts/migrate-cameras.mjs
import { DatabaseSync } from 'node:sqlite';

const SRC = process.env.SRC;
const DST = (process.env.DATA_DIR || '') + '/common-front.sqlite';
if (!SRC || !process.env.DATA_DIR) {
  console.error('Set SRC (staging sqlite file) and DATA_DIR (live store dir).');
  process.exit(1);
}

const src = new DatabaseSync(SRC);
const dst = new DatabaseSync(DST);
const coordKey = (c) => Number(c.lat).toFixed(6) + ',' + Number(c.lon).toFixed(6) + '|' + c.type;

// Index what the live store already holds, so the copy is insert-only and idempotent.
const liveOsm = new Set();
const liveCoord = new Set();
for (const r of dst.prepare("SELECT doc FROM docs WHERE coll='cameras'").all()) {
  const c = JSON.parse(r.doc);
  if (c.osmId != null) liveOsm.add(String(c.osmId));
  liveCoord.add(coordKey(c));
}

const stageRows = src.prepare("SELECT id, doc FROM docs WHERE coll='cameras'").all();
const ins = dst.prepare("INSERT OR IGNORE INTO docs (coll, id, doc) VALUES ('cameras', ?, ?)");
let added = 0, skipped = 0;
dst.exec('BEGIN');
for (const r of stageRows) {
  const c = JSON.parse(r.doc);
  const ck = coordKey(c);
  const dup = (c.osmId != null && liveOsm.has(String(c.osmId))) || liveCoord.has(ck);
  if (dup) { skipped++; continue; }
  ins.run(r.id, r.doc);
  if (c.osmId != null) liveOsm.add(String(c.osmId));
  liveCoord.add(ck);
  added++;
}
dst.exec('COMMIT');
dst.exec('PRAGMA wal_checkpoint(TRUNCATE)');

const n = dst.prepare("SELECT COUNT(*) c FROM docs WHERE coll='cameras'").get().c;
console.log(`published: added ${added}, skipped ${skipped} already-present (of ${stageRows.length} staged); live store now has ${n} cameras.`);
