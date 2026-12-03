<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
# Future work (set aside, not shipped)

Features that are built and reviewed but deliberately **not** in the running app yet. Each
points at the commit where the full implementation lives, so resuming is one step.

## Receive-only Signal alerts

A one-way Signal alert channel: people subscribe by messaging the Common Front number
(`SUBSCRIBE` / `STOP`, several languages), and area alerts go out as individual direct
messages — **no group chat**. Numbers are stored encrypted under the master key and keyed by an
HMAC (crypto-shreddable, not brute-forceable from a DB leak). A guarded `signal-cli` transport
no-ops until configured, so the feature is fully dormant when off. Includes a "Get alerts on
Signal" card, Spanish/French copy, a subscriber-retention sweep, tests, and an ops guide.

- **Implemented in commit:** `952d828` ("Signal-only comms: drop group chat, add receive-only
  Signal alerts"), on `main`'s history and on branch `feature/signal-alerts`.
- **Reverted from the running app** in the commit that added this file. The Signal **group
  chat** removal from that same commit was kept; only the receive-only engine was set aside.
- **To resume:** check out `feature/signal-alerts`, or cherry-pick the server/`signal.js`,
  store, config, crypto `recipientId`, the `sig.*` copy, the alerts-page card, the Signal test
  file, and `docs/SIGNAL.md` from `952d828`. Needs a registered Signal number + `signal-cli`
  on the server before it does anything (see that commit's `docs/SIGNAL.md`).

The app currently offers **in-app web-push notifications only** for alerts, which is unchanged.

## Shipped since this list was written

- **Auto-detect language on first load** — now matches the browser locale across the full set of
  offered languages (not just en/es/fr), so a speaker lands in their language without the picker.
- **KYR + hotlines fully offline** — the Know-Your-Rights page and the resources list are
  precached in the service worker, so the most safety-critical content works with no signal.
- **One-tap "copy receipt" + firmer save nudge** — the receipt screen has a copy button and a
  stronger reminder, since a lost receipt orphans a report.

## Backlog — low-hanging, high-value (not yet started)

Ideas vetted as worth doing, kept here so they don't get lost or sneak into unrelated work:

- **iOS "Add to Home Screen" hint.** Improves notification reliability and lets the quieter
  home-screen icon do its job.
- **RTL layout QA for Arabic and Urdu.** `dir` switching is wired, but the mirrored layout (nav,
  icon sides, alert cards) needs a real pass now that two RTL languages ship.

Real features, designed but each a separate decision to build:

- **Offline report queue** — holds a finished report on the device and sends it when the
  connection returns. Full design in [OFFLINE_REPORT_QUEUE.md](OFFLINE_REPORT_QUEUE.md).
- **Cryptographically verifiable public record** — an append-only, hash-chained, signed log of
  public-record events with a standalone verifier, so anyone can confirm the record wasn't altered
  or back-dated. Full design in [VERIFIABLE_RECORD.md](VERIFIABLE_RECORD.md).

## Map coverage: expanding cheaply

The basemap is self-hosted vector tiles (Planetiler → tileserver-gl), so there are no per-request
map fees. Cost scales with tile **detail (max zoom)**, not geographic area. `build-tiles.sh` now
defaults to `TILE_MAXZOOM=12` (area-level — all this map needs, since it only draws coarse geohash
cells), which keeps the tileset small enough to widen coverage to many states, or nationwide, on a
small server. To expand: add regions to `TILE_REGIONS` in `setup.sh`/`build-tiles.sh` and re-run
`build-tiles.sh`. Raising max zoom to 14–15 gives street-level detail at a steep cost in build
time, disk and RAM; reserve that for a small area.

## Help directory: national / state / local, by location (deferred)

The Help page is currently **national-only, same for everyone** (national hotlines + know-your-rights), because per-state content is incomplete (7 states had no data, several single-source) and the old DMV-only `resources.json` leaked into every state.

The target design is **one Help view with three tiers — national, state, local — all together**, selected by the user's location (not a state picker, and not a special "DMV" directory). Building blocks already in the code: `STATE_BOX` + `stateAt()` (on-device point→state, coordinates never leave the phone), the verified/unverified trust system, and the signifier key. What's needed:

1. Reclassify `resources.json` from a "DMV directory" into **local** resources keyed to metro regions, so it's one tier among three rather than a special case.
2. Fill per-state (`kyr-resources.json`) coverage — ideally via the **community resource-contribution pipeline** (submission → reviewer verification against ≥2 sources → publish), so it isn't one person's job.
3. Re-introduce **"Use my location"** (no state picker) to drive which state/local tiers show, national always on top.

## Solidarity themes ("Pride mode" + variants) — deferred

An opt-in theme toggle offering solidarity/identity variants for the communities Common
Front defends and that face the threats it stands against (ICE, police abuse, organized hate):

- **Rainbow** — LGBTQ+ Pride (6-color flag)
- **Trans** — trans pride flag (light blue #5BCEFA / pink #F5A9B8 / white)
- **National origin pride** — immigrant heritage (needs a visual-design decision: one shared
  motif, or let the user pick their origin's colors)
- **Black Power** — Pan-African red / black / green (#CE1126 / #000000 / #007A3D)

Build as theme variants over the existing CSS-variable color system (like the current
light/dark themes). Must be **opt-in** and must never compromise the safety-critical UI —
keep full contrast/legibility on the live banner, the call buttons, the alert-status badges,
and the trust badges. Consider naming it **"Solidarity themes"** since it spans more than Pride.

## Help: resources beyond immigration — deferred

The national Help resources are all immigration-focused today (MigraWatch, Freedom for
Immigrants, National Immigration Legal Services Directory, ACLU immigrants' rights, ILRC red
cards). The app covers **three** threats — ICE, police abuse, and organized hate — so Help
needs vetted national resources for **police-misconduct/abuse** and **hate-incident response**
too. Each must be vetted against two or more current sources (the accuracy rule) before it is
listed.
