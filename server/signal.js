// SPDX-License-Identifier: AGPL-3.0-or-later
// Receive-only Signal alerts. People subscribe by messaging the Common Front number on
// Signal ("SUBSCRIBE"); area alerts then go out as one-way direct messages (never a group,
// so recipients never see each other). Numbers are stored encrypted under the master key and
// keyed by an HMAC, so a database leak without the key can't be turned back into phone numbers.
//
// Sending and the inbound listener require signal-cli (config.SIGNAL_CLI_BIN) registered on
// config.SIGNAL_NUMBER. With neither set, every function here is a safe no-op and the rest of
// the app is unaffected.

import { execFile } from 'node:child_process';
import { config } from './config.js';
import { encryptSmall, decryptSmall, recipientId } from './crypto.js';

const MIN = 60 * 1000;
const iso = (t) => new Date(t).toISOString();

/** Sending + receiving are possible only with a registered signal-cli. */
export const canSend = () => !!(config.SIGNAL_NUMBER && config.SIGNAL_CLI_BIN);

// ---- commands people text in --------------------------------------------------------------
const SUB_WORDS = ['subscribe', 'start', 'alerts', 'alert', 'yes', 'join', 'sub',
  'suscribir', 'suscribirme', 'alertas', 'empezar', 'si', 'sí',       // es
  'sinscrire', "s'inscrire", 'inscription', 'alertes', 'commencer', 'oui']; // fr
const STOP_WORDS = ['stop', 'unsubscribe', 'cancel', 'quit', 'end', 'off',
  'parar', 'detener', 'cancelar', 'baja',                             // es
  'arreter', 'arrêter', 'annuler', 'fin'];                            // fr

/** Parse an inbound message body into a command. Pure. */
export function parseCommand(body) {
  const first = String(body || '').trim().toLowerCase().split(/\s+/)[0] || '';
  if (STOP_WORDS.includes(first)) return { type: 'stop' };
  if (SUB_WORDS.includes(first)) return { type: 'subscribe' };
  return { type: 'help' };
}

// ---- subscriber store ---------------------------------------------------------------------

/** Add a subscriber. Returns 'added' or 'already'. Dedupes by keyed id without decrypting. */
export function addSubscriber(store, recipient, now = Date.now()) {
  const rid = recipientId(recipient);
  const existing = store.data.signalSubs[rid];
  if (existing) { existing.createdAt = iso(now); return 'already'; }
  store.data.signalSubs[rid] = { rid, recipient: encryptSmall(recipient), createdAt: iso(now) };
  store.bump('signal.subscribed');
  return 'added';
}

/** Remove a subscriber by their number. Returns true if one was removed. */
export function removeSubscriber(store, recipient) {
  const rid = recipientId(recipient);
  if (!store.data.signalSubs[rid]) return false;
  delete store.data.signalSubs[rid];
  store.bump('signal.unsubscribed');
  return true;
}

export const subscriberCount = (store) => Object.keys(store.data.signalSubs).length;

/** Decrypt every subscriber number (only needed right before sending). */
export function recipients(store) {
  const out = [];
  for (const s of Object.values(store.data.signalSubs)) {
    try { out.push(decryptSmall(s.recipient)); } catch { /* unreadable under current key */ }
  }
  return out;
}

/** Drop subscribers older than the retention window unless they re-subscribed. */
export function sweep(store, now = Date.now()) {
  const maxAge = config.SIGNAL_SUB_RETENTION_DAYS * 24 * 60 * MIN;
  let n = 0;
  for (const s of Object.values(store.data.signalSubs)) {
    if (now - Date.parse(s.createdAt) > maxAge) { delete store.data.signalSubs[s.rid]; n++; }
  }
  return n;
}

// ---- message text (pure) ------------------------------------------------------------------
const humanize = (id) => String(id || '').replace(/[_-]+/g, ' ').trim();

