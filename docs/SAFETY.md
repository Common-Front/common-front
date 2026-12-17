# Safety rules

Common Front exists to document and warn, never to direct people toward confrontation. Every design choice below follows from that.

## For people using the app

- **Your safety comes first.** If anyone is in danger, call 911 (or your local emergency number). Common Front is not an emergency service.
- **Never follow, block, or confront anyone** to get a report or evidence. Don't pursue vehicles.
- **Record openly, from a distance.** Don't interfere with officers, don't trespass, and follow lawful orders to move back. Recordings with sound are accepted only if made openly in a public place or with everyone's knowledge. That one rule applies in every state.
- **Don't go to an alert area.** Alerts are for staying away and staying safe. A false alert can be planted to draw people somewhere, so treat *Unconfirmed* as unconfirmed.
- **Report only what you saw yourself.** Ask other witnesses to make their own reports; independent reports are what make verification possible.
- **Protect your device.** Leave "remember receipt" off if someone else might see your phone. **Exit** (or Esc three times) wipes Common Front's data on the device and leaves the site.

## What the app keeps on a phone

A phone can be taken at a raid or a stop, searched at a border, or looked through by someone at home. Anything Common Front leaves on it can be used against the person holding it.

- **Never keep anything that reveals a person's situation.** That means the topics they picked, the help they looked for, the pages they read, or anything that hints at their status, identity or fears. This is not a setting: there is no opt-in for it either. A "remember this" switch hands a risk decision to a frightened person, and a saved list is evidence.
- **Personal choices live in memory only.** They are gone when the app closes or Exit is tapped. Picking again on the next visit is the cost, and we accept it.
- **Only what a feature cannot work without is stored**, kept when the person sets up that feature, and erased by Exit: watched areas (needed for alerts), report receipts (needed to correct or delete a report, off unless turned on), and — only when a report can't be sent — a pending-report queue holding that finished, already-scrubbed report and its evidence until the connection returns. The queue is short-lived (it ages out after 48h and gives up after repeated failures) and Exit/Esc×3 destroys it with everything else; a panic wipe deliberately drops an unsent report rather than leaving it behind.
- **Choices about what someone reads are never sent to the server either.**
- **Removing a stored item means erasing it from phones too**, on every start, not just no longer writing it.
- **Display preferences** (language, theme, Plain/Technical) are kept on the device by deliberate decision (Dec 5, 2026). Any new stored key must be justified against this section; `tests/device-storage.test.js` fails on any key not on its allow-list.

(Added after a "Remember my topics on this phone" option shipped on the Your safety tab on Dec 5, 2026. It was removed the same day, and the app now erases any saved copy on start.)

## Why alerts look the way they do

| Alert includes | Alert excludes, and why |
|---|---|
| Agency or group, activity type, size bucket | **Direction of travel and vehicles.** With a live location these become pursuit guidance. |
| ≈5 km cell | **Precise location.** Enough to avoid an area, not enough to find a person. |
| Time rounded to 15 min | **Free text and media.** These could identify reporters, bystanders, or officers. |
| Status and number of independent reports | **Names, badge numbers, plates, faces.** Never collected. |

Alerts need either two independent firsthand reports (different connections, same cell, same subject and activity, within 30 minutes, about an incident less than an hour old) or one report released by an on-duty reviewer. Reviewers can retract an alert, and devices are notified. Alerts expire after 2 hours.

**Not built, by design:** tracking specific people or vehicles, movement histories, predicting where a unit will go, and alerts about individuals. Requests to add them should be declined. They would turn a safety tool into a targeting tool, endanger officers and members of the public alike, and expose the project to serious legal risk.

## Why one recording rule instead of 50

U.S. states split between one-party and all-party consent, and some add exceptions for officials, public places, or open versus hidden recording. The app doesn't keep a table of those rules, which would need ongoing legal upkeep. Instead it accepts sound only on bases that hold everywhere:

1. **Recorded openly, in a public place.** All-party statutes generally protect conversations with an expectation of privacy, and states that ban *secret* recording outright don't reach open recording.
2. **Everyone recorded knew.** That satisfies even all-party consent.

Hidden recordings of conversations are refused in every state, including states where they'd be legal. Photos and silent video of activity in public carry no consent requirement. This costs some lawful evidence in one-party states; in exchange, the app never has to tell a user what their state's law says.

## For reviewers

- Declare conflicts. Don't claim reports involving people, places, or groups you're connected to.
- When screening a single report for a live alert, ask whether it is plausible, firsthand, and recent, and whether it is an obvious lure ("everyone come to X now"). When unsure, don't release it; two independent reports will trigger an alert on their own.
- Retract fast when something looks wrong. A retraction costs little; a false alert can hurt people.
- Write summaries about **conduct**, not people. Black out every face, tattoo, name tag, badge, plate, house number, and bystander. Use solid boxes, never blur.
- Open raw evidence only when you need it, and write an honest reason (it's logged). Never download, screenshot, or share raw evidence.

## For operators

- **Production data never lives on a personal device.** No database copies, exports or evidence on laptops or phones, including "just for backup". Off-site backups are encrypted to a key that is not on the machine holding them, and expire on the same schedule as the server's.
- **Keys live apart from what they protect.** The master key is not stored on the data server's disk; the SSH key and the registry signing key are not in a downloads folder or on the same everyday laptop as each other. Prefer hardware keys.
- **Nothing third-party runs on the app's origin.** Every page served from the app's domain carries the app's CSP. Helper software with its own web interface (the tile server, dashboards) is reachable only on the exact paths the app needs, or from a separate hostname.
- **Store times as coarsely as the feature allows.** An exact arrival time can identify a reporter when matched with a carrier's or host's records, even though the app never stores an IP.
- **A reviewer's device is the most valuable thing to seize.** Keep reviewer sessions short and ask for a fresh code before raw evidence opens.
- **Every promise in the app must be true of the code.** If a protection is partial, say so (see docs/COPY_GUIDELINES.md).
- Staff the live-alert queue during the hours you advertise, or say plainly when it's unstaffed.
- Self-host map tiles. Any third-party tile server learns which areas your users look at.
- Don't add analytics, third-party scripts, fonts, or CDNs. The Content-Security-Policy blocks them; keep it that way.
- Respond to legal process through counsel. Publish what you can about requests received.
