# Rapid response & assembly — design & legal posture

**Status: Phase 1 (witness call) and Phase 2 (commit-to-assemble) BUILT and tested. Live pending deploy.**

This is the deep design for the rapid-response / assembly signal sketched as **F3 ("Respond Now")**
in `FLAGSHIP_FEATURES.md`. It covers two phases and, above all, how the feature is built to
**maximize legal protection for end users and for the people who run Common Front** (the CF team and
independent node operators).


---

## What it is

A way for people in an area to signal they will show up, and — when enough independent signals
converge — for the app to surface that a lawful rapid response or assembly is forming nearby. It
reuses the same convergence engine that already makes reports trustworthy: many unconnected people
independently signalling the same thing in the same coarse area.

A report says *"I saw ICE here."* A commit says *"I will show up here."* Same rails.

## Non-negotiable principles

- **First-Amendment-protected activity only** — assembly, speech, press (recording), petition. The
  word "intervention" here means 1A-protected presence: witnessing, recording, legal observing, and
  showing up in numbers.
- **No obstruction, ever.** The app never coordinates blocking, interfering with, or physically
  confronting officers. No mechanism and no copy pushes anyone past protected activity.
- **Encourages lawful activity**, and surfaces know-your-rights at the point of action.
- **Neutral conduit.** Signals are user-initiated. Common Front provides general-purpose
  infrastructure for lawful coordination; it does not direct what any individual chooses to do — the
  same posture as any mapping, messaging, or event tool. The operator is not responsible for, and
  does not direct, users' independent lawful choices.
- **Maximize legal protection for users and operators**, by construction, not by promise.

## How it maximizes legal protection

### For end users
- **Anonymity by construction.** No account; a proof-of-work check, not an identity, gates a signal.
  Location is coarsened to a geohash cell on the device before anything is sent. A "commit" is held
  transiently, area-scoped, and expires with the window — and is never linked to a person. There is
  no record tying a named individual to "planned to attend." The strongest protection is that the
  data does not exist to subpoena.
- **Rights at the point of action.** Each activation surfaces the relevant rights (recording,
  dispersal orders, "am I free to leave") — informing, never instructing.
- **Coarse area and time window only.** No precise muster point is stored or broadcast.

### For operators and developers (CF team + node runners)
- **Neutral, viewpoint-neutral conduit for user-generated, lawful coordination** — the strongest
  posture for both First-Amendment protection (building protest infrastructure and encouraging
  lawful assembly is itself protected speech) and intermediary protection for third-party content.
- **CF authors no calls to specific action, selects no targets, and names no individuals.**
  Reviewers verify *authenticity* of a signal, never endorse or direct the activity.
- **Data minimization.** The platform holds as little as possible, so there is little to compel.
  **Federation** keeps each node operator independent — no central chokepoint, no central trove.
- **Acceptable-use terms** prohibit unlawful use (obstruction, violence, harassment, targeting an
  individual). This protects users and gives operators a clear "we prohibit illegal use" stance.
- The **public, tamper-evident record** evidences the tool's public-interest, journalistic and
  organizing character.

## Mechanism (reuses the convergence engine)

- A person taps **"I'll show up"** for a coarse cell + time window, gated by the same proof-of-work
  as a report. No account.
- When **independent** commits in a cell cross a threshold within the window, the app surfaces to
  people watching that area: *"A lawful response is forming near {area} — {n} neighbors in,"* with
  rights and the no-obstruction norm stated plainly.
- A **reviewer confirms authenticity** before an action alert is marked verified; until then it reads
  **Unconfirmed**, exactly like a report.
- The app surfaces that **interest is converging** at a coarse area and time — not a precise muster
  point. Specifics are coordinated by people off a known organizer channel. This limits the value of
  a spoofed signal to anyone trying to set a trap.

## Threat model

### Honeypot / provocateur (highest priority)
A fake "forming" signal could lure people toward a kettle or mass arrest. This is the reason the
verification bar for an **action** alert must be higher than for an **informational** one.
Mitigations: a higher convergence threshold; a reviewer in the loop before "verified"; an explicit
Unconfirmed state; proof-of-work plus convergence-from-independent-signals to resist burner spoofing;
surface a coarse area and converging interest rather than a precise point; never auto-direct people
to a spot.

### The adversary receives the alert too
Any open rapid-response signal is semi-public — so is a bullhorn, a group text, or a posted protest
time. Mitigations: coarse area + time window + threshold limit pre-positioning value; no individual
or exact-location disclosure. The residual is inherent to an open call to lawful assembly and is
accepted as such.

### Spoofing / sybil
Proof-of-work; convergence from independent signals; rate limits; the reviewer gate.

### Deanonymization
No account, coarse location, transient intent, connection address hashed in memory only — the same
guarantees the report pipeline already provides.

## Staged rollout

1. **Witness / rapid-response call — Phase 1 (this is F3 as written).** Tied to a *verified ongoing*
   enforcement action: "witnesses needed nearby to observe, record, and support." Reactive,
   defensive, closest to the existing report -> verify -> alert flow, and legally the safest. Build
   this first.
2. **Commit-to-assemble — Phase 2 (the extension). BUILT.** Proactive formation from converging
   commits, with the higher verification bar above — the "enough people commit -> a lawful assembly
   forms" idea. As built: an anonymous, proof-of-work-gated "I'll show up" for a coarse cell + a
   person-chosen window (right now / next few hours / this evening); **5** independent commits
   (`ASSEMBLY_MIN_COMMITS`, > the report bar of 2) surface a **forming** signal as **Unconfirmed**,
   which a reviewer confirms or retracts (console “Forming assemblies”). A **live count** shows once
   formed; below threshold the count is private momentum to the committer only. Commits are
   memory-only, per-node, keyed by a connection hash for independence, never written to disk or tied
   to a person. Surfaces a coarse area + window only, never a muster point.

## Copy / voice

- First-Amendment framing throughout: assemble, witness, record, support.
- Inform, don't instruct; no combat metaphors; no obstruction language anywhere.
- Label every activation plainly: lawful, protected, your choice to attend. Surface rights each time.

## Decisions (Phase 2 build)

- **Threshold:** 5 independent commits (`ASSEMBLY_MIN_COMMITS`), configurable. Higher than the
  report alert's 2, per the honeypot bar.
- **Windows:** person-chosen — right now (120 min), next few hours (300), this evening (600),
  all configurable (`ASSEMBLY_WINDOW_*_MIN`). Different windows are different buckets.
- **Surface timing:** Unconfirmed first, reviewer confirms or kills — same posture as reports and
  the witness call, so momentum isn't lost waiting for a reviewer.
- **Momentum vs anti-gaming:** a live count is shown once formed; below threshold nothing surfaces.

## Still open

- Reviewer capacity for time-sensitive forming alerts (and an after-hours path).
- Tuning threshold and windows per area density once there's real usage.
