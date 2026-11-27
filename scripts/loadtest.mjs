// SPDX-License-Identifier: AGPL-3.0-or-later
// Load test: N live-alert listeners, then bursts of reports that create alerts.
// Measures how long alerts take to reach every listener.
// Usage: start the server with POW_DIFFICULTY_BITS=4 MAX_REPORTS_PER_SOURCE_PER_DAY=100000 TRUST_PROXY=1,
//        then: node scripts/loadtest.mjs http://localhost:8080 2000 20
import crypto from 'node:crypto';
import { encode } from '../shared/geohash.js';

const [base = 'http://localhost:8080', nClients = '1000', nAlerts = '10'] = process.argv.slice(2);
const N = Number(nClients), M = Number(nAlerts);

async function pow() {
  const { challenge, difficulty } = await (await fetch(base + '/api/pow', { headers: { 'X-Forwarded-For': rndIp() } })).json();
  for (let n = 0; ; n++) {
    const h = crypto.createHash('sha256').update(`${challenge}:${n.toString(36)}`).digest();
    let z = 0; for (const b of h) { if (b === 0) { z += 8; continue; } z += Math.clz32(b) - 24; break; }
    if (z >= difficulty) return { challenge, nonce: n.toString(36) };
  }
}
const rndIp = () => `10.${(Math.random() * 255) | 0}.${(Math.random() * 255) | 0}.${(Math.random() * 255) | 0}`;

const received = new Map(); // alertId -> count
const firstSeen = new Map();
let connected = 0;
const controllers = [];
async function listen() {
  const ctrl = new AbortController(); controllers.push(ctrl);
  const res = await fetch(base + '/api/alerts/stream', { signal: ctrl.signal });
  connected++;
  const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = '';
  try {
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const msg = buf.slice(0, i); buf = buf.slice(i + 2);
        if (!msg.startsWith('event: alert')) continue;
        const a = JSON.parse(msg.split('\ndata: ')[1]);
        received.set(a.id, (received.get(a.id) || 0) + 1);
        if (received.get(a.id) === N) firstSeen.set(a.id, { ...firstSeen.get(a.id), all: Date.now() });
      }
    }
  } catch { /* aborted */ }
}

console.log(`Opening ${N} listeners…`);
const t0 = Date.now();
for (let i = 0; i < N; i += 200) await Promise.all(Array.from({ length: Math.min(200, N - i) }, () => listen().catch(() => {})).map((p) => (p.then ? Promise.race([p, new Promise((r) => setTimeout(r, 50))]) : p)));
while (connected < N && Date.now() - t0 < 30000) await new Promise((r) => setTimeout(r, 100));
console.log(`${connected} connected in ${Date.now() - t0} ms`);

const latencies = [];
for (let k = 0; k < M; k++) {
  const cell = encode(38.5 + Math.random() * 1.2, -78.1 + Math.random() * 1.7, 6);
  const body = (desc) => ({ firsthand: true, noPrivateIndividuals: true, occurredAt: new Date().toISOString(), cell, jurisdiction: 'US-MD',
    salute: { size: '6-10', direction: 'unknown', vehicles: 'unknown', equipment: [], activity: { category: 'intimidation', description: desc }, unit: { kind: 'agency', subjectId: 'dc-mpd' } } });
  for (const d of ['Load test report one, describing an event in enough words.', 'Load test report two, from a separate witness in enough words.']) {
    const p = await pow();
    const sent = Date.now();
    const r = await fetch(base + '/api/reports', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': rndIp() }, body: JSON.stringify({ ...body(d), pow: p }) });
    if (!r.ok) console.log('submit failed', r.status, (await r.json()).error);
    latencies.push({ sent });
  }
  await new Promise((r) => setTimeout(r, 300));
}
await new Promise((r) => setTimeout(r, 3000));
const full = [...received.values()].filter((c) => c >= N).length;
console.log(`Alerts created: ${received.size}; delivered to all ${N} listeners: ${full}`);
const mem = await (await fetch(base + '/api/transparency')).json();
console.log('Server counters:', mem.counters);
controllers.forEach((c) => c.abort());
process.exit(full === M ? 0 : 1);
