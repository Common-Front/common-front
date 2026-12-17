# Federation design

**Status:** design only. Nothing here is built. This is the architecture for turning
Common Front from a set of independent single servers into a federation: many nodes,
each run by a community for its own area, that present as one network, verify each
other, and keep running when any one of them is seized or co-opted.

It builds on what already exists — the `communities` directory, the signed public
record, and geographic (geohash) cells — rather than inventing new machinery.

---

## Goals

1. **Resilience.** No single server holds everyone's data, and no single server can be
   pressured to take the whole network down. Seizing one node harms one region's
   operation, never the network's integrity or other regions' reporters.
2. **Coverage.** Any community can stand up a node for its area and have it join the
   network, so the map fills in without a central operator.
3. **Scale.** When one region's node outgrows its box, split the region into
   sub-regions, each its own node. Per-node concurrent load stays bounded no matter how
   large the whole network gets.
4. **One verifiable record.** Anyone can read and independently verify the whole
   network's public record, assembled from each node's signed log, with no node able to
   forge another's entries or rewrite history.

## Non-goals (explicitly out of scope — do not build these)

- **No shared mutable global database.** There is no central store of reports or
  reporters. Each cell has exactly one home node; there is no cross-node write
  contention and no split-brain to resolve.
- **No cross-node reporter identity.** Nothing that identifies a reporter ever leaves
  the node that received their report. Federation shares only the already-public,
  privacy-filtered record plus node metadata.
- **No node trusting another's unsigned data.** Every replicated entry is verified
  against the originating node's published key and hash chain, or it is discarded.
- **No open/automatic node registration.** Listing a node is a human decision
  (anti-Sybil). The registry is curated, not self-service.
- **No central router that sees user locations.** Which node a client talks to is
  decided on the device from a cached registry, never by sending the user's location to
  a central service.

---

## What this builds on (already in the code)

- **The communities directory** — `/data/communities.json`, a curated list rendered by
  `viewCommunities()`. Each entry already carries a name, a `bounds` box `[s,w,n,e]`, a
  URL and a `since` date. Today the entries are independent and never sync. This is the
  registry seed.
- **The signed public record** — `server/record.js`: an append-only, hash-chained,
  Ed25519-signed log of public-summary data only (published / corrected / retracted).
  Each node has its own signing key in `DATA_DIR/record-key.json`. Exposed at
  `/api/record/log`, `/api/record/head`, `/api/record/key`, and summarized in
  `/api/transparency`. The standalone verifier `scripts/verify-record.mjs` already
  recomputes one node's chain and checks its signatures.
- **Geographic cells** — geohash precision 6 stored (~1.2 × 0.6 km), 5 for alerts
  (~4.9 km), 3 for push regions (~156 km). Each node is configured for a `SERVICE_AREA`
  bounding box plus `SERVICE_JURISDICTIONS`.

Federation is: formalize the registry, replicate the signed records, and route clients
by geography. Three additions, each on top of something that already works.

---

## 1. Node identity and the registry

Each node already self-describes over HTTP:

- `/api/meta` → `serviceArea { bounds, name, jurisdictions }`
- `/api/record/key` → its Ed25519 public key
- `/api/record/head` → its record head hash, sequence number, and latest checkpoint

Evolve `communities.json` from a display list into the **registry**: one entry per node,

```
{
  "id":        "dmv",                       // stable, short, unique
  "name":      "Greater Washington",
  "url":       "https://commonfront.app",
  "bounds":    [38.40, -78.25, 39.80, -76.30],
  "jurisdictions": ["US-DC","US-MD","US-VA","US-WV","US-PA"],
  "recordKey": "<ed25519 public key>",      // trust anchor for this node's record
  "since":     "2026-01-01",
  "status":    "active"                      // active | distrusted | retired
}
```

**Trust anchor.** The registry is the one deliberate coordination point. It holds node
metadata only — **no user data** — so it is not a glasshouse for reporters, and if the host
of the registry is seized, running nodes keep working from their cached copy; only the
discovery of *new* nodes pauses.

**Make the registry itself tamper-evident.** Publish it as a signed, append-only list
(reuse the record machinery: node-added / node-distrusted / node-retired as signed
events). Then a client can verify the registry the same way it verifies a node's record,
and a compromised registry host cannot silently insert or rewrite a node.

**Governance (a decision, not a mechanism).** Who may add or distrust a node, and how a
node is vetted before listing, is a trust choice for the operators — see Open Questions.
A multi-party / multi-signature registry is worth considering so no single person
controls membership.

## 2. Cell → node assignment (sharding)

A node owns its `bounds` box. A report's cell belongs to the node whose bounds contain
it. The client resolves this on-device from the cached registry (a bounds lookup), so no
central router is involved and the user's precise location never leaves the device.

