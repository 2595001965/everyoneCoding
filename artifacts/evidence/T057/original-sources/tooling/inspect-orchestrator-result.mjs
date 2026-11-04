import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { _electron } from 'playwright';
import { configureDesktopRuntime } from './desktop-runtime.mjs';
import { orchestratorCommand } from '../packages/agent-orchestrator/dist/protocol.js';
const root = process.cwd(), current = JSON.parse(await readFile('artifacts/evidence/T050/current-verification.json', 'utf8'));
const receipt = JSON.parse(await readFile(resolve(current.evidence, 'orchestrator-ui/recovery-receipt.json'), 'utf8'));
const smoke = JSON.parse(await readFile(resolve(current.evidence, 'orchestrator-ui/orchestrator-smoke.json'), 'utf8'));
const product = receipt.entries.find(e => e.products?.some(p => p.phase === 'applied')); assert.ok(product);
const evidence = resolve(root, 'artifacts/evidence/T050/visual-qa'); await mkdir(evidence, { recursive: true }); configureDesktopRuntime(root);
const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: smoke.userData }; delete env.ELECTRON_RUN_AS_NODE;
let app;
try {
  app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env, timeout: 30000 }); const page = await app.firstWindow();
  await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor();
  const scope = await page.evaluate(() => window.everyonecode.storage()); assert.deepEqual(scope.scope, receipt.scope);
  await page.getByLabel('任务终端区域', { exact: true }).uncheck(); await page.getByLabel('属性与上下文', { exact: true }).uncheck(); await page.getByRole('tab', { name: '并发 Agent', exact: true }).click();
  const panel = page.getByRole('region', { name: '多窗口Agent调度与隔离', exact: true }); await panel.getByRole('button', { name: '读取并发计划与队列', exact: true }).click();
  await panel.getByRole('button', { name: product.assignment.name + ' · completed', exact: true }).click();
  const text = panel.getByText('隔离产物 ' + product.products[0].changeSetId, { exact: false }).first(); await text.scrollIntoViewIfNeeded();
  await page.screenshot({ path: resolve(evidence, 'actual-applied-product-and-scope.png') });
  const value = await page.evaluate(c => window.everyonecode.orchestrator(c), orchestratorCommand(receipt.scope, { action: 'read' })); assert.equal(value.ok, true);
  const actual = value.value.entries.find(e => e.assignment.id === product.assignment.id); assert.equal(actual.products[0].phase, 'applied');
  await writeFile(resolve(evidence, 'receipt.json'), JSON.stringify({ readOnlyVisualReview: true, assignmentId: actual.assignment.id, products: actual.products, modelCallsBefore: receipt.entries.reduce((n, e) => n + e.session.calls.length, 0), modelCallsAfter: value.value.entries.reduce((n, e) => n + e.session.calls.length, 0) }, null, 2));
} finally { await app?.close(); }
