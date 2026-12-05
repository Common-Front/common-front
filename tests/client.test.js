// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-client-'));
process.env.MASTER_KEY_HEX = 'd'.repeat(64);
const { createServer } = await import('../server/index.js');
const { Store } = await import('../server/store.js');
const { createClient } = await import('../clients/common-front.mjs');

test('client reads v1 endpoints and verifies an empty record as a valid chain', async () => {
  const store = new Store();
  const srv = createServer(store);
  await new Promise((r) => srv.listen(0, r));
  const cf = createClient(`http://127.0.0.1:${srv.address().port}`);
  try {
    assert.ok((await cf.policy()).serviceArea, 'policy has serviceArea');
    assert.ok(Array.isArray(await cf.summaries()), 'summaries paginates to an array');
    const proof = await cf.verifiedRecord();
    assert.equal(proof.ok, true);
    assert.equal(proof.seq, 0, 'empty record is a consistent empty chain');
  } finally { srv.close(); }
});
