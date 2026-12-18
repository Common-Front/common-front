// SPDX-License-Identifier: AGPL-3.0-or-later
// On-device vault crypto: a passphrase-derived AES-256-GCM envelope around the "if I'm taken" plan.
// Pure Web Crypto (PBKDF2 + AES-GCM) with no IndexedDB and no DOM, so it runs in the browser and is
// unit-testable in Node. Nothing here ever touches the network: the plan is encrypted and decrypted
// entirely on the device, and only ciphertext is ever persisted. There is no key escrow and no
// recovery — losing the passphrase means the plan is gone, which is exactly what keeps it private.
const enc = new TextEncoder();
const dec = new TextDecoder();
const subtle = () => globalThis.crypto.subtle;
const ITERS = 310000; // PBKDF2-SHA256 work factor

function b64(u8) { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s); }
function ub64(s) { const bin = atob(s); const u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i); return u8; }

async function deriveKey(passphrase, salt, iters) {
  const base = await subtle().importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey(
    { name: 'PBKDF2', salt, iterations: iters, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

// Encrypt a plain object; returns a self-describing blob safe to persist on-device.
export async function encryptVault(passphrase, obj) {
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt, ITERS);
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj))));
  return { v: 1, kdf: 'PBKDF2-SHA256', iters: ITERS, salt: b64(salt), iv: b64(iv), ct: b64(ct) };
}

// Decrypt a blob. Throws (AES-GCM authentication failure) on a wrong passphrase or tampering.
export async function decryptVault(passphrase, blob) {
  const key = await deriveKey(passphrase, ub64(blob.salt), blob.iters || ITERS);
  const pt = await subtle().decrypt({ name: 'AES-GCM', iv: ub64(blob.iv) }, key, ub64(blob.ct));
  return JSON.parse(dec.decode(pt));
}

export function isVaultBlob(x) {
  return !!x && typeof x === 'object' && x.v === 1 &&
    typeof x.salt === 'string' && typeof x.iv === 'string' && typeof x.ct === 'string';
}
