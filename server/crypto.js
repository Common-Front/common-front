// SPDX-License-Identifier: AGPL-3.0-or-later
// Envelope encryption + crypto-shredding for evidence, password hashing,
// capability tokens, and a stateless proof-of-work challenge for spam control.

import crypto from 'node:crypto';
import { config } from './config.js';

let MASTER_KEY;
export function masterKey() {
  if (MASTER_KEY) return MASTER_KEY;
  if (config.MASTER_KEY_HEX && /^[0-9a-f]{64}$/i.test(config.MASTER_KEY_HEX)) {
    MASTER_KEY = Buffer.from(config.MASTER_KEY_HEX, 'hex');
  } else {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('MASTER_KEY_HEX (64 hex chars) is required in production');
    }
    console.warn('[common-front] No MASTER_KEY_HEX set; using an ephemeral key. Evidence will be unreadable after restart.');
    MASTER_KEY = crypto.randomBytes(32);
  }
  return MASTER_KEY;
}

export const randomId = (bytes = 12) => crypto.randomBytes(bytes).toString('base64url');

/** Receipt tokens are capabilities: whoever holds one can see/correct/withdraw that report. */
export function newReceipt() {
  // Groups of 4 for easy copying: XXXX-XXXX-XXXX-XXXX-XXXX (≈100 bits)
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(20);
  let s = '';
  for (let i = 0; i < 20; i++) {
    s += alphabet[bytes[i] % alphabet.length];
    if (i % 4 === 3 && i < 19) s += '-';
  }
  return s;
}
export const hashToken = (t) => crypto.createHash('sha256').update(String(t).toUpperCase().trim()).digest('hex');

/**
 * One-time recovery codes: a reviewer's fallback when their authenticator is lost.
 * Format XXXXX-XXXXX (~50 bits) from an unambiguous alphabet (no I/O/0/1), so they
 * are easy to read off paper. Only the hash is stored; the plaintext is shown once.
 */
export function newRecoveryCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 chars → unbiased mod, 5 bits each
  const bytes = crypto.randomBytes(10);
  let s = '';
  for (let i = 0; i < 10; i++) { s += alphabet[bytes[i] % alphabet.length]; if (i === 4) s += '-'; }
  return s;
}
// Forgiving of case, spaces and dashes so a reviewer can type what they see on paper.
export const hashRecoveryCode = (c) => crypto.createHash('sha256').update(String(c).toUpperCase().replace(/[^A-Z0-9]/g, '')).digest('hex');

// ---- AES-256-GCM helpers -----------------------------------------------------
function seal(key, plaintext) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(plaintext), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]);
}
function open(key, blob) {
  const iv = blob.subarray(0, 12), tag = blob.subarray(12, 28), ct = blob.subarray(28);
  const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]);
}

/**
 * Encrypt a file with a fresh data key. Returns the ciphertext and the data key
 * wrapped by the master key. Deleting the wrapped key makes the ciphertext
 * permanently unreadable (crypto-shredding), even if a disk block or backup survives.
 */
export function encryptEvidence(buf) {
  const dek = crypto.randomBytes(32);
  const ciphertext = seal(dek, buf);
  const wrappedKey = seal(masterKey(), dek).toString('base64');
  dek.fill(0);
  return { ciphertext, wrappedKey };
}
export function decryptEvidence(ciphertext, wrappedKey) {
  const dek = open(masterKey(), Buffer.from(wrappedKey, 'base64'));
  try { return open(dek, ciphertext); } finally { dek.fill(0); }
}

/** Small secrets (e.g. an optional contact address on a dispute). */
export const encryptSmall = (s) => seal(masterKey(), Buffer.from(s, 'utf8')).toString('base64');
export const decryptSmall = (b64) => open(masterKey(), Buffer.from(b64, 'base64')).toString('utf8');

