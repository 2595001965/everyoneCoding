import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { _electron } from 'playwright';
import { implementationCommand } from '../packages/implementation-engine/dist/protocol.js';
import { root } from './process.mjs';
const path = resolve(process.argv[2]), intent = JSON.parse(await readFile(path, 'utf8'));
const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: intent.directory }; delete env.ELECTRON_RUN_AS_NODE; delete env.T038_MODEL_KEY;
const app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env });
try {
  const page = await app.firstWindow(); await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor(); const state = await page.evaluate(() => window.everyonecode.storage());
  await page.evaluate(c => window.everyonecode.storage(c), { ...implementationCommand(state.scope, { action: 'read' }), name: 'storage.execute', payload: { action: 'select-scope', scope: intent.scope } });
  const r = await page.evaluate(c => window.everyonecode.implementation(c), implementationCommand(intent.scope, { action: 'read', id: intent.receiptId }));
  const audit = { recordedAt: new Date().toISOString(), receiptId: intent.receiptId, newModelRequests: 0, ok: r.ok, state: r.ok ? r.value.current.state : 'unavailable', reason: r.ok ? r.value.current.reason : r.error.message, cost: 'unknown', automaticReplay: false };
  await writeFile(resolve(path, '../request-audit.json'), JSON.stringify(audit, null, 2)); console.log(JSON.stringify(audit));
} finally { await app.close(); }
