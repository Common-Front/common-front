<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
# Surge capacity and load testing

The moment this matters most is the worst case for load: several raids at once, the app
spreading fast, thousands of people opening it in minutes. This documents where the single
box's limits are, what hardening is in place, and how to test it **without** risking the live
site during an actual emergency.

## Where the limits are

The app is one Node process behind Caddy, with tileserver-gl (a container) for the map. The
box is small (≈3 cores / 4.5 GB, no swap by default), so the ceilings are real.

- **Live-alert stream (SSE) is the main ceiling, and it's memory-bound.** Every open app holds
  one long-lived connection in an in-memory set (~20–40 KB each in Node). The systemd cap
  `MemoryMax=1G` is reached somewhere in the low tens of thousands of concurrent viewers —
  memory bites well before the 65 536 file-descriptor limit.
- **The cascade that actually takes you down:** if the process hits the memory cap it is
  OOM-killed, systemd restarts it in ~3 s, and every client reconnects. With a *fixed* retry
  that's a synchronized stampede that re-serializes the whole alert snapshot for everyone at
  once and can OOM the fresh process again → crash loop → offline exactly when needed.
- **Push fan-out burst:** an alert to a large area notifies every subscriber there.
- **SQLite is synchronous:** each report write blocks the single event-loop thread (ops are
  sub-millisecond on this small DB, but a flood serializes).
- **tileserver-gl CPU/memory:** a surge of *uncached* tiles is CPU work; tiles are cached a day
  at Caddy, so the risk is a first-render storm, not steady state.

## What the hardening does (in the code)

- **Load-shedding, not OOM.** At `MAX_STREAMS` (default 15 000) new SSE connections get a
  `503 + Retry-After` instead of being accepted until the process dies. 15 000 is deliberately
  below the OOM point; raise it once a staging test shows the real ceiling.
- **No thundering herd.** The server advertises a *jittered* `retry`, and the client reconnects
  with jittered exponential backoff (50–150 % of 3 s → 60 s), so a restart or a shed spreads
  reconnects over time instead of landing in one instant.
- **One snapshot, not N.** The opening alert snapshot is serialized at most ~once a second and
  reused for everyone connecting in that window — a reconnect storm costs one serialization.
- **Bounded push fan-out.** Notifications go out in batches of `PUSH_FANOUT_CONCURRENCY`
  (default 150), not all at once.
- **Resilient broadcast.** A dead socket is dropped instead of breaking delivery to the rest.
- **Memory caps + swap.** tileserver runs with `--memory=1g`; a 2 GB swapfile (added by
  `setup.sh`, `vm.swappiness=10`) is OOM insurance for spikes — notably the monthly map rebuild,
  which uses ~3 GB.

### Tunables (env vars, all in `server/config.js`)

| var | default | what it does |
|---|---|---|
| `MAX_STREAMS` | 15000 | concurrent SSE connections before 503 load-shed |
| `SSE_RETRY_MIN_MS` / `SSE_RETRY_MAX_MS` | 3000 / 15000 | jittered reconnect-hint window |
| `PUSH_FANOUT_CONCURRENCY` | 150 | push requests in flight at once |

systemd (`deploy/common-front.service`): `MemoryMax=1G`, `LimitNOFILE=65536`,
`Restart=on-failure`, `StartLimitIntervalSec=0`.

## Testing it safely

**Never load-test the production box during normal hours.** Two safe options:

1. **Staging (recommended).** Stand up a throwaway instance — a cheap second VPS, or the same
   box on a different port with a *copy* of the data dir and its own `PORT` — and hammer that.
   Push it until it breaks to find the true ceiling with zero risk to real users.
2. **Declared quiet window on prod.** Only if you are certain nothing is happening: ramp
   gradually with monitoring up and a kill switch ready (`systemctl stop common-front`).

### The two load sources

- **SSE soak** — the important one. Open a ramp of real connections to `/api/alerts/stream`
  (500 → 2 000 → 5 000 → 10 000 → 20 000), hold at each step, and watch whether the box stays
  up and when 503s begin. A single machine is limited by local FDs/ephemeral ports (~28 k), so
  for a big test drive it from two or three source hosts. (A ready-made harness lives alongside
  this doc once added; until then a short Node script using `http.get` against the stream URL,
  kept open, does the job.)
- **Read/traffic mix** — hit `/`, `/api/meta`, `/api/pulse`, `/api/summaries`, and a spread of
  tile URLs with `autocannon` or `k6` to simulate people browsing and panning the map.

Report submission is gated by proof-of-work by design, so don't try to flood real reports; test
the read and stream paths, which carry the surge.

### What to watch on the server (SSH, during the test)

```
# per-core CPU + memory, live
htop
# the node process's cgroup memory vs the 1G cap
systemctl status common-front | grep Memory
# open file descriptors (≈ open connections)
ls /proc/$(pgrep -f 'node server/index.js')/fd | wc -l
# tileserver container resource use
docker stats --no-stream cf-tiles
# is anything being OOM-killed?
journalctl -k | grep -i 'killed process'
```

### Pass / fail

- **Pass:** connections climb, memory plateaus under the 1 G cap, and past the ceiling new
  clients get clean `503`s while existing streams keep working. No OOM kills, no crash loop,
  the site stays responsive for people already connected.
- **Fail:** a `journalctl -k` OOM kill, a restart loop, or the read endpoints timing out under
  stream load. If memory plateaus well under 1 G at `MAX_STREAMS`, raise `MAX_STREAMS` and
  re-test to find the real headroom; if it OOMs before the cap, lower it.

When the staging numbers are known, set `MAX_STREAMS` in `/etc/common-front/env` to a value
with comfortable headroom under the ceiling and `systemctl restart common-front`. If one box
isn't enough for the coverage you want, the scale step is a second instance (the architecture is
already designed for independent instances) rather than a bigger single box.

## Results

### Local smoke test — 2026-12-02 (mechanics validation, not a production ceiling)

Run against a local instance on a throwaway port and data dir (never prod), to confirm the
hardening behaves as designed. This validates the *mechanics* only — a single local host can't
reproduce the production surge ceiling (see "The two load sources" above), so exact capacity
numbers are deliberately left to a staging run and kept out of this doc.

- **Alert propagation.** A large pool of concurrent live-alert listeners with a run of alerts:
  every alert reached every connected listener, memory stayed modest and roughly proportional to
  open connections (in line with the per-connection estimate above), and there were no errors.
- **Load-shedding.** With the stream cap set low for the test, connections past the cap received
  a clean `503` with a jittered `Retry-After` while accepted streams kept working and the read
  endpoints stayed responsive (`/api/meta` → `200`). No OOM, no crash, no restart loop.

Both paths did the designed thing: graceful shedding instead of collapse, and reliable delivery
to everyone already connected. The real production ceiling is still to be measured on staging
before raising `MAX_STREAMS` from its conservative default.
