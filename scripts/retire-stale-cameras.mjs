// SPDX-License-Identifier: AGPL-3.0-or-later
// Retire OSM cameras that have disappeared from OpenStreetMap — gated on the per-state seed
// manifest so a missed or partial seed can never mass-retire. DRY-RUN by default: it prints what
// WOULD be retired and changes nothing. Pass --apply to actually retire (status -> 'retired':
// hidden from the public map and counts, kept in the store, reviewer-verified + community exempt,
// and reinstated automatically if the camera reappears in a later seed).
//
//   DATA_DIR=/var/lib/common-front node scripts/retire-stale-cameras.mjs            # dry run
//   DATA_DIR=/var/lib/common-front node scripts/retire-stale-cameras.mjs --apply    # execute
//   ... --grace-days=2   (default 1)   --max-pct=0.5  (abort a state above this fraction)
import fs from 'node:fs';
import { openStore } from '../server/store.js';
import { buildStateIndex, findStaleCameras, retireCameras } from '../server/camera-qa.js';

const argv = process.argv.slice(2);
const apply = argv.includes('--apply');
const num = (flag, def) => { const a = argv.find((x) => x.startsWith(flag + '=')); return a ? Number(a.split('=')[1]) : def; };
const graceDays = num('--grace-days', 1);
const maxRetirePct = num('--max-pct', 0.5);

const boundaries = JSON.parse(fs.readFileSync(new URL('../geodata/us-states-boundaries.json', import.meta.url), 'utf8'));
const index = buildStateIndex(boundaries);
const store = openStore();
const res = findStaleCameras(store, index, { graceDays, maxRetirePct });

const n = (x) => (x ?? 0).toLocaleString('en-US');
console.log(`\n=== Common Front — stale-camera retirement (${apply ? 'APPLY' : 'DRY RUN'}) ===`);
console.log(`grace ${graceDays}d · per-state cap ${(maxRetirePct * 100).toFixed(0)}%\n`);

const withCands = Object.entries(res.perState).filter(([, r]) => r.candidates > 0).sort((a, b) => b[1].candidates - a[1].candidates);
if (withCands.length) {
  console.log('Stale candidates by state:');
  console.log('  ST   candidates / osm-published   (% of state)');
  for (const [st, r] of withCands) console.log(`  ${st.padEnd(3)} ${n(r.candidates).padStart(9)} / ${n(r.osmPublished).padStart(9)}   ${(r.pct * 100).toFixed(1)}%${r.pct > maxRetirePct ? '  << OVER CAP — skipped' : ''}`);
  console.log('');
}
if (res.skippedStates.length) {
  console.log(`SKIPPED (over the ${(maxRetirePct * 100).toFixed(0)}% cap — a partial seed is the likely cause; investigate, don't retire):`);
  for (const s of res.skippedStates) console.log(`  ${s.state}: ${n(s.candidates)} of ${n(s.osmPublished)} (${(s.pct * 100).toFixed(1)}%)`);
  console.log('');
}
const gatedTracked = res.gatedStates.filter((st) => res.perState[st] && res.perState[st].osmPublished);
if (gatedTracked.length) console.log(`Gated out (no confirmed-successful seed in the manifest yet): ${gatedTracked.sort().join(' ')}\n`);

console.log(`Total to retire: ${n(res.retire.length)}`);
if (!res.retire.length) {
  console.log('Nothing to retire. (Cameras need a seed-stamped lastSeen AND a newer successful seed of their state before they can be judged stale.)\n');
  process.exit(0);
}
if (!apply) {
  console.log('\nDRY RUN — nothing changed. Re-run with --apply to retire these cameras.\n');
  process.exit(0);
}
const did = retireCameras(store, res.retire, Date.now());
store.audit('cli', 'cameras.retire', String(did));
store.save();
console.log(`\nRetired ${n(did)} camera(s). They are hidden from the public map and counts, kept in the store, and will be reinstated if they reappear in a later seed.\n`);
