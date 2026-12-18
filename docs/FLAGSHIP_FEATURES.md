# Flagship features — the must-have layer

The adoption research (`reports/Common Front adoption and retention.md`) established the moats:
Common Front is **anonymous, zero-data, un-removable (self-hosted PWA), community-verified, and
abolitionist**. This doc takes the next step the research under-reached on: **know-your-rights is a
commodity** — every immigrant-rights org ships a red card — so KYR is table stakes, not a reason to
download. The features below are the reason. Each is something a tracking, account-based,
app-store-dependent competitor **structurally cannot build**.

Design test every feature must pass:
1. **Only possible because of a moat** (anonymity / zero-data / un-removable / verification / public record).
2. **A reason to install before anything happens** (download pull) **and to open when it matters** (use pull).
3. **Never crosses a do-not line** (`ADOPTION_BACKLOG.md`): no tracking, no accounts-for-alerts, no
   individual targeting, no police integration, no honeypot.

Priority order below is by "must-have" pull × feasibility. **Build order recommendation: F1 then F2
first** — F1 has the highest personal pull and is fully on-device (low risk to infrastructure); F2 is
already partly built and is pure differentiation.

---

## F1 — Detention-readiness vault + safe check-in  ·  _build first_

**Pitch:** An on-device "if I'm taken" plan — who cares for my kids, my lawyer and hotline, where my
documents are, a pre-written message to the people I love — plus a check-in that releases that plan to
people *I* chose if I go dark.

**Moat it exploits — zero-data by construction.** This is exactly the job United We Dream's Notifica
did (alert my network if I'm detained) — proven, desperate demand — and exactly the app that had to be
**shut down in Feb 2025 because it could no longer keep stored user data safe**. Common Front can ship
the same value the one way that's safe: the plan, the contacts, and the keys **never leave the device
in readable form**. No server-side contact list means no honeypot and nothing to subpoena.

**Pull.** Download: personal and family safety — you set this up *before* any raid, with no incident in
sight. Use: you revisit and update it (new lawyer, new guardian, new address) — that's a genuine
recurring reason to open the app that has nothing to do with an alert firing.

**Build sketch (grounded in the current stack):**
- Vault stored in IndexedDB (same on-device pattern as watched areas), encrypted at rest with a
  user passphrase/biometric via WebCrypto (AES-GCM). Server stores nothing, or at most opaque
  ciphertext it can never read.
- Contents: guardianship/childcare plan, lawyer + rapid-response hotline, document locations,
  pre-written multilingual messages ("I've been detained, here's what I need").
- **Safe check-in (the hard part — flag for design):** a dead-man's-switch with no server honeypot.
  Easiest safe version: an on-device scheduled check-in; if missed, the app surfaces a one-tap "send
  my plan" that uses the **device's own** SMS/share sheet to notify contacts (the app never stores the
  contacts server-side). Stronger version to explore: split the plan's decryption key across trusted
  contacts (Shamir secret sharing) so a server can hold only useless ciphertext and only the contacts,
  combining their shares, can open it — fully decentralized. **The vault alone is high-value and
  shippable now; the automated release mechanism needs a dedicated privacy design.**

**Guardrail.** Contacts, plan text, and keys never leave the device readable. No server-stored contact
list, ever — that is the exact trap that killed Notifica.

**Rides on:** existing on-device IndexedDB + no-account model; WebCrypto. New: vault UI, encryption, the
release-mechanism design.

---

## F2 — Counter-surveillance map, as the flagship  ·  _build first_

**Pitch:** "See where you're being watched." A community-maintained map of surveillance infrastructure —
plate readers (ALPR/Flock), face-recognition, traffic cameras, fixed CCTV — plus exposure-aware routing
("get there past the fewest plate readers").

**Moat — abolitionist counter-surveillance + community verification.** No mainstream app maps the
surveillance apparatus back at it; doing so is the whole point of the project. **You already started
this** (`cam.*`: OSM-seeded + community-submitted, with the seed-driven retirement pipeline), so it's
the fastest path to a flagship differentiator.

