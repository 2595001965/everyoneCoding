import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { defaultLayout, layoutSchema, workbenchRequestSchema } from '../../packages/ui/dist/workbench-protocol.js';
import { createStableId } from '../../packages/domain/dist/index.js';
import { WindowStateStore } from '../../apps/desktop/dist/node/window-state.js';
import { root } from '../../tooling/process.mjs';
test('window preferences preserve independent project layouts through queued atomic writes and actual reopen', async () => {
  const directory = resolve(root, 'artifacts/runtime'); await mkdir(directory, { recursive: true }); const path = resolve(await mkdtemp(resolve(directory, 'T005-preferences-')), 'windows.json');
  const identityId = createStableId(); const a = { identityId, projectId: createStableId() }; const b = { identityId, projectId: createStableId() };
  const store = new WindowStateStore(path); await store.load(); assert.equal(store.error, undefined);
  const first = { ...defaultLayout(), activeTab: '代码视图', treeWidth: 300 }; const second = { ...defaultLayout(), terminal: false, inspector: false };
  await Promise.all([store.save(a, first, { x: -1800, y: 0, width: 1440, height: 900 }, false), store.save(b, second, undefined, true)]);
  const reopened = new WindowStateStore(path); await reopened.load(); assert.deepEqual(reopened.get(a).layout, first); assert.deepEqual(reopened.get(b).layout, second); assert.deepEqual(reopened.lastScope, b);
  const bytes = await readFile(path, 'utf8'); assert.ok(!bytes.includes('credential')); assert.equal(JSON.parse(bytes).entries.length, 2);
  assert.throws(() => layoutSchema.parse({ ...defaultLayout(), treeWidth: 331 })); assert.throws(() => layoutSchema.parse({ ...defaultLayout(), openTabs: ['资料', '资料'] }));
  assert.throws(() => layoutSchema.parse({ ...defaultLayout(), schemaVersion: 2 })); assert.throws(() => workbenchRequestSchema.parse({ action: 'read', secret: 'invalid' }));
});
test('corrupt preferences stay byte-for-byte intact and write failures do not invent persisted layouts', async () => {
  const directory = await mkdtemp(resolve(root, 'artifacts/runtime/T005-corrupt-')); const path = resolve(directory, 'windows.json'); const broken = '{not-valid'; await writeFile(path, broken);
  const store = new WindowStateStore(path); await store.load(); assert.match(store.error, /原文件已保留/); const scope = { identityId: createStableId(), projectId: null };
  await assert.rejects(store.save(scope, defaultLayout(), undefined, false)); assert.equal(await readFile(path, 'utf8'), broken);
  const blocked = new WindowStateStore(resolve(directory, 'blocked/windows.json')); await blocked.load(); await writeFile(resolve(directory, 'blocked'), 'not-a-directory');
  await assert.rejects(blocked.save(scope, { ...defaultLayout(), terminal: false }, undefined, false)); assert.equal(blocked.get(scope).layout.terminal, true);
});
