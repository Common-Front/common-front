# Community resource contributions — design spec

**Status:** implemented. The pipeline is live: a public "Suggest a resource" form
(`#/suggest`), the anti-abuse pre-screen, automated pre-verification against a trusted-orgs
dataset (`server/verify.js`), the two-person reviewer review in the console's **Resources**
tab, the denylist, community dispute and retraction, and a DB-backed directory
merged with the seed `kyr-resources.json` at serve time. Code: `server/resources.js`,
`server/index.js` (`/api/resources/*`, `/api/review/resources/*`), `public/js/app.js`
(`viewSuggest`), `server/console-app.js` (`viewResources`); tests in `tests/resources.test.js`.
This document is the design spec it was built to; the one deferred piece is provenance in the
Ed25519 record (see below) — today provenance lives in each entry's `reviewLog` and the audit log.
It describes how community members — not just the operator and not just node
hosts — can add local/state resources, so content scales as a community effort.

## The non-negotiable principle

**A submission is a claim to verify, never trusted on arrival.** The verified badge is
earned only by independent reviewer confirmation against **two or more authoritative
sources**. Default-deny for new organizations: nothing an unknown submitter sends is shown
to the public as *verified* until a reviewer confirms it.

**One narrow exception — automated pre-verification (`server/verify.js`):** a submission that
*uniquely and consistently* matches a bundled, already-vetted trusted-orgs dataset is
auto-staged with the **unverified** badge — carrying only the vetted record's own data, never
the submitter's — pending a human spot-check, and it auto-expires if no reviewer confirms it
within the window. Even then the public sees "unverified", not a trusted entry. There is no
network I/O in this match, so no SSRF surface.

Fail safe: a missing resource is better than a malicious one — a wrong hotline during a raid
is catastrophic, so when in doubt, don't publish.

## Threat model (what we guard against)

1. **Malicious resource** — a "hotline" that is a trap (reports callers to ICE; a glasshouse).
2. **Impersonation** — a real org's name paired with a wrong or hostile number.
3. **Troll / spam / defacement** — garbage, offensive, or bulk submissions.
4. **Poisoning at scale** — automated floods to exhaust reviewers or slip one entry through.
5. **Fabricated sources** — a plausible submission citing fake or dead "sources."
6. **Doxxing** — a private individual's details submitted as a "resource."
7. **Reviewer targeting** — submissions designed to burn out or expose reviewers.

## Pipeline

### 1. Submission — low barrier, no account
- Entry points: a "Suggest a resource" link on the Help and Know-Your-Rights pages.
- Fields: org name; category (report / legal / kyr / detention); phone and/or URL;
  state/region; short note; **two or more sources (required)**; optional submitter contact
  (so a reviewer can follow up); optional relationship to the org. **Text only in v1 — no
  file uploads.**
- Guards at submission:
  - **Proof-of-work** (reuse `solvePow`) — throttles bots and bulk without an account or CAPTCHA.
  - **Per-connection daily rate limit** (reuse `sourceKey` daily-salted HMAC).
  - **No identity stored** beyond the optional contact; the IP becomes a daily-salted HMAC
    for limits only, never stored raw.
  - **Scrub + caps** (reuse `scrub`), length limits, and reject anything that looks like an
    attachment.

### 2. Automated pre-screen — cheap filters before a human sees it
- Reject if fewer than two sources.
- **Phone/URL sanity**: valid phone format; the number is not on a denylist (known-bad /
  ICE-tip numbers); URLs resolve to a real host (no shorteners or redirect chains); flag
  dead source URLs.
- **Duplicate detection**: dedupe against existing entries and the pending queue (stops
  floods and resubmission of rejected entries).
- **Private-individual guard**: heuristic flag if it looks like a person rather than an org
  (personal name/number, "my friend" phrasing) → extra scrutiny or auto-reject.
- **Volume anomaly**: many submissions from one HMAC or region in a short window → throttle
  and flag (poisoning defense).

### 2.5 Automated pre-verification (option B) — `server/verify.js`
- After the pre-screen, a clean (unflagged, non-duplicate) submission is matched against a
  bundled **trusted-orgs dataset** (`server/data/trusted-orgs.json`) — organizations already
  confirmed against two or more authoritative sources. **No network I/O**, so no SSRF surface.
- A match counts only when it is **unique and self-consistent**: the phone and, if given, the
  web host must point to the *same* trusted record (a trusted number paired with an
  attacker URL is rejected), and the scope must agree.
- On a match the pipeline **auto-stages the trusted record's own canonical data** (never the
  submitter's fields) as an `autostaged` community resource with the **unverified** badge. It
  is live immediately but visibly unverified, and **auto-expires** out of the directory if no
  reviewer confirms it within `RESOURCE_AUTOSTAGE_EXPIRE_DAYS`.
