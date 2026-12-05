# Staying safe while you document — a field opsec guide

A guide for people who use Common Front near ICE, police, or organized-hate activity. The app can
only protect the data it touches; the biggest risks to you are your own phone and your own network
metadata. This is not legal advice — for your rights and local specifics, use the legal-aid and
hotline resources inside the app.

## The one idea that matters most

Your phone is a tracking device that also makes calls. Most risk comes not from what you *say* in an
app, but from the metadata your device and network generate just by being somewhere. Plan around
that.

## Tier 1 — do these first (highest impact, least effort)

- **Strong passcode; biometrics off before a risky moment.** You can be compelled — physically or
  legally — to unlock with your face or finger far more easily than with a passcode. Before a
  protest, an encounter, or a nearby raid: iPhone — hold side + a volume button until it demands the
  passcode; Android — hold power and tap Lockdown. That forces passcode-only until you re-enter it.
- **Use Signal for anything sensitive**, with disappearing messages on. End-to-end encrypted,
  almost no metadata. Avoid SMS, phone calls, and Instagram/Facebook DMs for coordination — those
  are logged and subpoena-able.
- **Keep your phone updated; don't jailbreak/root.** Patches are the biggest protection against
  device extraction.
- **Let the app strip your media.** Reporting through Common Front removes photo/video metadata
  (GPS, device ID, timestamps) server-side, and your precise location never leaves your phone — it's
  coarsened to a ~5 km area. Don't post the same photo straight to social media, where the metadata
  is intact.

## Tier 2 — device & app hygiene

- **Minimize apps and permissions.** Review which apps can see location, camera, mic; revoke what
  doesn't need them.
- **Use the app's quick exit** when you're done or someone's looking over your shoulder — it clears
  Common Front's local data and leaves.
- **Keep identifying details out of free-text.** The app blurs location and strips photos, but your
  *words* are yours: no names, no self-identification, no exact addresses, nothing that singles out a
  bystander.
- **Consider a separate/cheap device** for documentation if you're frequently in high-risk
  situations — one not tied to your main accounts.

## Tier 3 — network & SIGINT awareness (what the app can't hide)

- **Your network sees that you connected.** The app can't hide from your ISP or carrier that your
  device reached the site. If that's a risk, use Tor (Tor Browser / Orbot) or a trusted VPN —
  understanding that a VPN moves the trust to the VPN provider.
- **Your phone talks to towers constantly.** Carriers log location and contacts. At large actions,
  cell-site simulators ("Stingrays"/IMSI-catchers) can sweep up nearby device identifiers.
  Mitigations by risk level: airplane mode when you don't need connectivity; a Faraday bag; or —
  most sensitive — leave the phone at home. Carrying a phone near an event can place you there.
- **Turn off Wi-Fi and Bluetooth when unused.** They broadcast probe requests usable for tracking.
  Keep modern Wi-Fi MAC randomization on (default on iOS/Android).
- **Metadata beats content.** Even encrypted, *who* talked to *whom*, *when*, and *from where* is
  revealing. Reduce the pattern, not just the message.

## Tier 4 — identity & accounts

- **Password manager + unique passwords.** Reuse turns one breach into all of them.
- **Two-factor via an authenticator app or hardware key, not SMS.** SMS codes can be SIM-swapped or
  intercepted.
- **Separate your activism identity from your personal one** where you can; lock down social-media
  privacy — public posts reveal your location, schedule, and network.

## If you're detained or your device is seized

- **Power the phone fully off** if you can — off means encrypted-at-rest and far harder to extract.
- **You generally don't have to hand over a passcode** (contested and varies by place; a passcode is
  better protected than biometrics in many US courts). Not legal advice: ask the legal-aid numbers in
  the app *before* you're in that situation.
- **Quick-exit the app** if you have a moment.

## The honest limits

No app or habit makes you invisible. Common Front removes a lot of risk — no accounts, no tracking,
coarse locations, stripped media, a verified record that can't be quietly altered — but it can't
change physics: a powered-on phone near an event ties you to it, and your network knows what you
connected to. When the stakes are high, the strongest move is often to bring less, say less, and
lean on trusted local legal and mutual-aid networks.

For a deeper, regularly updated reference in many languages, see the EFF's *Surveillance
Self-Defense* — https://ssd.eff.org.

## tl;dr, in priority order

1. Strong passcode; biometrics off before risky moments.
2. Signal with disappearing messages.
3. Let the app strip your media; keep names out of the text.
4. Mind your location/network metadata — airplane mode, or leave the phone.
5. Have legal-aid numbers ready before you need them.
