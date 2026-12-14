# Admin manual

For the people who run a Common Front server: they manage reviewers, keep the server healthy, and handle anything legal. Admins also review, so read the [Reviewer manual](REVIEWER_GUIDE.md) first. Setting up a new server is covered in [DEPLOY.md](DEPLOY.md), and running one for another city in [HOST_YOUR_OWN.md](HOST_YOUR_OWN.md).

**Contents**

1. [Roles and the two-admin rule](#1-roles-and-the-two-admin-rule)
2. [Where everything lives](#2-where-everything-lives)
3. [Connecting to the server](#3-connecting-to-the-server)
4. [Account and access recovery](#4-account-and-access-recovery)
5. [The `cf` command](#5-the-cf-command)
6. [Managing reviewers](#6-managing-reviewers)
7. [Admin tools in the console](#7-admin-tools-in-the-console)
8. [Settings](#8-settings)
9. [Running the service](#9-running-the-service)
10. [Updating the app](#10-updating-the-app)
11. [Backups and restoring](#11-backups-and-restoring)
12. [The master key](#12-the-master-key)
13. [The map](#13-the-map)
14. [Routine checklist](#14-routine-checklist)
15. [Emergencies](#15-emergencies)
16. [Troubleshooting](#16-troubleshooting)
17. [Command cheat sheet](#17-command-cheat-sheet)

---

## 1. Roles and the two-admin rule

| Role | Can do |
|---|---|
| `reviewer` | Everything in the Reviewer manual: alerts, reports, summaries, appeals, their own password |
| `admin` | All of that, plus reviewer applications, legal holds and the audit log in the console. Admins with server access also run the `cf` commands below. |

Keep **at least two admins** at all times. Legal holds need a second admin to confirm, and appeals and disputes need someone who wasn't involved. One admin is a single point of failure: if they're unavailable, arrested, or compromised, nobody can manage the server.

Give server (SSH) access only to admins who need it. A console admin doesn't need SSH.

## 2. Where everything lives

| Path | What | Notes |
|---|---|---|
| `/opt/common-front` | The app code | Owned by root, read-only to the app. Replaced on every update. |
| `/etc/common-front/env` | All settings, including the master key | Readable by root and the service only. Never overwritten by updates. |
| `/var/lib/common-front/common-front.sqlite` | The database | Plus `-wal` and `-shm` files next to it while running. |
| `/var/lib/common-front/evidence/` | Encrypted evidence files | Unreadable without the master key. Never backed up. |
| `/var/lib/common-front/backups/` | Daily database backups | Deleted after 7 days. |
| `/var/lib/common-front/vapid.json` | The key that signs push notifications | Losing it breaks every existing push subscription. |
| `/var/lib/common-front-tiles/` | Map tiles (`region.mbtiles`) and the build files | Rebuilt monthly. |
| `/etc/caddy/Caddyfile` | Web server and HTTPS | Access logs are off on purpose. |
| `/etc/systemd/system/common-front.service` | The service definition | Sandboxed; memory capped at 1 GB. |
| `/usr/local/bin/cf` | The admin command | Runs the CLI as the service user, with the service's settings. |

The app runs as the `commonfront` system user on port 8080 (localhost only). Caddy serves HTTPS on 443 and forwards to it. The tile server runs in a Docker container called `cf-tiles` on port 8081 (localhost only).

## 3. Connecting to the server

```bash
ssh root@your-server          # or ssh you@your-server, then use sudo
```

Use SSH keys, not passwords. To turn off password sign-in after your key works:

```bash
sudo sed -i 's/^#\?PasswordAuthentication.*/PasswordAuthentication no/' /etc/ssh/sshd_config
sudo systemctl restart ssh
```

Keep a second SSH session open while you change SSH settings, so a mistake can't lock you out. If you do get locked out, use your host's web console (Njalla and most VPS hosts have one).

## 4. Account and access recovery

Forgetting a password never locks you out, as long as you can reach the server. You reset any account from the server without knowing the old password.

**Forgot your own admin password, or a reviewer's:**

```bash
sudo cf list-reviewers                 # usernames, who has two-factor, recovery codes left
sudo cf reset-password <name>          # new password from stdin; signs them out everywhere
```

This works for every account, your own included. Hand the new password over in person.

**Lost your two-factor device:**

```bash
sudo cf recovery-codes <name>          # if you saved codes, use one to sign in
sudo cf enroll-totp <name>             # or re-enroll a fresh authenticator
```

Save the recovery codes somewhere safe when you enroll — they are the offline way back in.

**There is no email password reset, by design.** It would make your inbox a path into the admin account, which this project deliberately avoids. The server sends no email at all.

**The real lockout is losing the server, not a password.** If you lose your SSH key, none of the commands above are reachable. Protect against that:

- **Back up your SSH private key** offline — in a password manager and/or an encrypted copy kept somewhere separate. Without it, the reset commands can't be run.
- **Your host's web console is the fallback.** Njalla (and most VPS hosts) give a browser console or rescue mode you log into with your *host account*; from there you can add a new SSH key. Make sure you can still get into that host account.
- **A second admin is the real fix.** One lost key or one detained person should not take the service down or lock everyone out. Set up a second administrator with independent access and split custody of the master key — see `CONTINUITY.md`. Until that is in place, the bus factor is one.

## 5. The `cf` command

Every operator command runs through `cf`, with `sudo`:

| Command | What it does |
|---|---|
| `sudo cf list-reviewers` | Everyone with an account: role, active or disabled, two-factor, recovery codes left, last sign-in. |
| `sudo cf add-reviewer <name> reviewer` | Create a reviewer. Asks for a password (14+ characters). Refuses a name that already exists. |
| `sudo cf add-reviewer <name> admin` | Create an admin. |
| `sudo cf enroll-totp <name>` | Set up (or replace) two-factor. Prints a setup link, a manual-entry secret, **and 10 one-time recovery codes**. The old two-factor and any old recovery codes stop working. |
| `sudo cf recovery-codes <name>` | Reissue 10 one-time recovery codes without touching their two-factor. Any previous codes stop working. Use it if a reviewer runs low or loses their saved codes. |
| `sudo cf reset-password <name>` | Set a new password and sign them out everywhere. |
| `sudo cf disable-reviewer <name>` | Block sign-in and end all their sessions immediately. |
| `sudo cf enable-reviewer <name>` | Let a disabled reviewer sign in again, with their old password and two-factor. |
| `sudo cf set-role <name> reviewer\|admin` | Change someone's role. They have to sign in again. |
| `sudo cf sweep` | Run the retention deletions now (they also run every hour on their own). |
| `sudo cf backup` | Take a database backup now (also runs daily on its own). |
| `sudo cf transparency-report` | Print a draft transparency report in Markdown. |
| `sudo cf load-subjects <file.json>` | Replace the agency and group lists. See [GOVERNANCE.md](GOVERNANCE.md). |
| `sudo cf` | List the commands. |

Usernames are 3–32 characters: lowercase letters, numbers, `_ . -`.

**Commands that change data restart the app** so the change takes effect right away, which takes about 2 seconds. On-duty reviewers stay on duty across the restart — their status is stored, not held in memory. `list-reviewers`, `backup` and `transparency-report` don't restart anything.

**Typing passwords:** the password prompt shows what you type. To keep it hidden and out of your shell history, type it into `read -rs` first and pass it in:

```bash
read -rs PW && printf '%s\n' "$PW" | sudo cf add-reviewer alex reviewer; unset PW
```

`read -rs` waits for you to type (nothing is shown), then press Enter.

## 6. Managing reviewers

### Recruiting

1. Applications come in from the app's **Join → Become a reviewer** form. Find them in the console under **Account & admin → Reviewer applications**. They're encrypted, and opening the list is logged.
2. Use **Mark contacted**, **Mark accepted** or **Mark declined** to track them. Applications are deleted automatically 90 days after they arrive, or 14 days after you accept or decline, whichever comes first. **Delete now** removes one immediately.
3. Vet every applicant in person or by video. Check their reference. Don't accept anyone you can't vouch for or get a trusted person to vouch for.

### Adding someone

```bash
read -rs PW && printf '%s\n' "$PW" | sudo cf add-reviewer alex reviewer; unset PW
sudo cf enroll-totp alex
```

1. Use a one-time password and tell them to change it at first sign-in.
2. `enroll-totp` prints an `otpauth://` link and a secret. Give it to them **in person**: turn the link into a QR code on your own computer (for example `qrencode -t ansiutf8 'otpauth://…'`), let them scan it, then clear the screen. Or they can type the secret into their authenticator by hand.
3. Have them sign in in front of you to confirm it works.
4. Make sure they've signed the [reviewer agreement](REVIEWER_AGREEMENT.md) and done the practice round.

Never send passwords or two-factor secrets by email, SMS or chat, Signal included.

### Common changes

| Situation | Commands |
|---|---|
| Forgot password | `sudo cf reset-password alex`, then give them the new one in person |
| Lost phone, **has recovery codes** | Nothing needed from you — they sign in with a recovery code, then enroll a new authenticator. Afterward, `sudo cf recovery-codes alex` if they want to top their codes back up. |
| New or lost phone, **no recovery codes left** | `sudo cf enroll-totp alex`, then hand the new setup (and fresh codes) over in person |
| Running low on recovery codes | `sudo cf recovery-codes alex`, give the new set to them in person |
| Make someone an admin | `sudo cf set-role alex admin` |
| Taking a break | `sudo cf disable-reviewer alex` |
| Coming back after a break | `sudo cf enable-reviewer alex`. If they lost their phone in the meantime, also `enroll-totp`. |
| See who has access | `sudo cf list-reviewers`. Anyone with `2FA NO` can't sign in in production until you enroll them. |
| Leaving for good | `sudo cf disable-reviewer alex`. Their actions stay in the audit log under their name. |
| Suspected compromise | `sudo cf disable-reviewer alex` **first**, then see [Emergencies](#14-emergencies) |

## 7. Admin tools in the console

Under **Account & admin** (admins only):

**Reviewer applications.** See [Recruiting](#recruiting).

**Legal hold.** Pauses automatic deletion for one report or summary. Use it only when counsel confirms a real preservation obligation ([LEGAL_REQUESTS.md](LEGAL_REQUESTS.md)).

1. Admin A enters the report or summary ID, a reason (for example "Preservation letter received 2026-12-01, ref 123"), and a number of days (180 maximum), then presses **Propose hold**. The console shows a hold ID.
2. Admin B enters that hold ID and presses **Confirm hold**. Admin A can't confirm their own.
3. Unconfirmed proposals lapse after 7 days. Confirmed holds end at their expiry, and normal deletion resumes.

To find an ID, open the report in the console: the ID is the last part of the address (`#queue/<id>`).

**Audit log.** The latest 500 actions: sign-ins, duty changes, claims, decisions, evidence openings (with reasons), approvals, holds, and CLI actions (shown as `cli`). It never contains report content. Check it weekly for anything unexpected, such as evidence opened with a vague reason, or sign-ins at odd hours.

## 8. Settings

All settings are in `/etc/common-front/env`. Edit it, then restart:

```bash
sudo nano /etc/common-front/env
sudo systemctl restart common-front
```

The settings you're most likely to change:

| Setting | What | Example |
|---|---|---|
| `DONATE_OPEN_COLLECTIVE_URL` | Open Collective page. Blank hides it. | `https://opencollective.com/common-front` |
| `DONATE_XMR`, `DONATE_BTC` | Monero and Bitcoin addresses. Blank hides them. | |
| `SERVICE_AREA` | Coverage box: `south,west,north,east`. Reports outside it are refused. | `38.40,-78.25,39.80,-76.30` |
| `SERVICE_AREA_NAME` | How the area is described in the app | |
| `SERVICE_JURISDICTIONS` | States or regions the area touches | `US-DC,US-MD,US-VA` |
| `EMERGENCY_NUMBER` | Shown throughout the app | `911` |
| `PUBLISH_IMAGES` | `1` lets summaries include redacted photos. Off until a lawyer agrees. | `0` |
| `PUBLISH_DELAY_HOURS` | Wait before a summary goes public | `24` |
| `PULSE_MIN_WATCHING`, `PULSE_MIN_VERIFIED` | Hide the home-page counts until they reach this number | `0` |
| `SOURCE_URL` | Link to the public code (required by the AGPL) | |

Every value in [server/config.js](../server/config.js) can be set here by name, including all retention periods and rate limits. Change retention only after updating the [retention policy](RETENTION.md) you publish.

**Reviewer duty & notifications.** These default sensibly; change them in `env` only if you need to:

| Setting | What | Default |
|---|---|---|
| `REVIEWER_IDLE_TIMEOUT_HOURS` | A reviewer session ends after this many hours with no activity. | `8` |
| `REVIEWER_SESSION_MAX_DAYS` | A session cannot outlive this many days from sign-in, however active. | `7` |
| `REVIEWER_EVIDENCE_UNLOCK_MINUTES` | After a fresh authenticator code, opening raw evidence stays unlocked for this many minutes. | `10` |
| `DUTY_PRESENCE_MINUTES` | An on-duty reviewer counts as reachable — and shows on the public "reviewers on duty" strip — if seen within this, or while they have a live notification subscription. | `15` |
| `REVIEWER_PUSH_TTL_MINUTES` | How long the push service holds a reviewer buzz for a phone that's currently offline. | `30` |
| `RESOURCE_REVERIFY_DAYS` | A published community resource is flagged in the console for re-verification after this long. | `180` |
| `COVERAGE_RETENTION_DAYS` | How long the identity-free reviewer-coverage uptime log is kept. | `90` |

**Wrap values containing spaces in quotes**, for example `SERVICE_AREA_NAME="the Washington–Baltimore region"`. Never put a space around `=`.

**What a restart does:** it takes about 2 seconds. While it's down, people watching the map reconnect on their own. On-duty reviewers stay on duty across the restart (their status is stored). Sign-in lockouts and the per-connection daily report limits reset. Nothing stored is lost.

## 9. Running the service

```bash
sudo systemctl status common-front        # running? since when?
sudo systemctl restart common-front
sudo systemctl stop common-front          # takes the site's API down
sudo systemctl start common-front

sudo journalctl -u common-front -n 100 --no-pager   # last 100 log lines
sudo journalctl -u common-front -f                  # follow live; Ctrl+C to stop
sudo journalctl -u common-front --since "1 hour ago"
```

The logs never contain IP addresses or report content. They keep 7 days at most.

Quick health check:

```bash
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/api/meta   # app: expect 200
curl -s -o /dev/null -w '%{http_code}\n' https://commonfront.app/          # through HTTPS: expect 200
curl -s https://commonfront.app/api/transparency                          # public counters
```

The web server:

```bash
sudo systemctl status caddy
sudo journalctl -u caddy -n 50 --no-pager
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

Server resources:

```bash
free -m                      # memory
df -h /                      # disk
sudo du -sh /var/lib/common-front/* /var/lib/common-front-tiles/*
uptime                       # load
timedatectl                  # clock (must say "System clock synchronized: yes")
```

## 10. Updating the app

```bash
cd ~/common-front
git pull
sudo bash deploy/setup.sh commonfront.app
```

`setup.sh` copies the new code into `/opt/common-front`, refreshes the service and Caddy config, and restarts both. It's safe to re-run, and **it never touches `/etc/common-front/env`**. If a release adds new settings, add them to the env file yourself; the release notes and `deploy/setup.sh` list them.

Before updating, take a backup (`sudo cf backup`) and check that nobody is in the middle of a shift. After updating, run the health checks in [Running the service](#8-running-the-service) and open the site on a phone.

If the update broke something, go back to the previous version:

```bash
cd ~/common-front
git log --oneline -5                 # find the previous commit
git checkout <previous-commit>
sudo bash deploy/setup.sh commonfront.app
git checkout main                    # when the fix is out, return to main and update again
```

Visitors' phones pick up the new app the next time they open it.

## 11. Backups and restoring

Backups run every 24 hours into `/var/lib/common-front/backups/` and are deleted after 7 days. They contain the database only: reports, summaries, accounts, and the audit log. **Evidence files are never backed up**, so a restore brings back reports but not their raw files.

```bash
sudo cf backup                                    # take one now
sudo ls -lh /var/lib/common-front/backups/        # list them
```

**Off-box copies must stay on the same 7-day schedule.** The retention policy promises deleted data is gone from every backup within 7 days, so any copy pulled off the server has to expire on that same clock — see [Off-box backups](#off-box-backups) below for a setup that does this automatically. What you **must** keep off the server is the master key ([next section](#11-the-master-key)).

To restore a backup:

```bash
sudo systemctl stop common-front
cd /var/lib/common-front
sudo mv common-front.sqlite common-front.sqlite.broken      # keep the current one aside
sudo rm -f common-front.sqlite-wal common-front.sqlite-shm
sudo cp backups/db-2026-11-26T....sqlite common-front.sqlite
sudo chown commonfront:commonfront common-front.sqlite && sudo chmod 600 common-front.sqlite
sudo systemctl start common-front
sudo journalctl -u common-front -n 20 --no-pager
```

When the restore works, delete `common-front.sqlite.broken`. Anything that happened after the backup was taken is lost, so tell reviewers what period to re-check.

### Off-box backups

Backups on the server are lost if the server is. Keep a copy somewhere else — a trusted machine you control, not a cloud service (an off-box copy of the database is still sensitive data). The approach below pulls a fresh snapshot nightly over SSH and expires it on the **same 7-day clock** as the server, so the retention promise still holds.

On the off-box machine, set your server and key once:

```bash
VPS=root@YOUR_SERVER      # the Common Front host
KEY=~/.ssh/your_cf_key    # an SSH key authorized on it
DEST=~/CommonFront-backups
```

The pull — take a fresh consistent snapshot on the server, copy the newest one down, expire local copies after 7 days:

```bash
ssh -i "$KEY" "$VPS" 'cf backup >/dev/null'
NEW=$(ssh -i "$KEY" "$VPS" 'ls -t /var/lib/common-front/backups/*.sqlite | head -1')
scp -i "$KEY" "$VPS:$NEW" "$DEST/"
find "$DEST" -maxdepth 1 -name 'db-*.sqlite' -mtime +7 -delete
```

Run it on a schedule (cron, a systemd timer, or launchd on macOS) — daily is enough. **Encrypt the destination at rest** (FileVault, LUKS); an unencrypted off-box copy is a leak waiting to happen.

To restore an off-box copy back onto the server (this replaces the live database — everything after the snapshot's timestamp is lost):

```bash
scp -i "$KEY" "$DEST/db-YYYY-....sqlite" "$VPS:/tmp/restore.sqlite"
ssh -i "$KEY" "$VPS" 'systemctl stop common-front && cd /var/lib/common-front \
  && mv -f common-front.sqlite common-front.sqlite.broken \
  && rm -f common-front.sqlite-wal common-front.sqlite-shm \
  && mv /tmp/restore.sqlite common-front.sqlite \
  && chown commonfront:commonfront common-front.sqlite && chmod 600 common-front.sqlite \
  && systemctl start common-front && sleep 2 && systemctl is-active common-front'
```

Delete `common-front.sqlite.broken` once the site is confirmed healthy, and tell reviewers which time window to re-check.


## 12. The master key

`MASTER_KEY_HEX` in `/etc/common-front/env` encrypts evidence, reviewers' two-factor secrets, reviewer applications, and dispute contact details. **Keep a copy in a password manager, off the server.**

- **Server rebuilt or moved:** put the same key in the new env file before the first start.
- **Key lost:** stored evidence becomes unreadable (it would be deleted within 14 days anyway). Reviewer applications and dispute contacts are lost. **Every reviewer's two-factor stops working**, so set a new key and re-run `sudo cf enroll-totp <name>` for everyone.
- **Key changed by mistake:** the same thing happens. Put the old key back and restart.

To keep the key off the server's disk entirely, see "Keeping the master key off the server" in [DEPLOY.md](DEPLOY.md).

## 13. The map

The map tiles are built from OpenStreetMap and served by your own server, so visitors' map requests never leave it.

```bash
sudo bash /opt/common-front/deploy/tiles/build-tiles.sh    # build or rebuild (monthly)
sudo docker ps --filter name=cf-tiles                       # is the tile server running?
sudo docker logs --tail 50 cf-tiles
sudo docker restart cf-tiles
curl -s -o /dev/null -w '%{content_type}\n' http://127.0.0.1:8081/styles/basic-preview/12/1171/1566.png   # expect image/png
```

The build needs about 8 GB of free disk and can take an hour or more. Run it in `tmux` or `screen` so it survives a dropped SSH connection:

```bash
tmux new -s tiles          # then run the build inside it
# detach: Ctrl+B then D     reattach later: tmux attach -t tiles
```

After a successful build, free the disk the downloads used:

```bash
sudo rm -f /var/lib/common-front-tiles/src/*.osm.pbf /var/lib/common-front-tiles/region.osm.pbf
sudo docker image prune -f
```

## 14. Routine checklist

| When | What |
|---|---|
| Automatic | Security updates, retention sweep (hourly), database backup (daily) |
| Every shift | Someone is on duty during your busiest hours. Check the yellow strip on the public app. |
| Weekly | `systemctl status common-front caddy`; `df -h /`; skim the audit log; process reviewer applications |
| Monthly | Rebuild the map; `git pull` and update; check a sample of Get help phone numbers |
| Every 3 months | Publish `sudo cf transparency-report` (fill in the legal-requests section); call-verify every number in `public/data/resources.json` |
| Twice a year | Practice a restore on a test copy; confirm both admins can sign in to the server and the console |

## 15. Emergencies

### A reviewer account may be compromised

1. `sudo cf disable-reviewer <name>`. This ends their sessions immediately.
2. Check the audit log in the console for their recent actions: evidence opened, alerts released or retracted, summaries approved.
3. Retract any alert and withdraw any summary they shouldn't have touched (from your own account, with a neutral public reason).
4. Meet them to find out what happened. Re-enable only with a new password **and** a new two-factor: `reset-password`, then `enroll-totp`, then `enable-reviewer`.

### The server may be compromised

Signs: unknown SSH keys in `~/.ssh/authorized_keys`, unknown users (`cat /etc/passwd`), processes you don't recognize (`ps aux --sort=-%cpu | head`), changed files in `/opt/common-front`.

1. Take the app offline: `sudo systemctl stop common-front`.
2. Tell the other admin and your lawyer.
3. Don't wipe anything until you've decided with counsel what to preserve.
4. Rebuild on a fresh server from the GitHub code, with a **new** master key, and re-enroll every reviewer. Change every password, and revoke the old server's SSH keys.

### Legal paper or police contact

Follow [LEGAL_REQUESTS.md](LEGAL_REQUESTS.md): don't respond substantively, send it to counsel the same day, and log it privately (not in the app). Don't delete anything outside the normal schedule once you've received a request; that can be a crime. Don't turn on extra logging.

### The site is under a flood of fake reports

1. Tell reviewers not to release single-report alerts until it passes, and to retract anything suspicious.
2. Make submissions more expensive: raise `POW_DIFFICULTY_BITS` from 18 to 20 (each step doubles the work a phone must do; 22 is slow on older phones), and lower `MAX_REPORTS_PER_SOURCE_PER_DAY`. Then restart.
3. Undo the changes afterwards.

### Someone reports danger to life

Reviewers can't dispatch help, and neither can the app. Decide quickly whether contacting emergency services or a local rapid-response network is right. Don't share reporter details you don't have; the app doesn't store who they are.

## 16. Troubleshooting

### The site is down

| Symptom | Check | Fix |
|---|---|---|
| Browser can't connect at all | `ping commonfront.app`; your host's control panel | The server is off or the host has a problem. Start it from the control panel. |
| "502 Bad Gateway" | `sudo systemctl status common-front` | The app isn't running. `sudo journalctl -u common-front -n 50` shows why. Then `sudo systemctl restart common-front`. |
| App won't start: "MASTER_KEY_HEX (64 hex chars) is required in production" | `sudo grep -c MASTER_KEY_HEX /etc/common-front/env` | The key is missing or mistyped in the env file. Restore it from your password manager (64 characters, 0–9 and a–f). |
| App won't start: "SyntaxError" or "Cannot find module" | `ls /opt/common-front/server` | A broken update. Re-run `setup.sh`, or roll back ([Updating](#9-updating-the-app)). |
| App won't start: "EADDRINUSE" | `sudo ss -ltnp \| grep 8080` | Something else is using port 8080. Stop it, or kill a leftover node process, then restart. |
| App won't start: "database is locked" or "malformed" | `sudo journalctl -u common-front -n 50` | Make sure only one copy is running. If the database is damaged, restore a backup. |
| App keeps restarting | `sudo journalctl -u common-front -n 200 \| grep -i -e error -e killed` | If it says "Killed", it ran out of memory: see the memory row below. Otherwise the error message says what failed. |
| HTTPS certificate error | `sudo journalctl -u caddy -n 50`; `dig +short commonfront.app` | DNS must point to this server, and ports 80 and 443 must be open (`sudo ufw status`). Caddy retries on its own once those are fixed. |
| Caddy won't start | `sudo caddy validate --config /etc/caddy/Caddyfile` | Fix the line it names, or re-run `setup.sh` to restore the default. |

### Sign-in problems for reviewers

| Problem | Cause | Fix |
|---|---|---|
| Everyone's codes are refused at once | The server clock is wrong. | `timedatectl` must say synchronized. If not: `sudo timedatectl set-ntp true`, then wait a minute. |
| Everyone's codes are refused after a rebuild | The master key changed. | Put the original key back. If it's lost, re-enroll everyone ([The master key](#11-the-master-key)). |
| One person's codes are refused | Their phone clock, or the wrong account in their authenticator | Have them turn on automatic time. If that's not it, they can sign in with a **recovery code** and re-add their authenticator themselves; or `sudo cf enroll-totp <name>` and hand it over in person. |
| Person lost their phone **and** their recovery codes | Both factors gone. | `sudo cf enroll-totp <name>`, hand the new setup and codes over in person. |
| "Too many attempts" | 5 failures lock that username for 15 minutes. | Wait. A restart also clears it, but find out first who made the attempts. |
| "Two-factor sign-in is required" | The account has no two-factor. | `sudo cf enroll-totp <name>` |
| Constantly signed out | A session ends after 8 hours idle (`REVIEWER_IDLE_TIMEOUT_HOURS`) or 7 days after sign-in (`REVIEWER_SESSION_MAX_DAYS`), whichever comes first; a password change, reset, or “Sign out everywhere” also ends sessions. | Expected: a break under 8 hours keeps the session; longer gaps re-prompt. Loosen the knobs if reviewers find it too frequent. |
| A report is stuck, claimed by someone who isn't around | — | Open it in the console and press **Take over this report**. Admins can do this any time; other reviewers 24 hours after the claim. The takeover is logged. |
| A `cf` change didn't take effect | The app wasn't restarted (for example, it was stopped when you ran the command). | `sudo systemctl restart common-front` |

### Alerts and notifications

| Problem | Check | Fix |
|---|---|---|
| New alerts don't appear on the map until people reload | `sudo journalctl -u caddy -n 50` | The live stream (`/api/alerts/stream`) needs Caddy's no-buffering block. Re-run `setup.sh` to restore the Caddyfile. Some VPNs and corporate networks cut long connections; the app reconnects. |
| Phone notifications don't arrive | On the phone: notifications allowed for the site; on iPhone, installed to the Home Screen (iOS 16.4+) | Make sure the phone is watching an area that contains the alert. Check the logs: `sudo journalctl -u common-front \| grep -i push`. |
| Notifications stopped for everyone | `sudo ls -l /var/lib/common-front/vapid.json` | If the file was deleted or replaced, old subscriptions no longer work. Everyone has to turn alerts off and on again. Never delete this file. |
| The yellow strip says no reviewers on duty when someone is | Duty is persistent, but a reviewer counts publicly only while *reachable* (notifications on, or console opened recently). | Have them open the console and allow notifications; their duty toggle itself stays on. |

### Reports and submissions

| Problem | Cause | Fix |
|---|---|---|
| People say "outside the area" when they're inside it | `SERVICE_AREA` or `SERVICE_JURISDICTIONS` is too small | Widen the box, add the state, restart. Rebuild the map if it grew. |
| Submissions hang on "Running anti-spam check…" on old phones | The anti-spam check is too heavy for that phone. | Lower `POW_DIFFICULTY_BITS` by 1–2. |
| "File contents do not match the declared type" / "Unsupported file type" | The file isn't a supported photo, video or audio file, or it was renamed. | Expected. The reporter can describe what they saw instead. |
| Evidence won't open for any reviewer | Wrong master key, or files missing | Check the logs. Evidence older than 14 days has been deleted on purpose. |
| Summaries approved but not public | `PUBLISH_DELAY_HOURS` (24 by default) | Expected. They appear 24 hours after the incident. |

### Server resources

| Problem | Check | Fix |
|---|---|---|
| Out of memory ("Killed" in the logs, `MemoryMax`) | `free -m`; `sudo journalctl -k \| grep -i oom` | Don't run the map build during busy hours. Stop other programs. As a last resort, move to a 2 GB server. |
| Disk full | `df -h /`; `sudo du -sh /var/lib/* \| sort -h` | Delete the map downloads ([The map](#12-the-map)), then `sudo docker system prune -f` and `sudo journalctl --vacuum-time=3d`. Never delete the database or `vapid.json`. |
| Map is blank or grey | `sudo docker ps --filter name=cf-tiles`; the tile `curl` check | `sudo docker restart cf-tiles`. If `region.mbtiles` is missing, rebuild. If the tile address changed, update `TILE_URL` in the env file. |
| Map build "Killed" | It ran out of memory. | Use the low-memory script in `deploy/tiles/` (it merges with osmium, then runs planetiler with `-Xmx1g --storage=mmap`). Stop the app during the build if needed. |
| Map build fails on disk | `df -h /` | It needs about 8 GB free. Remove the old `src/*.osm.pbf` files first. |

### Getting more help

Open an issue on GitHub with the **exact error message** and what you ran. **Never** paste the env file, the master key, passwords, two-factor secrets, report content or database files into an issue or chat. Scrub log lines before sharing them.

## 17. Command cheat sheet

```bash
# reviewers
sudo cf list-reviewers
sudo cf add-reviewer <name> reviewer|admin
sudo cf set-role <name> reviewer|admin
sudo cf enable-reviewer <name>
sudo cf enroll-totp <name>
sudo cf reset-password <name>
sudo cf disable-reviewer <name>

# app
sudo systemctl status|restart|stop|start common-front
sudo journalctl -u common-front -n 100 --no-pager
sudo nano /etc/common-front/env && sudo systemctl restart common-front

# data
sudo cf backup
sudo cf sweep
sudo cf transparency-report > report-$(date +%F).md

# web server and map
sudo systemctl status caddy
sudo caddy validate --config /etc/caddy/Caddyfile
sudo docker restart cf-tiles
sudo bash /opt/common-front/deploy/tiles/build-tiles.sh

# update
cd ~/common-front && git pull && sudo bash deploy/setup.sh commonfront.app

# health
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/api/meta
free -m; df -h /; timedatectl
```
