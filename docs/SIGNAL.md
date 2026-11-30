<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
# Receive-only Signal alerts

People can get area alerts over Signal instead of (or alongside) web push. It is **one-way
and there is no group**: subscribers message the Common Front number, and alerts go back to
them as individual direct messages. Subscribers never see each other, and the number is never
shared or added to any group.

This is optional. With nothing configured, the app behaves exactly as before and the Signal
option simply doesn't appear.

## How it works

- A person messages your Common Front Signal number the word `SUBSCRIBE` (several languages and
  synonyms are accepted), or taps the `signal.me` link shown in the app and sends a message.
- The server records them and replies to confirm. When an alert fires for the service area, each
  subscriber gets it as a direct message.
- They reply `STOP` any time to unsubscribe.

### Privacy

- Numbers are stored **encrypted under the master key** and keyed by an HMAC of the number, so a
  leaked database without the key cannot be brute-forced back to phone numbers, and destroying the
  master key shreds the list (same crypto-shredding as evidence).
- No group (subscribers are invisible to each other), no web form that transmits a number — the
  number only reaches the server over Signal's own end-to-end-encrypted channel.
- Subscribers are dropped automatically after `SIGNAL_SUB_RETENTION_DAYS` (default 180).

## Operator setup

You need a phone number dedicated to Common Front and [`signal-cli`](https://github.com/AsamK/signal-cli)
installed on the server, registered on that number.

1. **Install signal-cli** (needs a JRE). Register and verify your number:
   ```
   signal-cli -a +1XXXXXXXXXX register        # then verify with the SMS/voice code:
   signal-cli -a +1XXXXXXXXXX verify 123456
   ```
   Send yourself a test message to confirm it works:
   ```
   signal-cli -a +1XXXXXXXXXX send -m "test" +1YYYYYYYYYY
   ```

2. **Set these in `/etc/common-front/env`** and restart the service:
   ```
   SIGNAL_NUMBER=+1XXXXXXXXXX          # shown in the app; the account that sends/receives
   SIGNAL_CLI_BIN=/usr/local/bin/signal-cli
   SIGNAL_LINK=https://signal.me/#p/+1XXXXXXXXXX   # optional; built from the number if omitted
   # SIGNAL_SUB_RETENTION_DAYS=180     # optional
   ```

   Setting `SIGNAL_NUMBER` alone makes the app show the number, but **sending and the inbound
   subscribe listener require `SIGNAL_CLI_BIN` too**. On boot the log prints
   `Signal alerts enabled` when both are set.

3. Keep the signal-cli data directory (`~/.local/share/signal-cli`) backed up and protected — it
   holds the account's Signal identity keys.

## Notes and limits

- Alert text is coarse by design: the agency/group, the kind of activity, and the service-area
  name. No identities, no exact location.
- Messages are sent in English for now; the in-app instructions are localized.
- Retractions are not re-sent over Signal in this version (the alert text already says an
  unconfirmed alert may be wrong). Open alerts are still corrected in the app and on open devices.
- The inbound listener polls `signal-cli receive`; a signal-cli hiccup is swallowed and retried,
  so it never blocks the app.
