<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
# Direction: Stay Safe / Resist — dual-posture reframe

**Status:** APPROVED copy deck (v1.0); implementation pending. Source of truth for reframing Common
Front from an avoidance-only app into a dual-posture one. The user chooses, in the moment, between
**Stay Safe** (avoid ICE/police/organized hate, know your rights, protect your people) and **Resist**
(record, show up, protest, organize). Both are first-class; neither is the default, and the choice is
never stored on the device.

## Decisions locked
- **Labels:** Stay Safe / Resist — two home doors of equal weight. The posture pick must never be
  written to the phone (a stored "protester" flag is evidence); see docs/SAFETY.md. Both paths are
  always visible; there is no mode and nothing to remember.
- **Register:** a blend — energy at the home doors, steady and clear inside the content.
- **Scope / voice on the three threats:** the app stands against ICE, police, and organized hate.
  Name all three once to establish scope, then use "them" after.
- **Voice rules:**
  - No combat/fighting metaphors ("fight", "push back", "win/lose", "battle").
  - Never shame anyone for being arrested or detained — these happen *to* our people, never a mark
    against them ("fund the bond", "jail support" run the other way).
  - De-paternalize: replace "don't do X" directives with the right + how to use it safely. Keep the
    empowering facts (what agents can/can't do, rights if detained).
  - Keep genuine-emergency copy direct and honest about what the app can't do.
- **Content boundary:** lawful tactics only — record, observe, protest, de-escalate, rapid-response
  witness, jail support, organize, advocate. Nothing that coaches violence or physically obstructing
  officers.

## Copy deck v1.0

### HOME — two doors
**Framing line**
> ICE, police, and organized hate move through our communities. How you meet that is your call — keep clear, or stand up to them. Both are resistance. Choose what's right for you today.

**Door 1 — Stay Safe**
> Know your rights. Avoid the raids. Protect your people.

**Door 2 — Resist**
> Record, show up, protest, organize.

### STAY SAFE
**Intro**
> Staying out of their reach is its own act of defiance — for you, your family, your block. Here's what keeps you a step ahead.

- **Know your rights** — What they can and can't do. What you never have to answer. Your rights if they stop or detain you.
- **Avoid the raids** — Watch your areas, read the alerts, move around what's happening.
- **Protect your people** — Pass the word. Warn your neighbors. Look out for each other.
- **Lock it down** — Your phone and your network say more than any app can hide. Here's how to quiet them.

### RESIST
**Intro**
> You have the right to stand up to ICE, the police, and organized hate — out in the open. To film them. To protest. To show up when they do. Here's how to use that right, and how to look out for yourself while you do.

**Your rights**
> In public you can record them doing their job — ICE, police, whoever — from a safe distance, without getting in the way. You can protest, hand out flyers, chant, be there. They may tell you to step back; stepping back and switching off the camera are not the same thing. Know which orders you must follow and which you can refuse.

**Be a legal observer**
> Observers keep a record that isn't theirs. You watch, you note badge numbers and times, you film — you don't step in. Groups like the National Lawyers Guild train and send out observers. Learn the role, or find a training.

**Protest safely**
> Go with people. Pick a buddy and a place to regroup. Put a legal-support number on your arm. Know the exits — stepping back when you need to is a real choice, not a failure.

**Rapid response — show up when it's happening**
> When they move, a crowd of witnesses with cameras changes what they can get away with. Rapid-response networks sound the alarm so neighbors can show up, record, and get people to a lawyer or to safety. Find one near you — or start one.

**If you're arrested**
> Getting detained doesn't make you any less part of this — it happens to people doing everything right. Protest is legal; you can still be held. Say you're using your right to stay silent, ask for a lawyer, sign nothing you don't understand. Keep a legal-support number on you, and tell your people who to call.

**Organize and Resist**
> The raid ends. The organizing doesn't. Join a local group, show up to city council, hold the officials who work with them to account, fund the bond.

### WHAT TO WEIGH (on the Resist path — honest, not a warning label)
> Standing up is powerful, and it carries risk. At a protest: arrest, injury, a record. If you're undocumented: contact with ICE or police can mean detention or deportation — stakes a citizen protester doesn't carry. Facing down organized hate: threats or violence from them. None of that is a reason to sit down. It's a reason to plan — pick your role (some are safer: phone-tree, jail support, funding, filming from across the street) and know what you're walking into.

### LINES WE'RE REPLACING (de-paternalized; full repo sweep across 11 languages pending)
- "Don't go confront ICE" -> "You have the right to record them and to protest. How you use that right is your call — here's how to do it as safely as you can."
- Old avoidance-framed "Your safety" page -> becomes the two-door home.

### STAYS DIRECT (genuine emergency — honesty, not paternalism)
- Footer -> "In danger right now? Get somewhere safe and reach your people. Common Front can't send help — we're not 911."

### CONTENT BOUNDARY (for anyone writing more / vetting resources)
Lawful tactics only — record, observe, protest, de-escalate, rapid-response witness, jail support, organize, advocate. Nothing that coaches violence or physically obstructing officers.

## Build plan (order of ops)
1. Phase 0: save this doc (done); sync local main to origin.
2. Phase 1: land the offline-report-queue (already built) first — it rewrites app.js + i18n, same files the reframe touches.
3. Phase 2: build the reframe — two-door home; Resist path (7 sections); Stay Safe retone + KYR fork; string sweep (en + es, others fall back); vetted Resist resources data file (deep-research); THREAT_MODEL/SAFETY framing; tests; PR; deploy.
4. Phase 3 (deferred to ~Jan 1): retirement activation (cf-maint-install.sh, provenance baseline; retirement stays dry-run until --apply).
