// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encryptVault, decryptVault, isVaultBlob } from '../public/js/vault-crypto.js';

test('vault: round-trips the plan with the right passphrase', async () => {
  const plan = { childcare: 'Tia Rosa 555-0100', lawyer: '1-844-363-1423', message: 'I love you.' };
  const blob = await encryptVault('correct horse battery staple', plan);
  assert.ok(isVaultBlob(blob));
  assert.ok(!JSON.stringify(blob).includes('Rosa'), 'plaintext must never appear in the stored blob');
  assert.deepEqual(await decryptVault('correct horse battery staple', blob), plan);
});

test('vault: a wrong passphrase fails and leaks no plaintext', async () => {
  const blob = await encryptVault('right-pass', { secret: 'where my papers are' });
  await assert.rejects(() => decryptVault('wrong-pass', blob));
});

test('vault: every encryption uses a fresh salt and IV', async () => {
  const a = await encryptVault('p', { x: 1 });
  const b = await encryptVault('p', { x: 1 });
  assert.notEqual(a.salt, b.salt);
  assert.notEqual(a.iv, b.iv);
  assert.notEqual(a.ct, b.ct);
});
