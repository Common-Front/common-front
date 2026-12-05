// SPDX-License-Identifier: AGPL-3.0-or-later
// Minimal translation layer. English is built in; other languages load from /i18n/<code>.json.
import EN from '/i18n/en.js';

// English is the source. Every other language, Spanish and French included, is a complete machine
// translation shown with an honest "not yet checked" banner (reviewed: false) until a native
// speaker verifies it — see docs/TRANSLATING.md and the translator call in the footer.
// Spanish and French were marked reviewed before; that is revoked until new strings are re-checked.
export const LANGS = [
  { code: 'en', name: 'English' },
  { code: 'es', name: 'Español', reviewed: false },
  { code: 'fr', name: 'Français', reviewed: false },
  { code: 'zh', name: '中文', reviewed: false },
  { code: 'ko', name: '한국어', reviewed: false },
  { code: 'vi', name: 'Tiếng Việt', reviewed: false },
  { code: 'ru', name: 'Русский', reviewed: false },
  { code: 'ar', name: 'العربية', dir: 'rtl', reviewed: false },
  { code: 'am', name: 'አማርኛ', reviewed: false },
  { code: 'tl', name: 'Tagalog', reviewed: false },
  { code: 'ur', name: 'اردو', dir: 'rtl', reviewed: false },
];

const escape = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let dict = EN;
let current = 'en';
// Values every string can use across the app. Set once the server's settings are known.
const globals = {};
export const setGlobals = (v) => Object.assign(globals, v);

export function t(key, vars = {}) {
  const s = dict[key] ?? EN[key] ?? key;
  const all = { ...globals, ...vars };
  return s.replace(/\{(_?\w+)\}/g, (_, k) => (k.startsWith('_') ? String(all[k] ?? '') : escape(all[k])));
}
/** Plain text (no HTML) version, for toasts, notifications and attributes. */
export const tt = (key, vars) => {
  const d = document.createElement('div'); d.innerHTML = t(key, vars); return d.textContent;
};
export const lang = () => current;

export function pickInitial() {
  let saved = null;
  try { saved = localStorage.getItem('cf-lang'); } catch {}
  if (saved && LANGS.some((l) => l.code === saved)) return saved;
  for (const pref of navigator.languages || [navigator.language || 'en']) {
    const base = pref.toLowerCase().split('-')[0];
    const map = { fil: 'tl' };
    const code = map[base] || base;
    if (LANGS.some((l) => l.code === code)) return code;
  }
  return 'en';
}

export async function setLang(code, remember = false) {
  const meta = LANGS.find((l) => l.code === code) || LANGS[0];
  if (meta.code === 'en') dict = EN;
  else {
    try { dict = await (await fetch(`/i18n/${meta.code}.json`, { cache: 'no-cache' })).json(); } catch { dict = EN; }
  }
  current = meta.code;
  document.documentElement.lang = meta.code;
  document.documentElement.dir = meta.dir || 'ltr';
  if (remember) { try { localStorage.setItem('cf-lang', meta.code); } catch {} }
  // static chrome in index.html
  document.querySelectorAll('[data-i18n]').forEach((el) => { el.innerHTML = t(el.dataset.i18n); });
  document.querySelectorAll('[data-i18n-title]').forEach((el) => { el.title = tt(el.dataset.i18nTitle); });
  // Honest notice for machine-translated languages that no native speaker has checked yet.
  const note = document.getElementById('xlate-note');
  if (note) {
    const unreviewed = meta.reviewed === false;
    note.hidden = !unreviewed;
    if (unreviewed) note.textContent = t('lang.unverified');
  }
}
/** True unless the current language is a machine translation not yet human-checked. */
export const reviewed = () => (LANGS.find((l) => l.code === current)?.reviewed) !== false;
