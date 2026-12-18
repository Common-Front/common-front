# Copy guidelines

How Common Front writes. The goal is copy a frightened person can read fast and trust.
These rules apply to in-app strings (`public/i18n/*`), docs, and anything public-facing.

## Every claim must be true in the code (highest priority)

A person may make safety decisions based on these words. A false or overstated privacy/security
claim is the most dangerous thing we can ship. So:

- **Verify every privacy, security, data, or retention claim against the actual code before writing
  or changing it.** If the code doesn't do it, don't say it — not even aspirationally.
- **Say where a protection happens — on-device and server-side are different promises.** Today:
  location is coarsened on the device and photo EXIF is stripped on the device (both before upload);
  typed text is *flagged* on the device but *removed on the server* before storage (not stripped on
  the device); faces in photos are blacked out by reviewers before anything is published. Never claim
  the phone does what the server or a reviewer does.
- **Minimal, not magical.** Emphasize how little we collect — but never say "zero data", "we collect
  nothing", or "nothing is sent". We do receive the report (coarsened), any optional evidence, and
  the connection address (HMAC-hashed in memory, never stored). Accurate framing: "as little as
  possible", "no account, no name, no precise location", "nothing that identifies you".
- **Don't overstate decentralization or seizure-resistance.** Each community runs a real server that
  can be seized; the honest claim is the *design* (independent local copies, no company, no central
  service holding everyone's data) plus the backed-up, independently verifiable public record.
- **Numbers come from `server/config.js`.** Retention, delays and distances must match it (currently:
  publish delay 24 h, alerts expire after 2 h, raw evidence 14 days). Prefer the `{days}` / `{h}`
  placeholders over hard-coded numbers so copy can't drift from config.
- **When in doubt, under-claim.** A modest true statement beats an impressive false one.
- **Cross-check every copy change against the code — always, not just privacy claims.** Before
  shipping any string (coverage, features, how it works, numbers, who runs it), confirm the code
  actually does what it says. Stale or aspirational copy — a coverage area that has changed, a
  feature not yet built — is a dishonest, misleading claim even when the drift is unintentional.
  If you can't verify it in the code, don't ship it.

### Audit copy after every major change (highest priority)

A **major change** is any PR that adds, removes, renames, or reworks a user-facing feature, page,
or flow. When you ship one, audit the *whole app's* copy — not only the strings you touched —
because a change in the code silently makes copy elsewhere stale or incomplete:

1. **Stale references.** Grep `public/i18n/` and `docs/` for the old feature's name, label, and
   verbs. A removed feature still described, or an old name for a renamed one, is a false claim.
2. **Missing mentions.** Re-read the self-describing surfaces — home (`home.*`), How it works
   (`how.*`), About (`about.*`), the Stay Safe / Resist doors (`door.*`), Share (`share.*`) and
   Install (`install.*`) — and reflect a new flagship capability where it belongs. Favor the right
   surface over every surface: a line on every page re-creates the overwhelm we fight. About carries
   the full description; home and How stay lean. **Keep these updates subtle and non-disruptive**
   unless a change is explicitly meant to be prominent — reflect a new capability in a clause or a
   line, never rewrite a working section around it.
3. **Voice.** Run `node scripts/voice-lint.mjs` and resolve any new candidates.
4. **Translations.** When you change an English string materially, delete that key from each
   `public/i18n/*.json` so non-English users fall back to the current English instead of stale
   localized text, and flag it for the next translation sweep. Never leave a translation that
   contradicts the English.
5. **Verify.** `node scripts/check-i18n.mjs` must pass.

(Added 2026-12-18, after the detention vault, the surveillance-camera map, and the move to
offline-on-phone KYR shipped without the About page being updated to reflect them.)

## Every cited source must be real, referenceable, and fact-checked (highest priority)

People will call these numbers and trust these organizations in an emergency. A fabricated,
wrong, or stale contact is a direct safety failure. So every external source we put in the app
or its docs — an organization, phone number, hotline, SMS line, URL, directory, or any resource
we name — must clear this bar before it ships:

- **Real and independently verifiable.** The organization and the exact contact must exist and be
  possible for anyone to look up. Never invent, guess, approximate, or "reconstruct" a number,
  name, or URL. If you cannot point someone else to where it came from, it does not go in.
- **At least two current, citable sources.** Confirm every number against two or more independent,
  recent sources — the organization's own site plus a second (reputable news, an official `.gov`
  page, or a maintained national directory). One source is not enough. Prefer official and
  first-party sources over aggregators; prefer recent over old.
