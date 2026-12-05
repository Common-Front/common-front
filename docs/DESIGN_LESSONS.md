# Design lessons from similar apps

Crowd-sourced sighting and "neighborhood safety" apps (ICEBlock, Red Dot, Citizen, Nextdoor, Neighbors) have a long, documented record of failure. This file collects what went wrong, what to design **for**, and what to design **against**. Most of these shaped Common Front's core decisions; the ⚠️ items are gaps still worth closing.

Sources include EFF's work on community-surveillance apps, security researchers' analyses of ICEBlock, immigration defense attorneys, and reporting by Mother Jones, 404 Media and others. Treat this as a living document.

## 1. Unverified reports are mostly wrong
Without verification, these apps spread rumors, not facts — one analysis of ICEBlock estimated ~98% of reports were false positives. People see uniforms or an unmarked van and assume ICE. Even sympathetic advocates called the apps of limited use because of misinformation and false alarms.
- **We design for:** human review, the two-person rule, per-field verification, a clear "Reported" vs "✓ Verified" distinction, and a delayed public record.
- **⚠️ Watch:** live alerts are faster and looser than the record. Keep unconfirmed/verified visually unmistakable, and make retraction one tap.

## 2. "All clear" is dangerous
A defense attorney warned these apps create a false sense of security that can make things *more* dangerous. An empty map is not safety.
- **Design for:** "no reports yet," never "all clear." Reinforce know-your-rights regardless of the map.

## 3. It will be flooded with fake reports on purpose
Opponents have openly organized to post fraudulent sightings — to sow confusion and to discredit the tool.
- **We design for:** proof-of-work, per-connection rate limits, human verification, independence checks.
- **⚠️ Watch:** treat a sudden burst of similar reports as a manipulation signal, not corroboration. Surface that pattern in the reviewer console.

## 4. Device location is not proof
GPS is trivially spoofed; radius limits don't stop abuse. Verification must rest on evidence and independent human reports, never on a phone claiming to be nearby.

## 5. Unproven privacy claims destroy trust
ICEBlock was criticized for "completely anonymous / impossible to trace" claims with no threat model and closed source.
- **We design for:** open source (AGPL), a published threat model, retention and privacy docs, no accounts, IPs never stored. Never overclaim — state exactly what is and isn't protected.

## 6. Fear, paranoia, and notification fatigue
EFF: these apps became "a cesspool of racial profiling, cop-calling, gatekeeping, and fear-spreading." Constant alerts fuel panic.
- **Design for:** calm, specific, minimal notifications; narrow user-chosen areas; no engagement mechanics or streaks.

## 7. Racial profiling / targeting the wrong people
The deepest, most consistent criticism of the whole category. Citizen had to exclude vague "suspicious person/behavior" reports to curb profiling; broadcasting an accusation can make an innocent person a suspect.
- **We design for:** reports must be about a named agency or organized group, never a private individual; summaries describe conduct, not people; identifier scrubbing.
- **⚠️ Never loosen:** the "no private individuals" rule and curated subject lists are the firewall against becoming a profiling tool.

## 8. Vigilantism and confrontation
Vigilante/Citizen drew bans and pushback for encouraging confrontation and unsafe behavior.
- **We design for:** "don't follow or confront"; alerts omit direction of travel and vehicles; no live tracking of agents. This restraint is a core safety and legal differentiator — hold it.

## 9. Deplatforming
App-store apps in this space were removed under government pressure. Installing straight from the web (PWA) removes that single point of failure. Lean into it; make installation easy and explain why.

## 10. The people and machines around the app are attack surface too
The 2026-12-05 audit found that the biggest risks were no longer in the request handlers: a third-party map page sharing the app's domain, the master key on the same disk as the data it protects, production database copies on the admin's laptop, and exact arrival times that a carrier's records could be matched against. Data minimization has to cover every copy, every key and every timestamp, not just what the API returns.
- **We design for:** the operator rules in [SAFETY.md](SAFETY.md#for-operators), and the security backlog in [FUTURE_WORK.md](FUTURE_WORK.md#security-backlog-from-the-2026-12-05-audit).
- **⚠️ Watch:** an "opt-in" convenience that stores something revealing (removed Dec 5, 2026: "Remember my topics") is the same mistake on the user's phone.

## What critics say to build instead
- Verify before spreading, the way rapid-response networks do (announcement-only + physical verification). ✅
- Open source; publish a threat model. ✅
- Prioritize legal observers and connecting families with lawyers. ✅ (Get Help)
- Adopt a **warrant canary** and a legal response plan. ✅ legal plan / ⚠️ no warrant canary yet.
- Partner with established immigrant-defense / rapid-response orgs. ⚠️ Not yet — this was the single biggest thing reviewers said ICEBlock lacked. It provides legitimacy and real verification capacity.
- Do **user research** with at-risk users before launch. ⚠️ Not yet.

## Open gaps to close before or near launch
1. **Warrant canary** on the site, updated on a schedule.
2. **Formal partnerships** with local rapid-response and immigrant-defense organizations.
3. **User research** with the people this is actually for.
