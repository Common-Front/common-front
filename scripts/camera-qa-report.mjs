// SPDX-License-Identifier: AGPL-3.0-or-later
// Camera data QA report (read-only). Assigns every published camera to a US state, tallies
// coverage by type + confidence, runs an integrity scan, and compares the nationwide ALPR
// total against published baselines. Does NOT modify the store.
//
//   set -a; . /etc/common-front/env; set +a
//   node scripts/camera-qa-report.mjs            # human-readable report
//   node scripts/camera-qa-report.mjs --json     # machine-readable JSON
import fs from 'node:fs';
import { openStore } from '../server/store.js';
import { buildStateIndex, scanCameras, ALPR_BASELINES, alprBaselineBand } from '../server/camera-qa.js';

const asJson = process.argv.includes('--json');
const boundaries = JSON.parse(fs.readFileSync(new URL('../geodata/us-states-boundaries.json', import.meta.url), 'utf8'));
const index = buildStateIndex(boundaries);
const store = openStore();
const res = scanCameras(store.data.cameras || {}, index);

if (asJson) { console.log(JSON.stringify(res, null, 2)); process.exit(0); }

const n = (x) => (x ?? 0).toLocaleString('en-US');
const pct = (a, b) => (b ? ((a / b) * 100).toFixed(1) : '0.0') + '%';
const TYPES = ['alpr', 'cctv', 'traffic', 'face', 'other'];

console.log('\n=== Common Front — camera data QA ===');
console.log(`boundaries: ${boundaries.source} (tol ${boundaries.tolDeg}°, generated ${boundaries.generated})`);
console.log(`\nTotals: ${n(res.total)} records, ${n(res.published)} published\n`);

console.log('By type (published):');
for (const t of TYPES) if (res.byType[t]) console.log(`  ${t.padEnd(8)} ${n(res.byType[t]).padStart(9)}  ${pct(res.byType[t], res.published)}`);
console.log('');

const band = alprBaselineBand();
console.log(`ALPR total: ${n(res.alpr.count)}  [${res.alpr.band}] — ${res.alpr.note}`);
console.log(`  published baselines: ${band.low.toLocaleString()}–${band.high.toLocaleString()}`);
for (const b of ALPR_BASELINES) console.log(`    · ${b.name}: ${b.low ? `${b.low.toLocaleString()}–${b.high.toLocaleString()}` : b.count.toLocaleString()}`);
console.log('');

console.log('By confidence (published):');
console.log(`  reviewer-verified ${n(res.byConfidence.reviewerVerified).padStart(9)}  ${pct(res.byConfidence.reviewerVerified, res.published)}`);
console.log(`  corroborated      ${n(res.byConfidence.corroborated).padStart(9)}  ${pct(res.byConfidence.corroborated, res.published)}`);
console.log(`  single-source     ${n(res.byConfidence.single).padStart(9)}  ${pct(res.byConfidence.single, res.published)}`);
console.log('');

const ig = res.integrity;
console.log('Integrity:');
console.log(`  invalid coordinates:        ${n(ig.invalidCoords.length)}${ig.invalidCoords.length ? '  e.g. ' + ig.invalidCoords.slice(0, 3).join(', ') : ''}`);
console.log(`  exact-coordinate dup groups: ${n(ig.exactDupGroups)} (${n(ig.exactDupExtra)} redundant cameras)`);
console.log(`  tight clusters (~11m cells): ${n(ig.tightClusterCells)} cells holding ${n(ig.tightClusterCameras)} cameras`);
console.log(`  outside US boundaries:      ${n(res.unassigned)}  ${pct(res.unassigned, res.published)}`);
console.log('');

const rows = Object.entries(res.perState).sort((a, b) => b[1].total - a[1].total);
const assigned = rows.reduce((s, [, r]) => s + r.total, 0);
console.log(`Per-state coverage (${rows.length} states with cameras; ${n(assigned)} assigned, ${n(res.unassigned)} unassigned):`);
console.log('  ST     total     alpr    cctv traffic   corrob  verified');
for (const [st, r] of rows) {
  console.log(`  ${st.padEnd(3)} ${n(r.total).padStart(9)} ${n(r.byType.alpr || 0).padStart(8)} ${n(r.byType.cctv || 0).padStart(7)} ${n(r.byType.traffic || 0).padStart(7) } ${n(r.byConfidence.corroborated).padStart(8)} ${n(r.byConfidence.reviewerVerified).padStart(9)}`);
}
console.log('');

// Coverage flags: states (of the 50 + DC) with zero cameras or zero ALPR.
const ALL = Object.keys(boundaries.states);
const missing = ALL.filter((s) => !res.perState[s]);
const noAlpr = ALL.filter((s) => res.perState[s] && !(res.perState[s].byType.alpr));
if (missing.length) console.log(`FLAG — states with NO cameras (${missing.length}): ${missing.sort().join(' ')}`);
if (noAlpr.length) console.log(`FLAG — states with cameras but NO ALPR (${noAlpr.length}): ${noAlpr.sort().join(' ')}`);
if (!missing.length && !noAlpr.length) console.log('No coverage gaps: every state has at least one ALPR camera.');
console.log('');
