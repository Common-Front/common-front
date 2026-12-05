# Reviewer coverage & standards

Common Front's Trust promise is "every alert is checked by a person before it's trusted." That
promise is only as good as whether a reviewer is actually *on duty*. This doc covers two linked
things: the **coverage uptime tracker** (how much of the time we are staffed) and the **standards**
the reviewer rota shoots for. The tracker is meaningless without targets; the targets are
unenforceable without the tracker. Build or keep both, not one.

## What duty is today

On-duty state is in-memory and keyed by reviewer (`onDuty` in `server/index.js`): a reviewer goes
on duty from the console, which heartbeats every 60s; `staffed()` evicts anyone silent for more than
`DUTY_TTL` (3 min) and returns whether anyone is left. That boolean drives the public banner
("Live · no reviewers on duty"). Every transition is also written to the audit log as `duty.on` /
`duty.off` — **but keyed by username.**

## What is built (internal, privacy-clean)

`server/coverage.js` adds a **coverage log**: an append-only list of transitions of the *staffed
boolean only* — `{ at, on }`, never who. It is driven off `staffed()` and the explicit duty route,
and timestamps a heartbeat-timeout lapse at `lastHeartbeat + TTL` (its true moment), not at
observation time.

- **Subpoena-safe by construction.** It cannot reveal which volunteer was on at any moment — only
  that *someone* was. It never touches the reviewer-identified audit trail.
- **Persisted** in the store meta blob, **pruned** to `COVERAGE_RETENTION_DAYS` (default 90), keeping
  one anchor entry so uptime over the retained window stays exact.
- **Surfaced only to reviewers**, on the console's Live-alerts header: `today · 7-day · 30-day` uptime.
  Nothing coverage-related is published to the public app beyond the existing live banner.

### Caveats (documented, not bugs)
- **Restarts.** In-memory duty is lost on restart, so a crash mid-coverage counts as staffed until the
  first `staffed()` call after boot closes the interval; the boot path records an explicit `off` to
  bound this. Over days/weeks the error is negligible. Coverage measures reviewer presence *while the
  server is up*; whole-server outages are a separate concern.
- **Granularity.** TTL (3 min) bounds the timing error on any single gap.

## The open decision: public vs internal exposure

A detailed *public* coverage timeline is a gift to adversaries — it tells ICE or an organized-hate
group exactly which hours human screening is thin, so they act in the gaps. That cuts against the
point. Recommendation:

- **Public:** at most a single rolled-up, **lagged** number (e.g. "a reviewer was on duty 78% of the
  last 30 days") — never a live schedule, never a gap map. Reinforces the "checked by a person"
  promise without handing out a timing map. **Not built — this is the decision to make.**
- **Internal (reviewers/governance):** the fine-grained uptime, for managing the rota. **Built.**

## Standards to shoot for

The tracker only means something measured against targets. Define these; **the actual numbers must
come from the reviewer team's real capacity, not be invented** — an aspirational standard you
routinely miss erodes the very trust the tracker is for. Starting values below are placeholders for
the team to set.

- **Coverage** — % of time with ≥1 reviewer on duty, ideally split local high-activity hours vs
  overnight. *(placeholder: ≥90% during local daytime; best-effort overnight.)*
- **Time-to-screen** — median/max minutes a pending report waits for a reviewer. *(placeholder:
  median < 10 min while staffed.)*
- **Alert follow-through** — time to verify-or-retract an auto-released unconfirmed alert.
  *(placeholder: < 30 min while staffed.)*
- **Resource spot-check** — time an auto-staged trusted-org entry waits before confirm/retract. It
  already auto-expires at `RESOURCE_AUTOSTAGE_EXPIRE_DAYS` (7); a tighter *goal* keeps the queue
  honest. *(placeholder: spot-checked within 72h.)*
- **Accuracy** — retraction rate and false-alert rate, as aggregate signals. *(placeholder: track
  and trend, no hard cap.)*

## Open decisions
1. Publish a lagged aggregate uptime number, or keep coverage internal-only? (threat-model call)
2. The real target numbers for each standard above (team capacity).
3. Where the standards live canonically — here, `REVIEWER_GUIDE.md`, or `GOVERNANCE.md` — and who
   owns reviewing them against the tracker on a cadence.
