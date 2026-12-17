# Glasshouse + canary tripwire

A white-hat intrusion tripwire for the live node. It plants bait that no legitimate Common Front
client ever touches, logs anything that does, and buzzes on-duty reviewers on a high-severity hit.
It is **defence only**: it detects, delays and alerts. It never attacks back, never serves anything
that actually works, and never touches user data. (Inspired by Tracebit's "Agents Play Games" —
decoy credentials that alert defenders — minus the hack-back.)

Implementation: `server/glasshouse.js`, hooked at the top of the request dispatcher in
`server/index.js`. Config lives in `server/config.js` (`GLASSHOUSE_*`). Tests: `tests/glasshouse.test.js`.

## What it catches

- **Scanner probes (low severity, logged only).** Common magnet paths — `/.env`, `/wp-login.php`,
  `/.git/`, `/phpmyadmin`, … Every public server gets these constantly, so they are logged but
  never alerted. The response is a believable decoy (e.g. a fake `.env`) that embeds canary tokens.
- **Decoy engagement (high severity, alerts).** "Trap" paths advertised **only** inside the decoy
  responses — `/ops-console`, `/api/internal/backup`, `/cf-ops`, … A generic wordlist won't guess
  them, so a hit means someone is working through the bait, not just scanning.
- **Canary-token use (critical, alerts).** The real signal. Each node generates three canary tokens
  (`server/glasshouse.js` → `glasshouseMeta.canaries`, never in the repo) and plants them in decoy
  responses. If one ever comes back on a request header or URL, someone is **using** credentials
  they could only have taken from a decoy — i.e. an intrusion. Logged + alerted; the request is NOT
  short-circuited, so the fake token fails auth normally and the attacker isn't tipped off.

## Alerts

High and critical hits call `pushToReviewers` — the same payload-less buzz as a new report (no
content leaves the server). On-duty reviewers get the buzz; the details live in the console's
**Security** tab (admin-only). Alerts are de-duplicated to one per `GLASSHOUSE_ALERT_DEDUPE_MINUTES`
(default 60) so a flood can't spam reviewers. If no reviewer is on duty, the hit is still logged.

## The log

Hits are stored in the `glasshouse` collection (attacker telemetry only — IP, method, path,
user-agent, time, severity — never user data), capped at `GLASSHOUSE_MAX_HITS` and swept after
`RETAIN_GLASSHOUSE_DAYS` (default 30). View them admin-only at **Console → Security**, or
`GET /api/review/glasshouse` (admin-gated).

## Config

| Env | Default | Meaning |
|---|---|---|
| `GLASSHOUSE_ENABLED` | `1` | Set `0` to disable the tripwire entirely. |
| `RETAIN_GLASSHOUSE_DAYS` | `30` | Drop logged hits older than this. |
| `GLASSHOUSE_MAX_HITS` | `2000` | Cap on stored hits (oldest dropped first). |
| `GLASSHOUSE_ALERT_DEDUPE_MINUTES` | `60` | Minimum gap between alert buzzes. |
| `GLASSHOUSE_EXTRA_BAIT` | — | Comma-separated extra trap paths, node-specific (keeps the full set out of the public source). |

## Limits (be honest)

- The standard bait paths are in this (public, AGPL) repo, so an attacker who studies the source can
  recognise and avoid them. The **canary tokens are per-node and never public**, so the
  canary-use tripwire still fires even against someone who read the code; add `GLASSHOUSE_EXTRA_BAIT`
  for node-specific secret bait.
- The video-game-style distraction from the research is deliberately **not** built: it only works on
  some AI agents and does nothing against a careful or human attacker. The durable value here is the
  canary tripwire + alert, not time-wasting.
- This is not a substitute for the real controls (least privilege, patching, the signed record). It
  is an early-warning layer on top of them.
