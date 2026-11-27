// SPDX-License-Identifier: AGPL-3.0-or-later
// Removes unnecessary identifying details from free text. Runs in the browser
// (so the reporter sees exactly what will be removed before submitting) and
// again on the server (so a modified client cannot skip it).
//
// It is deliberately aggressive: a false positive costs a word, a false negative
// can expose a person. Human reviewers still check every report.

// Case-insensitive match for words only, so name/plate tokens can stay case-sensitive.
const ci = (w) => w.replace(/[a-z]/g, (c) => `[${c}${c.toUpperCase()}]`);
const TITLES = ['officer', 'ofc\\.?', 'agent', 'deputy', 'trooper', 'sergeant', 'sgt\\.?', 'lieutenant', 'lt\\.?',
  'captain', 'capt\\.?', 'detective', 'det\\.?', 'chief', 'sheriff', 'mr\\.?', 'mrs\\.?', 'ms\\.?', 'dr\\.?',
  'named', 'name is', 'called', 'known as'].map(ci).join('|');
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
    replace: (m, word, sep, tok) => (/\\d/.test(tok) ? `${word}${sep}[plate removed]` : m),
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
  {
    type: 'name',
    label: 'personal name',
    // Titles followed by a capitalized name: "Officer Smith", "Agent J. Doe", "named Maria Lopez"
    re: new RegExp(`\\b(${TITLES})\\s+((?:[A-Z]\\.\\s*)?[A-Z][a-zA-Z'’-]+(?:\\s+[A-Z][a-zA-Z'’-]+)?)`, 'g'),
    replace: (m, title) => `${title} [name removed]`,
  },
];

/**
 * @param {string} text
 * @returns {{ text: string, redactions: {type:string,label:string,count:number}[] }}
 */
export function scrub(text) {
  if (typeof text !== 'string') return { text: '', redactions: [] };
  let out = text.normalize('NFKC').replace(/[\u0000-\u0008\u000B-\u001F\u007F\u200B-\u200F\u2028-\u202E]/g, '');
  const counts = new Map();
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
