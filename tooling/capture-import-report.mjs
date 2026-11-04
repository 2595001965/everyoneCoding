import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { _electron } from 'playwright';
import { commandSchema } from '../packages/contracts/dist/index.js';
import { createStableId } from '../packages/domain/dist/index.js';
import { root } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T025'); const previous = JSON.parse(await readFile(resolve(evidence, 'source-import-smoke.json'))); const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: resolve(previous.directory, 'userData') }; delete env.ELECTRON_RUN_AS_NODE;
const app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env });
try { const page = await app.firstWindow(); page.setDefaultTimeout(30000); await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor(); await page.getByRole('tab', { name: '项目控制台', exact: true }).click(); const panel = page.getByRole('region', { name: 'Web 源码导入中心' }); const scope = (await page.evaluate(() => window.everyonecode.storage())).scope;
  const command = commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name: 'imports.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, issuedAt: new Date().toISOString(), ...scope, payload: { action: 'list' } }); const result = await page.evaluate(c => window.everyonecode.sourceImport(c), command); assert.equal(result.ok, true); const record = result.value.imports.find(r => r.kind === 'directory' && r.state === 'completed'); assert.ok(record); await panel.getByLabel('导入记录', { exact: true }).selectOption(record.id); await panel.getByRole('region', { name: '源码识别能力报告' }).waitFor();
  await panel.getByRole('heading', { name: /ordinary-frontend/ }).scrollIntoViewIfNeeded(); await page.screenshot({ path: resolve(evidence, 'import-capabilities-viewport.png') });
  await panel.getByText('已识别静态接口与时间来源', { exact: true }).click(); await panel.getByText(/GET \/items.*首次发现/).scrollIntoViewIfNeeded(); await page.screenshot({ path: resolve(evidence, 'import-api-time-viewport.png') }); await writeFile(resolve(evidence, 'report-capture.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: 'passed', directory: previous.directory, selected: record.id, screenshots: ['import-capabilities-viewport.png', 'import-api-time-viewport.png'], reason: 'Prior long element capture was clipped by the nested workbench scroll area. These are real viewport screenshots, not image edits.' }, null, 2));
} catch (error) { console.error(error); process.exitCode = 1; } finally { await app.close(); }
