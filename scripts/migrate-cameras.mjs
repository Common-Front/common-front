// SPDX-License-Identifier: AGPL-3.0-or-later
// Copy the `cameras` collection from a staging store into the live store, so a bulk seed that ran
// against a different DATA_DIR can be published without re-downloading. Only the cameras collection
// is touched. Restart the service afterwards so it loads the points.
//
//   SRC=/root/common-front/data/common-front.sqlite \
//   DATA_DIR=/var/lib/common-front \
//   node scripts/migrate-cameras.mjs
//   systemctl restart common-front
import { DatabaseSync } from 'node:sqlite';
const SRC = process.env.SRC;
const DST = (process.env.DATA_DIR || '') + '/common-front.sqlite';
if (!SRC || !process.env.DATA_DIR) { console.error('Set SRC (staging sqlite) and DATA_DIR (live store dir).'); process.exit(1); }
const src = new DatabaseSync(SRC, { readOnly: true });
const dst = new DatabaseSync(DST);
const rows = src.prepare("SELECT id, doc FROM docs WHERE coll = 'cameras'").all();
const ins = dst.prepare("INSERT INTO docs (coll, id, doc) VALUES ('cameras', ?, ?) ON CONFLICT(coll, id) DO UPDATE SET doc = excluded.doc");
dst.exec('BEGIN'); for (const r of rows) ins.run(r.id, r.doc); dst.exec('COMMIT');
const n = dst.prepare("SELECT COUNT(*) c FROM docs WHERE coll = 'cameras'").get().c;
console.log(`migrated ${rows.length} cameras into ${DST}; live store now has ${n}`);