// ---- Passwords -----------------------------------------------------------------
export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}
export function verifyPassword(pw, stored) {
  const [alg, saltB64, hashB64] = String(stored).split('$');
  if (alg !== 'scrypt') return false;
  const expected = Buffer.from(hashB64, 'base64');
  const got = crypto.scryptSync(pw, Buffer.from(saltB64, 'base64'), expected.length, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return crypto.timingSafeEqual(expected, got);
}

// ---- Proof of work -------------------------------------------------------------
// Stateless: the challenge is HMAC-signed with a per-process secret and expires.
const POW_SECRET = crypto.randomBytes(32);
export function issueChallenge() {
  const ts = Date.now().toString(36);
  const rnd = crypto.randomBytes(8).toString('hex');
  const body = `${ts}.${rnd}`;
  const sig = crypto.createHmac('sha256', POW_SECRET).update(body).digest('hex').slice(0, 16);
  return { challenge: `${body}.${sig}`, difficulty: config.POW_DIFFICULTY_BITS };
}
const usedChallenges = new Map();
export function verifyPow(challenge, nonce, difficulty = config.POW_DIFFICULTY_BITS) {
  if (typeof challenge !== 'string' || typeof nonce !== 'string' || nonce.length > 32) return false;
  const [ts, rnd, sig] = challenge.split('.');
  const expect = crypto.createHmac('sha256', POW_SECRET).update(`${ts}.${rnd}`).digest('hex').slice(0, 16);
  if (!sig || sig.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect))) return false;
  if (Date.now() - parseInt(ts, 36) > 15 * 60 * 1000) return false;
  if (usedChallenges.has(challenge)) return false;
  const h = crypto.createHash('sha256').update(`${challenge}:${nonce}`).digest();
  if (leadingZeroBits(h) < difficulty) return false;
  usedChallenges.set(challenge, Date.now());
  for (const [k, t] of usedChallenges) if (Date.now() - t > 20 * 60 * 1000) usedChallenges.delete(k);
  return true;
}
export function leadingZeroBits(buf) {
  let n = 0;
  for (const byte of buf) {
    if (byte === 0) { n += 8; continue; }
    n += Math.clz32(byte) - 24;
    break;
  }
  return n;
}

// ---- Rate-limit keys -------------------------------------------------------------
// IP addresses are never stored. They are HMAC'd with a salt that rotates daily and
// lives only in memory, so yesterday's keys cannot be linked to anything.
let saltDay = '', salt = null;
export function sourceKey(ip) {
  const day = new Date().toISOString().slice(0, 10);
  if (day !== saltDay) { saltDay = day; salt = crypto.randomBytes(32); }
  return crypto.createHmac('sha256', salt).update(String(ip)).digest('hex').slice(0, 24);
}

// A stable, keyed id for a Signal subscriber, so we can dedupe and unsubscribe without
// storing the number in the clear. Keyed by the master key: a leaked database can't be
// brute-forced back to phone numbers, and destroying the master key shreds the link.
export const recipientId = (recipient) =>
  crypto.createHmac('sha256', masterKey()).update(String(recipient)).digest('hex').slice(0, 32);

// ---- TOTP two-factor (RFC 6238, SHA-1, 30 s, 6 digits — what authenticator apps expect) ----
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function newTotpSecret() {
  const bytes = crypto.randomBytes(20);
  let bits = '', out = '';
  for (const b of bytes) bits += b.toString(2).padStart(8, '0');
  for (let i = 0; i + 5 <= bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5), 2)];
  return out;
}
function b32decode(s) {
  let bits = '';
  for (const c of s.replace(/=+$/, '').toUpperCase()) { const v = B32.indexOf(c); if (v < 0) throw new Error('bad base32'); bits += v.toString(2).padStart(5, '0'); }
  const out = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(out);
}
export function totpAt(secret, step) {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', b32decode(secret)).update(msg).digest();
  const o = h[h.length - 1] & 0xf;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
/** Returns the matched time step (for replay protection) or -1. Accepts ±1 step of clock drift. */
export function verifyTotp(secret, code, lastStep = -1, now = Date.now()) {
  if (!/^\d{6}$/.test(String(code || ''))) return -1;
  const step = Math.floor(now / 30000);
  for (const s of [step - 1, step, step + 1]) {
    if (s <= lastStep) continue;
    const exp = totpAt(secret, s);
    if (crypto.timingSafeEqual(Buffer.from(exp), Buffer.from(String(code)))) return s;
  }
  return -1;
}
