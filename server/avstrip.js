// SPDX-License-Identifier: AGPL-3.0-or-later
// Removes metadata (GPS location, device model, serial numbers, creation time, chapters)
// from video and audio before it is encrypted and stored. Uses ffmpeg if available:
// streams are copied, not re-encoded, so it is fast and the evidence content is unchanged.
//
// ffmpeg parses untrusted files, so each invocation runs with its network cut off, via
// systemd-run (PrivateNetwork=yes) or unshare (-n). If neither works, A/V stripping fails
// closed — no video/audio is stored un-isolated — unless the operator sets
// FFMPEG_NET_ISOLATION=off to assert they isolate ffmpeg's network themselves (e.g. a
// network-namespaced container). Also run with a read-only root fs and seccomp (docs/DEPLOY.md).

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const EXT = {
  'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm',
  'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/wav': 'wav',
};

let available;
export async function ffmpegAvailable() {
  if (available !== undefined) return available;
  if (process.env.FFMPEG_PATH === 'off') return (available = false);
  available = await new Promise((r) => execFile(FFMPEG, ['-version'], { timeout: 5000 }, (e) => r(!e)));
  return available;
}

// Resolve, once, how to run ffmpeg with no network (audit M7). [] = operator opts out and isolates
// externally; a prefix argv = wrap every call with it; null = no way to isolate, so A/V fails closed.
let isolator;
async function resolveIsolator() {
  if (isolator !== undefined) return isolator;
  if (process.env.FFMPEG_NET_ISOLATION === 'off') return (isolator = []);
  for (const pre of [
    ['systemd-run', '--scope', '--quiet', '-p', 'PrivateNetwork=yes', '--'],
    ['unshare', '-n', '--'],
  ]) {
    const ok = await new Promise((r) => execFile(pre[0], [...pre.slice(1), FFMPEG, '-version'], { timeout: 8000 }, (e) => r(!e)));
    if (ok) return (isolator = pre);
  }
  return (isolator = null);
}

/**
 * @param {Buffer} buf
 * @param {string} mime
 * @param {{ dropAudio?: boolean }} opts dropAudio removes every audio track (used when the
 *        reporter says a video has no sound, so the recording rule can't be bypassed).
 * @returns {Promise<Buffer|null>} cleaned file, or null if ffmpeg is unavailable or its network
 *          can't be isolated (audit M7) — the caller fails closed on null.
 */
export async function stripAV(buf, mime, { dropAudio = false } = {}) {
  const ext = EXT[mime];
  if (!ext || !(await ffmpegAvailable())) return null;
  const iso = await resolveIsolator();
  if (iso === null) return null; // can't cut ffmpeg's network — fail closed rather than parse it online
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-av-'));
  fs.chmodSync(dir, 0o700);
  const input = path.join(dir, `in.${ext}`), output = path.join(dir, `out.${ext}`);
  try {
    fs.writeFileSync(input, buf, { mode: 0o600 });
    const args = [
      '-nostdin', '-hide_banner', '-loglevel', 'error', '-i', input,
      '-map', '0:v?', ...(dropAudio ? ['-an'] : ['-map', '0:a?']),
      '-map_metadata', '-1', '-map_chapters', '-1', '-c', 'copy',
      '-fflags', '+bitexact', '-flags:v', '+bitexact', '-flags:a', '+bitexact',
      ...(ext === 'mp3' ? ['-write_id3v1', '0', '-id3v2_version', '0'] : []),
      ...(['mp4', 'mov', 'm4a'].includes(ext) ? ['-movflags', '+faststart'] : []),
      '-y', output,
    ];
    const cmd = iso.length ? iso[0] : FFMPEG;
    const cmdArgs = iso.length ? [...iso.slice(1), FFMPEG, ...args] : args;
    await new Promise((resolve, reject) => execFile(cmd, cmdArgs, { timeout: 120000, maxBuffer: 1 << 20 }, (e) => (e ? reject(new Error('Could not process this file')) : resolve())));
    return fs.readFileSync(output);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