**Pull.** Download: curiosity and self-protection — people want to know what's watching their block,
raid or no raid. Use: consult before moving through an area; contribute a camera you spotted. This is
ordinary-Tuesday utility, which is what KYR fails to provide.

**Build sketch:**
- Promote the camera layer from a sub-layer to a **primary surface/tab** with its own entry point and
  framing ("Surveillance near you").
- **Exposure-aware routing:** given the camera/ALPR points (and, later, enforcement-activity hotspots),
  highlight lower-exposure paths or overlay "N plate readers on this route." Start simple (surface
  cameras along a drawn/selected route) before full routing.
- Filters by type (plate reader vs face-rec vs CCTV); keep the existing honesty line ("incomplete — a
  heads-up, not a guarantee").

**Guardrail.** Cameras are **public infrastructure, not people** — the existing design already forbids
mapping people, vehicles, or private interiors. Keep that bright line.

**Rides on:** `cam.*` (built), retirement pipeline (built), reviewer vetting (built). New: routing/
exposure overlay, elevated surface.

---

## F3 — Rapid-response activation ("Respond Now")

**Pitch:** Turn a passive alert into a coordinated, anonymous defense — a verified report can call for
nearby people to **witness, film, or show up**, with no roster to seize.

**Moat — anonymous real-time network.** A rapid-response network with no central list of responders is
only possible on an anonymous, zero-data substrate. This makes Common Front the **operational dispatch
tool** for DMV rapid-response networks — institutional, recurring, must-use adoption.

**Pull.** Download/use: organizers run their activations on it; members get to *do* something instead of
just doom-watching an alert.

**Build sketch:**
- On a verified or escalated alert, a "call for witnesses/support" flag triggers a payload-light push to
  nearby subscribers ("support requested near you — open to view").
- Responders signal anonymously: an ephemeral "on the way" count, optional self-selected role chips
  (legal observer / witness / has a car / speaks X) — **no identity, no stored roster**, all area-scoped
  and expiring with the incident.
- Optional ephemeral, identity-free coordination note per incident, auto-deleted on expiry.

**Guardrail.** No responder roster is ever stored; signals point at **enforcement activity, not
individuals**; everything ephemeral and expiring. Does not become a place to muster a crowd against a
person (stays clear of the Citizen line).

**Rides on:** alerts + no-payload push + verification + independence check (all built). New: the
call-for-support flag, anonymous responder signals, ephemeral incident thread.

**Two phases + legal posture:** the sketch above is **Phase 1** (reactive witness call on a verified
incident). **Phase 2** adds *commit-to-assemble* — when enough people independently commit in an area, a
lawful assembly surfaces as forming. Both phases, their threat model, and how the feature is built to
**maximize legal protection for users and operators** (anonymity by construction; neutral,
viewpoint-neutral conduit for user-generated lawful coordination; no obstruction; data minimization;
federation) are specced in `docs/RAPID_RESPONSE_DESIGN.md`. First-Amendment-protected activity only;
requires civil-liberties legal review (NLG / ACLU / EFF) before Phase 1 ships.

---

## F4 — Verifiable accountability record + pattern views

**Pitch:** A tamper-proof, signed, timestamped record of enforcement actions — plus aggregate agency/
corridor pattern views ("this agency ran N actions in this corridor this month") — usable as evidence
for legal defense, FOIA, journalism, and policy fights.

**Moat — un-alterable public record on un-removable infrastructure.** You already designed the
cryptographic record (`VERIFIABLE_RECORD.md`). The abolitionist teeth: **document the machine in order
to fight it.** This makes Common Front indispensable to legal-aid orgs and journalists — who then bring
their communities (institutional adoption → member adoption).

**Pull.** Download/use is institutional first: lawyers, reporters, advocates check and cite it, and
build workflows on it.

**Build sketch:**
- Implement the hash-chained, signed, append-only public-record log + standalone verifier per
  `VERIFIABLE_RECORD.md`, so anyone can prove the record wasn't altered or back-dated.
- Layer **aggregate pattern views**: agency × corridor × month counts, exportable (litigation/FOIA-
  ready) with the cryptographic proof attached.

**Guardrail.** Aggregate and **agency-level only — never individual officers as targets**. Verified,
non-identifying summaries only (already the public-record standard). This is pattern accountability, not
doxxing.

**Rides on:** verified public record (built) + `VERIFIABLE_RECORD.md` (designed). New: hash-chain + verifier,
aggregate export views.

---

## F5 — The trusted signal in the panic (anti-rumor)

**Pitch:** During a raid wave, WhatsApp and Facebook fill with rumor and **deliberately planted fakes**.
Common Front's human-verified, labeled, expiring alerts are the one place to check **"is this real?"**

**Moat — human verification + abolitionist neutrality + no engagement feed.** The research flagged
state-seeded disinformation and the "liar's dividend." Common Front can be the credible counter because
it verifies by hand and has no feed algorithm juicing the panic.

**Pull.** Use: the reflexive "let me check Common Front" during high-fear moments — trust compounds each
time it's right.

**Build sketch:**
- A fast "check a rumor" surface: look up whether Common Front has a matching Verified / Unconfirmed /
  Retracted / No-record entry for an area and time.
- A **shareable status card** ("Verified near Langley Park, 2pm" / "No confirmed report — treat as
  rumor") that people forward *back* into WhatsApp — moving a verdict, never user data.
- Lean harder on the existing "alerts can be planted to pull a crowd" framing.

**Guardrail.** No tracking of who checked what; shared cards carry no user data.

**Rides on:** verification pipeline + Unconfirmed/Verified/Retracted labels (built) + the de-paternalized
"can be planted" copy (shipped). New: rumor-lookup surface, shareable verdict card.

---

## F6 — Works when they shut the others down (resilience)

**Pitch:** Because the PWA can't be pulled and the comms *are* the product, Common Front should be the
tool that **still works when networks drop or centralized apps get removed** — offline queue, an SMS
bridge, printable/QR alert cards, and (feasibility permitting) local mesh relay.

**Moat — un-removable + comms-first.** Every centrally-gatekept competitor got pulled in 2025; Common
Front can't be. Make resilience an explicit, pitched feature: *"the one that still works when they take
the others down."*

**Pull.** Download/use: a reason to keep it installed as backup infrastructure even in quiet times.

**Build sketch (ordered by realism):**
- **Offline report queue** — already designed (`OFFLINE_REPORT_QUEUE.md`): finish a report offline, it
  sends when the connection returns.
- **SMS bridge** — receive/broadcast area alerts via a gateway number, no app needed, for the least-
  connected users. (Design to avoid a phone-number honeypot: one-way broadcast / ephemeral.)
- **Printable/QR alert + install cards** for in-person distribution.
- **Local mesh relay (explore, lower confidence):** Web Bluetooth mesh is constrained on the web
  platform — flag as R&D, not a near-term promise; the above three are the realistic wins.

**Guardrail.** The SMS bridge must not become a stored phone-number list; keep it one-way/ephemeral.

**Rides on:** `OFFLINE_REPORT_QUEUE.md` (designed), service worker, PWA. New: SMS bridge, printables, mesh R&D.

---

## The through-line

- **F1 + F2** are why someone installs this week with no raid in sight (personal pull).
- **F3 + F4** are why organizations build their work on it (institutional pull).
- **F5** is why people reach for it in the panic; **F6** is why it survives the moment it's needed.

None of these is KYR, and none can be cloned by a tracking, account-based, store-dependent app. KYR and
the resources directory stay — as the always-useful baseline, not the headline.

## Honest limits

Same as the research: no quantitative benchmarks for this category, so sequence by pull × feasibility and
validate with the privacy-safe metrics (anonymous area density, verified-report accuracy). Two features
carry real unsolved design problems — F1's automated release mechanism and F6's mesh relay — and those
should be prototyped and threat-modeled before they're promised. The vault-without-auto-release and the
elevated surveillance map are shippable now.
