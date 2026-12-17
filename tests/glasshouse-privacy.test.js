import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { Store } = await import('../server/store.js');
const { createServer } = await import('../server/index.js');

const freshStore = () => new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'cf-gh-')));

// Internal glasshouse telemetry must never reach a public endpoint: a public
// glasshouse.hits.critical would reveal whether a planted canary token was detected.
test('public /api/transparency never exposes glasshouse.* or legacy honeypot.* counters', async () => {
  const store = freshStore();
  store.bump('glasshouse.hits');
  store.bump('glasshouse.hits.critical');
  store.bump('honeypot.hits'); // legacy key that may linger in an older store
  store.bump('reports.received');
  const server = createServer(store);
  await new Promise((r) => server.listen(0, r));
  try {
    for (const p of ['/api/transparency', '/api/v1/transparency']) {
      const r = await fetch(`http://127.0.0.1:${server.address().port}${p}`, { headers: { 'X-Common-Front': '1' } });
      const t = await r.json();
      const leaked = Object.keys(t.counters || {}).filter((k) => k.startsWith('glasshouse.') || k.startsWith('honeypot.'));
      assert.equal(leaked.length, 0, `${p} leaked internal counters: ${leaked.join(', ')}`);
      assert.equal(t.counters['reports.received'], 1, `${p} dropped a public counter`);
    }
  } finally { server.close(); }
});
