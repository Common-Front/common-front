# Common Front — Hand-off

**As of 2026-12-19.** A point-in-time snapshot for anyone taking over or returning to the
project after a gap. It is a *map*, not a manual: each section links to the deeper doc that
owns the detail. For long-term custody and succession, read `CONTINUITY.md` and
`GOVERNANCE.md` alongside this.

---

## 1. What this is

A privacy-first, open-source web app for documenting and verifying incidents of alleged
official misconduct (ICE, police) and organized-hate activity. Firsthand reports are
checked by volunteer reviewers, area-level alerts go out, and verified summaries are
published. Zero accounts, zero tracking, minimal retention by construction.

- **Live:** https://commonfront.app
- **Reviewer console:** https://commonfront.app/console/
- **License:** AGPL-3.0-or-later
- **Stack:** Node >=22.13, `node:sqlite` (JSON-file fallback), custom `http` server,
  **zero npm dependencies**. Served behind Caddy, run under systemd.

## 2. Current state (health)

Good. Verified in the 2026-12-05 audit:

- ~9,500 LOC app code; **0 npm dependencies**; **0 TODO/FIXME/HACK** markers.
- Test suite: **166/166 passing** (`npm test`). i18n parity enforced and at 100% for all 10
  languages (`node scripts/check-i18n.mjs`).
- Every tracked module is referenced — no orphaned source files.
- Integrity is strong and *verified against code* (see section 5).

Most recent feature work (Dec 17–19): the F2 surveillance-camera map with on-device export, the
information-architecture overhaul, F3 rapid response — **Phase 1 witness call** and **Phase 2
commit-to-assemble** (see `docs/RAPID_RESPONSE_DESIGN.md`), the Now/Record/Surveillance map merge,
Help covering all three threats plus a device-located local tier, RTL layout QA, and translations to
100%. Earlier: live reviewer presence, the multilingual safety guide + Safety page, a versioned public
read API (`/api/v1`), reviewer coverage tracking, and federation groundwork.

## 3. Repository layout

| Path | What |
|---|---|
| `server/` | App server, domain logic, store, crypto, CLI (~4.3k LOC) |
| `public/` | PWA client, console, i18n, fonts, icons (~2.5k LOC + assets) |
| `shared/` | Code shared client/server: `geohash.js`, `scrub.js` |
| `tests/` | `node:test` suites (~1.5k LOC) |
| `scripts/` | i18n check, load test, federation/record/registry verifiers |
| `clients/` | Standalone verifying API client |
| `deploy/` | systemd unit, Caddyfile, deploy/setup scripts, `harden/`, `maint/` |
| `docs/` | All project docs (this file included) |

Untracked, correctly gitignored (do **not** commit): `cf-tiles/` (map-build artifacts,
~23 GB on the build machine), `_pending_*.tgz`, `/data/`, anything matching
`*registry-key*.json`.

## 4. Operating it (runbook)

**Hosts & paths** (from `deploy/deploy.sh`):

