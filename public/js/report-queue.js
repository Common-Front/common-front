// SPDX-License-Identifier: AGPL-3.0-or-later
// Offline report queue — pure logic with injected storage + sender, so it is unit-testable in node
// without a browser. See docs/OFFLINE_REPORT_QUEUE.md. The queue holds finished report payloads
// (already scrubbed + geohash-coarsened on the device) plus evidence Blobs, and replays the exact
// submit sequence when the connection returns. A fresh proof-of-work is solved at SEND time, never
// stored. wipeLocal()/Exit destroys the queue with the rest of the DB — a panic wipe leaves nothing.

export const QUEUE_KEY = 'queue';
export const MAX_AGE_MS = 48 * 3600e3;            // a sighting older than this helps no one; drop it
export const MAX_TRIES = 10;                      // give up (mark failed) after this many flush failures
export const MAX_QUEUE_BYTES = 40 * 1024 * 1024;  // cap queued evidence at rest on the device

// Queue a thrown error only when it is a genuine connectivity failure. util.api() marks real server
// responses (4xx/5xx) with .fromServer; a replay of those would just fail the same way.
export function isNetworkError(err) {
  return !(err && err.fromServer);
}

// Total queued evidence bytes (Blobs expose .size); used to enforce MAX_QUEUE_BYTES.
export function queuedBytes(queue) {
  let n = 0;
  for (const e of queue) for (const f of (e.files || [])) n += (f.blob && f.blob.size) || 0;
  return n;
}

// Split a queue into entries still worth keeping vs those to drop (too old, or too many failures).
export function pruneQueue(queue, now = Date.now(), { maxAgeMs = MAX_AGE_MS, maxTries = MAX_TRIES } = {}) {
  const kept = [], droppedAge = [], droppedTries = [];
  for (const e of (queue || [])) {
    if (now - e.createdAt > maxAgeMs) droppedAge.push(e);
    else if ((e.tries || 0) >= maxTries) droppedTries.push(e);
    else kept.push(e);
  }
  return { kept, droppedAge, droppedTries };
}

// Add an entry, enforcing the evidence byte cap: over the cap, queue the text report without its
// evidence rather than filling the device. Returns { queue, droppedEvidence }.
export function addEntry(queue, entry, { maxBytes = MAX_QUEUE_BYTES } = {}) {
  const q = [...(queue || [])];
  let droppedEvidence = false;
  const projected = queuedBytes(q) + queuedBytes([entry]);
  if (projected > maxBytes && (entry.files || []).length) { entry = { ...entry, files: [] }; droppedEvidence = true; }
  q.push(entry);
  return { queue: q, droppedEvidence };
}

// Flush sequentially, newest first. Dependencies injected for testability:
//   getQueue() -> array        setQueue(array) -> Promise
//   sendEntry(entry, saveProgress) -> Promise  (resolves only on FULL success; mutates entry +
//                                               awaits saveProgress() after each sub-step so partial
//                                               progress — receipt obtained, some blobs sent — persists)
//   onSent(entry) -> optional  now() -> ms
// Stops at the first failure (don't hammer a down server). Returns a summary.
export async function flushQueue({ getQueue, setQueue, sendEntry, onSent, now = Date.now }) {
  let queue = (await getQueue()) || [];
  const pruned = pruneQueue(queue, now());
  if (pruned.droppedAge.length || pruned.droppedTries.length) { queue = pruned.kept; await setQueue(queue); }
  else queue = pruned.kept;
  let sent = 0, failed = 0;
  const order = [...queue].sort((a, b) => b.createdAt - a.createdAt);
  for (const entry of order) {
    try {
      await sendEntry(entry, () => setQueue(queue));
      queue = queue.filter((e) => e.id !== entry.id);
      await setQueue(queue);
      if (onSent) await onSent(entry);
      sent++;
    } catch {
      entry.tries = (entry.tries || 0) + 1;
      await setQueue(queue);
      failed++;
      break;
    }
  }
  return { sent, failed, droppedAge: pruned.droppedAge.length, droppedTries: pruned.droppedTries.length, remaining: queue.length };
}