**Border overlaps.** Where two nodes' bounds overlap, a cell needs one deterministic
*home node* for writes. Options (pick one — see Open Questions): nearest bounds-center,
first-registered-wins, or explicit per-cell assignment in the registry. Reads and alerts
handle borders separately (below), so this only has to settle *where a report is stored*.

**Unserved cells.** A cell no node covers is "outside the service area" — exactly
today's behavior, surfaced by the same message.

## 3. Client routing / node selection

- On first use (or when the user sets an area), the client loads the registry (cached
  like `meta-cache`), finds the node whose bounds contain the area, and talks to that
  node for reports and the live alert stream. If the area is ambiguous (overlap), it
  offers a choice.
- **Watched areas can span nodes.** A user watching areas in two regions opens one live
  stream *per node* they watch. This is also what keeps per-node concurrent connections
  bounded — a client only connects to the nodes whose areas it is actually watching.
- **Fallback.** If a node is unreachable, the existing offline behavior applies (cached
  alerts with a staleness marker, "don't rely on these to decide where to go"), and the
  public record is still readable from any node or mirror.

## 4. Record replication (the backbone)

Each node keeps its own signed, append-only record of **its** region's published
summaries. Replication makes every node (and any reader) able to hold a complete,
independently verified copy of the whole network's record:

1. On a timer, a node pulls each peer's `/api/record/log` since the last sequence number
   it has seen from that peer.
2. It verifies the pulled entries: the hash chain is continuous, and every entry is
   signed by that peer's registered `recordKey`. Anything that fails verification is
   discarded, and the peer can be flagged.
3. It stores the verified entries as a **read-only mirror**. A node never re-signs
   another node's data. The "global record" is simply the union of per-node signed logs.

**Checkpoints against rollback.** Nodes periodically publish a signed checkpoint (head
hash at sequence N, time T). Peers pin the checkpoints they have seen, so a node cannot
later rewrite or back-date history behind a checkpoint others already hold — equivocation
is detectable.

**Why pull-based gossip.** It needs no push infrastructure, tolerates nodes being offline
(catch up on reconnect), and matches the record's nature: it is the slow channel anyway
(summaries publish at least 24 h after an incident), so eventual consistency is fine.

**Verifier.** Extend `scripts/verify-record.mjs` to verify the federated set: for each
node in the registry, pull its log and key, verify its chain and signatures, and confirm
the mirror held elsewhere matches. One command, zero dependencies, checks the whole
network.

*Implemented as `scripts/verify-federation.mjs` (a sibling of `verify-record.mjs`/`verify-registry.mjs`): `node scripts/verify-federation.mjs https://commonfront.app --registry-key <KEY> --check-mirror`.*

## 5. Alert propagation (the fast channel)

Alerts are real-time and local. A node serves alerts for its own cells to the clients
connected to it.

- **Cross-border, v1 (recommended): client-side multi-node.** A client watching an area
  near a boundary simply subscribes to both adjacent nodes' streams (it already supports
  multiple watched areas). No server-to-server trust or relay is introduced.
- **Cross-border, v2 (optional): node-to-node relay.** Adjacent nodes forward
  border-cell alerts to each other over an authenticated, signed channel, so a client on
  one node sees the neighbor's border alerts without subscribing twice. More convenient,
  more infrastructure and trust surface — defer until v1 proves insufficient.
- **Push (VAPID, ~156 km regions)** stays per-node in v1: each node handles push for its
  own region; a user in two regions is subscribed on both nodes. Cross-region push relay
  is a v2 concern.

## 6. Trust and containment

Each node is independent: its own reviewers, its own key, its own data. No node can read
another's raw evidence or reporter data — there is nothing to share, because raw data
stays local and is deleted on schedule.

A compromised or co-opted node **can** publish false summaries for its own region — but
they are signed by its key, attributable to it, and visible in its public record, so the
community can see and dispute them. It **cannot** forge another node's record
(signatures), rewrite shared history (hash chain + pinned checkpoints), or reach another
node's reporters.

**Containment.** The registry can mark a node `distrusted` (a signed registry event);
clients and mirrors stop trusting its *new* entries. Its past entries remain in the
append-only record but are flagged. Federation spreads trust; it does not concentrate it.

## 7. Failure modes

| Failure | Behavior |
|---|---|
| A node is offline | Clients fall back to cached alerts (existing offline UX); record readable from mirrors; reports to that region fail safe — no silent misrouting. |
| A node is compromised | Contained as in §6; registry flags it; other regions and the shared record are unaffected. |
| Replication lag | Record is eventually consistent; acceptable on the slow channel; checkpoints bound any rollback. |
| Registry host seized | Nodes keep running from the cached registry; new-node discovery pauses; no user data exposed (registry holds none). |
| Border-cell coverage gap | Cell is "unserved," same as outside today's service area. |
| "Split brain" | Not applicable: each cell has one home node; the record is per-node append-only; the union is always consistent. |

## 8. Privacy guardrails (non-negotiable)