- Server: `root@80.78.26.229`, SSH key `~/.ssh/cf_commonfront` (on the maintainer's Mac).
- `/root/common-front` — git checkout (where commits are pulled).
- `/opt/common-front` — live app (systemd `WorkingDirectory`).
- `/var/lib/common-front` — data. `/etc/common-front/env` — config. Both **outside** the
  app dir, so deploys never touch them.
- systemd unit: `common-front`. Reverse proxy: Caddy (`deploy/Caddyfile`).

**Deploy** — the standard loop. Code is edited on the maintainer's Mac checkout, then shipped with
`scripts/ship.sh "<message>"` (commit with no AI attribution → push → PR → auto-merge once CI passes).
After it merges, deploy:

```
ssh -i ~/.ssh/cf_commonfront root@80.78.26.229 'bash /root/common-front/deploy/deploy.sh'
```

Run it **from the Mac**, not from inside an SSH session on the server. It pulls, rsyncs into
`/opt`, stamps the service-worker cache version (`cf-<commit>`) so clients get a clean shell,
restarts the service, and prints the live version. Confirm the printed `cf-<hash>` matches
your commit.

**Reviewer admin** (`cf` CLI, run on the server as `sudo cf <cmd>`): `list-reviewers`,
`add-reviewer <user> <reviewer|admin>`, `set-role`, `enable/disable-reviewer`,
`reset-password`, `enroll-totp <user>`, `recovery-codes <user>`, `sweep`, `backup`,
`transparency-report`. Passwords are read from stdin (min 14 chars); the maintainer never
handles reviewer passwords. See `ADMIN_MANUAL.md`.

**Scheduled maintenance** (`deploy/maint/`): timers for backup, sweep, integrity scan.
**Hardening** (`deploy/harden/`): nftables, AIDE, SSH hardening, service sandbox, health
checks. See `SERVER_HARDENING.md`.

**Secrets that live outside the repo:** the federation registry signing key at
`~/.common-front/registry-key.json` (never commit, never move into the tree). Master key and
VAPID keys in `/etc/common-front/env`.

## 5. Integrity guarantees (verified against code)

These are the promises the UI makes; each was checked against behavior on 2026-12-05.

- **"Precise location never leaves your phone."** Raw GPS is snapped to a ~1km geohash cell
  **on-device** (`enableHighAccuracy:false`); the server coarsens to store ~1.2km
  (`REPORT_GEOHASH_PRECISION=6`) and shows ~4.9km publicly (`PUBLIC_GEOHASH_PRECISION=5`).
  Request bodies are never logged. (`public/js/app.js`, `server/domain.js`, `shared/geohash.js`)
- **"Verified by two reviewers."** `approveSummary` requires the approver != drafter and
  not in source verifiers; disputes require a third uninvolved reviewer. (`server/domain.js`)
- **Policy numbers can't drift from copy.** Publish delay, cell sizes, time-rounding are
  exposed via `META.policy.*` (read from `server/config.js`) and every UI string is generated
  from those values. Changing config changes the copy automatically.
- **"Data we don't have."** Short retention + sweep: raw evidence 14d, evidence after close
  7d, unpublished reports 30d, source text 90d post-publish. See `RETENTION.md`,
  `LEGAL_REQUESTS.md`, `THREAT_MODEL.md`.

**When you change behavior, keep copy and code in lockstep** — prefer threading a config
value through `META.policy.*` over hard-coding a number in a string. See `COPY_GUIDELINES.md`.

## 6. Known gaps / things to watch

- **Operational single point of failure.** One VPS, one volunteer operator. Federation is the
  mitigation; it is early. See `CONTINUITY.md`, `FEDERATION.md`.
- **Scope vs. staffing.** `SERVICE_AREA` is the whole US, but the coverage/alert model was
  built for a metro and staffing is thin. Decide: narrow the advertised area or recruit
  reviewers first. See `REVIEWER_COVERAGE.md`.
- **Resource-submission throttling.** A per-source/day cap was implied by config but never
  enforced; the dead key was removed 2026-12-05. The anomaly-pending checks
  (`RESOURCE_ANOMALY_PENDING_PER_SOURCE/REGION`) cover volume differently — either accept
  them as the mechanism or add a real daily cap.
- **Theme surface.** 198 country flag themes + pride + density themes are accessibility-checked
  but are ongoing surface area. Consider an automated contrast regression test before adding
  more (see section 7.2).

## 7. Roadmap — five next steps

1. **Per-record review claims / soft-locks.** "<reviewer> is reviewing this" on a report,
   short TTL, auto-release. Builds on the new presence feature; ends double-review.
2. **Accessibility regression guard for themes.** Automated >=4.5:1 contrast test in the suite
   so no theme can ship failing — turns theme sprawl into a self-policing feature.
3. **Close the resource-throttling gap** (section 6).
4. **Federation health surfacing + key-rotation runbook.** Make a bad/stale peer obvious and
   recoverable; you already have `sign-registry` / `verify-registry` scripts and the mirror.
5. **Reviewer onboarding + coverage dashboard.** The long-run constraint is people; make
   staffing a managed metric, not a hope.

See `FUTURE_WORK.md` for the fuller backlog.

## 8. Urgency tiers

**Immediate**
- Ensure every **admin account has 2FA** (`sudo cf enroll-totp <user>`). An admin without a
  second factor is the sharpest live risk.
- Commit + deploy any pending cleanup so dead config doesn't accumulate.

**Near term**
- Nationwide scope vs. staffing decision (section 6).
- Resource-throttling gap; theme contrast regression guard.

**Long term**
- Operational resilience / federation as the answer to the single-operator risk.
- Recurring security audit cadence (first one: `../SECURITY_AUDIT_2026-12-03.md`).
- Reviewer recruitment as the structural constraint on the whole model.

## 9. Pointers

`README.md` · `THREAT_MODEL.md` · `PRIVACY.md` · `RETENTION.md` · `DEPLOY.md` ·
`ADMIN_MANUAL.md` · `REVIEW_PROCESS.md` · `REVIEWER_GUIDE.md` · `FEDERATION.md` ·
`GOVERNANCE.md` · `CONTINUITY.md` · `LEGAL_REQUESTS.md` · `PUBLIC_API.md` ·
`SERVER_HARDENING.md` · `FUTURE_WORK.md`
