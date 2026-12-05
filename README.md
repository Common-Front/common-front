# Common Front

**See it. Report it. Stay safe.**

Common Front is a free, open-source web app for documenting and verifying firsthand reports of alleged official misconduct, intimidation, and organized hate activity. Firsthand reporting and live alerts currently cover the Washington–Baltimore region — from Hagerstown and Frederick to Baltimore, DC and Northern Virginia. The know-your-rights directory goes wider: nationwide hotlines and legal resources show for everyone, with the deepest reviewer-vetted local coverage in the DMV, honest per-region coverage signals, and a path for other communities to contribute resources or run their own node.

People report what they saw. Volunteer reviewers check it. The community gets area-level safety alerts in real time and a careful, verified public record later. Nobody gets tracked.

🌐 **[commonfront.app](https://commonfront.app)** · 📄 License: [AGPL-3.0](LICENSE) · 🔒 Security: [SECURITY.md](SECURITY.md)

![Common Front in Arabic, Urdu and Chinese](docs/images/languages.png)

---

## What it does

| | |
|---|---|
| **Live alerts** | When something is reported, people watching that area are notified within seconds. Alerts cover an area about 5 km across. They are clearly marked **Unconfirmed**, **Verified** or **Retracted**, and they expire after 2 hours. |
| **Firsthand reports** | A five-minute form with no account and no name. It follows the SALUTE format (size, activity, location, unit, time, equipment) plus direction of travel. |
| **Human verification** | Trained volunteer reviewers confirm facts one at a time. Only confirmed facts get the ✓ **Verified** mark; everything else is labeled "Reported". |
| **A public record** | Verified, non-identifying summaries, approved by two reviewers and published at least 24 hours after the incident. |
| **Corrections and appeals** | Reporters can correct, appeal or delete their report at any time. Anyone, including the people or organizations described, can dispute a summary. An uninvolved reviewer decides. |
| **11 languages** | English, Español, 中文, 한국어, Tiếng Việt, Français, العربية, አማርኛ, Tagalog, اردو, Русский. These are the languages most spoken at home in the region. Arabic and Urdu display right-to-left. |

## What it will never do

- **Track or follow** specific people or vehicles, or predict where they will go
- **Collect** faces for identification, license plates, names, badge numbers or addresses. The app never asks for them. It flags them as you type and removes many of them on the server, but it can't catch every name, so reporters are asked to leave them out.
- **Store** anyone's precise location, IP address or movement history
- **Accept** secondhand reports, reports about private individuals, or hidden recordings of conversations
- **Load** third-party scripts, analytics, fonts or ads

These are design decisions, not settings. Requests to change them should be declined; [docs/SAFETY.md](docs/SAFETY.md) explains why.

## How a report flows

```
Witness ──► Report form (phone)
              │  location snapped to ~1 km cell on the device
              │  names, plates, badge numbers scrubbed on the device
              │  photo GPS/metadata stripped on the device
              ▼
            Server ──► scrubbed again · video/audio metadata stripped · evidence encrypted
              │
              ├──► 2 independent reports in the same ~5 km area within 30 min
              │      (or 1 report screened by an on-duty reviewer)
              │      └──► LIVE ALERT  (Unconfirmed → Verified / Retracted, expires in 2 h)
              │
              └──► Reviewer A verifies facts → drafts a summary
                     Reviewer B approves (two-person rule)
                     └──► PUBLIC RECORD  (≥ 24 h later, ~5 km area, disputable)

Raw evidence is crypto-shredded within 14 days.
```

## Privacy by design

| Data | How it's handled |
|---|---|
| Location | Snapped to a coarse cell **on the phone**; precise coordinates are never sent |
| IP address | Never stored. A memory-only, daily-rotating hash limits spam |
| Photos | All metadata, including GPS, is stripped on the phone before upload |
| Video and audio | Metadata is stripped on the server before storage. Never published |
| Evidence | Each file is encrypted with its own key. Deleting that key makes the file unreadable everywhere, including backups |
| Reporter identity | No accounts. A random receipt is the only link, and only its hash is stored |
| Watched areas | Stored only on the user's phone. Push notifications carry no data |

The full field-by-field account is in [docs/PRIVACY.md](docs/PRIVACY.md), and the deletion schedule is in [docs/RETENTION.md](docs/RETENTION.md).

## Recording rule

The app applies **one rule in every state**, stricter than most state laws:

- Photos and silent video of agencies or groups acting in public are accepted.
- Recordings **with sound** are accepted only if made **openly in a public place**, or if **everyone recorded knew**.

That means the app never has to track 51 different consent laws, and it never accepts a recording that would be illegal where it was made. More detail is in [docs/SAFETY.md](docs/SAFETY.md).

## For reviewers

![Review console](docs/images/review-console.png)

The review console at `/review` requires two-factor sign-in. Every action and every opening of raw evidence is logged. Reviewers press **Go on duty**, and the public app shows whether anyone is on duty. Start with the [reviewer manual](docs/REVIEWER_GUIDE.md), the [admin manual](docs/ADMIN_MANUAL.md) and the [reviewer agreement](docs/REVIEWER_AGREEMENT.md).

---

## Running it

### Try it locally (2 minutes)

Requires **Node.js 22.13 or newer**. There's nothing to install: the project has no runtime dependencies.

```bash
git clone https://github.com/Common-Front/common-front.git
cd common-front
echo "a-long-test-password" | node server/cli.js add-reviewer alice admin
echo "a-long-test-password" | node server/cli.js add-reviewer bob admin
PUBLISH_DELAY_HOURS=0 npm start
```

Open http://localhost:8080 for the app and http://localhost:8080/review for the console. Two-factor is required only in production. For local testing, use Chrome's location override to put yourself inside the coverage area, for example DC at 38.9072, −77.0369.

### Deploy to a server (about 1 hour)

On a fresh **Ubuntu 24.04** server with 2 CPUs and 4 GB RAM:

```bash
git clone https://github.com/Common-Front/common-front.git && cd common-front
sudo bash deploy/setup.sh commonfront.app       # Node, Caddy (HTTPS), firewall, sandboxed service
sudo bash /opt/common-front/deploy/tiles/build-tiles.sh   # self-hosted street map, ~30 min
sudo cf add-reviewer yourname admin
sudo cf enroll-totp yourname
```

The full walkthrough, including DNS, keeping the master key off the server, and routine operations, is in **[docs/DEPLOY.md](docs/DEPLOY.md)**.

### Operator commands

| Command | What it does |
|---|---|
| `sudo cf add-reviewer <name> <reviewer\|admin>` | Create an account (password read from stdin) |
| `sudo cf enroll-totp <name>` | Set up two-factor; prints a link for an authenticator app |
| `sudo cf reset-password <name>` | Reset a password and end all of that reviewer's sessions |
| `sudo cf disable-reviewer <name>` | Remove access immediately |
| `sudo cf load-subjects <file>` | Load agency and group lists; every group needs a cited public source |
| `sudo cf sweep` | Run the retention sweep now (it also runs hourly) |
| `sudo cf backup` | Take a database backup now (daily backups expire after 7 days) |
| `sudo cf transparency-report` | Print a Markdown transparency report to publish |

### Configuration

Every policy number lives in [`server/config.js`](server/config.js) and can be overridden with an environment variable of the same name. That covers coverage area, alert thresholds, publication delay, retention periods and rate limits. Operators should publish their values.

---

## Architecture

- **No runtime dependencies.** The server uses only Node's built-in modules (`http`, `crypto`, `fs`, `sqlite`), so every line that touches user data is in this repository. ffmpeg is optional, for stripping metadata from video and audio.
- **Storage:** SQLite with transactional writes and `secure_delete`. Evidence is stored as separate encrypted files and never backed up.
- **Client:** a vanilla-JavaScript installable web app with no build step. Its service worker provides offline use and push notifications.
- **Real time:** Server-Sent Events for open apps. Web Push, with no payload, for closed ones.

```
server/      HTTP API, intake rules, alerts + push, crypto, storage, operator CLI
shared/      scrubber + geohash, used by both browser and server
public/      the app, review console, service worker, translations (public/i18n)
deploy/      setup script, hardened systemd unit, Caddyfile, map build
docs/        safety, privacy, retention, review process, threat model, guides
tests/       npm test
scripts/     translation checker, load test
```

## Development

```bash
npm test                          # unit + HTTP tests
node scripts/check-i18n.mjs       # every translation complete, placeholders intact
npm run loadtest -- http://localhost:8080 2000 20   # 2,000 live listeners, 20 alerts
```

Every push runs CI: tests on Node 22 and 24, the translation check, a no-dependencies check, and a no-third-party-URLs check.

## Contributing

Contributions are welcome, especially:

- **Translation review by native speakers.** Amharic is the highest priority. See [docs/TRANSLATING.md](docs/TRANSLATING.md).
- **Accessibility testing** with real screen readers
- **Security review.** Please report vulnerabilities privately (see below), not in public issues.
- Items listed under "Not yet implemented" in [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md)

Please don't propose features that track individuals, identify people, or turn alerts into pursuit guidance. They won't be merged.

## Security

Report vulnerabilities privately to **admin@commonfront.app** (subject starting with "SECURITY"), or through GitHub's private vulnerability reporting. Details are in [SECURITY.md](SECURITY.md).

## Documentation

| Document | For |
|---|---|
| [SAFETY.md](docs/SAFETY.md) | Safety rules for users, reviewers and operators, and why alerts look the way they do |
| [PRIVACY.md](docs/PRIVACY.md) | Every field collected, why, and where it goes |
| [RETENTION.md](docs/RETENTION.md) | What is deleted, when, and how legal holds work |
| [REVIEW_PROCESS.md](docs/REVIEW_PROCESS.md) | Verification, the two-person rule, corrections and appeals |
| [THREAT_MODEL.md](docs/THREAT_MODEL.md) | Adversaries, mitigations and known gaps |
| [GOVERNANCE.md](docs/GOVERNANCE.md) | Subject lists, reviewer conduct, transparency |
| [DEPLOY.md](docs/DEPLOY.md) | Server setup for commonfront.app |
| [REVIEWER_GUIDE.md](docs/REVIEWER_GUIDE.md) | Reviewer manual: the console step by step, and troubleshooting |
| [ADMIN_MANUAL.md](docs/ADMIN_MANUAL.md) | Admin manual: reviewer accounts, server commands, backups, emergencies, and troubleshooting |
| [REVIEWER_AGREEMENT.md](docs/REVIEWER_AGREEMENT.md) | Reviewer conduct agreement |
| [LEGAL_REQUESTS.md](docs/LEGAL_REQUESTS.md) | Responding to subpoenas and preservation letters |
| [TRANSLATING.md](docs/TRANSLATING.md) | Translation review |

## Limits

Common Front is **not an emergency service**. If anyone is in danger, call 911 (or your local emergency number). Alerts can be wrong, late, or deliberately false, so never go to an alert area to confront anyone. Automatic redaction is good but not perfect, which is why humans review everything before it's published. The legal guidance in this repository is general information, not legal advice.

## License

Copyright © 2026 The Common Front contributors.

Licensed under the **GNU Affero General Public License v3.0 or later**. Anyone who runs a modified version as a public service must publish their changes, so users can always check that a deployment runs the code it claims to. Full text: [LICENSE](LICENSE).

## Contact

General and security: **admin@commonfront.app** · Legal: **legal@commonfront.app** · Press: **pr@commonfront.app**

Please don't email incident reports. Use the app, which protects your identity.
