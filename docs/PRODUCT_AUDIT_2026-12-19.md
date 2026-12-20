<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
# Common Front — Full Product Audit

**Date:** 2026-12-19 · **Scope:** copy, code, security, dependency/platform risk, connectivity
resilience, accessibility, usability/IA, functionality. **Method:** static review of the whole
tree (~9,500 LOC app code), the 166-test suite, the 2026-12-05 security audit, i18n validation,
and live RTL QA against production. Where a finding needs human testing (screen readers, real
devices, native translators), it says so — those are not yet done.

---

## 0. Verdict — how complete and stable is this as a first release?

**As an engineering artifact: a genuinely strong, near-production v1** — more disciplined than most
funded startups' first releases. Zero npm dependencies, 166 passing tests across 22 files, 100
server routes, 24 client views, 0 TODO/FIXME of substance (3 markers), parameterized SQL, modern
crypto, a mostly-closed formal security audit, 10 languages at 100% parity, offline support, a
verifiable public record, federation, and a honeypot. Privacy-by-construction is real and verified
against the code, not just claimed.

**As a deployed safety product for at-risk people: a strong public *beta*, not yet a
rely-on-it-in-a-raid 1.0 everywhere.** The gap is not features or code quality — it's three things
that matter most precisely *because* it's a safety app:

1. **Localization assurance.** All 10 languages are machine-translated first-pass and **not natively
   reviewed**. A mistranslated rights instruction or the wrong nuance on a hotline could put someone
   in danger. This is the single biggest release risk. (Amharic flagged least reliable.)
2. **Key custody (owner-only).** The live master-key handling (H2) and moving the registry signing
   key offline (H3 last step) are still open. Until done, a server seizure is more dangerous than it
   should be, and the federation trust root is less protected than it could be.
3. **Human/operational readiness.** Alerts need on-duty reviewers; the newest flagship (rapid
   response) shipped today and is field-unproven; abuse-resistance under a real adversary at real
   traffic is untested.

**Recommended posture:** ship as a **1.0 for the staffed home region (DMV)**, and a **soft /
managed national launch** elsewhere, gated on P0 items below. The technology is ~90% of a 1.0; the
remaining 10% is translation review, key custody, and reviewer capacity.

Per-dimension maturity: **Code A- · Security B+ (A- once key custody closes) · Accessibility B+
· Usability/IA B+ · Copy A- (English), C+ (other languages, pending review) · Functionality A-.**

---

## 1. Architecture & code quality — strong

- **Stack:** Node ≥22.13, custom `http` server, `node:sqlite` (JSON-file fallback), Caddy, systemd,
  self-hosted vector tiles. **Zero npm dependencies** — the biggest single security and longevity win
  in the whole project (no transitive-dependency CVEs, no supply-chain surface, nothing to `npm audit`).
- **Shape:** server 5.7k LOC, client 3.4k, shared 0.4k, tests 2.8k. Clean module boundaries; every
  tracked module is referenced. 3 TODO markers total.
- **Tests:** 166 across 22 files, covering crypto, vault, reports, alerts, witness/assembly,
  resources, cameras, the public-API shape (frozen key sets that fail if an internal field leaks),
  offline queue, glasshouse privacy, and i18n parity. This is a real safety net.
- **Gaps:** no end-to-end/browser tests (the client is tested via unit-level `client.test.js`, not a
  real DOM); no automated accessibility or performance test in CI; load behavior is documented
  (`docs/LOAD_TESTING.md`) but at-scale behavior is unproven.

---

## 2. Security — posture, major gaps, vulnerabilities

**Posture (strong):** parameterized SQL (0 raw string-concat queries), `scrypt` password hashing +
TOTP 2FA for reviewers, AES-256-GCM evidence encryption with per-file keys wrapped by a master key
(crypto-shredded after retention), `timingSafeEqual` constant-time comparisons, a Content-Security-
Policy and ~17 security-header references, rate-limiting + proof-of-work on public write paths,
payload-less VAPID push (the push service learns only "something happened"), IP never stored (daily-
salted in-memory HMAC), a "glasshouse" honeypot for attacker telemetry, and a CI gate that rejects
any third-party origin in client code.

**Major security gaps (ranked):**

- **G1 — Key custody (owner-only, OPEN).** H2 (how the live master key is held — ideally entered at
  boot into memory, fail-closed if absent) and H3's last step (registry signing key moved offline)
  are unresolved. **Impact:** if the master key sits in plaintext/env on the VPS, physical or legal
  seizure of the server weakens the crypto-shredding guarantee; the registry key is the federation
  trust root. **These are the top items between beta and 1.0.**
