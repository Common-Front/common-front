# Translations

The public app is available in English plus the 10 languages most spoken at home in the coverage area, based on Census language data for DC, Maryland and Northern Virginia:

| Code | Language | Direction | Review status |
|---|---|---|---|
| es | Español | LTR | Machine-translated, needs native review |
| zh | 中文（简体） | LTR | Machine-translated, needs native review |
| ko | 한국어 | LTR | Machine-translated, needs native review |
| vi | Tiếng Việt | LTR | Machine-translated, needs native review |
| fr | Français | LTR | Machine-translated, needs native review |
| ar | العربية | RTL | Machine-translated, needs native review |
| am | አማርኛ | LTR | Machine-translated, needs native review (**highest priority**: least reliable) |
| tl | Tagalog | LTR | Machine-translated, needs native review |
| ur | اردو | RTL | Machine-translated, needs native review |
| ru | Русский | LTR | Machine-translated, needs native review |

Many West African speakers in Maryland (Yoruba, Twi, Igbo) are served better by English or French than by a translation into any one of those languages. Persian, Hindi and Portuguese are the next candidates.

## What's translated

Every screen a reporter or viewer uses: home, live alerts, all five report steps, the receipt, the public record, summaries, My report, safety notices, and notifications. The **About** and **Terms** pages show a translated summary, followed by the full English text. Legal wording should be translated by a professional and reviewed by counsel before it's machine-translated. Reviewer-written summaries stay in English and are marked `lang="en"` for screen readers. The review console is English-only.

## How to review a language (about 2 hours per language)

1. Open `public/i18n/<code>.json` next to `public/i18n/en.js`.
2. Check **safety-critical strings first**: `home.safety`, `live.safety`, `r.safe`, `r.c1`–`r.c3`, `r.rule.*`, `r.ev.1`, `r.rv.notsent`, `rc.p`, `my.delete.*`, `terms.summary`. A mistranslation here can put someone at risk.
3. Keep every `{placeholder}` and every `<strong>`, `<em>` and `<a …>` tag exactly. Move them within the sentence if the grammar needs it.
4. Use plain, everyday language, the way a neighbour would explain it, not legal or bureaucratic register.
5. Run `node scripts/check-i18n.mjs`. It catches missing strings and broken placeholders or tags. CI runs it too.
6. Switch to the language in the app's language menu and go through a full test report on a phone.
7. Update the table above with the reviewer's name or handle (if they want credit) and the date.

## Adding a language

Copy `es.json` to `<code>.json`, translate it, add `{ code, name, dir }` to `LANGS` in `public/js/i18n.js`, and add the file to `SHELL` in `public/sw.js` so it works offline.
