// SPDX-License-Identifier: AGPL-3.0-or-later
// Guards the rule in docs/SAFETY.md ("What the app keeps on a phone"): the public app may only
// write the storage keys listed below. A phone can be seized or searched, so anything that
// reveals a person's situation (topics they picked, help they looked for, what they read) must
// never be written to it, not even behind an opt-in. Adding a key here is a design decision:
// check it against that section first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (f) => fs.readFileSync(new URL(`../public/js/${f}`, import.meta.url), 'utf8');
const files = fs.readdirSync(new URL('../public/js/', import.meta.url)).filter((f) => f.endsWith('.js'));
const src = files.map(read).join('\n');

const ALLOWED_LOCAL = ['cf-lang', 'cf-priv', 'cf-theme']; // display preferences
const ALLOWED_KV = ['alerts-cache', 'kyr-cache', 'meta-cache', 'queue', 'receipts', 'registry-cache', 'vault', 'watched']; // 'queue' = offline report queue (docs/SAFETY.md, docs/OFFLINE_REPORT_QUEUE.md); 'vault' = passphrase-encrypted detention-readiness plan, ciphertext only (docs/VAULT_DESIGN.md)

test('public app writes only allow-listed localStorage keys', () => {
  const keys = [...src.matchAll(/localStorage\.setItem\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
  assert.ok(keys.length > 0);
  for (const k of keys) assert.ok(ALLOWED_LOCAL.includes(k), `unexpected localStorage key: ${k}`);
  assert.doesNotMatch(src, /localStorage\.setItem\(\s*[^'"\s]/, 'localStorage keys must be string literals so this test can check them');
});

test('public app writes only allow-listed device-database keys', () => {
  const keys = [...src.matchAll(/kvSet\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
  assert.ok(keys.length > 0);
  for (const k of keys) assert.ok(ALLOWED_KV.includes(k), `unexpected kvSet key: ${k}`);
  assert.doesNotMatch(src.replace(/export async function kvSet\(k, v\)/, ''), /kvSet\(\s*[^'"\s]/, 'kvSet keys must be string literals');
});

test('public app never writes sessionStorage', () => {
  assert.doesNotMatch(src, /sessionStorage\.setItem/);
});

test('Your safety topic picks are never stored, and any old saved copy is erased on start', () => {
  const app = read('app.js');
  assert.doesNotMatch(app, /setItem\(\s*['"]cf-sec-topics/);
  assert.match(app, /localStorage\.removeItem\('cf-sec-topics'\)/);
});
