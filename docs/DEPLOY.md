# Deploying commonfront.app

About an hour of hands-on time, plus waiting for DNS and the map build.

## 1. Choose a privacy-focused host

Look for:

- **Jurisdiction:** strong privacy law and a record of resisting informal data requests. Iceland and Switzerland are common choices.
- **Payment:** accepts payment that doesn't need to be tied to your home address (many accept cryptocurrency or prepaid cards; check their terms).
- **Published policy** on law-enforcement requests and a transparency report.
- **Full-disk encryption** option, or at least a plain VPS where you control the OS.
- **Size:** 1–2 vCPU, 1.5 GB RAM or more, 25 GB SSD or more.
- **OS:** Ubuntu 24.04 LTS (recommended) or Debian 13. Avoid Debian 12: its regular security support ended in 2026.

Register **commonfront.app** at a registrar with free WHOIS privacy. Set up email forwarding for admin@, legal@ and pr@ to a private mailbox you check.

## 2. Run the setup script

```bash
ssh root@your-server
git clone https://github.com/Common-Front/common-front.git && cd common-front
bash deploy/setup.sh commonfront.app
```

It installs Node 22, ffmpeg, Caddy (automatic HTTPS), and Docker (map only). It creates a locked-down `commonfront` service account and a sandboxed systemd service, generates the master key, disables access logs, limits journald to 7 days, and turns on the firewall and automatic security updates.

ffmpeg (which parses untrusted reporter video/audio) is run with its network cut off on every call, via `systemd-run -p PrivateNetwork=yes` or `unshare -n`. If neither is available on the host, video/audio stripping fails closed and those uploads are refused (images are unaffected). If you already isolate ffmpeg's network another way — for example running the whole service in a network-namespaced container — set `FFMPEG_NET_ISOLATION=off` in `/etc/common-front/env` to skip the wrapper.

**Copy the master key it prints into your password manager.** Without it, stored evidence can't be read after a rebuild.

## 3. DNS

Point `commonfront.app` and `www.commonfront.app` (A/AAAA records) at the server. HTTPS starts automatically within a minute or two of DNS resolving.

## 4. Build the map

```bash
sudo bash /opt/common-front/deploy/tiles/build-tiles.sh
```

This downloads the OpenStreetMap extracts in `TILE_REGIONS` (by default DC, Maryland, Virginia, West Virginia and Pennsylvania), builds street tiles for `SERVICE_AREA` plus a margin, and serves them from your own server. Both settings are in `/etc/common-front/env`. The build keeps its working data on disk, so it runs on a 1.5 GB server; it needs about 8 GB of free disk and can take an hour or more on a small machine. Re-run monthly. Visitors' map requests never leave your server.

Running Common Front for a different city? See [HOST_YOUR_OWN.md](HOST_YOUR_OWN.md).

## 5. Reviewers

```bash
sudo cf add-reviewer you admin            # password on stdin
sudo cf enroll-totp you                   # scan the printed link with an authenticator app
sudo cf add-reviewer second-admin admin
sudo cf enroll-totp second-admin
sudo cf add-reviewer reviewer3 reviewer   # and so on
```

Hand each enrollment link over **in person**. Every reviewer reads [REVIEWER_GUIDE.md](REVIEWER_GUIDE.md) and signs [REVIEWER_AGREEMENT.md](REVIEWER_AGREEMENT.md) first.

## 6. Finish

- Set `SOURCE_URL` in `/etc/common-front/env` to the public GitHub repo, then `sudo systemctl restart common-front`.
- Test on real phones: install to the Home Screen on an iPhone (iOS 16.4+) and an Android phone, turn on notifications, and watch an area. Then submit two test reports from two different networks (one on Wi-Fi, one on mobile data) and confirm the alert arrives. Delete the test reports afterwards with their receipts.
- Run `sudo cf transparency-report` and keep the output for your first quarterly report.

## Keeping the master key off the server (recommended once you're comfortable)

By default the key sits in `/etc/common-front/env`, readable only by root and the service. To keep it off the disk, remove `MASTER_KEY_HEX` from that file and provide it at boot instead. For example, use `systemd-creds` with a TPM if your host has one, or enter it after each reboot with `sudo systemctl set-environment MASTER_KEY_HEX=… && sudo systemctl restart common-front`. The trade-off: after a reboot, the app can't open evidence until you supply the key.

## Routine operations

| When | What |
|---|---|
| Automatic | Security updates, retention sweep (hourly), database backups (daily, deleted after 7 days) |
| Weekly | Check `systemctl status common-front caddy`, check disk space |
| Monthly | Re-run `build-tiles.sh`; `git pull` and re-run `setup.sh` for updates |
| Quarterly | Publish `sudo cf transparency-report` |

## Day-to-day running

Reviewer accounts, settings, backups, emergencies and troubleshooting are in the [admin manual](ADMIN_MANUAL.md).

## Updating

```bash
cd ~/common-front && git pull && sudo bash deploy/setup.sh commonfront.app
```

It's safe to re-run, and it never overwrites `/etc/common-front/env`.
