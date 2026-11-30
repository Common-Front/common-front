// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.MASTER_KEY_HEX = 'd'.repeat(64);

const Sig = await import('../server/signal.js');

// signal.js only touches store.data.signalSubs and store.bump — a tiny fake is enough.
const fresh = () => ({ data: { signalSubs: {} }, bump() {} });

test('parseCommand recognises subscribe, stop and help across languages', () => {
  for (const w of ['SUBSCRIBE', 'start', 'yes', 'Suscribir', 'oui', 'Alertes']) assert.equal(Sig.parseCommand(w).type, 'subscribe', w);
  for (const w of ['STOP', 'unsubscribe', 'Parar', 'arrêter', 'annuler']) assert.equal(Sig.parseCommand(w).type, 'stop', w);
  for (const w of ['hello', 'what is this', '']) assert.equal(Sig.parseCommand(w).type, 'help', w);
  assert.equal(Sig.parseCommand('STOP please no more').type, 'stop'); // only the first word matters
});

test('subscribers are stored encrypted, deduped, and removable without the number in the clear', () => {
  const s = fresh();
  assert.equal(Sig.addSubscriber(s, '+15551230000'), 'added');
  assert.equal(Sig.addSubscriber(s, '+15551230000'), 'already'); // dedupe by keyed id
  assert.equal(Sig.addSubscriber(s, '+15559999999'), 'added');
  assert.equal(Sig.subscriberCount(s), 2);
  // the stored record never contains the plaintext number
  assert.ok(!JSON.stringify(s.data.signalSubs).includes('5551230000'));
  // but we can decrypt them back when we need to send
  assert.deepEqual(Sig.recipients(s).sort(), ['+15551230000', '+15559999999']);
  assert.equal(Sig.removeSubscriber(s, '+15551230000'), true);
  assert.equal(Sig.removeSubscriber(s, '+15551230000'), false);
  assert.equal(Sig.subscriberCount(s), 1);
});

test('handleInbound subscribes, unsubscribes, and replies', () => {
  const s = fresh();
  assert.match(Sig.handleInbound(s, '+15550001111', 'SUBSCRIBE'), /STOP/);
  assert.equal(Sig.subscriberCount(s), 1);
  assert.match(Sig.handleInbound(s, '+15550001111', 'STOP'), /unsubscribed/i);
  assert.equal(Sig.subscriberCount(s), 0);
  assert.match(Sig.handleInbound(s, '+15550001111', 'huh?'), /SUBSCRIBE/);
});

test('formatAlert is coarse and marks verification state', () => {
  const base = { subject: { label: 'Federal immigration agents' }, category: 'checkpoint', status: 'unconfirmed' };
  const un = Sig.formatAlert(base, 'the DMV');
  assert.match(un, /Unconfirmed/);
  assert.match(un, /Do not go/i);
  assert.match(un, /the DMV/);
  assert.match(Sig.formatAlert({ ...base, status: 'verified' }, 'the DMV'), /Verified/);
});

test('sweep drops subscribers past the retention window', () => {
  const s = fresh();
  Sig.addSubscriber(s, '+15551112222', Date.now() - 400 * 24 * 60 * 60 * 1000); // stale
  Sig.addSubscriber(s, '+15553334444', Date.now());
  Sig.sweep(s);
  assert.equal(Sig.subscriberCount(s), 1);
  assert.deepEqual(Sig.recipients(s), ['+15553334444']);
});

test('sending is off until signal-cli is configured', () => {
  assert.equal(Sig.canSend(), false);
});
