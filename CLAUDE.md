# Working in Common Front — operating notes for Claude

Common Front is a copwatch app: privacy-by-construction, zero-dependency (Node, no npm deps),
AGPL, abolitionist. Before writing copy or features, skim `docs/COPY_GUIDELINES.md`,
`docs/FLAGSHIP_FEATURES.md`, and `docs/HANDOFF.md`. This file does not repeat them — it points to
them, and records the few things worth not re-learning each session.

## Sequence work to avoid double-work (highest priority)

Redone work is the most common waste here. Before starting a multi-step task, check whether a later
step will invalidate an earlier one, and order the work so nothing is done twice.

- **Translation is always the LAST step.** Freeze all English copy and ship every feature that adds
  user-facing strings *before* touching `public/i18n/*.json`. Translating mid-stream guarantees a
  re-translation as soon as the English changes. Never translate until the English is final.
- **When a feature ships, update the copy to explain it — subtly.** Reflect a new capability on
  the surface where it belongs (About carries the full description; home and How stay lean), in a
  clause or a line, not a rewrite. Keep copy changes non-disruptive unless asked to make one
  prominent. See the copy-audit rule in `docs/COPY_GUIDELINES.md`.
- **Change an English string → drop its now-stale translations in the same change** (see the
  "Audit copy after every major change" rule in `docs/COPY_GUIDELINES.md`), so non-English users
  fall back to the current English instead of outdated localized text. Never leave a translation
  that contradicts the English.
- **Batch related edits into one pass / one PR** when repeated publish/merge cycles (or a flaky
  connection) would otherwise multiply the work. One coherent PR beats five fragile ones.
- **Proactively flag a better order of operations** the moment you spot one — don't silently take
  the slow path, and don't start work a later step will undo.

## Repo conventions (so they aren't re-learned each session)

- **Commits carry no AI attribution (OPSEC).** Author every commit as the maintainer:
  `git -c user.name="Maxwell Neely" -c user.email="admin@commonfront.app" -c commit.gpgsign=false commit -m "..."`
- **Ship with `scripts/ship.sh "<message>"` — the standard path.** It replaces the old GitHub Desktop +
  browser routine: it commits with the no-attribution identity above, pushes, opens the PR, and turns on
  auto-merge. Run it on `main` to auto-name a branch, or on a feature branch to ship that branch; a second
  arg names the branch. The agent bridge cannot push (proxy-blocked), so make the edits + run validation
  here, then hand the maintainer the exact `ship.sh` line to run in their terminal. One-time: `brew install
  gh && gh auth login`.
- **Deploy is the maintainer's step, never automated from here.** The exact command is in
  `docs/DEPLOY.md`. The deploy script stamps the service-worker VERSION to the commit hash, so never
  hand-bump `VERSION` in `public/sw.js`.
- **Never read, edit, or commit** the registry signing key or any secret the preflight guard blocks.
- **Validation gates before shipping any change:** `node --check` on changed JS,
  `node scripts/check-i18n.mjs`, `npm test`, `node scripts/voice-lint.mjs`, and the CI
  "no third-party origins" grep (XML-namespace URIs belong on its allow-list — they are schema
  identifiers, never network origins).

## Pointers (canonical sources — do not duplicate here)

- Copy, voice, and the copy-audit rule: `docs/COPY_GUIDELINES.md`
- Feature specs and status: `docs/FLAGSHIP_FEATURES.md`, `docs/RAPID_RESPONSE_DESIGN.md`, `docs/VAULT_DESIGN.md`
- Current state and roadmap: `docs/HANDOFF.md`, `docs/FUTURE_WORK.md`
- Deploy and ops: `docs/DEPLOY.md`
