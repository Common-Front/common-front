// SPDX-License-Identifier: AGPL-3.0-or-later
// Persist a seed-run manifest (NDJSON produced by seed-cameras.sh) into the store, keyed by state.
// Written once per seed into the live store (seed-cameras.sh calls this for you). Idempotent:
// re-running with the same file just rewrites the same per-state outcomes.
//
//   DATA_DIR=/var/lib/common-front node scripts/write-seed-manifest.mjs /path/to/seed-manifest.ndjson
import fs from 'node:fs';
import { openStore } from '../server/store.js';
import { applySeedManifest } from '../server/cameras.js';

const file = process.argv[2] || process.env.SEED_MANIFEST_OUT;
if (!file || !fs.existsSync(file)) {
  console.error('seed manifest file not found (pass a path or set SEED_MANIFEST_OUT).');
  process.exit(1);
}
const store = openStore();
const n = applySeedManifest(store, fs.readFileSync(file, 'utf8'));
store.save();
console.log(`seed manifest: recorded ${n} state outcome(s); ${Object.keys(store.data.seedManifest).length} state(s) tracked.`);
