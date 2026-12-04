# Start Common Front where you live

Common Front is free software (AGPL-3.0). Anyone can run a copy for their own town, county, region or country, with their own reviewers. It works the same in a big city, a suburb or a rural county. This guide takes a technical volunteer from nothing to a working site. If you've never used a terminal, find someone who has. This guide is written for them.

**Time:** a weekend for setup, then an hour or two a month.
**Cost:** about $10–20 a month for a server, plus a domain name.

## Before you start

You need people as well as a server:

- **2–5 reviewers** you trust. Alerts only get verified or retracted while someone is on duty.
- **A lawyer** you can call if a subpoena or a takedown demand arrives. See [LEGAL_REQUESTS.md](LEGAL_REQUESTS.md).
- **Three email addresses** on your domain: admin@, legal@ and pr@.

Read [SAFETY.md](SAFETY.md) and [THREAT_MODEL.md](THREAT_MODEL.md) before launch. Running this puts you in a position of trust.

## 1. Get a server and a domain

- A VPS with **Ubuntu 24.04**, 2 GB RAM or more, 25 GB disk or more. Choose a host with a published law-enforcement request policy and full-disk encryption if you can. [DEPLOY.md](DEPLOY.md#1-choose-a-privacy-focused-host) lists what to look for.
- A domain with free WHOIS privacy. Point its A record at the server.

## 2. Get the code and run setup

```bash
ssh root@your-server
git clone https://github.com/Common-Front/common-front.git && cd common-front
bash deploy/setup.sh your-domain.org
```

If you'll change the code, fork the repository on GitHub first and clone your fork. The license requires you to publish your changes.

Setup installs everything, turns on HTTPS, and prints a **master key**. Save the key in a password manager, off the server.

## 3. Set your area

Open the settings file:

```bash
sudo nano /etc/common-front/env
```

Change the block under "Your area":

| Setting | What it is | Example (Chicago) |
|---|---|---|
| `SERVICE_AREA` | The box your service covers: south, west, north, east in decimal degrees. Reports outside it are refused. | `41.45,-88.30,42.35,-87.45` |
| `SERVICE_AREA_NAME` | How the app names your area in sentences. | `the Chicago area` |
| `SERVICE_JURISDICTIONS` | The states the box touches, as `US-` plus the postal code. | `US-IL,US-IN` |
| `TILE_REGIONS` | OpenStreetMap downloads for your map, from [download.geofabrik.de](https://download.geofabrik.de/). Pick the smallest regions that cover the box. | `"north-america/us/illinois north-america/us/indiana"` |
| `EMERGENCY_NUMBER` | The number the app tells people to call in danger. | `911`, `112`, `999` |
| `RECORDING_GUIDE_URL` | A guide to recording laws where you are. | your country's civil-liberties guide |
| `SOURCE_URL` | Your public code repository. | `https://github.com/you/common-front` |

To find your box, open [openstreetmap.org](https://www.openstreetmap.org), zoom to your area, and use **Export → Manually select a different area**. The four numbers it shows are your edges.

Save the file, then restart:

```bash
sudo systemctl restart common-front
```

## 4. Load your local agencies

Reporters pick who they saw from a list. The built-in list covers the DC region. Write your own as JSON:

```json
{
  "agencies": [
    { "id": "ice", "group": "Federal", "label": "U.S. Immigration and Customs Enforcement (ICE)" },
    { "id": "chicago-pd", "group": "Illinois", "label": "Chicago Police Department" },
    { "id": "cook-county-sheriff", "group": "Illinois", "label": "Cook County Sheriff" },
    { "id": "other-government", "group": "Other", "label": "Other government agency" },
    { "id": "unknown-official", "group": "Other", "label": "Unidentified, appeared official" }
  ],
  "groups": []
}
```

Keep the federal agencies from the default list, add your city, county and state agencies, and keep the two "Other" entries. Then load it:

```bash
sudo cf load-subjects /tmp/subjects.json   # save the file somewhere the service can read, like /tmp
```

Organized hate groups may only be added with a public source (a court record or a recognized research organization's listing). See [GOVERNANCE.md](GOVERNANCE.md).

## 5. Build the map

```bash
sudo bash /opt/common-front/deploy/tiles/build-tiles.sh
```

This downloads your `TILE_REGIONS`, builds street tiles for your box, and serves them from your own server. On a small server it can take an hour or more. Keep the terminal open until it prints `image/png`.

## 6. Add reviewers and test

```bash
sudo cf add-reviewer you admin
sudo cf enroll-totp you
sudo cf add-reviewer second-admin admin
sudo cf enroll-totp second-admin
```

Hand each sign-in link over in person. Every reviewer reads [REVIEWER_GUIDE.md](REVIEWER_GUIDE.md) and signs [REVIEWER_AGREEMENT.md](REVIEWER_AGREEMENT.md).

Before launch, run a practice session: two people submit test reports from different networks, a reviewer goes on duty, verifies the alert, and then everyone deletes the test reports with their receipts.

## Outside the United States

Everything above works anywhere OpenStreetMap does. A few more things to change:

- **States or regions.** `SERVICE_JURISDICTIONS` uses ISO 3166-2 codes (for example `CA-ON` for Ontario, `GB-ENG` for England, `DE-BE` for Berlin). Add each one, with its name, to `public/data/jurisdictions.json`.
- **Agencies.** Load your country's police, border and immigration agencies with `cf load-subjects`.
- **The home headline and "Our story".** These are the strings `home.h1` and `about.story` in `public/i18n/en.js` and the other language files. The default headline names ICE; change it to fit your country.
- **Recording rules.** Common Front's rule (silent video in public, or sound only when recorded openly or with everyone's knowledge) is strict on purpose. Check it against your local law with a lawyer before launch, and point `RECORDING_GUIDE_URL` at a local guide.
- **Retention and legal requests.** Data-protection law (such as the GDPR) may set its own rules. The defaults are short, but have a lawyer confirm them.

## Get listed on the communities map

The app has a page listing every Common Front community, with a gold star on the map at each node's home. To add yours, open a pull request on `public/data/communities.json` in the main repository with your name, area, country, `at` (your `[lat, lon]` home base, where your star appears), the box from `SERVICE_AREA`, your languages, the month you launched, and the federation fields: a stable short `id`, the `jurisdictions` you serve (ISO-3166-2 codes, matching `SERVICE_JURISDICTIONS`), and `status` (`active`). That file is the curated source; a maintainer then runs `node scripts/sign-registry.mjs` to rebuild the signed, verifiable registry (`public/data/registry.json`), which pins each node's published record key.

**Keep the name "Common Front."** The shared name is what makes the network one network. Your `name` must be exactly `Common Front`, or `Common Front` followed by your place — for example `Common Front Richmond` or `Common Front Chicago`. The signer rejects any other name, so a node can't rebrand itself out of the mesh. Every new server strengthens the network and makes it harder to silence; as communities join across regions and, in time, other countries, the map and the alerts extend with them — with no central server to seize.

## Languages

The app ships in 11 languages chosen for the DC region. The other translations are in `public/i18n/`. If your community speaks others, add a file. [TRANSLATING.md](TRANSLATING.md) explains how.

## If you run a copy

- **Publish your changes.** The AGPL-3.0 license requires it, so people can check your server too.
- **Keep the safeguards.** No tracking of people or vehicles, no precise locations, human review before anything is verified, and short retention. Changing these changes what the app is.
- **You're responsible for your server.** The Common Front project can't see or control other copies, and other copies can't see yours.

## Staying up to date

```bash
cd ~/common-front && git pull
sudo rsync -a --delete --exclude /data --exclude /.git ./ /opt/common-front/
sudo systemctl restart common-front
```

Re-run the map build monthly to pick up new streets.
