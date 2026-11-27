// SPDX-License-Identifier: AGPL-3.0-or-later
// Minimal translation layer. English is built in; other languages load from /i18n/<code>.json.
import EN from '/i18n/en.js';

export const LANGS = [
  { code: 'en', name: 'English' },
  { code: 'es', name: 'Español' },
  { code: 'zh', name: '中文（简体）' },
  { code: 'ko', name: '한국어' },
  { code: 'vi', name: 'Tiếng Việt' },
  { code: 'fr', name: 'Français' },
  { code: 'ar', name: 'العربية', dir: 'rtl' },
  { code: 'am', name: 'አማርኛ' },
  { code: 'tl', name: 'Tagalog' },
  { code: 'ur', name: 'اردو', dir: 'rtl' },
  { code: 'ru', name: 'Русский' },
];

const escape = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let dict = EN;
let current = 'en';
// Values every string can use, like {emergency}. Set once the server's settings are known.
const globals = { emergency: '911' };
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
}
