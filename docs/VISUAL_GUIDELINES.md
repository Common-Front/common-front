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

## The screenprint motif

The brand's print tell is a subtle **off-register ghost**: the display line drawn once in misreg
pink, offset ~2px, with the real fill on top. Keep it subtle. It is texture, never a second thing
to read — if it starts to hurt legibility, cut it.

## The mark

The C-F-check monogram: indigo tile, white **C**, ruby **F**, gold **check**. The check carries the
"confirmed / verified" idea and can stand alone as an accent. Don't recolor the parts.

## Principles (hold on every surface)

- **One idea per piece.** Loud, legible, instantly readable. If it needs a second look, it's too busy.
- **Lead with the function, not the name.** What it does ("raid & patrol alerts," "know when ICE is
  near") and the URL earn the eye before "COMMON FRONT" the identity does. People need to know what
  it's *for* in one glance.
- **Name the threat plainly.** ICE, raids, patrols — say it. Don't dance around it with "them" or
  "when they show up."
- **commonfront.app is the memorable asset.** Put the URL on everything, prominent — a lamppost
  glance should turn into a visit. A QR is a bonus, not the organizing principle; most people won't scan.
- **Nothing decorative may cut or crowd the text.** No ring, rule, ghost or graphic running through a
  word. Legibility wins every tie.
- **Design at real scale.** A layout that sings at full size falls apart cramped at 1.5″. Lay each
  piece out at its true size and proportion and check it there, not zoomed in.
- **Solidarity, never a threat.** The visual read is neighbors looking out for each other — awareness
  and mutual aid, never surveillance or confrontation.