- **Fact-checked, not copied on faith.** A number appearing in a directory is a starting point, not
  proof. Check it against a second source and sanity-check it (e.g., the area code matches the
  state/region). An entry's own claim about itself is not verification.
- **Wrong or conflicting data is dropped, not shown.** If sources disagree on the digits, a number
  looks wrong (an area code that doesn't match the region, or a number copied from another entry), or
  you have real reason to doubt it, leave it out entirely. (This caught a New Haven line listed as
  both `220-` and `854-`, neither a Connecticut area code — replaced with the well-sourced ULA line
  `475-323-9413` — and a Wyoming entry that was actually Colorado's hotline number.)
- **Plausible single-source entries may be shown, but only marked unverified.** A real, plausible
  contact from one current source may be included *only* with the unverified trust signifier (the
  caution-yellow marker), so the reader sees the lower confidence at a glance. Entries confirmed by
  two or more sources carry the verified signifier (the blue shield). Never show an unverified entry
  without the marker, and never mark something verified on a single source. A state with no plausible
  entry at all stays on the national fallback — that is honest, not a gap to paper over.
- **Record provenance.** Every resource file carries a `verified` date and a `sources` list, and
  every data entry is traceable to those sources. Re-verify on a schedule — numbers change, and an
  unverified old number is treated as unconfirmed, not as fact.
- **No lower bar for being helpful.** Wanting fuller coverage never justifies a shakier source.
  Fewer, verified contacts beat more, uncertain ones.

## Plain speech by default; technical detail is opt-in (highest priority)

The default reader is a frightened person with no technical or legal background. Write for them.
Jargon that makes someone feel they need expertise to stay safe is a safety failure, not a detail.

- **Default copy is plain; technical copy is a choice the reader makes.** Anything shown *without*
  the reader asking for the technical view must be plain language. Protocol names, acronyms, and
  crypto/security/legal terms (AES-256-GCM, HMAC, Ed25519, proof-of-work, VAPID, geohash, hash chain,
  subpoena vs. warrant, and the like) never appear in default copy.
- **Keep the two separate, and make the switch deliberate.** Technical detail lives only behind an
  explicit control the reader turns on — the Plain / Technical toggle is the model. It is never the
  default, never auto-shown, and never mixed into a plain paragraph. Seeing jargon is always a choice.
- **Plain copy stands on its own.** A plain sentence never relies on the technical view to make sense.
  The technical view adds depth for those who want it; it is never required to understand the promise.
- **The two views stay comparable in length.** Plain and Technical cover the same ground at
  different depth; neither should dwarf the other. If the Technical list runs several times longer
  than the Plain summary, either the Plain copy is underwritten — expand it to carry the real gist,
  not a thin version — or the Technical copy has sprawled, and should be tightened and merged. Aim
  for the Plain summary to be at least half the length of the Technical view; a plain reader who
  never flips the toggle still deserves the whole promise. (Added after the privacy Plain summary
  ran ~40 words against ~280 in the Technical list — a 7× gap that left the default view thin.)
- **Translate the meaning, don't drop it.** When a technical fact matters to a layperson, say what it
  does *for them*, not how it's built:
  - "each file is locked with its own key; delete the key and the file is gone for good" — not AES-256-GCM / crypto-shredding
  - "a quick puzzle your phone solves so bots can't flood the system" — not proof-of-work
  - "a public record that can't be secretly changed, and anyone can check it" — not Ed25519-signed hash chain
  - "alerts arrive without the notification service ever seeing what they say" — not payload-less VAPID push
  - "a rough area, never your exact spot" — not geohash cell
  - "your phone, not our server, holds your precise location" — not client-side truncation
  - "hidden data" (what a photo quietly records — where and when it was taken) is preferred; the word "metadata" is acceptable in plain copy only sparingly, and glossed
- **Even inside the technical view, lead plain.** Each technical item opens with a short bold
  plain-language summary, then the detail (how the privacy Technical list already reads).

## Say exactly what you mean (highest priority)

Many readers speak English as a second language, read a machine translation, or are scared and
skimming. A line that makes them guess can frighten them or send them the wrong way. So:

- **Name the specific thing.** Say which part, which person, which risk. "Your phone battery runs
  out," not "your phone could die." "A legal-aid phone number," not "a number."
- **No idioms or figurative verbs.** A phone does not "die," a plan does not "fall through." Use
  the literal words a translator would render correctly.
- **Give the reason after the action, plainly.** Action first, then why, linked with "so" or
  "then": "Write a legal-aid phone number on your arm. Then you still have it if your phone
  battery runs out."
- **Calm, not alarming.** Describe what might happen without making it sound likely or violent.
  "If you lose your phone," not "your phone could be taken." Name the harm when the harm is the
  point (see Voice); don't add fear where a practical reason is enough.
- **One idea per sentence, everyday words.** Short sentences, common verbs, no stacked clauses.
- **Check it the slow way.** Before shipping, read each line as a nervous reader with basic
  English would. If a word could mean two things, replace it.

Example. Before: "Write a legal-aid number on your arm in pen. Your phone could be taken or die."
After: "Before you go, write a legal-aid phone number on your arm with a pen. Then you still have
the number if your phone battery runs out or you lose your phone."

## Voice

- **Plain and calm.** Short words, short sentences. No hype, no jargon, no fear-mongering.
  Someone skimming on a phone, under stress, should understand on the first pass.
- **Solidarity, not authority.** We're neighbors looking out for each other, not a company
  or an agency. "We" and "your neighbors," not "users."
- **Safety first, always honest.** Never overstate what the app can do. Say plainly what's
  unconfirmed, what we can't do (we're not an emergency service), and what we don't collect.
- **Name the thing.** Say what something *does* in concrete terms — "raid & patrol alerts,"
  "know when ICE is near" — not vague gestures like "stay informed" or "near you" with no noun.
- **Always name the harm. Never a vague "it".** When a line refers to the threat people face, say
  what it is: hate, ICE, raids, police abuse, organized hate groups. A pronoun or a stand-in
  ("it", "this", "them", "what's happening", "a shared threat") makes the reader guess, and it
  softens the thing we exist to resist. "No one has to face hate alone," not "No one has to face it
  alone." "Know when ICE is near," not "Know when they're near." "It" is fine for the app itself
  ("use it, share it"), never for the harm. Applies to every language: the Spanish says "el odio,"
  not "lo."
- **Watch power, not people — and never apologize for accountability.** We are abolitionists:
  copwatch watches those *with power* (agencies, agents, organized hate) acting in public. That is the
  opposite of cop behavior, which is the powerful surveilling, profiling, and punishing the less
  powerful. So two rules, not one:
  - Copy is about agencies and organized groups and their *public conduct*, never private individuals.
    Never write anything that reads as surveilling, profiling, or tracking private people — that is
    the cop behavior we reject, and the app must never replicate it or sound like it does.
  - But do **not** disavow the mission. Holding agencies and organized hate accountable for what they
    do in public — and the social and legal consequences that follow — is the whole point. That is
    accountability, not punishment, and not policing. Never soften it with lines like "not a tool to
    watch, track, or punish anyone," which apologize for the mission and blur copwatch with the thing
    it opposes. Name the real line instead: we watch power in the open; we never surveil private people.

## De-paternalized copy (highest priority)

The reader is a capable adult making their own call under pressure — whether they choose to keep
clear or to stand up. Copy informs that choice; it never makes it for them. Common Front is a
dual-posture app (**Stay Safe** and **Resist** are both first-class; see
docs/DIRECTION_STAYSAFE_RESIST.md), so the voice must not default to "stay home and keep quiet."

- **Inform, don't instruct.** Replace "don't do X" directives ("don't confront anyone", "don't go
  to an alert area") with the right itself and how to exercise it safely: what agents can and can't
  do, what you never have to answer, your rights if detained, how to record from where you have a
  right to be. State honest risk as a fact the reader weighs, not a command.
- **Keep the protective core, drop the lecture.** De-paternalizing is not dropping safety. Keep the
  real warnings — alerts can be wrong or planted; get to safety first if someone is in immediate
  danger; for an undocumented person *any* contact with ICE or police carries a detention-and-
  deportation risk a citizen does not face — but frame them as information, not scolding. The one
  hard line that stays a directive: never coach violence or physically obstructing officers.
- **Never shame arrest, detention, or incarceration.** These happen *to* our people, often while
  they are doing everything right. Copy backs people who are inside or getting out ("fund the bond",
  "jail support", "ask for a lawyer, sign nothing") — never anything that reads as a mark against
  them for being held.
- **No combat or fighting metaphors.** No "fight", "push back", "battle", or "win/lose". We stand
  up, record, show up, protest, organize. (Name the threat plainly — this is about how we describe
  meeting it, not softening what it is.)
- **Don't endorse one organization in body copy.** Educational copy names a role, not a brand
  ("legal-observer programs train and deploy observers"), so it stays neutral. Specific organizations
  belong in the resources directory, where a list of many carries no endorsement — never recommended
  by name in the prose.

(Added after the Stay Safe / Resist reframe. Examples: "Do not follow, block, or confront anyone to
make a report" became "You don't have to put yourself in harm's way to make a report — keep a safe
distance, don't physically block anyone, and record from where you have a right to be"; "never go to
an alert area to confront anyone" was cut from the terms summary; and "Groups like the National
Lawyers Guild train and send out observers" became "Legal-observer programs train and deploy
observers.")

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

### Line wrapping — nothing strands at a line edge

A line must never break so that a separator, an arrow, or a single orphaned word is left
hanging at the start or end of a line. On a narrow phone screen these stray fragments read as
broken — and this app is read on narrow phone screens, under stress.

- **Directional arrows and trailing glyphs bond to their word.** A `→` (or any trailing
  glyph that belongs to a label) is written with a non-breaking space before it
  (`The details&nbsp;→`), so the arrow can never drop to a line of its own and the word before
  it is never stranded.
- **Short “call-forward” links stay whole.** A brief link that invites the next step
  (“The details →”, “Read the source”) must not break mid-label. Keep it short and give it
  `white-space: nowrap` (the `.callforward` class) so the whole label wraps as one unit.
- **Inline `·` separators bind to the item after them.** Where a middot row is allowed at all
  (see above — short, same-kind nav labels only), each `·` is bound to the label that follows
  it as one non-breaking unit, so a `·` never begins or ends a line. In the app this is the
  `midrow()` helper and the `.sep` class; never hand-write a bare ` · ` between links.
- **A clause is not a nav label.** A sentence like “Read the source.” never shares a `·` row
  with nav links — give it its own line, then the nav links as a separate `midrow`.

These are authoring rules, not just styling. `text-wrap: pretty` is a backstop that nudges the
renderer away from short last lines; it does **not** bind an arrow or a separator. Write the
`&nbsp;` and use the helper.

(Added after links like “The details →” and rows like “Read the source. · How it works · Terms”
were seen wrapping so the arrow, the middots, and stray words stranded on their own lines.)

### Parallel items hold a consistent length

A set of sibling items shown together in the same visual frame — the "What we stand on"
value cards (Solidarity / Safety / Trust), a row of feature cards, the steps of a
how-it-works list — must be close to the same length. No single item should run noticeably
longer than its siblings.

This matters most for high-trust, safety-critical copy. When one card in a trust-focused set
balloons to twice the length of the others, it reads as unbalanced and *less* trustworthy, not
more — the eye catches the outlier as special pleading, and a frightened person skimming loses
the parallel structure that made the set easy to scan. A calm, even rhythm is the goal;
thoroughness is not.

- **Match the sibling, not the maximum.** When editing one item in a set, hold it to the length
  and sentence count of the others (the value cards run ~2 sentences / ~25-30 words each). If a
  true claim won't fit, cut it to its core rather than letting the card grow — the longer detail
  belongs in the Technical view or a dedicated section, never the summary card.
- **Adding a claim is a change to the whole set.** Adding a sentence to one card means either
  trimming it back or shortening the siblings to match. Never ship a set where one item is
  visibly longer than the rest.
- **This binds every language.** Check length parity in each locale (`public/i18n/*`), not just
  English — a translation that runs long breaks the same rhythm the English set was balanced for.

(Added after the Trust value card grew to ~48 words against ~27 for Solidarity and Safety, and
had to be cut back to match — an imbalance that undercut the very trust the card is about.)

### Always write the full URL: https://commonfront.app

`.app` addresses only load over a secure connection, and many places (social posts, print,
messaging apps, some browsers) won't turn a bare `commonfront.app` into a working link. So the
web address is always written with its protocol: **https://commonfront.app**, never
`commonfront.app` or `www.commonfront.app`. This applies in every language and on every surface:
in-app copy, docs, social graphics, captions, posters and stickers. Email addresses
(`volunteer@commonfront.app`) are unaffected.

### Other

- Sentence case for everything except proper nouns and the wordmark. No ALL-CAPS labels in body copy.
- Headline display type (Anton) is for heroes and section headers, not for running text.
- Keep CTAs to what happens on tap, in the user's words: "Report what you saw," "Get alerts for my area."
- Expand, don't abbreviate, when space allows — clarity over cleverness.
