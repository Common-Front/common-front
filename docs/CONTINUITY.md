<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
# Continuity, succession & rapid response

Common Front must not depend on one person. If the founder or an administrator is detained,
arrested, deplatformed, or simply unavailable, the service has to keep running and the people who
rely on it have to stay protected. This document is the plan for that. Fill in the bracketed
fields, keep it current, and make sure at least one other trusted person has read it.

> This is an operational plan, not legal advice. Line up a real lawyer (below) who can advise you.

## 1. Access inventory — who holds what

The goal: **no single person is the only holder of anything critical**, and losing any one
person does not lock everyone else out.

| Asset | Primary holder | Backup holder | Where it lives |
|---|---|---|---|
| Server / SSH access | `<FILL IN>` | `<FILL IN>` | `<FILL IN>` |
| Admin reviewer account(s) | `<FILL IN>` | `<FILL IN>` | — |
| **Master key** (`MASTER_KEY_HEX`) | `<FILL IN>` | `<FILL IN>` | Offline, **never on the data host** |
| Domain / Njalla login | `<FILL IN>` | `<FILL IN>` | `<FILL IN>` |
| VAPID push keys (`data/vapid.json`) | `<FILL IN>` | `<FILL IN>` | With server backups |
| Repo / GitHub | `<FILL IN>` | `<FILL IN>` | github.com/Common-Front |

### Master key custody (the crown jewel)
Losing it makes every encrypted report permanently unrecoverable; leaking it with the data
exposes everything in retention. So:

- At least **two trusted holders**, each with an independent copy, stored **offline** (password
  manager vault or paper in a safe), **never on the server that holds the data**.
- Document who holds it. Rotate holders when someone leaves.
- A seizure of the data host without the key yields only crypto-shredded ciphertext — keep it
  that way.
- **Keep it off the data host's disk.** If `MASTER_KEY_HEX` lives in `/etc/common-front/env`, a
  disk image or a live seizure decrypts everything still within the retention window. Supply it at
  boot instead — `systemd-creds` backed by a TPM, or `sudo systemctl set-environment
  MASTER_KEY_HEX=… && sudo systemctl restart common-front` after each reboot (see `DEPLOY.md`).
  Trade-off: after a reboot the app can't open evidence until you re-supply the key. That is the
  single highest-impact hardening step for a seizure scenario.

## 2. Second administrator (do this first)

`GOVERNANCE.md` already requires **at least two administrators** so legal holds and appeals stay
independent. Until that second admin exists, the project has a bus factor of one.

- [ ] Recruit and enroll a second administrator (`node server/cli.js add-reviewer` → grant admin)
      with their own TOTP and recovery codes.
- [ ] Give them independent server access and a copy of this document.
- [ ] Confirm they can run the deploy, review queue, and legal-hold flows without the founder.

## 3. If the founder / an admin is detained, arrested, or unreachable

**First hour:**
- [ ] A remaining trusted person activates the legal contacts in section 4 — immediately.
- [ ] Notify the second admin; they confirm the service is up and takes over day-to-day review.
- [ ] Do **not** hand over credentials, the master key, or user data to anyone demanding them
      without counsel — route all demands through the lawyer.

**Keep the service running:**
- The second admin already has independent access (section 1), so nothing has to be recovered
  from the detained person.
- The two-person rules and audit logging stay in force — a single person, even under pressure,
  cannot publish false summaries or quietly weaken protections.

**Do not:**
- Court or welcome detention as a mobilization tactic. It is a grave harm to you, it removes the
  project's admin and (if held by one person) its master key, and any public response is a hope,
  not a guarantee. The plan is to make the project survive *without* you if it comes to that —
  not to rely on your arrest to accomplish anything.

## 4. Legal rapid response — set up *now*, before anything happens

The DMV has a dense civil-rights and immigration legal community. Organize it in advance so a
response fires in the first hour instead of being improvised. Establish contact and get on their
radar now:

- [ ] **National Lawyers Guild — Maryland** (your own arrest/detention; MD-barred lawyers, jail
      support — this is the right chapter for a Montgomery County arrest): maryland@nlg.org ·
      (443) 842-4170 · nlgmaryland.org. Legal-observer / support requests by voice or text:
      (410) 304-6343. The Guild does not charge.
- [ ] **National Lawyers Guild — DC** (DMV ICE line and DC-side support): dcmassdefense@gmail.com ·
      DC legal-support hotline (202) 850-0010 · report ICE activity (text or call) (202) 335-1183.
- [ ] **EFF — Electronic Frontier Foundation** (the app itself: platform-takedown pressure, First
      Amendment, developer defense; free, with a pro-bono cooperating-attorney network):
      info@eff.org · Signal +1-510-243-8020.
- [ ] **ACLU of Maryland** (civil liberties, First Amendment): aclu-md.org — submit a request for
      legal help through the site.
- [ ] **FIRE** (free First Amendment representation if a platform is pressured to pull the app):
      thefire.org — submit a case.
- [ ] **CASA** (DMV immigrant-rights rapid response): raid tipline 1-888-214-6016.
- [ ] **A named attorney** (civil-rights / digital-rights / immigration) who will pick up the
      phone for you specifically: `<name, number>`
- [ ] Write a one-page "if I'm detained" card: who calls whom, in what order, and what to say.
      Give a copy to the second admin and your support team (family/friends who would make the
      calls on your behalf).

## 5. Single-points-of-failure hardening checklist

- [ ] **Second administrator** enrolled (section 2).
- [ ] **Master key** held by two people, offline, off the data host (section 1).
- [ ] **Njalla domain/VPS renewal** — paid through **Jan 7, 2027**. Confirm auto-renew is on (card
      on file) or renew manually before then; a lapsed domain/VPS takes the whole service down.
      (A reminder is set for Dec 26.)
- [ ] **Rate-limiting reverse proxy + headroom** in front of the box: the single small VPS
      (3 cores / 4.5 GB / no swap) is weakest under exactly the surge or DoS that a real crackdown
      brings. Add a proxy with rate limiting, and add swap.
- [ ] **Backups tested** — at least once, actually restore to a clean machine and confirm the app
      comes up: copy `data/` (the SQLite store and encrypted evidence) and `data/vapid.json` across,
      supply the same `MASTER_KEY_HEX`, run `deploy/setup.sh`, then verify a report opens and a test
      alert sends. A backup you have never restored is a guess, not a backup.
- [ ] **Master key off the data host** (section 1) — supplied at boot, not stored in the env file.
- [ ] **Legal contacts lined up** (section 4).

## 6. Review cadence

Re-read and update this every quarter alongside the transparency report, and whenever anyone with
access joins or leaves.
