// SPDX-License-Identifier: AGPL-3.0-or-later
// Checks every translation against English: same keys, same {placeholders}, same HTML tags.
import fs from 'node:fs';
const EN = (await import('../public/i18n/en.js')).default;
const dir = new URL('../public/i18n/', import.meta.url);
const ph = (s) => (s.match(/\{_?\w+\}/g) || []).sort().join(',');
const tags = (s) => (s.match(/<\/?[a-z]+/g) || []).sort().join(',');
let bad = 0;
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) {
  let d;
  try { d = JSON.parse(fs.readFileSync(new URL(f, dir), 'utf8')); } catch (e) { console.log(`${f}: invalid JSON: ${e.message}`); bad++; continue; }
  const missing = Object.keys(EN).filter((k) => !(k in d));
  const extra = Object.keys(d).filter((k) => !(k in EN));
  const phBad = Object.keys(EN).filter((k) => k in d && ph(EN[k]) !== ph(d[k]));
  const tagBad = Object.keys(EN).filter((k) => k in d && tags(EN[k]) !== tags(d[k]));
  const problems = [...missing.map((k) => `missing ${k}`), ...extra.map((k) => `extra ${k}`), ...phBad.map((k) => `placeholders ${k}`), ...tagBad.map((k) => `markup ${k}`)];
  console.log(`${f}: ${problems.length ? problems.join('; ') : 'ok'} (${Object.keys(d).length} strings)`);
  bad += problems.length;
}
process.exit(bad ? 1 : 0);
