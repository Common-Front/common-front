// SPDX-License-Identifier: AGPL-3.0-or-later
// One-time Phase 2a migration: give every existing camera a `sources` provenance map derived from
// its legacy `source`/`osmId` fields, so confidence tiers and future cross-referencing have a
// consistent shape to build on. Idempotent (skips cameras that already have `sources`). The read
// helpers already understand legacy records, so running this is safe at any time but not urgent.
//
//   set -a; . /etc/common-front/env; set +a
//   systemctl stop common-front
//   node scripts/migrate-camera-provenance.mjs
//   chown -R commonfront:commonfront "$DATA_DIR"
//   systemctl start common-front
import { openStore } from '../server/store.js';
import { migrateCameraProvenance } from '../server/cameras.js';

const store = openStore();
const n = migrateCameraProvenance(store);
store.save();
console.log(`provenance added to ${n} camera(s); ${Object.keys(store.data.cameras).length} total.`);
