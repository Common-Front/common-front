# Visual guidelines

How Common Front looks. The goal is the same as the copy: something a frightened person
reads fast and trusts. These rules cover the app and anything public-facing built on the
brand — stickers, posters, flyers, social images. For words, see [COPY_GUIDELINES.md](COPY_GUIDELINES.md).

## Type — one system everywhere

- **Anton** for display only: headlines, section headers, the big line on a sticker. Nothing else.
- **Inter** for everything else: body, labels, taglines, URLs, UI. Weights 400 and 600.
- That's the whole system. The same label must not be Anton on one surface and Inter on another —
  pick Anton *or* Inter for a given role and keep it that way across the app and every printed piece.

**Load the fonts reliably.** Ship or embed the actual files (`anton.woff`, `inter-400.woff`,
`inter-600.woff`) rather than leaning on a fragile webfont link. A broken or slow `@font-face`
silently falls back to a generic sans — and because that only hits *some* text, the result looks
like mismatched fonts and a broken brand. If you must use a hosted link, set `font-display: block`
so type waits for Anton instead of flashing a fallback.

## Color

| Token | Hex | Use |
|---|---|---|
| Indigo | `#1b2a6b` | Primary brand field, ink on light |
| Navy | `#0e1430` | Deep background |
| Ruby | `#e0115f` | Action, alert, the thing to do |
| Gold | `#ffd84d` | Confirmed / highlight / the payoff |
| White | `#ffffff` | Field or ink |
| Misreg pink | `#ff3d7f` | The off-register ghost only (see below) |

Always high contrast. Indigo or navy with gold/white; gold with indigo; white with ruby. Never
low-contrast pairings — these have to read from across a street and on a cheap print.

## Solidarity & national-origin themes

Common Front ships an opt-in theme picker: **CF Theme** (the default brand palette above),
three **Solidarity** themes (Pride, Trans, Pan-African; Pride is the 2018 Progress Pride flag, the only Pride flag we use), and **198 national-origin** flag themes
(localized country names, no per-country strings). A theme recolours only three things:

- the thin **flag stripe** under the top bar,
- the **caution-tape banner** (`--live`) and the elements that share it (tiles, chips, receipt,
  "now" toggles, technical tags),
- the **buttons and accents** (`--action`): Report, Call, Get-alerts, nav "go".

A theme **never** touches structural ink (`--ink`), the verification marks
(`--verified` / `--unconfirmed` / `--retracted`), or `--danger` / Exit. Those carry safety meaning
and must read identically in every theme.

### Contrast is computed for the worst-case eye, never assumed

Every themed fill picks its own text colour and, if needed, nudges the fill so the text clears
**WCAG AA (≥ 4.5:1) under the hardest observer**, not just typical vision. "Hardest observer" means
the minimum contrast across three luminance models: typical, **protanope** (no L-cone — reds look
dim), and **deuteranope** (no M-cone — greens look dim, reds look bright). This matters because the
two commonest kinds of colour blindness pull in opposite directions: a pure red wants *white* text
for a protanope but *dark* text for a deuteranope, so no single ink on a bright red satisfies both —
the fix is to **deepen the fill** until white text clears AA for everyone.

- **Saturated colours take white text** (white is the luminance maximum for every eye), deepening
  the fill as far as needed. Dark-on-saturated (e.g. black on red) is banned — it passes the plain
  luminance maths but vibrates, reads poorly, and fails red-green colour blindness.
- **Genuine pastels keep dark ink** (gold, light blue, yellow) — bright for every observer, so dark
  text is robust and the colour stays faithful.
- The engine always prefers the choice that **changes the flag colour least** while clearing the
  worst-observer floor.

Text that sits on the **page** rather than on a fill (footer link, step numbers, triage heading)
uses `--accent-text`: the accent darkened or lightened until it clears the worst-observer floor
against the current background, recomputed on OS light/dark switch.

**Never carry meaning by colour alone.** Verification, live/on-duty state, and danger always read
through text, an icon, or shape — colour only reinforces. A monochromat (total colour blindness)
must be able to use every screen; the themes are decoration, never signal.

### Fidelity vs. legibility

- The **flag stripe keeps the true, unmodified flag colours** — it is decorative and carries no
  text, so fidelity wins there.
- Only the **text-bearing fills** are nudged for contrast, and only as far as AA requires. A themed
  red is still unmistakably that flag's red.
- The **focus ring is never themed.** It stays the default (ruby in light, gold in dark) so the
  keyboard-focus outline is always visible — a theme can't hide it.