/** The one-way alert text a subscriber receives. Coarse by design: no identities, no exact place. */
export function formatAlert(alert, areaName) {
  const who = alert.subject?.label || 'Activity';
  const what = humanize(alert.category);
  const where = areaName ? ` near ${areaName}` : '';
  if (alert.status === 'retracted') {
    return `Common Front: an earlier alert (${who} — ${what}${where}) was retracted by a reviewer. Reply STOP to unsubscribe.`;
  }
  const mark = alert.status === 'verified' ? 'Verified' : 'Unconfirmed';
  const caveat = alert.status === 'verified'
    ? 'Stay aware and stay safe.'
    : 'Not verified yet; it may be wrong. Do not go there to check.';
  return `Common Front — ${mark}: ${who}, ${what}${where}. ${caveat} Reply STOP to unsubscribe.`;
}

export const WELCOME = 'You will now get Common Front area alerts here, one way. We never share this number or add you to any group. Reply STOP any time to stop.';
export const GOODBYE = 'You are unsubscribed. You will get no more Common Front alerts. Reply SUBSCRIBE to start again.';
export const HELP = 'Common Front alerts. Reply SUBSCRIBE to get one-way area alerts, or STOP to stop. We never add you to a group or share your number.';

// ---- signal-cli transport (guarded; no-op without config) ---------------------------------

function cli(args) {
  return new Promise((resolve) => {
    if (!canSend()) return resolve({ ok: false, skipped: true });
    execFile(config.SIGNAL_CLI_BIN, ['-a', config.SIGNAL_NUMBER, ...args], { timeout: 60e3, maxBuffer: 8 << 20 },
      (err, stdout) => resolve(err ? { ok: false, err } : { ok: true, stdout }));
  });
}

/** Send one message to one or many recipients as individual DMs (never a group). */
export async function send(to, text) {
  const list = (Array.isArray(to) ? to : [to]).filter(Boolean);
  if (!list.length) return { ok: true, sent: 0 };
  // signal-cli sends an individual message to each recipient in one call — not a group.
  const r = await cli(['send', '-m', text, ...list]);
  return { ...r, sent: r.ok ? list.length : 0 };
}

/** Fan an alert out to every subscriber. Called from the same place as web push. */
export async function broadcastAlert(store, alert, areaName) {
  if (!canSend()) return { ok: false, skipped: true };
  const to = recipients(store);
  if (!to.length) return { ok: true, sent: 0 };
  return send(to, formatAlert(alert, areaName));
}

/** Handle one inbound message: update the subscription and return the reply to send back. */
export function handleInbound(store, sender, body, now = Date.now()) {
  const cmd = parseCommand(body);
  if (cmd.type === 'subscribe') { addSubscriber(store, sender, now); return WELCOME; }
  if (cmd.type === 'stop') { removeSubscriber(store, sender); return GOODBYE; }
  return HELP;
}

// Poll signal-cli for inbound messages and process subscribe/stop commands. Best-effort: any
// error is swallowed and retried on the next tick, so a signal-cli hiccup never stops the app.
let timer = null;
export function startReceiver(store, { intervalMs = 15e3 } = {}) {
  if (!canSend() || timer) return;
  const tick = async () => {
    const r = await cli(['-o', 'json', 'receive', '--timeout', '5']);
    if (r.ok && r.stdout) {
      for (const line of r.stdout.split('\n')) {
        const t = line.trim();
        if (!t) continue;
        let env;
        try { env = JSON.parse(t); } catch { continue; }
        const d = env?.envelope?.dataMessage;
        const sender = env?.envelope?.sourceNumber || env?.envelope?.source;
        if (!sender || !d || typeof d.message !== 'string') continue;
        const reply = handleInbound(store, sender, d.message);
        store.save();
        send(sender, reply).catch(() => {});
      }
    }
    timer = setTimeout(tick, intervalMs);
  };
  timer = setTimeout(tick, intervalMs);
}
export function stopReceiver() { if (timer) { clearTimeout(timer); timer = null; } }
