import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { _electron } from 'playwright';
import { createStableId } from 'file:///F:/code/program/everyonecode/packages/domain/dist/index.js';
import { nodeFile } from 'file:///F:/code/program/everyonecode/packages/codegen-flutter/dist/index.js';
import { flutterDesign } from 'file:///F:/code/program/everyonecode/tests/fixtures/flutter-design.mjs';
import { businessServer } from 'file:///F:/code/program/everyonecode/tests/fixtures/web/business-server.mjs';
import { root } from 'file:///F:/code/program/everyonecode/tooling/process.mjs';
const evidence = resolve(process.env.EVERYONECODE_EVIDENCE_DIR || 'artifacts/evidence/current/flutter-ui'); await mkdir(evidence, { recursive: true });
const directory = await mkdtemp(resolve(root, 'artifacts/runtime/T024-desktop-')); const userData = resolve(directory, 'profile'); const backend = await businessServer(); const checks = [];
let app; let page; let scope; let source; let ids; let designId;
const panel = () => page.getByRole('region', { name: 'Flutter Mobile 工程生成', exact: true });
const designPanel = () => page.getByRole('region', { name: '跨端设计模型与历史' });
async function capture(name) { await panel().scrollIntoViewIfNeeded(); await panel().screenshot({ path: resolve(evidence, name) }); }
function command(payload, selected = scope) { return { protocolVersion: { major: 1, minor: 0 }, commandId: createStableId(), correlation: { requestId: createStableId() }, name: 'flutter.execute', ...selected, issuedAt: new Date().toISOString(), payload }; }
async function execute(payload) { const result = await page.evaluate(command => window.everyonecode.flutter(command), command(payload)); assert.equal(result.ok, true, JSON.stringify(result)); return result.value; }
async function launch() { await writeFile(resolve(evidence, 'installed-context.json'), JSON.stringify({ executable: "C:\\Users\\hdl\\EC44-Final-20261026\\installed\\EveryoneCode.exe", userData, directory, originalTest: "codegen-flutter-smoke", originalSha256: "4871453956689ca7db30007b55bb911c623388642b3629ac2bce6a453161f292", defaultUserProfileTouched: false, filePicker: 'test chooser only; not native installer/update acceptance' }, null, 2));
  const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: userData, EVERYONECODE_FLUTTER_SDK: process.env.EVERYONECODE_FLUTTER_SDK || resolve(root, 'artifacts/tools/flutter-3.47.7/flutter') }; delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: "C:\\Users\\hdl\\EC44-Final-20261026\\installed\\EveryoneCode.exe", args: [], cwd: "C:\\Users\\hdl\\EC44-Final-20261026\\installed", env, timeout: 120000 }); page = await app.firstWindow(); await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; window.show(); window.restore(); }); page.setDefaultTimeout(60000); await page.getByRole('heading', { name: '开发环境' }).waitFor();
  await page.getByLabel('任务终端区域', { exact: true }).uncheck(); await page.getByLabel('属性与上下文', { exact: true }).uncheck(); await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 1100));
}
const status = text => panel().getByRole('status', { name: 'Flutter 生成状态', exact: true }).filter({ hasText: text }).waitFor();
async function json() { return JSON.parse(await designPanel().getByLabel('设计 JSON', { exact: true }).inputValue()); }
async function save(value) { await designPanel().getByLabel('设计 JSON', { exact: true }).fill(JSON.stringify(value, null, 2)); await designPanel().getByRole('button', { name: '保存设计事务', exact: true }).click(); await designPanel().getByRole('status', { name: '设计事务状态', exact: true }).filter({ hasText: '设计事务已保存' }).waitFor(); }
async function operation(kind, label) {
  await panel().getByRole('button', { name: label, exact: true }).click(); await panel().getByRole('heading', { name: '审核 Flutter 执行计划', exact: true }).waitFor();
  await capture('flutter-' + kind + '-plan.png'); await panel().getByRole('button', { name: '授权执行 Flutter 任务', exact: true }).click(); await status('任务已提交');
  const current = await execute({ action: 'read' }); const job = current.runtime.jobs.filter(x => x.spec.name === 'Flutter Mobile ' + kind).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]; assert.ok(job);
  const start = Date.now(); let final;
  while (Date.now() - start < 300000) { final = await execute({ action: 'operation-status', jobId: job.spec.jobId }); const state = final.runtime.jobs.find(x => x.spec.jobId === job.spec.jobId); if (['completed', 'failed', 'cancelled', 'waiting'].includes(state.state)) { await writeFile(resolve(evidence, kind + '-job-' + checks.length + '.json'), JSON.stringify(final, null, 2)); const output = final.runtime.events.filter(x => x.kind === 'log').map(x => x.payload.text ?? '').join(''); assert.equal(state.state, 'completed', output.slice(-6000)); assert.ok(state.steps.every(x => x.exitCode === 0)); assert.match(output, /Executing Flutter:/); if (kind === 'analyze') assert.match(output, /No issues found/); if (kind === 'test') { assert.match(output, /All tests passed/); assert.match(output, /actual form\/list\/navigation\/HTTP/); assert.match(output, /real HTTP failure\/cancel\/retry/); } break; } await new Promise(r => setTimeout(r, 300)); }
  assert.equal(final.runtime.jobs.find(x => x.spec.jobId === job.spec.jobId).state, 'completed');
  if (kind === 'test') assert.match(final.runtime.events.filter(x => x.kind === 'log').map(x => x.payload.text ?? '').join(''), /actual controlled SDK temporary directory/);
  await panel().getByRole('button', { name: '读取日志 Flutter Mobile ' + kind, exact: true }).last().click(); await status('持久日志'); await capture('flutter-' + kind + '-result.png');
}
try {
  await launch(); await page.getByRole('tab', { name: '项目控制台', exact: true }).click(); const projectPanel = page.getByRole('region', { name: '项目管理与运行控制台' });
  await projectPanel.getByText('新建空项目目录', { exact: true }).click(); await projectPanel.getByLabel('项目名称', { exact: true }).fill('Flutter 双移动生成验收'); await projectPanel.getByLabel('新目录名称', { exact: true }).fill('generated-flutter');
  await app.evaluate(({ dialog }, directory) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [directory] }); }, directory); await projectPanel.getByRole('button', { name: '选择父目录并创建', exact: true }).click(); await page.locator('.workbench-header strong').filter({ hasText: 'Flutter 双移动生成验收' }).waitFor(); await page.getByRole('tab', { name: '项目控制台', exact: true }).click(); await projectPanel.getByRole('heading', { name: '当前项目：Flutter 双移动生成验收', exact: true }).waitFor();
  scope = (await page.evaluate(() => window.everyonecode.storage())).scope; source = resolve(directory, 'generated-flutter'); await writeFile(resolve(source, 'user-business.txt'), '原用户文件\r\n');
  await page.getByRole('tab', { name: '设计模型', exact: true }).click(); await designPanel().getByRole('button', { name: '读取设计目录', exact: true }).click(); await designPanel().getByLabel('设计目标', { exact: true }).selectOption('android'); await designPanel().getByRole('button', { name: '新建设计', exact: true }).click(); await designPanel().getByRole('status', { name: '设计事务状态', exact: true }).filter({ hasText: '设计已创建' }).waitFor();
  const sample = flutterDesign((await json()).ref, backend.baseUrl); ids = sample.ids; designId = sample.design.ref.stableId; await save(sample.design);
  await panel().getByRole('button', { name: '预检 Flutter 生成差异', exact: true }).click(); await status('差异已准备'); await capture('flutter-source-diff.png'); await panel().getByRole('button', { name: '应用 Flutter 源码', exact: true }).click(); await status('源码应用完成');
  assert.equal((await json()).sources.length, sample.design.nodes.length * 2); assert.equal(await readFile(resolve(source, 'user-business.txt'), 'utf8'), '原用户文件\r\n'); checks.push({ name: 'ui-standard-native-scaffold-diff-apply-two-target-mapping', result: 'passed' });
  // This UI path creates an Android design. Keep the original two-platform
  // fixture intact for historical/shared checks; execute its Android policy
  // here, and retain every HTTP, input, navigation and recovery assertion.
  assert.equal((await json()).target, 'android');
  const interaction = await readFile(resolve(root, 'tests/fixtures/flutter-interaction.dart'), 'utf8');
  const platformPolicies = '[TargetPlatform.android, TargetPlatform.iOS]';
  assert.equal(interaction.split(platformPolicies).length, 2, 'Review fixture platform selection if its contract changes');
  await writeFile(resolve(source, 'test/interaction_test.dart'), interaction.replace(platformPolicies, '[TargetPlatform.android]'));
  await writeFile(resolve(source, 'test/execution_environment_test.dart'), String.raw`import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
void main() {
  test('actual controlled SDK temporary directory supports write/read inside project cache', () {
    final temporary = Directory.systemTemp.createTempSync('sdk-environment-');
    final path = temporary.path;
    final proof = File('$path/write-read.txt');
    try {
      final expected = Directory('.dart_tool/everyonecode-temp').absolute.path.replaceAll('\\', '/').toLowerCase();
      expect(temporary.absolute.path.replaceAll('\\', '/').toLowerCase().startsWith('$expected/'), isTrue);
      proof.writeAsStringSync('actual controlled SDK temporary file');
      expect(proof.readAsStringSync(), 'actual controlled SDK temporary file');
    } finally {
      if (proof.existsSync()) proof.deleteSync();
      temporary.deleteSync();
    }
  });
}
`);
  await operation('install', '准备安装 Flutter 依赖'); await operation('analyze', '准备 Flutter 分析'); await operation('test', '准备 Flutter 组件测试');
  assert.equal(backend.records.length, 1); assert.ok(backend.requests.some(x => x.method === 'POST' && x.body.title.includes('android')));
  checks.push({ name: 'real-dart-analyze-widget-form-list-navigation-and-actual-http-android-policy', result: 'passed', applePolicy: 'suspended; original fixture preserved', requests: structuredClone(backend.requests) });
  const path = nodeFile(ids.submit); const original = await readFile(resolve(source, path), 'utf8'); const manual = '\nint manualBusiness(int amount) => amount * 2;\n'; await writeFile(resolve(source, path), original + manual);
  const untouched = await readFile(resolve(source, nodeFile(ids.input))); const value = await json(); value.nodes.find(x => x.id === ids.submit).props.text = '更新移动按钮'; await save(value); await panel().getByRole('button', { name: '预检 Flutter 生成差异', exact: true }).click(); await status('差异已准备'); assert.equal(await panel().locator('details').count(), 1); await capture('flutter-incremental-diff.png'); await panel().getByRole('button', { name: '应用 Flutter 源码', exact: true }).click(); await status('源码应用完成'); assert.ok((await readFile(resolve(source, path), 'utf8')).endsWith(manual)); assert.deepEqual(await readFile(resolve(source, nodeFile(ids.input))), untouched);
  await operation('analyze', '准备 Flutter 分析'); checks.push({ name: 'ui-single-node-dart-merge-preserves-manual-code-annotation-and-analyzes', result: 'passed' });
  const actual = await readFile(resolve(source, path), 'utf8'); const changedSource = actual.replace('更新移动按钮', '用户手动表达式'); await writeFile(resolve(source, path), changedSource); const conflict = await json(); conflict.nodes.find(x => x.id === ids.submit).props.text = '不能覆盖用户'; await save(conflict); await panel().getByRole('button', { name: '预检 Flutter 生成差异', exact: true }).click(); await status('生成已阻止'); assert.match(await panel().innerText(), /SOURCE_CONFLICT/); await capture('flutter-source-conflict.png'); assert.equal(await readFile(resolve(source, path), 'utf8'), changedSource);
  checks.push({ name: 'ui-source-conflict-preserves-user-bytes', result: 'passed' });
  const rejected = await page.evaluate(command => window.everyonecode.flutter(command), command({ action: 'read' }, { ...scope, identityId: createStableId() })); assert.equal(rejected.ok, false);
  await app.evaluate(({ ipcMain }) => ipcMain.removeHandler('flutter:execute')); await panel().getByRole('button', { name: '读取 Flutter 生成状态', exact: true }).click(); await panel().getByRole('alert').filter({ hasText: 'No handler' }).waitFor(); await capture('flutter-disconnected.png'); await app.close(); app = undefined;
  await launch(); await page.getByRole('tab', { name: '设计模型', exact: true }).click(); await designPanel().getByRole('button', { name: '读取设计目录', exact: true }).click(); await designPanel().getByRole('button', { name: /真实接口事项表单 · android/ }).click(); await panel().getByRole('button', { name: '读取 Flutter 生成状态', exact: true }).click(); await status('源码应用完成'); await capture('flutter-reopened.png'); assert.equal((await execute({ action: 'read' })).state, 'completed'); checks.push({ name: 'ipc-scope-disconnect-and-restart-persistent-outcome', result: 'passed' });
  await writeFile(resolve(evidence, 'flutter-smoke.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: 'passed', source, userData, scope, designId, checks }, null, 2)); console.log(JSON.stringify({ result: 'passed', checks: checks.length, source }));
} catch (error) { await writeFile(resolve(evidence, 'flutter-smoke.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: 'failed', source, checks, error: String(error), stack: error.stack }, null, 2)); await page?.screenshot({ path: resolve(evidence, 'flutter-failure.png') }).catch(() => {}); console.error(error); process.exitCode = 1; }
finally { await writeFile(resolve(evidence, 'business-requests.json'), JSON.stringify({ records: backend.records, requests: backend.requests }, null, 2)); await app?.close(); await backend.close(); }
