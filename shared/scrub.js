// SPDX-License-Identifier: AGPL-3.0-or-later
// Removes unnecessary identifying details from free text. Runs in the browser
// (so the reporter sees exactly what will be removed before submitting) and
// again on the server (so a modified client cannot skip it).
//
// It is deliberately aggressive: a false positive costs a word, a false negative
// can expose a person. Human reviewers still check every report.

import { GIVEN, SURNAME } from './names.js';

// Case-insensitive match for words only, so name/plate tokens can stay case-sensitive.
const ci = (w) => w.replace(/[a-z]/g, (c) => `[${c}${c.toUpperCase()}]`);
const PLATE_WORDS = ['plates?', 'tags?', 'license plate', 'license', 'registration'].map(ci).join('|');

const RULES = [
  {
    type: 'email',
    label: 'email address',
    re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
    replace: '[email removed]',
  },
  {
    type: 'url',
    label: 'link',
    re: /\bhttps?:\/\/\S+|\bwww\.\S+/gi,
    replace: '[link removed]',
  },
  {
    type: 'coordinates',
    label: 'precise coordinates',
    re: /-?\d{1,3}\.\d{3,}\s*[,;\s]\s*-?\d{1,3}\.\d{3,}/g,
    replace: '[coordinates removed]',
  },
  {
    type: 'ssn',
    label: 'ID number',
    re: /\b\d{3}-\d{2}-\d{4}\b/g,
    replace: '[ID number removed]',
  },
  {
    type: 'phone',
    label: 'phone number',
    re: /(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{3}\)|\b\d{3})[\s.-]?\d{3}[\s.-]?\d{4}\b/g,
    replace: '[phone removed]',
  },
  {
    type: 'badge',
    label: 'badge or personnel number',
    re: /\b(badge|star|shield|employee|personnel|serial|id)\s*(?:no\.?|num(?:ber)?|#)?\s*[:#]?\s*[A-Z]{0,2}-?\d{2,}\b/gi,
    replace: (m, word) => `${word} [number removed]`,
  },
  {
    type: 'badge',
    label: 'badge or personnel number',
    re: /(^|\s)#\s?\d{2,}\b/g,
    replace: (m, pre) => `${pre}[number removed]`,
  },
  {
    type: 'address',
    label: 'street address',
    re: /\b\d{1,6}\s+(?:[NSEW]\.?\s+)?(?:[A-Z][a-z]+\s+){1,3}(?:St|Street|Ave|Avenue|Rd|Road|Blvd|Boulevard|Dr|Drive|Ln|Lane|Ct|Court|Way|Pl|Place|Ter|Terrace|Pkwy|Parkway|Hwy|Highway|Cir|Circle)\b\.?(?:\s*(?:Apt|Unit|Suite|#)\s*\w+)?/g,
    replace: '[street address removed]',
  },
  {
    type: 'plate',
    label: 'license plate',
    // Context form: "plate ABC 1234", "tag: 7XYZ123"
    re: new RegExp(`\\b(${PLATE_WORDS})(\\s*(?:number|no\\.?|#)?\\s*[:#]?\\s*)([A-Za-z0-9]{1,4}[ -]?[A-Za-z0-9]{1,5})\\b`, 'g'),
    replace: (m, word, sep, tok) => (/\d/.test(tok) ? `${word}${sep}[plate removed]` : m),
  },
  {
    type: 'plate',
    label: 'license plate',
    // Bare uppercase letter+digit token of plate length, e.g. ABC1234, 7ABC123, ABC-123.
    re: /\b([A-Z0-9]{1,4})[- ]?([A-Z0-9]{2,5})\b/g,
    replace: (m, a, b) => {
      const s = a + b;
      if (s.length < 5 || s.length > 8) return m;
      if (!/\d/.test(s) || !/[A-Z]/.test(s)) return m;
      // Leave things like "ICE 2026" or "AR 15": a word followed by a year/number.
      if (/^[A-Z]+$/.test(a) && /^\d+$/.test(b) && m.includes(' ')) return m;
      return '[plate removed]';
    },
  },
  {
    type: 'handle',
    label: 'social media handle',
    re: /(^|[\s(])@[A-Za-z0-9_.]{2,}/g,
    replace: (m, pre) => `${pre}[handle removed]`,
  },
];

// --- Names -------------------------------------------------------------------
// Names are the hardest identifier: a title/cue in front ("Officer Smith",
// "named Maria Lopez") makes them easy, but a bare "Maria Lopez said ..." —
// including lowercase — has no such flag. We catch those with two dictionary hits
// (a known given name beside a known surname), which is a strong enough signal to
// fire without redacting ordinary capitalized words. A single bare name that is
// also a common word, with no cue and no surname beside it, is left for reviewers.

// Words that introduce a name; the token(s) after them are treated as a name
// whatever their case ("named maria", "agent Garcia", "goes by ...").
const CUES = new Set([
  'officer', 'ofc', 'agent', 'agents', 'deputy', 'trooper', 'sergeant', 'sgt',
  'lieutenant', 'lt', 'captain', 'capt', 'detective', 'det', 'corporal', 'cpl',
  'commander', 'marshal', 'chief', 'sheriff', 'constable', 'warden',
  'mr', 'mrs', 'ms', 'mx', 'mdm', 'madam', 'dr', 'prof',
  'named', 'aka', 'alias', 'called', 'nicknamed',
]);

// Capitalized words that are NOT surnames even next to a given name: places,
// civic/landmark words, directions, time words, and agency terms. Guards the
// "capitalized given + capitalized next" rule so "Grace Church", "Mason County",
// "April Rally" are left alone.
const PLACE = new Set([
  'street', 'st', 'avenue', 'ave', 'road', 'rd', 'boulevard', 'blvd', 'drive', 'lane',
  'court', 'way', 'place', 'terrace', 'parkway', 'highway', 'circle', 'plaza', 'square',
  'park', 'gate', 'center', 'centre', 'hall', 'county', 'city', 'town', 'village',
  'station', 'building', 'tower', 'bridge', 'river', 'lake', 'creek', 'grove', 'ridge',
  'point', 'harbor', 'bay', 'beach', 'island', 'fort', 'mount', 'valley', 'hills',
  'heights', 'springs', 'gardens', 'mall', 'school', 'college', 'university', 'church',
  'temple', 'mosque', 'hospital', 'clinic', 'library', 'market', 'store', 'house',
  'north', 'south', 'east', 'west', 'side', 'downtown', 'uptown', 'hill', 'lane', 'pike', 'row',
  'saint', 'san', 'santa', 'los', 'las', 'el', 'del', 'de', 'la',
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august',
  'september', 'october', 'november', 'december',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
  'police', 'sheriff', 'ice', 'cbp', 'fbi', 'dea', 'atf', 'dhs', 'swat', 'pd',
  'department', 'agency', 'office', 'division', 'unit', 'precinct', 'federal',
  'national', 'state', 'county', 'rally', 'march', 'protest', 'group', 'crew',
]);

// Given names that are also everyday English words: allowed to match beside a real
// surname (rule 2), but never used to start a "capitalized pair" guess (rule 3).
const STOP = new Set([
  'mark', 'jack', 'grace', 'hope', 'faith', 'joy', 'will', 'may', 'june', 'april',
  'art', 'drew', 'chase', 'hunter', 'mason', 'major', 'rose', 'dawn', 'ray', 'earl',
  'rich', 'young', 'long', 'angel', 'victor', 'sunny', 'summer', 'daisy', 'ivy', 'sky',
]);

const letters = (s) => s.replace(/[^\p{L}]/gu, '');

function scrubNames(text) {
  const WORD = /[\p{L}][\p{L}'’.-]*/gu;
  const toks = [];
  let m;
  while ((m = WORD.exec(text)) !== null) toks.push({ raw: m[0], i: m.index, end: m.index + m[0].length });
  const n = toks.length;
  if (!n) return { text, count: 0 };
  const letr = toks.map((t) => letters(t.raw));
  const low = letr.map((l) => l.toLowerCase());
  const cap = toks.map((t) => /^\p{Lu}/u.test(t.raw));
  const acr = letr.map((l) => l.length >= 2 && l === l.toUpperCase());
  const red = new Array(n).fill(false);
  let count = 0;

  const given = (k) => k >= 0 && k < n && GIVEN.has(low[k]);
  const surname = (k) => k >= 0 && k < n && SURNAME.has(low[k]);
  // A token that could be part of a name: capitalized, or a dictionary name,
  // but never an all-caps acronym (ICE, CBP) or a place/time/agency word.
  const nameLike = (k) => k >= 0 && k < n && !acr[k] && !PLACE.has(low[k]) && (cap[k] || given(k) || surname(k));

  const takeAfter = (start) => {
    let j = start;
    let took = 0;
    while (j < n && took < 3 && nameLike(j)) { red[j] = true; took++; j++; }
    if (took) count++;
    return took ? j : start;
  };

  // A detected name greedily absorbs a run of following name tokens (cap 3) so
  // full names — first, middle, surname — go together and the surname is never left.
  const extendFrom = (start) => {
    let j = start;
    let took = 0;
    while (j < n && took < 3 && nameLike(j)) { red[j] = true; took++; j++; }
    count++;
    return j;
  };

  let i = 0;
  while (i < n) {
    if (red[i]) { i++; continue; }
    const w = low[i];
    const nxt = i + 1 < n ? low[i + 1] : '';
    // 1a) Multi-word cues: "name is/was X", "known as X", "goes by X", "identified as/himself X".
    if ((w === 'name' && (nxt === 'is' || nxt === 'was')) ||
        (w === 'known' && nxt === 'as') ||
        (w === 'goes' && nxt === 'by') ||
        (w === 'identified' && (nxt === 'as' || nxt === 'himself' || nxt === 'herself' || nxt === 'themselves' || nxt === 'themself'))) {
      i = takeAfter(i + 2); continue;
    }
    // 1b) Single-word cue (officer, agent, named, Mr, ...).
    if (CUES.has(w)) { i = takeAfter(i + 1); continue; }
    // 2) Uncued given + surname, any case ("maria lopez", "John Smith").
    if (given(i) && surname(i + 1) && !acr[i] && !acr[i + 1] && !PLACE.has(nxt)) {
      i = extendFrom(i); continue;
    }
    // 3) Uncued capitalized given + capitalized next word (unknown surname),
    //    e.g. "Maria Kowalski". Not for common-word given names, not before a place word.
    if (cap[i] && given(i) && !STOP.has(low[i]) && cap[i + 1] && !acr[i + 1] &&
        !PLACE.has(nxt) && !CUES.has(nxt)) {
      i = extendFrom(i); continue;
    }
    i++;
  }

  if (!count) return { text, count: 0 };
  let out = '';
  let p = 0;
  let k = 0;
  while (k < n) {
    if (red[k]) {
      out += text.slice(p, toks[k].i) + '[name removed]';
      let e = k;
      while (e + 1 < n && red[e + 1] && /^\s*$/.test(text.slice(toks[e].end, toks[e + 1].i))) e++;
      // Keep a sentence-ending period after a real word; an initial's dot (one letter) stays in.
      let endPos = toks[e].end;
      if (letr[e].length >= 2) endPos = toks[e].i + toks[e].raw.replace(/\.+$/, '').length;
      p = endPos;
      k = e + 1;
    } else { k++; }
  }
  out += text.slice(p);
  return { text: out, count };
}

/**
 * @param {string} text
 * @returns {{ text: string, redactions: {type:string,label:string,count:number}[] }}
 */
export function scrub(text) {
  if (typeof text !== 'string') return { text: '', redactions: [] };
  let out = text.normalize('NFKC').replace(/[\u0000-\u0008\u000B-\u001F\u007F\u200B-\u200F\u2028-\u202E]/g, '');
  const counts = new Map();
  // Names first, so later rules see clean placeholders rather than raw name tokens.
  const nm = scrubNames(out);
  if (nm.count) { counts.set('name', { type: 'name', label: 'personal name', count: nm.count }); out = nm.text; }
  for (const rule of RULES) {
    out = out.replace(rule.re, (...args) => {
      const replacement = typeof rule.replace === 'function' ? rule.replace(...args) : rule.replace;
      if (replacement !== args[0]) {
        const k = rule.type;
        counts.set(k, { type: k, label: rule.label, count: (counts.get(k)?.count || 0) + 1 });
      }
      return replacement;
    });
  }
  return { text: out.trim(), redactions: [...counts.values()] };
}

/** True if text still contains something the scrubber would remove. */
export function hasIdentifiers(text) {
  return scrub(text).redactions.length > 0;
}