- **G2 — Client XSS surface = `innerHTML` + manual `esc()` discipline.** The client renders via
  `app.innerHTML = \`...\`` with `esc()` on interpolated untrusted data. This is correct *today*, but
  it is a discipline, not a guarantee: one missed `esc()` on a user-controlled string is stored/
  reflected XSS. **Mitigate cheaply:** add a CI grep that flags `${...}` inside `innerHTML` templates
  that isn't wrapped in `esc()`/a known-safe helper, and confirm the CSP forbids inline script
  (`script-src` with no `unsafe-inline`) so even a slip can't execute.
- **G3 — `node:sqlite` is an experimental Node API.** (See §3.) A security-relevant bug or behavior
  change in an experimental datastore is a real risk; the JSON fallback de-risks it but must stay
  tested.
- **G4 — Rapid response (F3) abuse at scale.** The honeypot/provocateur threat is the design's own
  highest-priority risk. The reviewer gate + independent-convergence + PoW are the controls — but an
  *under-staffed* reviewer pool means unconfirmed signals linger, and the feature is brand-new and
  legally novel. Watch real-world abuse closely; keep the "Unconfirmed until a human confirms" bar.
- **G5 — Device seizure of the vault.** The "if I'm taken" plan is on-device and encrypted, but if a
  phone is seized *unlocked*, it's reachable. Copy warns about this; UX could enforce (auto-lock on
  backgrounding, a duress option). Low-cost hardening, high-stakes payoff.
- **G6 — In-memory throttles reset on restart.** Rate-limit/PoW and source-independence state live in
  memory; a restart clears them, and a distributed adversary spreads across sources. Acceptable for
  now; note it.

**No evidence of:** SQL injection (parameterized), dependency CVEs (0 deps), secrets in client code
(CI-gated), or PII in logs/URLs (data-minimization is pervasive).

---

## 3. Dependency & platform-evolution risk ("future releases of dependent code trees")

CF has no npm dependencies, but it stands on runtimes and platforms whose future releases can break
or degrade it. Watchlist, by likelihood × impact:

- **`node:sqlite` (HIGH watch).** Explicitly **experimental/unstable**; the code even suppresses its
  warning. A Node major (or minor) can change or remove the API → the primary datastore breaks.
  **Action:** pin the Node version in deploy, keep the JSON fallback exercised by tests, and track
  `node:sqlite` stabilization before relying on it at scale.
- **Browser platform (HIGH watch).** The app leans on Service Worker, Web Push/VAPID, EventSource
  (SSE), Web Crypto, IndexedDB/kv, the Notification API, geolocation, and `beforeinstallprompt`
  (Chrome-only, and under active reconsideration by the Chrome team). **iOS Safari PWA push** has
  historically been late and fragile. Browser changes to SW lifecycle, storage eviction, or push
  could silently degrade offline/alerting. **Action:** feature-detect everything (largely done),
  monitor iOS PWA push, and keep a non-push alert path (the in-app SSE banner already exists).
- **Infra images (MEDIUM).** Caddy, systemd units, Docker (tileserver-gl + the tiles container),
  and Java/Planetiler for tile builds. A major-version bump can change config semantics.
  **Action:** pin image tags/versions in `deploy/`; the tile container is the most "moving" piece.
- **Push services (MEDIUM).** FCM/APNs/Mozilla endpoints + the VAPID spec evolve; Apple's Web Push
  on iOS is still maturing.
- **External data (LOW–MEDIUM).** Geofabrik/OSM extracts for the basemap and the recording-law guide
  (rcfp.org, allow-listed). Format/availability changes affect map builds and one link.
- **Crypto agility (LOW now, rising).** AES-256 is quantum-resilient; but registry signing and VAPID
  are ECDSA/ECC (ES256) — not quantum-safe long-term. No "harvest-now-decrypt-later" risk for
  signatures, but a future post-quantum transition for the registry/VAPID is a multi-year watch item.

---

## 4. Connectivity & offline resilience

**Works with no wifi *and* no data** (verified in the SW precache + on-device code): the app shell
loads; Know-Your-Rights and the hotline/resource lists are cached (read your rights, see the
numbers); the detention vault is fully on-device/encrypted; a report can be written and is held in an
on-device queue that auto-sends on reconnect; and **calling a hotline works on bare cell voice** even
with data off, as long as there's any signal.

**Needs a live connection:** receiving live alerts (SSE + push), loading the map basemap, real-time
report submission, camera data, and rapid-response signals.

