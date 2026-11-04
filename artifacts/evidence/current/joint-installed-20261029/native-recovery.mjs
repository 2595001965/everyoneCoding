import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { launchInstalledClient } from '../../../../tests/reliability/installed-client.mjs';
import { createStableId } from '../../../../packages/domain/dist/index.js';
import { sha256 } from '../../../../tooling/release/scope.mjs';
const folder = resolve('artifacts/evidence/current/joint-installed-20261029'), f = JSON.parse(await readFile(resolve(folder, 'web-generated-3/installed-context.json'))), original = JSON.parse(await readFile(resolve(folder, 'web-generated-3/codegen-web-smoke.json'))), restoredRoot = resolve(folder, 'web-export-3/business-restored'), mapping = JSON.parse(await readFile(resolve(restoredRoot, '.everyonecode/restore-map.json'))), out = resolve(folder, 'native-recovery'); await mkdir(out, { recursive: true });
const project = mapping.mappings.find(m => m.kind === 'project' && m.from === original.checks[0].scope.projectId); assert.ok(project);
const targetScope = { identityId: original.checks[0].scope.identityId, projectId: project.to }, env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/(?:KEY|TOKEN|SECRET|PASSWORD)$/.test(key))); env.EVERYONECODE_USER_DATA = f.userData;
let client;
function command(name, payload, scope) { return { protocolVersion: { major: 1, minor: 0 }, name, ...scope, issuedAt: new Date().toISOString(), commandId: createStableId(), correlation: { requestId: createStableId() }, payload }; }
try {
  client = await launchInstalledClient({ executablePath: f.executable, env, cwd: dirname(f.executable), evidence: out, label: 'joint-native-recovery' }); const page = client.page;
  const current = await page.evaluate(() => window.everyonecode.storage());
  const selected = await page.evaluate(c => window.everyonecode.storage(c), command('storage.execute', { action: 'select-scope', scope: targetScope }, current.scope)); assert.equal(selected.ok, true);
  await page.reload(); await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor(); const state = await page.evaluate(() => window.everyonecode.storage()); assert.deepEqual(state.scope, targetScope);
  const memories = await page.evaluate(c => window.everyonecode.memory(c), command('memory.execute', { action: 'list' }, targetScope)); assert.equal(memories.ok, true); assert.ok(memories.value.memories.some(m => m.memory.name === '事项提交按钮规则' && m.memory.body.includes('标题2至80')));
  const transfers = await page.evaluate(c => window.everyonecode.transfer(c), command('transfer.execute', { action: 'read' }, targetScope)); assert.equal(transfers.ok, true);
  const selectedFile = original.checks.find(c => c.file).file; assert.equal(sha256(await readFile(resolve(original.source, selectedFile))), sha256(await readFile(resolve(restoredRoot, selectedFile))));
  await page.getByRole('tab', { name: '记忆中心', exact: true }).click(); await page.screenshot({ path: resolve(out, 'native-restored-project.png') });
  await writeFile(resolve(out, 'restored-after-native-restart.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: 'passed', targetScope, restoredRoot, mapping, memories, sourceFile: { path: selectedFile, sha256: sha256(await readFile(resolve(restoredRoot, selectedFile))) }, mainDebugger: false, modelRequests: 0 }, null, 2));
  console.log('JOINT_NATIVE_RECOVERY_READY ' + JSON.stringify({ pid: client.process().pid, out })); await client.close();
  await writeFile(resolve(out, 'verification.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: 'passed', scenario: 'export-restore', originalExportEvidence: resolve(folder, 'web-export-3'), nativeRestart: true, nativeNormalExit: true, mainDebugger: false, modelRequests: 0, publication: 'not_run' }, null, 2)); console.log('JOINT_NATIVE_RECOVERY_PASSED');
} catch (e) { console.error(e); process.exitCode = 1; await writeFile(resolve(out, 'failure.json'), JSON.stringify({ result: 'failed', error: String(e) }, null, 2)); }
