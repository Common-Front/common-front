// SPDX-License-Identifier: AGPL-3.0-or-later
// Voice lint for en.js — flags copy that drifts from the de-paternalized voice documented in
// docs/COPY_GUIDELINES.md: instructive "do not / avoid / never go / confront" phrasing, and
// combat/fighting metaphors. It is a REVIEW AID, not an auto-fixer: a reviewer decides. The
// ALLOW list below exempts legitimate know-your-rights legal instructions and privacy/opsec
// guidance, where "don't ..." is correct and protective (ACLU-standard rights), not a lecture.
//
//   node scripts/voice-lint.mjs            report candidates (always exit 0)
//   node scripts/voice-lint.mjs --strict   exit 1 if any candidate remains (for CI, once tuned)
import { readFileSync } from 'node:fs';

const EN = (await import('../public/i18n/en.js')).default;
const strict = process.argv.includes('--strict');

// Legitimate: KYR legal rights, privacy, and opsec instructions. Matched as case-insensitive
// substrings of the VALUE (robust to key renames). Edit this list as the copy evolves.
const ALLOW = [
  // Know-your-rights legal instructions (ACLU-standard; "don't ..." is the correct advice)
  'give up your passcode', 'open the door', 'talk through the closed door',
  'sign anything', 'false papers', 'remain silent', "don't run", 'run, don', 'resist —',
  "don't interfere", 'do not interfere', 'onto private property', 'record license plates',
  'record a private conversation', 'physically block', "don't physically", 'block anyone',
  'delete footage', 'delete your', 'never lie', 'orders you must follow', 'you must follow',
  // Privacy / opsec guidance (protective, not a lecture)
  "wouldn't want stored", "don't email", 'do not email', "don't include", 'do not add',
  'do not have to', "don't have to", "we don't have", "data we don't", "don't keep",
  "don't use them to decide",
  // Benign contractions / intended framing (not instructive at all)
  "don't agree", 'avoid the raids',
  // Software-license obligation (AGPL), not user-facing safety copy
  'publish any changes', 'you must publish',
  // Commit-to-assemble: the no-obstruction stance states plainly what the app never coordinates (required by the legal posture)
  'no blocking, no confronting', 'blocking, confronting, or interfering',
];

// Drift patterns.
const INSTRUCT = /\b(do not|don'?t|avoid|never go|stay away|you should|you must|make sure you|be careful not|refrain from|confronts?|confronting|confronted)\b/gi;
const COMBAT = /\b(fights?|fighting|battles?|warfare|war|enemies|enemy|attacks?|attacking|defeats?|defeated|combat|front ?lines?|troops|army|weaponi[sz])\b/gi;

const allowed = (v) => ALLOW.some((p) => v.toLowerCase().includes(p.toLowerCase()));
const strip = (s) => String(s).replace(/<[^>]+>/g, ''); // ignore HTML tags

let instruct = [], combat = [];
for (const [k, raw] of Object.entries(EN)) {
  const v = strip(raw);
  if (allowed(v)) continue;
  const im = [...v.matchAll(INSTRUCT)].map((m) => m[0]);
  const cm = [...v.matchAll(COMBAT)].map((m) => m[0]);
  if (im.length) instruct.push({ k, hits: [...new Set(im)], v });
  if (cm.length) combat.push({ k, hits: [...new Set(cm)], v });
}

const show = (title, rows) => {
  console.log(`\n── ${title} (${rows.length}) ──`);
  for (const r of rows) {
    const snip = r.v.length > 90 ? r.v.slice(0, 90) + '…' : r.v;
    console.log(`  ${r.k}  [${r.hits.join(', ')}]`);
    console.log(`      "${snip}"`);
  }
};

console.log(`Voice lint — ${Object.keys(EN).length} keys scanned (allow-list: ${ALLOW.length} exemptions)`);
show('Instructive phrasing — inform, don\'t instruct?', instruct);
show('Combat / fighting metaphors', combat);
console.log(`\n${instruct.length + combat.length} candidate(s). Review each: legitimate KYR/privacy/opsec → add to ALLOW; a lecture or metaphor → reword.`);
if (strict && (instruct.length + combat.length)) process.exit(1);
