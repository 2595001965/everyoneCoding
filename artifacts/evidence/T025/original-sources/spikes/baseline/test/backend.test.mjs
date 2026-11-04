import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApi, probeSqlite } from '../dist/node/backend.cjs';

test('SQLite file reopens, rolls back, and exposes Chinese tokenizer limits', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'everyonecode-t000-'));
  try {
    const file = join(dir, '中文资料.sqlite');
    const first = probeSqlite(file);
    const reopened = probeSqlite(file);
    assert.deepEqual(reopened, first);
    assert.equal(first.persistedBody, '账户登录失败需要验证');
    assert.equal(first.rollbackCount, 0);
    assert.equal(first.unicode61Substring, 0);
    assert.equal(first.trigramSubstring, 1);
    assert.equal(first.trigramShortQuery, 0);
    assert.equal(first.shortQueryFallback, 1);
    console.log(JSON.stringify({ sqlite: first }));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('Fastify serves actual loopback HTTP and validates missing/invalid input', async () => {
  const api = createApi();
  const url = await api.listen({ host: '127.0.0.1', port: 0 });
  try {
    const health = await fetch(url + '/health');
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { schemaVersion: 1, scope: 't000-probe', status: 'ok' });
    const echo = await fetch(url + '/echo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: '中文正文' }) });
    assert.equal(echo.status, 200);
    assert.deepEqual(await echo.json(), { text: '中文正文' });
    for (const body of [{}, { text: '' }, { text: 'a'.repeat(129) }]) {
      const invalid = await fetch(url + '/echo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      assert.equal(invalid.status, 400);
    }
    console.log(JSON.stringify({ health: 200, echo: 200, invalid: [400, 400, 400] }));
  } finally { await api.close(); }
});
