# Adoption & retention backlog

Operationalizes the strategy report (`docs/ADOPTION_RESEARCH.md`) and the product direction
(`docs/FLAGSHIP_FEATURES.md`). The reframe: **Common Front is privacy-safe, abolitionist safety
infrastructure that trusted organizations hand to their people — not a consumer app chasing
downloads.** Two structural moats make it winnable: an un-removable self-hosted PWA, and un-subpoenable
zero-data architecture.

**Know-your-rights is baseline, not the headline.** KYR is a commodity (every org ships a red card), so
it stays as the always-useful floor. The *reason to download and keep* Common Front is the flagship
layer below — features only an anonymous, zero-data, un-removable, community-verified network can ship.

Effort/impact are directional, not measured. Convert any item to a GitHub issue as you pick it up.

## Flagship features — the must-have layer (full specs in `docs/FLAGSHIP_FEATURES.md`)

- [ ] **F1 — Detention-readiness vault + safe check-in.** `build first` · On-device "if I'm taken"
  plan (guardianship, lawyer, documents, pre-written messages) + a check-in that releases it to chosen
  people if you go dark. The proven Notifica demand, done the only safe way (all on-device, no server
  contact list). Highest personal pull; fully on-device so low infra risk. _Vault ships now; automated
  release mechanism needs a dedicated privacy design._
- [ ] **F2 — Counter-surveillance map as flagship.** `build first` · Elevate the existing `cam.*`
  ALPR/Flock/face-rec/CCTV map to a headline surface — "see where you're being watched" — plus
  exposure-aware routing. Pure differentiation, already partly built, ordinary-day utility.
- [ ] **F3 — Rapid-response activation ("Respond Now").** Turn a verified alert into an anonymous call
  for nearby people to witness/film/show up — no roster to seize. Makes Common Front the dispatch tool
  for DMV rapid-response networks.
- [ ] **F4 — Verifiable accountability record + pattern views.** Implement the designed
  (`VERIFIABLE_RECORD.md`) tamper-proof signed record + aggregate agency/corridor pattern exports for
  legal defense, FOIA, journalism. Aggregate/agency-level only, never individuals.
- [ ] **F5 — Trusted signal in the panic (anti-rumor).** A "is this real?" lookup + shareable
  Verified/Unconfirmed/Retracted verdict card to forward back into WhatsApp. The credible counter to
  planted fakes.
- [ ] **F6 — Works when they shut the others down (resilience).** Offline report queue (designed), SMS
  bridge, printable/QR cards; mesh relay as R&D. "The one that still works."

## Supporting bets (make the flagship layer land)

- [ ] **S1 — KYR/resources as the always-useful baseline** (NOT the headline). Keep it offline-capable
  and instantly useful to the first installer, but it's the floor, not the pitch. `Med · Med`
- [ ] **S2 — Distribute via trusted orgs: train-the-trainer kit + QR on red cards/flyers.** Install
  happens in the room, walked through by a trusted trainer. `Low–Med · High`
- [ ] **S3 — Platform-specific install UX.** Android one-tap (`beforeinstallprompt`/WebAPK); iOS
  localized illustrated "Add to Home Screen" sheet triggered on interest, never on load. (On the
  existing backlog.) `Low · Med–High`
- [ ] **S4 — Lead with hard anti-surveillance trust differentiation** (vs. Citizen/Nextdoor/Ring);
  link the auditable repo at the install moment. `Low · High`
- [ ] **S5 — Org-endorsement pack: plain-language security one-pager + threat model.** The gate to the
  distribution playbook. _Drafted: `docs/ORG_SECURITY_BRIEF.md`._ `Low · High`
- [ ] **S6 — Minimize on-device risk surface + say so** (no contacts/identity/history; quick-hide/exit;
  "stores nothing"). Answers phone-seizure fear. Ties to backlog L7. `Low · Med`
- [ ] **S7 — Treat push as best-effort with resilient fallbacks** (in-app alert feed on open; prioritize
  Android). iOS web-push is install-gated and unreliable. `Med · Med`

## Measurement (privacy-safe only)

- [ ] **M1 — Payload-weight audit of the KYR/offline layer** against data-poverty targets (~3–227 KB
  exemplars; ~23% of Hispanic smartphone owners are smartphone-dependent). `Low · Med`
- [ ] **M2 — Success metrics that respect the constraint:** anonymous area-level density (active
  reporters/receivers per km²) and verified-report accuracy — never per-user profiling or referral
  attribution.

## Distribution playbook (GTM, not code)

- [ ] **D1 — Saturate dense DMV clusters one at a time** (a corner, a parish, a worksite, a school
  community) to alert-usefulness before broadening. Density beats raw installs.
- [ ] **D2 — Partner with DMV anchors**: rapid-response hotlines (Sanctuary DMV), faith orgs,
  promotoras, worker centers, CASA, Washlaw. Offer the reporting/alert/response layer as *their* channel.
- [ ] **D3 — National on-ramp = the public-record + verifiable-accountability layer** (geography-
  independent); switch on local 5 km alerts + Respond Now once a local trusted org routes through it.
- [ ] **D4 — Pursue trusted-messenger endorsements** (EFF, immigrant-rights/abolitionist networks) and
  an independent security audit; publish the results (the Signal playbook).

## Do NOT do — reject on privacy/safety grounds

Standard growth/engagement tactics prohibited here. The harms of Citizen/Nextdoor/Ring were
**architectural** — features to refuse to build, not just to moderate.

| Do NOT | Why | Instead |
|--------|-----|---------|
| Any police-integration (call/forward-to-police, scanner rebroadcast) | Citizen's concierge calls police; Nextdoor's worst harm was Forward-to-Police | Point reports **at** enforcement activity, never at individuals/neighbors |
| Rewards, bounties, "suspect" targeting | Citizen's $30k bounty hit an innocent unhoused man, reached ~1M | Incident-scoped, area-level reports on enforcement only |
| Social/crime feed or contact graph | Didn't drive engagement; bred racist comments + fear in studies | Curated KYR/resources; support real-world ties, not an in-app graph |
| Auto-publishing unverified reports as live "red dots" | Reads as imminent threat; gets people hurt | Human verification + Unconfirmed/Verified/Retracted labels + 2-hour expiry |
| Behavioral personalization/profiling | Requires tracking | Coarse self-declared area + on-device language/topic filters |
| Streaks, gamified daily opens, per-user re-engagement | Require tracking; manufacture fear/compulsion | Earn opt-ins by value; rare, frequency-capped broadcast updates |
| Referral tracking / install attribution | Requires tracking; breaks anonymity | QR codes + plain links at trainings; measure anonymous area density |
| Requiring accounts/phone numbers for alerts | Recreates the Notifica honeypot that forced a shutdown | No-accounts; on-device subscription + content-free push |
| Retaining location histories / a queryable sightings DB | Rebuilds the Ring/Neighbors surveillance ecosystem | Ephemeral, expiring, area-level alerts tied to nothing |

## Honest limits (carry into execution)

No quantitative benchmarks exist for this category (no PWA install-conversion or Day-30 retention curves
for infrequent-use safety tools, no user-per-km² density threshold). Some figures (iOS cache eviction,
PWA retention) are vendor-sourced — verify in first-party testing. Two flagship features carry unsolved
design problems to prototype and threat-model before promising: F1's automated release mechanism and
F6's mesh relay. The plan rests on structural analogy (cold-start saturation, Signal) and documented
cautionary cases (Notifica, Panic Button, Citizen). Validate with the privacy-safe metrics in M2.