**Hardening against jammers / tower failure — recommended ladder (PWA kept; mesh set aside per
decision):**
1. **Offline map tiles + cached last-known alerts (MEDIUM effort, in-platform).** Pre-download a
   region's tiles and cache the latest alert snapshot so the map and recent alerts render with no
   data. Turns "cache of static pages" into "usable situational map offline."
2. **SMS / Signal receive-only alert fallback (MEDIUM effort, real tradeoff).** When the tower is up
   but **data is throttled/jammed**, SMS still lands. A receive-only Signal channel is already
   *designed* (set aside on `feature/signal-alerts`). SMS reaches the most people but is unencrypted
   and carrier-logged — a deliberate privacy cost to weigh against privacy-by-construction.
3. **Local "people's node" (LOW effort, ops).** A trusted person runs a local hotspot or a spare CF
   node at a protest to bridge nearby devices — uses the existing PWA, no new app.

**Note:** true device-to-device mesh was evaluated and **set aside** — a pure PWA can't do it (the
web platform lacks peer-radio APIs), and a native build would cost app-store takedown-resistance and
zero-install anonymity, which are core to the mission. CF **degrades gracefully** offline but is **not
jammer-proof**; the ladder above is the in-platform ceiling.

---

## 5. Accessibility audit

**Frameworks referenced:** WCAG 2.2 AA (primary), Section 508 / EN 301 549 (which defer to WCAG),
WAI-ARIA 1.2, and WCAG's cognitive guidance (COGA / plain-language).

**Strengths (unusually good for a small project):**
- **Runtime contrast enforcement** that lifts text toward ≥4.5:1 and evaluates the **worst of normal,
  protanope, and deuteranope luminance** — i.e., contrast is guaranteed even for red-green color
  blindness. This is effectively AAA-grade and rare.
- **Low-sensory ("calm") theme** + `prefers-reduced-motion` handling (animations/transitions
  disabled) — strong sensory/cognitive accessibility.
- Semantic structure: a **skip link**, `role` landmarks (alert/status/group/img/note), **aria-live**
  regions, `aria-pressed`/`aria-current` on toggles/tabs, **57 labeled form controls**, alt text on
  both images, and proper `lang`/`dir` handling (RTL verified live in Arabic/Urdu this week).

**Major accessibility gaps (need work / human testing):**
- **A1 — Route-change focus & announcement (HIGH).** The app is a hash-routed SPA that replaces
  `app.innerHTML` on navigation. There's a skip link and `tabindex=-1` on `#app`, but it's **not
  verified that focus moves to the new view's heading and that the change is announced** to a screen
  reader on each route. Without it, SR/keyboard users can lose their place on every navigation.
  **Fix is small:** one helper that focuses the new `<h1>` and announces via a polite live region.
- **A2 — Map keyboard/SR operability (HIGH).** Area selection (tap the map to watch/commit) is
  pointer-based. There *is* a non-map path ("use my location" + a name field), but confirm every
  map-driven action (watch an area, pick a camera location, commit-to-assemble) has a
  keyboard/screen-reader-accessible alternative.
- **A3 — Manual screen-reader + real-device testing not done (HIGH).** VoiceOver (iOS/Mac), NVDA
  (Windows), and TalkBack (Android) passes are the only way to confirm the dynamic flows. This is a
  verification gap, not a known defect.
