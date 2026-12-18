# Common Front — a one-page security brief for partner organizations

_For rapid-response coordinators, faith leaders, legal-aid and know-your-rights trainers, worker
centers, and anyone deciding whether to recommend Common Front to the people they serve. Written to
be vetted — share it with your tech or legal people. Plain-language; the claims are checkable (see
"Verify it yourself")._

## The short version

Common Front has **no accounts, no names, and no tracking**. It is built so that there is almost
nothing to hand over — if it is subpoenaed or its server is seized, there are no user accounts, no
names, no precise locations, and no IP logs to give up. It is **open source** (AGPL), so anyone can
read exactly what it does, and it runs as a **web app you install from the browser** — there is no
App Store listing to pull, so it can't be removed the way ICE-tracking apps were in 2025.

This brief is honest about the limits too, because a tool that overpromises is a tool you shouldn't
trust. Those are in "What we can't promise," below.

## What we collect — and what we never do

A report stores only what's needed to confirm *which agency or group, how many, what happened,
roughly where and when, and which way they were heading*:

- **Time** rounded to 15 minutes.
- **Area** as a coarse cell (~1.2 × 0.6 km), computed **on your device** — your precise location
  never leaves the phone. Published even coarser (~5 km).
- **What happened**: agency/group from a list, a size bucket, an activity category, equipment,
  direction of travel (direction is never put in alerts).
- **Optional evidence** (photo/video): encrypted; photo metadata stripped on your device, video/audio
  metadata stripped on the server before storage.

**Never asked for, never stored:** names (reporters' or anyone's), contact details, precise GPS
coordinates, license plates, badge numbers, device identifiers, accounts, or IP addresses.

## What a subpoena or a seized server would actually yield

- **No accounts, no names, no reporter identities** — they don't exist in the system.
- **No IP addresses or access logs** — IPs are never stored; a memory-only, daily-rotating code is
  used briefly to stop spam and is erased on restart and every midnight.
- **No precise locations or movement history** — only coarse area cells.
- **Evidence is encrypted** per-file; deleting a report destroys its key first (crypto-shredding), so
  even old backups become unreadable.

This is the difference that matters: in February 2025, United We Dream took its Notifica app offline
because it could no longer guarantee users' stored data would stay secure. Common Front never faces
that choice, because it holds almost nothing to begin with.

## Who else is in the chain (the honest accounting)

No tool is an island, so here is every third party and exactly what each can see:

- **The hosting provider** sees encrypted web traffic. Because no IP is stored and request bodies are
  never logged (operators are instructed to disable proxy access logs), there is no app-side record
  tying a person to an action.
- **The push-notification service** (Apple, Google, or Mozilla, depending on the browser) sees that a
  device subscribes to notifications and the timing of alerts — **not their content** (pushes carry no
  payload; your device fetches and filters alerts locally). Watched areas are stored **only on your
  device**.
- **The map tiles** are served by Common Front itself; the app loads **no third-party scripts,
  analytics, fonts, or ads** at all.

## What we can't promise (read this part)

- **Free-text fields.** A reporter can still type a name. An automatic scrubber removes many
  identifying patterns (emails, numbers, plates, names after "Officer…"), but it is a pattern-matcher
  and misses some — plain names especially. **Reviewers read every report**, and the app tells
  reporters to leave names out. We never claim everything identifying is removed.
- **Your phone itself.** If a device is seized and unlocked, what's on it is exposed — that's an
  operating-system risk no app controls. Common Front minimizes its own footprint (no account, no
  contacts, watched areas only on-device, a quick-exit that clears app data), but carrying any tool on
  a seizable phone is a judgment each person makes.
- **The push service and timing.** As above, a push provider can see that a device uses the app and
  when alerts arrive, even though it can't see what they say.
- **Operator trust.** Because it's open source under the AGPL, a hosted version must publish its
  source — but you are ultimately trusting whoever runs the server to run what they published. The
  code being open is what lets a third party check that.

## Verify it yourself — don't just trust us

- **Read the code.** It's open source (AGPL) at the project's public repository.
- **Check the traffic.** Anyone technical can watch the app's network traffic and confirm it sends no
  identifying data — the same method journalists used to verify ICEBlock stored nothing.
- **No app store, no gatekeeper.** It installs from the browser ("Add to Home Screen"), so no company
  can quietly pull it or change it out from under your community.
- **Ask for an audit.** We welcome independent security review by groups like EFF or Access Now and
  will publish the results.

## Adopting it for your community

Common Front works best as **infrastructure a trusted organization hands to its people**, not a random
download. The know-your-rights and local-resources directory (11 languages) works offline and is
useful to anyone immediately; the reporting and real-time alerts become valuable once enough neighbors
in one area are using it. If you'd like to make it *your* community's channel, we provide a
train-the-trainer kit, printable materials with a QR code to install, and will switch on local alerts
for your area when your network is ready to route through it.

_Questions, or want the full technical threat model? See `docs/THREAT_MODEL.md` and `docs/PRIVACY.md`
in the repository, or contact the maintainers._
