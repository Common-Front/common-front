<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
# Detention-readiness vault — design

Flagship feature F1 (`FLAGSHIP_FEATURES.md`). An on-device, passphrase-encrypted "if I'm taken" plan.
It does the job United We Dream's Notifica did (help the people you love act if you're detained) the
one way that's safe for a zero-data project: **the plan never leaves the device in readable form, and
the server stores nothing about it.** There is no account, no server copy, nothing to subpoena.

## Threat model & stance

- **Protects against:** our own server being seized or subpoenaed (there is no vault data server-side);
  casual access to an unlocked phone (the vault has its own passphrase, separate from the phone unlock).
- **Does NOT protect against:** a seized *and* unlocked phone whose owner is compelled to reveal the
  vault passphrase. That is an operating-system / coercion risk no app removes. The UI says so plainly
  and nudges users to store *pointers* ("where my papers are") over copies, and to use a passphrase
  they don't use elsewhere.
- **No recovery.** The passphrase is never stored and cannot be reset — losing it loses the plan. That
  is the property that makes the plan private; the UI states it, and offers "delete and start over."

## Data model

On-device key-value store (IndexedDB, the existing `common-front`/`kv` store), one key: `vault`.
The value is the ciphertext envelope only — never plaintext:

```
{ v: 1, kdf: "PBKDF2-SHA256", iters: 310000,
  salt: base64(16 bytes), iv: base64(12 bytes), ct: base64(AES-256-GCM ciphertext) }
```

Decrypted plaintext (held in memory only while unlocked, cleared on lock or on leaving the screen):

```
{ childcare, lawyer, documents, medical, message, other, updatedAt }
```

All fields are optional free text the user controls. No field is required; nothing is validated against
a format (we never ask for an A-number or SSN — if a user chooses to store one, that's their call, made
with the on-screen warning in view).

## Crypto

`public/js/vault-crypto.js` (pure Web Crypto, no DOM/IndexedDB, unit-tested in Node):
- Key: PBKDF2-SHA256, 310 000 iterations, 16-byte random salt → AES-256-GCM key (non-extractable).
- Encrypt: fresh 12-byte IV per save; AES-256-GCM over `JSON.stringify(plan)`.
- Decrypt: GCM authentication fails closed on a wrong passphrase or any tampering.
- Zero npm dependencies (Web Crypto only), consistent with the project.

## Behavior

Three states on `#/vault`:
1. **No vault yet** — set a passphrase (entered twice, ≥8 chars, warned not to reuse the phone code) and
   fill the plan; Save encrypts and stores the envelope.
2. **Locked** — passphrase prompt; a wrong one shows an error and never reveals anything; a "forgot /
   start over" path deletes the envelope.
3. **Unlocked** — edit, Save (re-encrypt with a fresh salt+IV), Lock, or Delete.

The vault **auto-locks when you navigate away** (the decrypted plan and passphrase are wiped from memory
in the router), so it isn't left open behind other screens.

Entry point: a card on the Stay Safe page. i18n keys under `vault.*` (English shipped; other languages
fall back to English until the next translation sweep).

## Deliberately NOT in this slice

- **Automated release / dead-man's-switch** (notify chosen people if you go dark). This needs its own
  privacy threat-model first — the safe designs are an on-device check-in that uses the phone's own
  share/SMS sheet (no server-stored contacts), or splitting the decryption key across trusted contacts
  (Shamir) so the server can hold only useless ciphertext. Until that's designed, the vault is
  high-value on its own and ships without it.
- Any server-side storage of vault contents or contacts — out of scope **permanently**; that is the
  Notifica trap.