- **A4 — Color-plus-shape coverage (MEDIUM).** Alert status and camera dots appear to use shape
  (hollow vs filled) and a signifier key, not color alone — confirm this holds for *every* status
  signifier (don't rely on color for verified/unconfirmed/retracted anywhere).
- **A5 — Target size & heading order (MEDIUM).** Verify tap targets meet WCAG 2.5.8 (24px) / ideally
  2.5.5 (44px), and that heading levels never skip across the 24 views.
- **A6 — Reviewer console (LOW).** English-only by design and reviewer-facing, so lower priority, but
  it inherits the same SPA focus caveats.

---

## 6. Usability & information architecture

The IA was overhauled this cycle (Help → a focused crisis directory, Safety to its own page, Home
decluttered), which materially improved it. Remaining findability and linkage work:

- **U1 — Scattered operator/"run a node" content (MEDIUM, you flagged this).** The old "Technical
  support" section was intentionally removed and its pieces spread to Join (hosting), About
  (source/contact), and the footer (how-it-works). Nothing was lost, but for someone who wants to
  **run a node or contribute** — the engine of the "can't be shut down" mission — there's no single
  discoverable entry point. **Recommend:** a consolidated "Run Common Front / For developers" page
  (home: About or a dedicated route), linked from About and the footer, *not* re-cluttering the
  crisis Help directory.
- **U2 — Contextual linkage at the point of action (MEDIUM, high value).** Add inline links where a
  person already is: "Know your rights" and "Lock down your phone" from the report flow and the alert
  card; "find local help" from an alert; rights surfaced at the rapid-response moment (the F3 design
  already calls for this). The offline KYR content exists — this is wiring, not new content.
- **U3 — Rapid-response discoverability (MEDIUM).** "Respond nearby" / commit-to-assemble lives inside
  the Map/Live view. Confirm a new or stressed user can find it; consider a clearer entry.
- **U4 — Depth check (LOW).** Confirm the deep, high-stakes features (vault, surveillance map) are
  ≤2 taps from Home and consistently reachable.
- **U5 — First-run orientation (LOW, high value).** A one-time "first 60 seconds" card orienting a
  scared first-time user to the three threats and what to do would reduce confusion at the worst
  moment. The two-door Home framing is a good start.

---

## 7. Copy & content

English copy is a genuine strength: disciplined, de-paternalized, plain-language, with an enforced
voice-lint and a "copy-audit after every major change" rule. The abolitionist framing is coherent
("watch power, not people"; accountability ≠ punishment). **The gap is not English — it's that the
other 10 languages are machine-first-pass and unreviewed** (see §0/P0). Also: a handful of operator-
facing strings were removed with the Tech section (§U1); restore them with that consolidated page.

---

## 8. Functionality & feature maturity

Mature and shipping: report → human review → area alert; KYR (offline); detention vault; surveillance-
camera map + export; Help (3-threat national + device-located local tier); community resource pipeline
(submission → ≥2-source verification → publish); offline report queue; verifiable public record;
federation/registry; reviewer console with coverage tracking; 10-language i18n; solidarity themes.
**Newest and least proven:** F3 rapid response (witness call + commit-to-assemble) — shipped today,
sound on paper, unproven in the field. Set aside on a branch: receive-only Signal alerts.

---

## 9. Asymmetric-value opportunities (high leverage, low effort, no scope creep)

1. **Native review of the *safety-critical* strings only** (not all 916). Curate ~30 strings
   (rights, hotlines, vault warnings, dispersal/arrest guidance) and get those reviewed per language.
   Tiny effort vs. the whole corpus; removes the #1 release risk. *(Operational.)*
2. **Contextual linking (U2).** Wire existing KYR/safety content into the report flow and alert card.
   Low code, direct safety + usability payoff.
3. **Consolidated "Run a node / Contribute" page (U1).** Restores lost content and recruits node
   operators — federation is the resilience mechanism. Strategic value, small build.
4. **Two CI guards:** an `innerHTML`-without-`esc` grep (G2) and a check that the JSON datastore
   fallback still passes (G3). Cheap; prevents the two most consequential silent regressions.
5. **Route-change focus helper (A1).** ~20 lines; the single biggest screen-reader win.
6. **Vault auto-lock on backgrounding + optional duress (G5).** Small, high-stakes.
7. **Pin runtime/infra versions** (Node, Caddy, tileserver, Docker tags). Minutes of work; de-risks
   half of §3.
8. **Cache last-known alerts for offline display.** Small SW change; meaningful resilience bump.

---

## 10. Prioritized action items

**P0 — before relying on it beyond the staffed home region:**
- Native review of safety-critical strings (≥ the ~30-string set), Amharic first.
- Close key custody: H2 (master-key handling) and H3's last step (registry key offline). *(Owner.)*
- Decide/settle the service-area scope (national vs. DMV) so coverage claims match config.

**P1 — near-term:**
- Route-change focus/announcement (A1) + manual SR/keyboard pass (A3) + map a11y alternatives (A2).
- Consolidated "Run a node / Contribute" page (U1) and contextual linking (U2).
- CI guards for `innerHTML`/`esc` (G2) and the JSON fallback (G3); confirm CSP blocks inline script.
- Pin runtime/infra versions (§3); keep the JSON fallback tested against `node:sqlite` drift.
- Field-watch F3 rapid response for abuse; grow reviewer capacity / after-hours coverage.

**P2 — later / strategic:**
- Offline tiles + cached alerts; SMS/Signal receive-only fallback (weigh the privacy tradeoff).
- Target-size/heading-order a11y sweep; color-plus-shape audit (A4/A5).
- Post-quantum watch for registry/VAPID signatures.
- First-run orientation card.

---

*Prepared from a static review of the tree, the test suite, the 2026-12-05 security audit, and live
RTL QA. Items marked "needs human testing" (screen readers, real devices, native translators) are
verification gaps, not confirmed defects.*