- A reviewer **Confirm**s it (→ a normal verified, published entry) or **Retract**s it from the
  console's **Auto-staged — needs confirmation** section. Kill switch: `RESOURCE_AUTOVERIFY=0`
  routes everything to the full queue below.
- **Coverage grows breadth-first, by patch.** The dataset holds organizations confirmed against
  two or more authoritative sources and not already in the seed. An org whose only web presence is
  a shared social platform (instagram.com, facebook.com, …) is matched by **phone only** — a bare
  social host is not a unique identifier (the handle is in the path), so it is never a match key.

### 3. Human review — two-person, reusing the existing machinery
- Submissions land in the **reviewer queue** (same console as report and volunteer applications).
- The reviewer **independently re-finds and confirms** the org and its number/URL against
  **two or more authoritative sources** (the org's official site, a government or legal-aid
  directory, a reputable nonprofit directory) — not the submitter's sources taken on faith.
- **Verify the number**: for a hotline, confirm the number reaches the claimed org or matches
  its published number. A malicious number is the highest-harm attack — never trust a
  submitted number blindly.
- **Conflict-of-interest declaration** before reviewing (existing norm).
- **Two-person rule for new orgs**: one reviewer verifies, a second approves before publish —
  defends against a single duped or compromised reviewer. Edits to an existing verified entry
  may be single-review.
- Actions: **Verify & publish** (→ verified badge); **Hold / Reject** (with reason); **Flag as
  malicious** (→ feeds the denylist and anomaly detection). The default is hold, never
  publish-unverified from an unknown submitter.

### 4. Publish, provenance, and community policing
- Published entries carry the verified badge; the publish action is written to the
  append-only, Ed25519-signed public record (who verified, when, which sources) — auditable.
- **Fast retraction**: any published resource can be pulled and logged if it later proves bad
  (reuse the alert/summary retraction path).
- **Community dispute**: a "report a problem with this resource" control on each entry (reuse
  the summary-dispute flow) routes to an uninvolved reviewer. The community polices published
  resources, not just submits them.

## Defense in depth — the anti-troll / false-submission layers

1. Proof-of-work + rate limits → stop bots and bulk.
2. Two required sources → filter low-effort trolls.
3. Automated pre-screen (format, denylist, dedupe, dead-source, private-person, anomaly).
4. **Independent two-source reviewer verification** (reviewer re-finds; doesn't trust the
   submitter) → the real wall against plausible fakes.
5. **Verify the number** → blocks the highest-harm attack.
6. **Two-person publish** for new orgs → defends against one duped reviewer.
7. **Default-deny for new orgs** → the safe state is "not shown." The one exception, an
   auto-staged match to the vetted trusted-orgs dataset, is shown only with the unverified
   badge, stages the vetted record's own data (not the submitter's), and auto-expires if
   unconfirmed.
8. Signed audit log + fast retraction + community dispute → catches what slips through.
9. Denylist + flag-as-malicious → poisoning attempts feed back into pre-screening.

## Data model (sketch)

- `resourceSubmissions[]`: `{ id, status: pending|verified|published|rejected|flagged|autostaged, name,
  category, state, phones[], url, note, sources[], submitterContact?, createdAtHash, reviewLog[] }`
- On publish → merged into the resources store with a `verified` flag and a provenance id.
- `denylist`: `{ blockedNumbers[], blockedDomains[] }`.

## The main architectural decision

**Where does published community content live?**

- **Option A — git JSON.** Publishing requires a maintainer git commit. Keeps the operator in
  the loop but doesn't scale without them — contradicts "community effort."
- **Option B — runtime DB the reviewer console writes (recommended).** The server stores
  published resources in its own store (`node:sqlite`), so a reviewer can publish without a
  git commit. Resources become a hybrid: the current vetted set stays as seed JSON, and
  community-added entries live in the DB, merged at serve time. This is what makes it scale
  as a community effort.

## Other decisions to lock

- **Unverified submissions**: hold new orgs; show only verified. The "?" (unverified) badge is
  reserved for seed entries that are single-source — not for unknown-submitter content.
- **Minimum sources**: two by default; consider three for hotlines (highest harm).
- **Second reviewer**: all new orgs (recommended), or hotlines only.

## Reuse map (keep new surface small)

Proof-of-work, scrub, rate limiting (`sourceKey`), the reviewer queue and console, the
two-person rule, the signed record, the dispute flow, and retraction **all already exist for
reports.** This pipeline mostly wires those to a new input type (resource submissions) and
adds the pre-screen filters and the denylist.

## Rollout order

1. Submission form + pre-screen + queue (reviewers see submissions).
2. Reviewer verify/publish to the DB-backed store + merge at serve time.
3. Community dispute + retraction on published resources.
4. Denylist + anomaly throttling.

Start where reviewers already are, then expand as reviewer coverage grows community by community.
