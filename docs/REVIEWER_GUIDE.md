# Reviewer manual

For everyone who reviews reports on Common Front. Read it fully once before your first shift, then keep it open while you work. Admins: your own manual is [ADMIN_MANUAL.md](ADMIN_MANUAL.md), but read this one too, because admins review as well.

**Contents**

1. [What reviewers do](#1-what-reviewers-do)
2. [Before your first shift](#2-before-your-first-shift)
3. [Signing in](#3-signing-in)
4. [The console, tab by tab](#4-the-console-tab-by-tab)
5. [A shift, step by step](#5-a-shift-step-by-step)
6. [Live alerts: the 60-second check](#6-live-alerts-the-60-second-check)
7. [Reviewing a report](#7-reviewing-a-report)
8. [Writing a summary](#8-writing-a-summary)
9. [Approving someone else's summary](#9-approving-someone-elses-summary)
10. [Disputes and appeals](#10-disputes-and-appeals)
11. [Your account](#11-your-account)
12. [Your own safety](#12-your-own-safety)
13. [When to call the admin right away](#13-when-to-call-the-admin-right-away)
14. [Troubleshooting](#14-troubleshooting)
15. [Quick reference](#15-quick-reference)

---

## 1. What reviewers do

People send firsthand reports about ICE, police, and organized hate activity. Reviewers are the people who check them. You do four things:

| Job | How fast | What it produces |
|---|---|---|
| Screen live alerts | Minutes | An *Unconfirmed* or *✓ Verified* alert pushed to people watching that area, or a retraction |
| Verify reports | Within a day or two | A decision, fact by fact: which details are confirmed |
| Write and approve summaries | After verification | The public record. One reviewer writes it and a different reviewer approves it |
| Resolve disputes and appeals | Within a week | Corrections, reversals, or explained denials |

Everything you do in the console is logged by username and time. The log never holds report content.

## 2. Before your first shift

About 2 hours.

- [ ] Read this manual, [SAFETY.md](SAFETY.md) and [REVIEW_PROCESS.md](REVIEW_PROCESS.md).
- [ ] Sign the [reviewer agreement](REVIEWER_AGREEMENT.md).
- [ ] Get your username and a one-time password from an admin **in person** (or on a video call if you can't meet).
- [ ] Install an authenticator app: Aegis or 2FAS (Android), 2FAS or Raivo (iPhone), or 1Password. The admin gives you a QR code or a setup link. Scan it and you'll see 6-digit codes that change every 30 seconds.
- [ ] **Save your recovery codes.** When your two-factor is set up, you also get 10 one-time recovery codes. Each one signs you in once if you ever lose your phone. Store them somewhere safe and offline — in a password manager, or printed and locked away — not in the same place as your phone. You can see how many you have left, and generate a fresh set, under [Your account](#11-your-account).
- [ ] Use your own device, with a screen lock and full-disk encryption, and keep the browser updated. Never review on a shared or work computer.
- [ ] Change the one-time password at your first sign-in (see [Your account](#11-your-account)).
- [ ] Do the practice round: the admin runs a test copy with sample reports, and you take one report from claim through summary while another reviewer approves it.

## 3. Signing in

1. Go to **https://commonfront.app/console/** (or your area's address followed by `/console/`). The old `/review` link still works and sends you here.
2. Enter your username, your password, and the current 6-digit code from your authenticator app. If you've lost your phone, type one of your **recovery codes** in that same field instead — it works once, then it's spent.
3. Press **Sign in**.

You stay signed in while you keep using the console — a session ends only when you **Sign out** or leave the device untouched for 30 days. Still **Sign out** (top right) when you're done, especially on a shared or personal phone.

If you get 5 wrong attempts in a row, sign-in for that username is locked for 15 minutes. See [Troubleshooting](#14-troubleshooting).

### Install it as an app (optional, recommended)

The console is a separate app from the public Common Front app, and you can put it on your device so it's one tap from your home screen and runs full-screen without browser clutter. It's still **online-only** — every action needs your live session, so this is for convenience, not offline use. Sign in first: the install option only appears once you're signed in.

- **Chrome, Brave or Edge (computer):** click the install icon in the address bar, or use the ⋮ menu → *Install app*.
- **Android (Chrome or Brave):** ⋮ menu → *Install app* / *Add to Home screen*.
- **iPhone or iPad:** use **Safari** — only Safari can install an app on iOS → Share → *Add to Home Screen*. Chrome, Brave and DuckDuckGo on iOS can't.

It installs alongside the public app (they're separate), opens straight into the console, and keeps you signed in for the session. Remove it by uninstalling like any other app.

## 4. The console, tab by tab

| Tab | What's there |
|---|---|
| **Live alerts** | Your on-duty switch, active alerts (Verify or Retract), and recent reports that can be released as an *Unconfirmed* alert. It refreshes every 20 seconds. |
| **Reports** | Every open report, oldest first. Click the time to open one. |
| **Summaries** | Drafts waiting for a second reviewer, and the form to draft a new summary from verified reports. |
| **Resources** | Community-suggested hotlines and legal/KYR resources awaiting review. Re-find each one yourself and confirm it against its sources, then it takes a *second* reviewer to publish. Reject or flag bad ones; published entries and any reported problems are here too. New orgs are default-deny — two reviewers must agree before they're public. The exception: a suggestion that matches the vetted **trusted-orgs** dataset is **auto-staged** live with the *unverified* badge and shown under "Auto-staged — needs confirmation"; spot-check it, then **Confirm** (publishes it) or **Retract**. Unconfirmed auto-staged entries auto-expire. |
| **Appeals** | Reporter appeals and public disputes that need a decision. |
| **Account & admin** | Change your password. Admins also see reviewer applications, legal holds and the audit log. |

**Report statuses you'll see:**

| Status | Meaning |
|---|---|
| `submitted` | New, nobody has claimed it |
| `in_review` | Claimed by the reviewer named next to it |
| `verified` | At least one fact confirmed; ready to go into a summary |
| `not_verified` | Nothing could be confirmed; the reporter can appeal |
| `rejected` | Out of scope; the reporter can appeal |
| `under_appeal` | The reporter appealed; a different reviewer decides |
| `· in summary` | Already used in a summary draft or a published summary |

## 5. A shift, step by step

1. Sign in and tap the **On duty** toggle in the header (it's on every tab). Allow notifications when asked, so your phone can buzz you about new reports even with the console closed. The yellow strip at the top of the public app now says reviewers are on duty, and the people reporting know someone is watching.
2. **Live alerts first.** Deal with active alerts and anything eligible for screening. Aim to act within **10 minutes** of a report arriving.
3. **Reports** next. Work oldest first.
4. **Summaries**: approve other people's drafts, and write drafts for reports you verified.
5. **Appeals**, if any are open and you weren't involved.
6. Before leaving, tap the header toggle to go **off duty**, then **Sign out**.

Your duty status now sticks: it stays on through closing the console, a sleeping phone, and server restarts — so an on-duty reviewer with notifications on gets buzzed about new reports even when the console is closed. It only ends when you tap **off duty** or **Sign out**. One caveat: to the public you count as "on duty" only while you're *reachable* — notifications enabled, or the console opened recently. If notifications are off and the console has been closed a while, reopen it (or turn notifications on) to show as on duty again.

## 6. Live alerts: the 60-second check

Two independent reports from the same area within 30 minutes create an *Unconfirmed* alert by themselves. You can also release **one** report as an *Unconfirmed* alert by pressing **Release as unconfirmed alert**, but only if **all** of these are true:

- **Firsthand and specific:** it describes what the person saw, not what they heard about.
- **Recent:** it started under an hour ago. Older reports can't be released; they go through normal review.
- **Plausible:** the agency or group, the number of people and what's happening make sense together, and for that place.
- **Not a lure:** no "everyone come here", no pushing people toward a spot, no countdowns.
- **Not personal:** it isn't about one identifiable person, like a neighbour, an ex, or a single officer described in detail.

When in doubt, don't release it.

**Retract right away** if a later report or evidence contradicts it, if it looks coordinated (identical wording, a sudden burst of similar reports), or if anyone says the alert is being used to gather people. Type a short, neutral public reason, for example "Could not be confirmed; conflicting reports," then press **Retract**. The retraction is pushed to the same phones the alert reached.

**Verify an alert** (press **Verify alert**) only when evidence or a second independent report confirms the core facts: who, what, and roughly where.

Alerts disappear on their own after 2 hours.

## 7. Reviewing a report

1. **Claim it.** Tick the box declaring you have no personal connection, then press **Claim this report**. Knowing the area because you live there is fine. Knowing anyone involved is a conflict: leave it for someone else.
2. **Read everything:** the facts panel, the description, any reporter corrections, earlier review notes, and **Possible corroboration** (other firsthand reports nearby within 3 hours).
3. **Open evidence only if you need it.** Type a real reason ("check agency markings"), then press **Open**. Every opening is logged with your reason. Never download, screenshot, forward or show it to anyone. If a file says **metadata stripped: no**, it may still hold location or device details, so be extra careful.
4. **Choose a decision:**
   - **Verify:** tick only the facts you can confirm. Each ticked fact gets a ✓ Verified mark in public. Unticked facts show as "Reported".
     - *Who:* visible insignia, vehicle markings, uniforms, or an official statement.
     - *Number of people:* countable in evidence, or consistent across independent reports.
     - *Time and Area:* consistent across reports, or visible in evidence (landmarks, light, weather).
   - Then pick a **basis**, honestly:
     - **Evidence:** the report has a file that supports it.
     - **Independent firsthand reports:** different people, different vantage points and details. Copied wording isn't independent.
     - **Both**, or **Public record** (an agency statement or court filing).
   - **Can't verify:** you couldn't confirm anything. Write a kind reason the reporter can read, for example "We couldn't find other reports or evidence for this time and place."
   - **Reject:** only for out-of-scope reports: secondhand, about a private person, outside the area, or abusive. Write the reason.
5. Add an **internal note** if the next reviewer should know something. Reporters never see notes.
6. Press **Record decision**.

The reporter sees your decision and public reason when they check their receipt. Your username is never shown to them.

## 8. Writing a summary

Go to **Summaries → Draft a new summary**.

1. Tick the verified reports to include. **Combine only reports about the same incident.**
2. **Public area name:** neighbourhood or town ("Columbia Heights", "downtown Frederick", "east Hagerstown"). Never an address, a business name or an intersection.
3. **Time zone:** leave it unless you're writing about a different time zone than your device's.
4. **Summary text**, 2–5 sentences (40–1,500 characters):
   - Describe **conduct**, not people. "Agents detained one man outside a store," not a description of the man or the agents.
   - Neutral verbs: *detained*, *stopped*, *marched*, *displayed*. Avoid *brutalized*, *thugs*, *terrorized*. Let the facts speak.
   - No names, faces, ages, identifying clothing, tattoos, badge or unit numbers, plates, house numbers, social handles, or business names that pinpoint a bystander, and nothing that could identify the reporter.
   - If a fact isn't verified, don't state it as fact: "Two witnesses reported…", not "Agents did…".
   - Under the box, the console shows "No identifiers detected" or lists what it found. Fix anything it flags. It catches the obvious things, not everything: you're still the real check.
5. Press **Save draft**.

**Photos** (only if the admin has turned on `PUBLISH_IMAGES`): open the report's image, press **Redact for a summary…**, and drag black boxes over every face, tattoo, name tag, badge, plate, house number and bystander. Tick the confirmation box and press **Attach to summary**. At most two images per summary. The image is re-encoded, so no hidden data survives.

The summary goes public after a second reviewer approves it **and** at least 24 hours have passed since the incident.

**Don't let verified reports sit.** A report that isn't in a summary is deleted 30 days after it arrived, verified or not.

## 9. Approving someone else's summary

Under **Summaries → Awaiting second-reviewer approval**. You can't approve a summary you drafted or one built on reports you verified (the console says so).

Re-read it twice: once as if you were the person described, and once as if you were the reporter's employer. Look at every image at full size. Approve only if every ✓ is backed up and nothing could identify anyone. Then tick the checklist and press **Approve for publication**.

If you'd change anything, **don't approve**. Leave a note for the drafter on the source report, or tell them on the team chat (without report details).

**Withdraw** takes down a summary, pending or published, with a public reason. Use it when a summary turns out to be wrong or unsafe. Any reviewer can withdraw.

If a summary shows **needs re-review: a source was withdrawn**, a reporter deleted one of its reports. Check that the summary still stands on what's left. Withdraw it if it doesn't.

## 10. Disputes and appeals

- **Reporter appeal:** a reporter disagrees with *Can't verify* or *Reject*.
- **Dispute:** anyone, including the people or organizations described, says a published summary is wrong. While it's open, the summary shows "Disputed — under review".

Take only those you weren't involved in; the console blocks you otherwise. Assume good faith on both sides.

- **Uphold** if they're right, or partly right. For a dispute, write a plain public correction for the part that was wrong. It's added to the summary with the date.
- **Deny** if not, and explain why in a sentence or two the requester can read.

Write every resolution as if the requester will read it, because they may.

## 11. Your account

Go to **Account & admin → Your account** to change your password. It needs at least 14 characters; a passphrase of 4–5 random words works well. Store it in a password manager. Changing it signs you out everywhere else.

The same page shows how many **recovery codes** you have left. If you're running low, or think your saved codes may have been seen, confirm your password there and press **Generate new recovery codes** — you'll get a fresh set shown once (save them straight away), and any old codes stop working.

If you lose your phone: sign in with a recovery code, then set up your authenticator again. To set up a new phone from scratch, ask an admin to re-enroll your two-factor — they'll give you a new setup in person, and the old one stops working.

## 12. Your own safety

- Don't discuss specific reports outside the team, including on social media and in group chats.
- Don't visit incident locations because of something you reviewed.
- If you're threatened, approached, or contacted by anyone about your reviewing, tell the admin the same day.
- Take breaks. Some evidence is upsetting, and stepping away is part of the job. Tell the admin if you need time off. Nobody needs a reason.

## 13. When to call the admin right away

- Any legal paper, law-enforcement contact, or journalist asking about a specific report.
- Signs that your account or someone else's is compromised, such as actions in your name you didn't take, or a sign-in you didn't make.
- A lost or stolen phone or laptop you review on.
- A report suggesting someone is in immediate danger. You can't dispatch help; the admin decides whether to contact anyone.
- Anything that looks like an attempt to use Common Front to hurt someone.

---

## 14. Troubleshooting

### Signing in

| What you see | What it means | What to do |
|---|---|---|
| "Invalid username, password or code" | One of the three is wrong. The message doesn't say which, on purpose. | Usernames are lowercase. Check Caps Lock. Wait for a **fresh** code. Each code works once, so a code you already used is refused. |
| Codes are always refused even though they look right | Your phone's clock is off. Codes depend on the exact time. | Turn on automatic date and time on your phone (Settings → General/System → Date & Time). In Aegis or 2FAS you can also use "sync time". |
| "Too many attempts. Try again later." | 5 failed tries; that username is locked for 15 minutes. | Wait 15 minutes. If you didn't make those attempts, tell an admin: someone may be guessing your password. |
| "Two-factor sign-in is required…" | Your account has no authenticator set up yet. | Ask an admin to run the two-factor enrollment for you. |
| Lost or replaced phone | Your authenticator is gone. | Sign in with one of your **recovery codes** (type it in the code field), then set up your authenticator again under Your account. If you've used up or lost your recovery codes too, ask an admin to re-enroll you in person. Don't create a new account. |
| Forgot your password | — | An admin resets it from the server and gives you the new one in person. Change it after you sign in. |
| Signed out in the middle of work | Your 8-hour session ended, your password was changed somewhere, or an admin ended your sessions. | Sign in again. If you didn't expect it, tell an admin. |

### Duty and live alerts

| What you see | What to do |
|---|---|
| You're on duty, but the public strip says no reviewers are on duty | You count publicly only while *reachable*. If notifications are off and the console has been closed a while, you won't show until you reopen it or enable notifications. Your duty toggle itself stays on. |
| "Too old to alert on; it will go through normal review" | The report started more than an hour ago. Review it from **Reports** instead. |
| "Alert was retracted" | Someone already retracted it. Refresh. |
| "Give a short public reason" | Type a reason before pressing **Retract**. |
| A report you expected isn't under "eligible for a screened alert" | Only recent (under an hour), open reports show there. It may already be part of an alert. Check **Active alerts**. |

### Reports

| What you see | What to do |
|---|---|
| "Confirm you have no personal connection…" | Tick the declaration box before **Claim this report**. If you can't truthfully tick it, leave the report for someone else. |
| "Claim the report first" | Claim it, then decide. |
| A report is claimed by someone who isn't around | Ask in the team chat first. If they can't finish it, press **Take over this report** on the report. You can do this 24 hours after their claim, and admins can do it any time. Takeovers are logged. |
| "Mark at least one field as verified" | You chose **Verify** but ticked no facts. Tick what you confirmed, or choose **Can't verify**. |
| "State the basis for verification" | Pick Evidence, Independent firsthand reports, Both, or Public record. |
| "No independent firsthand reports nearby to corroborate with" | You chose *Independent reports* but there are none in the corroboration list. Pick a basis you actually have. |
| The decision is refused for "Evidence" | The report has no file attached. Choose another basis. |
| "Report is not open" / "Report no longer exists" / "This report was withdrawn" | It was decided, withdrawn by the reporter, or deleted by the retention policy. Go back to **Reports**. |
| Evidence won't open, or plays as an error | Type a reason first, since an empty reason is refused. Try another browser; some phones can't play certain video formats. If nothing works, tell an admin. Don't ask the reporter to send it another way. |

### Summaries

| What you see | What to do |
|---|---|
| "Summary must be 40–1500 characters" | Write at least two full sentences. |
| "The summary still contains identifying details…" | Something looks like a name, number, plate, address or handle. Check what the counter under the box lists and reword it. |
| "Give a general area name (neighbourhood or town), not an address" | Use a neighbourhood or town name only. |
| "All reports must be verified and not already summarised" | One of the reports you ticked is not verified, or is already in a summary. |
| You can't see **Approve for publication** | You drafted it or verified its sources. Another reviewer has to approve it. |
| "Confirm the checklist first" | Tick the box above the button. |
| Approved, but it's not public yet | Summaries wait until 24 hours after the incident. That's on purpose. |
| "Publishing photos is turned off on this deployment" | Describe what the photo shows in words instead. |

### Something else is wrong

- **The page is blank or stuck:** reload. Then sign out and back in. Then try a private window (which also rules out a stale cache).
- **Every action fails** with a server error, or the site won't load: the server may be down or restarting. Wait 2 minutes, then tell an admin. Don't keep retrying actions like Retract over and over.
- **Something looks wrong with the data itself**, for example duplicated reports, reports you didn't expect, or a summary you didn't approve that is public: stop and tell an admin. Don't try to clean it up.

When you report a problem to an admin, say what you clicked, the exact message, and the time. **Don't** paste report content, evidence or screenshots of evidence into chat.

## 15. Quick reference

- **Console:** `/review`. Tabs: Live alerts → Reports → Summaries → Appeals.
- **Single-report alert:** firsthand, under 1 hour, plausible, not a lure, not personal. In doubt, don't.
- **Retract:** contradicted, coordinated-looking, or used to gather people.
- **Verify a fact** only with evidence, independent reports, or public record.
- **Summary:** conduct not people, neutral verbs, no identifiers, general area only.
- **Two-person rule:** you never approve your own work.
- **Session:** stays active while you use the console; expires after 30 days unused. **Lockout:** 5 failures, 15 minutes.
- **Never** download, screenshot or share evidence.
