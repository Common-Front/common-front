# Copy guidelines

How Common Front writes. The goal is copy a frightened person can read fast and trust.
These rules apply to in-app strings (`public/i18n/*`), docs, and anything public-facing.

## Voice

- **Plain and calm.** Short words, short sentences. No hype, no jargon, no fear-mongering.
  Someone skimming on a phone, under stress, should understand on the first pass.
- **Solidarity, not authority.** We're neighbors looking out for each other, not a company
  or an agency. "We" and "your neighbors," not "users."
- **Safety first, always honest.** Never overstate what the app can do. Say plainly what's
  unconfirmed, what we can't do (we're not an emergency service), and what we don't collect.
- **Name the thing.** Say what something *does* in concrete terms — "raid & patrol alerts,"
  "know when ICE is near" — not vague gestures like "stay informed" or "near you" with no noun.
- **Never target people.** Copy is about agencies and organized groups, never private
  individuals. No language that could read as surveilling, confronting, or punishing anyone.

## Formatting

### Discrete labeled items get their own line — never inline ` · ` separators

A set of distinct, labeled items — contact methods, address blocks, anything that is really
a list of `label: value` pairs, or any line carrying long unbreakable tokens like emails or
URLs — must be **one item per line** (a `<br>`, or a real list/block), not strung together
with middots in a paragraph.

On a narrow screen an inline run wraps wherever it runs out of width — mid-item, right after a
label or an email — and the items smear together so you can't tell which value is which.

```
Bad:   General: a@x.app · Legal: l@x.app · Press: p@x.app
Good:  General: a@x.app
       Legal:   l@x.app
       Press:   p@x.app
```

Middots (` · `) are fine **only** for short, same-kind inline bits that won't wrap badly:
a stat line (`12 neighbors · 3 verified reports`), a terse meta line (`One tap · 10 seconds`),
or a row of short footer nav links. The moment an item has a label *and* a long value, or the
line would wrap mid-item, switch to one-per-line.

### No orphaned words

Never leave a single short word (or a stray fragment like `— or add yours.`) stranded alone
on the last line of a heading, link, button, or short text block. An orphan looks broken and
pulls the eye to the wrong place — bad in copy a stressed person is skimming.

Write so the final line carries at least two words. Keep link and headline text short enough
to wrap cleanly, and prefer phrasing that does not trail off into a two-word tail. When a tail
is unavoidable, bind the last two words with a non-breaking space (`&nbsp;`) so they wrap
together.

As a safety net, body text, cards, and the footer use CSS `text-wrap: pretty` (and headings
can use `text-wrap: balance`) so the renderer avoids short last lines — but write to avoid
orphans anyway; the CSS is a backstop, not a license to ignore the line.

### Other

- Sentence case for everything except proper nouns and the wordmark. No ALL-CAPS labels in body copy.
- Headline display type (Anton) is for heroes and section headers, not for running text.
- Keep CTAs to what happens on tap, in the user's words: "Report what you saw," "Get alerts for my area."
- Expand, don't abbreviate, when space allows — clarity over cleverness.
