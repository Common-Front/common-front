<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
# Future work (set aside, not shipped)

Features that are built and reviewed but deliberately **not** in the running app yet. Each
points at the commit where the full implementation lives, so resuming is one step.

> **Product direction & adoption strategy** now live in companion docs: the must-have feature
> set in [FLAGSHIP_FEATURES.md](FLAGSHIP_FEATURES.md), the prioritized plan in
> [ADOPTION_BACKLOG.md](ADOPTION_BACKLOG.md), the deep-research basis in
> [ADOPTION_RESEARCH.md](ADOPTION_RESEARCH.md), and the partner-vetting one-pager in
> [ORG_SECURITY_BRIEF.md](ORG_SECURITY_BRIEF.md). Several items below (verifiable record, offline
> report queue, iOS install prompt) are flagship-feature building blocks.

## Security backlog from the 2026-12-05 audit

Full detail, evidence and fixes in [SECURITY_AUDIT_2026-12-05.md](../SECURITY_AUDIT_2026-12-05.md).
In priority order. Each item is a separate change with its own test.

### Status as of 2026-12-14 — audit backlog essentially closed

Shipped to `main` this cycle (each its own PR, full suite green):

- H1 tiles lockdown (live) · H4 coarsen arrival times (#6) · M3 name scrubbing (#7)
- H3 deploy-key path, laptop DB copies deleted, SSH key moved to `~/.ssh` (#8)
- H5 reviewer-session hardening (#9) · M1 + M9 image stripping (#10)
- M4 delete-every-status retention (#11) · M2 sign-in throttle by source (#12)
- M6 per-source alert-stream cap (#13) · M7 ffmpeg no-network (#14)
- M5 actions pinned to commit SHAs (#15) **and required-checks branch protection enabled**;
  the asset-origin CSP and the `review.html` removal (an old path now 302s to `/console/`)
  were already in place, so all three M5 parts are satisfied
- M8a unlisted-group reports never auto-alert (#16)

Decisions taken this cycle (deliberately **no** code change):

- **M8b** — publish the *exact* report count: **kept**, for the corroboration signal; the
  real-time-inference risk was judged the acceptable trade.
- **M8c** — two-person-to-open raw evidence, and a probation tier for new reviewers:
  **declined**, to keep time-sensitive verification unblocked by a lone on-duty reviewer. The
  step-up code, stated-reason logging and admin audit view remain the controls.
- **M8d** — publishing aggregate evidence-open counts: **declined**; they stay internal in the
  admin audit view.

Remaining:

- **Deploy of the audit fixes — done.** Later deploys pulled all of `main`, so M4, M2, M6, M7 and
  M8a are live (M5 was CI-only).
- **H2** live master-key handling — deferred.
- **H3 last step** — move the registry signing key (`~/.common-front/registry-key.json`) offline.
  Owner-only; never read or touched by tooling.
- **Low items L1–L10** and the **onion service**, below.

The per-item notes below are kept as implementation references.

**Do first (days):**

1. **H1 — Lock down `/tiles/`.** Done in `deploy/Caddyfile` (Dec 5): only tile images pass, with a
   sandboxing CSP and `nosniff`, and without the wildcard CORS header; everything else under
   `/tiles/` is a 404. `setup.sh` now validates the Caddyfile before installing it.
   Later: move tiles to their own hostname.
2. **M3 — Stop promising what the scrubber can't do.** Fix `how.s2.p`, the Technical privacy list in
   `app.js` and the README line, in all 11 languages.
3. **H3 — Clean the admin laptop.** Delete the database copies in `~/CommonFront-backups`, stop copying
   production data to personal devices, move the SSH key out of Downloads into the keychain or a
   hardware key, move the registry signing key offline.
4. **H2 — Decide how the live master key is held**, then make that the default in `setup.sh`
   (entered at boot into memory, fail closed if absent).

**Next (weeks):**

5. **H4 — Coarsen stored arrival times** for reports, evidence, corrections and `public` audit entries.
6. **H5 — Shorter reviewer sessions** (idle timeout in hours, hard limit in days), a fresh code before
   opening raw evidence, and a "sign out everywhere" command.
7. **M1 + M9 — Strip images properly**: stop at the JPEG end marker, allow-list PNG/WebP chunks, and
   strip reviewer-uploaded redacted images too.
8. **M2 — Throttle sign-in by source, not by account.**
9. **M5 — Make CI pass and require it**: replace the "any URL" check with a check of real asset
   origins, drop `review.html`, pin actions to commit hashes.

**Then:**

10. **M4 — A deletion rule for every status** (`under_appeal`, unapproved drafts, open appeals), with a
    test that walks every status.
11. **M6 — Per-source cap on live-alert streams.**
12. **M7 — No network for ffmpeg** (`systemd-run --scope -p PrivateNetwork=yes`).
13. **M8 — Red-team items (resolved).** M8a unlisted-group reports never auto-alert — **shipped**
    (#16). M8b publish a coarse count instead of the exact one — **declined**, exact count kept.
    M8c two-person approval to open raw evidence + probation tier for new reviewers — **declined**.
    M8d public counts of evidence opens — **declined**, kept internal. See the status block above.
14. **Low items:** drop usernames from reviewer push records (L1); decide whether to hold auto-alerts
    when nobody is on duty (L2); a separate browser profile or transcoding for evidence viewing (L3);
    reject scripts and event handlers in translation files (L4); verify the registry signature at
    runtime before running a second server (L5); throttle the older public endpoints (L6); tell users
    what Quick Exit can't erase (L7); a written decision on withdrawals under legal hold (L8); align
    SSH docs with whether root login is disabled (L9); pin the Node install (L10).
15. **Onion service.** A Tor onion address for reporters whose network is watched. It closes the
    network-side half of the timing match in H4 and hides that a phone contacted Common Front.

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

**Shipped 2026-12-17 to 19 (two build sessions):**

- **F2 surveillance map** + client-side camera export (GPX/KML/GeoJSON, built on-device).
- **Printing removed**; KYR carried offline on the phone instead.
- **Information-architecture overhaul** — decluttered Home and the Stay Safe guide, Help as a
  directory, Safety as its own page, a link + alerts-label audit.
- **F3 Phase 1 — witness call**: two independent phones on an urgent incident auto-open an
  Unconfirmed witness call; a reviewer confirms or retracts; anonymous responder UI; witness-aware push.
- **Map consolidation** — one Map with Now / Record / Surveillance tabs; duplicate camera overlay dropped.
- **F3 Phase 2 — commit-to-assemble**: anonymous "I'll show up" (coarse cell + window); 5 independent
  commits surface an Unconfirmed forming signal, reviewer-gated, with a live count; console review panel.
- **Help covers all three threats** (immigration/police/hate) and shows a device-located local tier.
- **RTL (Arabic/Urdu) layout QA** — door-card border, back-arrows, logical icon margins fixed.
- **Translations to 100%** across all 10 languages (916/916).
- **`scripts/ship.sh`** — one command replaces the GitHub Desktop + browser release dance.

## Backlog — low-hanging, high-value (not yet started)

Ideas vetted as worth doing, kept here so they don't get lost or sneak into unrelated work:

- **iOS "Add to Home Screen" hint** — BUILT (an install nudge links to an `#/install` page; the
  `beforeinstallprompt` path is handled).
- **RTL layout QA for Arabic and Urdu** — DONE (2026-12-19): door-card border → `border-inline-start`,
  back-arrows flipped in ar/ur, icon margins → logical properties.

Real features (now shipped):

- **Offline report queue — BUILT.** A finished report is held on the device (`enqueueReport`) and
  sent automatically when the connection returns (`flushReports` on `online`); a "Saved on this phone"
  view manages the queue. Design: [OFFLINE_REPORT_QUEUE.md](OFFLINE_REPORT_QUEUE.md).
- **Cryptographically verifiable public record — BUILT.** Append-only, hash-chained `record` store
  with the standalone `scripts/verify-record.mjs` verifier. Design: [VERIFIABLE_RECORD.md](VERIFIABLE_RECORD.md).

## Map coverage: expanding cheaply

The basemap is self-hosted vector tiles (Planetiler → tileserver-gl), so there are no per-request
map fees. Cost scales with tile **detail (max zoom)**, not geographic area. `build-tiles.sh` now
defaults to `TILE_MAXZOOM=12` (area-level — all this map needs, since it only draws coarse geohash
cells), which keeps the tileset small enough to widen coverage to many states, or nationwide, on a
small server. To expand: add regions to `TILE_REGIONS` in `setup.sh`/`build-tiles.sh` and re-run
`build-tiles.sh`. Raising max zoom to 14–15 gives street-level detail at a steep cost in build
time, disk and RAM; reserve that for a small area.

## Help directory: national / state / local, by location — BUILT

`viewHelp` renders a **national tier grouped by the three threats** (immigration/police/hate) plus a
**device-located local tier**: `locateState()` resolves a coarse state on the phone (coordinates never
leave it), state/local resources show with honest deep/early/none coverage messaging, and
community-contributed resources merge on top. What remains is **data, not code** — per-state coverage is
thin outside DC/MD/VA and grows through the community resource-contribution pipeline (submission →
≥2-source reviewer verification → publish).

## Solidarity themes ("Pride mode" + variants) — BUILT

Shipped and live: an opt-in theme picker in the header offers solidarity variants (Pride, Trans,
Nonbinary, Bi, Lesbian, Pan, Ace, Intersex, Pan-African, Disability Pride) plus a by-country group,
built over the CSS-variable color system and held to the safety-critical contrast rules below. The
original design notes follow for reference.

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

## Help: resources beyond immigration — BUILT

National Help resources now cover all three threats, each vetted against ≥2 sources (last checked
2026-12-17): **immigration** (7), **police misconduct** (6 — NLG legal-support hotline, National
Police Accountability Project, ACLU know-your-rights + recording, WITNESS, The Bail Project), and
**hate** (4 — Lawyers' Committee Stop Hate, SPLC Report Hate, Stop AAPI Hate, VictimConnect). Optional
later: broaden the hate set for more targeted communities (anti-Muslim, anti-trans, antisemitism-specific),
keeping the ≥2-source rule.