- Recolouring the caution-tape away from gold trades off the universal "warning = yellow" signal;
  the live state still reads through its label and pulsing dot, not colour alone.

Every one of the 201 themes is audited against these rules in both modes; the floor is 4.5:1 under the worst of typical,
protanope and deuteranope luminance (worst observed 4.50:1; verified across a simulated population). When adding a flag to `public/js/flags.js`, list the principal band colours
strongest-first — the engine handles ink and contrast; don't hand-pick text colours.

## The screenprint motif

The brand's print tell is a subtle **off-register ghost**: the display line drawn once in misreg
pink, offset ~2px, with the real fill on top. Keep it subtle. It is texture, never a second thing
to read — if it starts to hurt legibility, cut it.

## The mark — "The Front"

Five domed figures standing shoulder to shoulder on one baseline: a crowd on a common line. It
reads as *people, together* — the community the project is built on — not a monogram. Built from a
single source of truth (`cflogo.js`); never redraw it by hand.

**Master / default colorway** — the everyday mark. Figures run indigo · ruby · **gold (center)** ·
ruby · indigo, heights rising to the gold leader in the middle, all standing on a shared baseline.
On an app icon or any dark field the figures and baseline go white on the indigo tile. This is the
default everywhere: app, favicon, header, most collateral.

**Colorways:**
- **default** — brand colors as above. The workhorse.
- **pride** — exactly one figure wears the rainbow; the rest stay brand-colored. A quiet, deliberate
  nod to LGBTQ neighbors — on *some* assets, not all. Use it where it belongs, not by reflex.
- **spectrum** — every figure rainbow-striped. For Pride-specific pieces only.
- **mono** — the whole crowd in one color (white, indigo, or black) for one-color print, stamps,
  embroidery, or any surface that can't carry full color.

Don't recolor the parts outside these colorways, don't rearrange or restyle the figures, and don't
reintroduce the retired C-F-check monogram anywhere.


## Principles (hold on every surface)

- **One idea per piece.** Loud, legible, instantly readable. If it needs a second look, it's too busy.
- **Lead with the function, not the name.** What it does ("raid & patrol alerts," "know when ICE is
  near") and the URL earn the eye before "COMMON FRONT" the identity does. People need to know what
  it's *for* in one glance.
- **Name the threat plainly.** ICE, raids, patrols — say it. Don't dance around it with "them" or
  "when they show up."
- **https://commonfront.app is the memorable asset.** Put the full URL, with `https://`, on everything, prominent — a lamppost
  glance should turn into a visit. A QR is a bonus, not the organizing principle; most people won't scan.
- **Nothing decorative may cut or crowd the text.** No ring, rule, ghost or graphic running through a
  word. Legibility wins every tie.
- **Design at real scale.** A layout that sings at full size falls apart cramped at 1.5″. Lay each
  piece out at its true size and proportion and check it there, not zoomed in.
- **Solidarity, never a threat.** The visual read is neighbors looking out for each other — awareness
  and mutual aid, never surveillance or confrontation.
- **Text wraps cleanly on a narrow screen.** Nothing strands at a line edge — no arrow, middot, or
  single word alone on its own line. Arrows bond to their word with `&nbsp;`, short call-forward
  links get `.callforward` (nowrap), and middot rows use the `.sep` binding so a `·` never starts or
  ends a line. `text-wrap: pretty` (body, cards, footer) and `balance` (headings) are the backstop.
  The authoring rules live in [COPY_GUIDELINES.md](COPY_GUIDELINES.md) → Formatting → Line wrapping.

## Bilingual by default (English ↔ Spanish)

Any public-facing collateral produced in English must also be produced in Spanish, and the two
are released and distributed together. Stickers, posters, flyers, social graphics, printed
handouts — if there is an English version, there is a Spanish version, as a pair. Common Front
serves a majority-immigrant audience; an English-only piece reaches only part of the people it
exists to protect.

- **Design both from the start**, not English-first with Spanish bolted on later. The Spanish
  text often runs longer, so size headlines to fit the longer of the two and lay both out together.
- **A native speaker checks the Spanish** before print. Legal wording — know-your-rights lines —
  is reviewed by counsel in *both* languages (see [TRANSLATING.md](TRANSLATING.md)).
- **English ↔ Spanish is the floor, not the ceiling.** Where a neighborhood's main language is
  neither (Amharic, Vietnamese, and the other languages the app ships), add it too.
