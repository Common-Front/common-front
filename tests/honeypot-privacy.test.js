import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { Store } = await import('../server/store.js');
const { createServer } = await import('../server/index.js');

const freshStore = () => new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'cf-hp-')));

// Honeypot telemetry must never reach a public endpoint: a public honeypot.hits.critical
// would tell an attacker whether a planted canary token was detected.
test('public /api/transparency never exposes honeypot.* counters', async () => {
  const store = freshStore();
  store.bump('honeypot.hits');
  store.bump('honeypot.hits.low');
  store.bump('honeypot.hits.critical');
  store.bump('reports.received'); // a legitimately-public counter stays visible
  const server = createServer(store);
  await new Promise((r) => server.listen(0, r));
  try {
    for (const path of ['/api/transparency', '/api/v1/transparency']) {
      const r = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { headers: { 'X-Common-Front': '1' } });
      const t = await r.json();
      const leaked = Object.keys(t.counters || {}).filter((k) => k.startsWith('honeypot.'));
      assert.equal(leaked.length, 0, `${path} leaked honeypot counters: ${leaked.join(', ')}`);
      assert.equal(t.counters['reports.received'], 1, `${path} dropped a public counter`);
    }
  } finally { server.close(); }
});