- Replication shares **only** the public, already-filtered record and node metadata.
  Never reporter identifiers, raw evidence, connection addresses, or precise locations.
- The registry holds node metadata only. It is not a store of users and must never
  become one.
- Node selection is an on-device bounds lookup against the cached registry. The user's
  location is never sent to a central router to decide routing.

Any federation change that would weaken one of these is rejected regardless of what it
buys in convenience or scale.

---

## Migration path (each step ships on its own)

1. **Formalize the registry.** *(Shipped.)* `communities.json` entries now carry `id`,
   `jurisdictions`, and `status`; `scripts/sign-registry.mjs` builds the signed, append-only,
   hash-chained registry at `public/data/registry.json` (pinning each node's `recordKey` from
   its `/api/record/key`), and `scripts/verify-registry.mjs` verifies it independently. No
   user-visible change. *Low risk.*
2. **Record mirroring.** *(Shipped.)* `server/mirror.js` pulls each peer's `/api/record/log` on
   a timer (`MIRROR_INTERVAL_MINUTES`, default 15), verifies it (hash chain + the peer's checkpoint
   signed by its registry-pinned `recordKey`, with rollback/equivocation guards), and holds a
   read-only mirror served at `/api/federation` and `/api/federation/:id/log`. A node never
   re-signs another node's data. `scripts/verify-federation.mjs` verifies the registry and every
   node's record in one command. With one node it is a no-op; it activates the moment the registry
   lists another node. Surfacing the network-wide record in the communities/record views is a thin
   client follow-up. *Read-only, low risk.*
3. **Client routing.** *(In progress — 3a shipped.)* `public/js/federation.js` loads and caches
   the registry and resolves the home node for any area/cell as a pure on-device bounds lookup
   (nearest-bounds-centre border rule; the user's precise location never leaves the device). A
   single node resolves to itself, so behaviour is unchanged today. **3b (part 1, shipped):** server CORS scoped to registered node origins
   (never a wildcard), report submission + its PoW + evidence upload routed to the home node for
   the report's cell, and the reportable-area check widened to any registered node. **3b (part 2,
   next):** the live SSE stream rewired to one connection per watched node (merged), and push
   routed to the primary watched node — best validated against a real second node before it ships,
   since it is the live-alert path. *Most testing lives here.*
4. **Cross-border alerts.** Client-side multi-node subscription for border areas (v1).
   *Small client change.*
5. **Capacity sharding.** Only once a single region's node outgrows its box: split a
   region into sub-regions, each its own node. *This is the actual horizontal-scale
   lever; steps 1–4 are resilience and coverage.*

A useful property: steps 1 and 2 deliver the "one verifiable network-wide record" and
most of the resilience story **without** touching the client or the write path at all.

---

## Open questions (decisions for the operators)

1. **Registry governance.** Who may add or distrust a node, and how is a node vetted
   before listing? Single maintainer, a small group, or a multi-signature registry?
2. **Border home-node rule.** Nearest bounds-center, first-registered-wins, or explicit
   per-cell assignment?
3. **Cross-border alerts v1.** Client-side multi-node (recommended) or server relay?
4. **Registry resilience.** Does `commonfront.app` remain the canonical registry host,
   or is the (signed) registry mirrored by nodes so hub seizure doesn't stop discovery?
5. **Key management.** Node id stability and a key-rotation policy (how a node rotates
   its `recordKey` without breaking verification of its past entries — likely a signed
   key-rotation event that chains old key to new).

---

## Registry files and signing key

- `public/data/communities.json` — the human-curated node list (edited by PR).
- `public/data/registry.json` — the signed, append-only, hash-chained registry, **built** from
  `communities.json` by `scripts/sign-registry.mjs`. Commit it; do not hand-edit it.
- The registry **signing key** lives outside the repo (default `~/.common-front/registry-key.json`),
  is generated on first run, and is `.gitignore`d. Multi-signer ready: the registry records a
  `threshold` and a list of `signers`; start 1-of-1 and raise it as more maintainers hold keys.
- **Pinned registry signer key(s)** (verify against these out-of-band, not against the server):

  ```
  maintainer  MCowBQYDK2VwAyEAggQ1ALbZRD6X6lUojdTtH2bDZX31U8ssrE/fxf55Deg=
  ```

Verify any node's registry independently:

```
node scripts/verify-registry.mjs https://commonfront.app <PINNED_SIGNER_KEY> --check-nodes
```

## Cost estimate (for deciding whether to build)

- Steps 1–2 (registry + verified mirroring): the high-value, low-risk core — days of
  work, no client changes, delivers the network-wide verifiable record and most of the
  resilience.
- Steps 3–4 (routing + border alerts): the larger client change — a week-plus, and where
  most of the testing burden lives.
- Step 5 (sharding) is only worth building when a single region's peak concurrency
  actually outgrows one server; until then it is unnecessary.
