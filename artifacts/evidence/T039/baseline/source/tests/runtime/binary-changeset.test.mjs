import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { sample, draft } from '../fixtures/changeset-service.mjs';
test('explicit binary patches apply exact bytes, display hash and undo without UTF-8 corruption', async () => {
  const s = await sample(); try {
    const original = Buffer.from([0, 255, 128, 71, 80, 10]); const next = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 255]); await writeFile(resolve(s.source, 'icon.png'), original);
    const plan = await s.service.plan(s.scope, draft([{ path: 'icon.png', operation: 'update', baseHash: createHash('sha256').update(original).digest('hex'), content: next.toString('base64'), encoding: 'base64' }]));
    assert.match(plan.items[0].after, /二进制 9 字节 · SHA256/); await s.service.apply(s.scope, plan.current.ref.stableId, plan.selected); assert.deepEqual(await readFile(resolve(s.source, 'icon.png')), next);
    await s.service.undo(s.scope, plan.current.ref.stableId); assert.deepEqual(await readFile(resolve(s.source, 'icon.png')), original);
  } finally { await s.close(); }
});
