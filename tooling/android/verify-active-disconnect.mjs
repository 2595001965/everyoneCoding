import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { _electron } from 'playwright';
import { root, run, start, stop } from '../process.mjs';
import { configureAndroidEnvironment } from './environment.mjs';
import { discover, discoveryEnvironment } from '../../packages/mobile-runtime/dist/android/environment.js';
import { redactLog } from '../../packages/runtime/dist/redact.js';

const [proofArgument, samplesArgument] = process.argv.slice(2);
assert.ok(proofArgument && samplesArgument, 'Usage: node tooling/android/verify-active-disconnect.mjs <eight-scenario-proof> <samples.json>');
configureAndroidEnvironment(root);
const proofPath = resolve(proofArgument), baseBytes = await readFile(proofPath), proof = JSON.parse(baseBytes), samples = JSON.parse(await readFile(resolve(samplesArgument), 'utf8'));
const coreEvidence = proof.format === 'everyonecode.android-native-core-evidence';
assert.ok(coreEvidence || proof.format === 'everyonecode.android-native-acceptance'); assert.equal(proof.nativeAndroid, true); assert.equal(proof.sandboxed, true);
assert.equal(proof.checks.length, 8); assert.ok(proof.checks.every(c => c.result === 'passed'), 'Each base native experiment must have actually passed');
assert.equal(proof.result, 'passed', 'The complete current native base run must pass before supplemental acceptance');
assert.equal(proof.sourceFrozen, true, 'The complete current native base run must preserve its source fingerprints');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const output = resolve(dirname(proofPath), 'active-vm-' + new Date().toISOString().replace(/[:.]/g, '-')); await mkdir(output, { recursive: true });
const files = new Set(), checks = [], sourceDiff = [], currentSources = [];
for (const source of proof.sources) { const actual = sha(await readFile(resolve(root, source.path))); currentSources.push({ path: source.path, sha256: actual }); if (actual !== source.sha256) sourceDiff.push({ path: source.path, baseSha256: source.sha256, currentSha256: actual }); }
assert.equal(sourceDiff.length, 0, 'A bound native dependency changed; rerun the complete current native base first');
if (coreEvidence) {
  assert.equal(proof.acceptanceLayer, 'execution-core-only'); assert.equal(proof.consumerAcceptance, 'pending');
  const required = ['apps/desktop/dist/node/main.js', 'apps/desktop/src/node/main.ts', 'apps/desktop/src/renderer/main.tsx', 'apps/desktop/src/renderer/features/relations/structure-panel.tsx', 'apps/desktop/src/renderer/features/inspector/annotation-panel.tsx'];
  assert.ok(required.every(path => proof.currentConsumerBindings.some(s => s.path === path)));
  assert.ok(proof.currentConsumerBindings.every(s => required.includes(s.path) || s.path.startsWith('apps/desktop/dist/renderer/')));
  assert.ok(proof.currentConsumerBindings.some(s => s.path.endsWith('/index.html')) && proof.currentConsumerBindings.some(s => s.path.startsWith('apps/desktop/dist/renderer/') && s.path.endsWith('.js')));
  for (const source of proof.currentConsumerBindings) { assert.equal(sha(await readFile(resolve(root, source.path))), source.sha256, 'Required desktop consumer changed again'); currentSources.push(source); }
}
for (const file of proof.files) assert.equal(sha(await readFile(file.path)), file.sha256, 'Base native artifact changed: ' + file.path);
const self = 'tooling/android/verify-active-disconnect.mjs'; if (!currentSources.some(s => s.path === self)) currentSources.push({ path: self, sha256: sha(await readFile(resolve(root, self))) });
async function bindSources(path) { for (const entry of await readdir(resolve(root, path), { withFileTypes: true })) { if (['dist', 'node_modules'].includes(entry.name)) continue; const p = path + '/' + entry.name; if (entry.isDirectory()) await bindSources(p); else if (entry.isFile() && !currentSources.some(s => s.path === p)) currentSources.push({ path: p, sha256: sha(await readFile(resolve(root, p))) }); } }
await bindSources('packages/annotations');
await bindSources('packages/annotations/dist');
await bindSources('packages/structure-index');
await bindSources('packages/structure-index/dist');
for (const path of ['apps/desktop/src/renderer/features/inspector/annotation-panel.tsx', 'tests/contracts/runtime-redaction.test.mjs']) if (!currentSources.some(s => s.path === path)) currentSources.push({ path, sha256: sha(await readFile(resolve(root, path))) });
let app, page, emulator, business, env, activeId, emulatorLog = '', businessLog = '', failure;
const serial = 'emulator-5568', port = 5568, scope = samples.generated.scope, sample = samples.generated;
async function save(name, value) { const path = resolve(output, name); await writeFile(path, JSON.stringify(value, null, 2) + '\n'); files.add(path); return path; }
async function until(work, timeout = 180000) { const end = Date.now() + timeout; let last; while (Date.now() < end) { try { const r = await work(); if (r) return r; } catch (e) { last = e; } await new Promise(a => setTimeout(a, 1000)); } throw new Error('Actual native readiness timed out' + (last ? ': ' + last : '')); }
function command(name, payload, target = scope) { return { protocolVersion: { major: 1, minor: 0 }, name, commandId: randomUUID(), correlation: { requestId: randomUUID() }, ...target, issuedAt: new Date().toISOString(), payload }; }
async function android(payload, strict = true) { const r = await page.evaluate(c => window.everyonecode.android(c), command('android.execute', payload)); if (strict) assert.equal(r.ok, true, JSON.stringify(r)); return r.ok ? r.value : r; }
async function annotations(payload) { const r = await page.evaluate(c => window.everyonecode.annotations(c), command('annotations.execute', payload)); assert.equal(r.ok, true, JSON.stringify(r)); return r.value; }
async function adb(name, argv) { const r = await run(env.adb, ['-s', serial, ...argv], { echo: false, timeout: 30000 }); const path = resolve(output, name + '.log'); await writeFile(path, redactLog(r.output)); files.add(path); await save(name + '.json', { command: r.command, exitCode: r.exitCode }); assert.equal(r.exitCode, 0, r.output); return r; }
async function boot() {
  const before = await discover(); assert.ok(!before.devices.some(d => d.serial === serial), 'Do not take over an existing native device');
  emulator = start(env.emulator, ['-avd', 'EveryoneCode_API36', '-port', String(port), '-read-only', '-no-snapshot-load', '-no-snapshot-save', '-no-window'], { env: discoveryEnvironment(env.emulator) });
  for (const s of [emulator.stdout, emulator.stderr]) s.on('data', b => { emulatorLog += b; });
  await save('owned-emulator-' + Date.now() + '.json', { pid: emulator.pid, serial, readOnly: true, noSnapshotLoad: true, noSnapshotSave: true, existingDevices: before.devices });
  await until(async () => { const r = await run(env.adb, ['-s', serial, 'shell', 'getprop', 'sys.boot_completed'], { echo: false, timeout: 10000 }); return r.exitCode === 0 && r.output.trim() === '1'; }, 300000);
  await adb('native-unlock-' + Date.now(), ['shell', 'input', 'keyevent', '82']);
}
async function launch() {
  const launchEnv = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: samples.profile }; delete launchEnv.ELECTRON_RUN_AS_NODE; delete launchEnv.EVERYONECODE_TEST_ELECTRON_NO_SANDBOX;
  app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env: launchEnv, timeout: 45000 }); page = await app.firstWindow(); page.setDefaultTimeout(60000);
  const security = await app.evaluate(({ BrowserWindow }) => { const prefs = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences(); return { sandboxed: prefs.sandbox, contextIsolation: prefs.contextIsolation, webSecurity: prefs.webSecurity, nodeIntegration: prefs.nodeIntegration, noSandboxArgument: process.argv.includes('--no-sandbox'), electron: process.versions.electron }; });
  assert.equal(security.sandboxed, true); assert.equal(security.contextIsolation, true); assert.equal(security.webSecurity, true); assert.equal(security.nodeIntegration, false); assert.equal(security.noSandboxArgument, false); await save('desktop-security-' + Date.now() + '.json', security);
  await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor();
  const current = (await page.evaluate(() => window.everyonecode.storage())).scope;
  const r = await page.evaluate(c => window.everyonecode.storage(c), command('storage.execute', { action: 'select-scope', scope }, current)); assert.equal(r.ok, true, JSON.stringify(r));
  await page.reload(); await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor(); assert.deepEqual((await page.evaluate(() => window.everyonecode.storage())).scope, scope);
  await page.getByRole('tab', { name: '设计模型', exact: true }).click(); await page.getByRole('tab', { name: '项目预览', exact: true }).click();
  assert.equal(await page.getByRole('tab', { name: '项目预览', exact: true }).getAttribute('aria-selected'), 'true', 'Current workbench must permit leaving a loaded, unedited design panel');
  await android({ action: 'discover' });
}
async function projectScopeRoundtrip() {
  const runtimeRead = await page.evaluate(c => window.everyonecode.runtime(c), command('runtime.execute', { action: 'list' })); assert.equal(runtimeRead.ok, true, JSON.stringify(runtimeRead));
  const waiting = runtimeRead.value.jobs.filter(j => ['queued', 'waiting'].includes(j.state)); const reviewed = [];
  for (const old of waiting) {
    assert.ok(old.spec.name.startsWith('Android ') && old.spec.steps.every(s => s.cwd === sample.root && s.tool === 'powershell'), 'Only prior owned isolated Android fixture jobs may be explicitly stopped');
    const stopped = await page.evaluate(c => window.everyonecode.runtime(c), command('runtime.execute', { action: 'cancel', jobId: old.spec.jobId })); assert.equal(stopped.ok, true, JSON.stringify(stopped));
    const current = stopped.value.jobs.find(j => j.spec.jobId === old.spec.jobId); assert.equal(current.state, 'cancelled'); assert.equal(current.attempt, old.attempt); assert.deepEqual(current.spec, old.spec);
    reviewed.push({ before: old, after: current, operation: 'Explicit cancellation of the prior owned interrupted fixture; no resume/replay, history and recovery classification retained' });
  }
  await save('reviewed-owned-interrupted-jobs.json', { result: 'passed', reviewed, replayedJobs: 0, context: 'Fresh read-only AVD was booted for this consumer check. Old failed/waiting fixture records are retained and not counted as successful current acceptance.' });
  const listed = await page.evaluate(c => window.everyonecode.projects(c), command('projects.execute', { action: 'list' })); assert.equal(listed.ok, true, JSON.stringify(listed));
  const before = listed.value.catalog.find(p => p.entity.ref.stableId === scope.projectId); assert.ok(before?.settings);
  const saved = await page.evaluate(c => window.everyonecode.projects(c), command('projects.execute', { action: 'save-config', expectedVersion: before.settingsVersion, config: before.settings.config })); assert.equal(saved.ok, true, JSON.stringify(saved));
  const after = saved.value.catalog.find(p => p.entity.ref.stableId === scope.projectId); assert.equal(after.settingsVersion, before.settingsVersion + 1); assert.deepEqual(after.settings.config, before.settings.config); assert.equal(after.settings.root, before.settings.root);
  await page.getByRole('tab', { name: '资料', exact: true }).click();
  await page.getByRole('button', { name: '读取本地资料', exact: true }).click();
  await page.getByLabel('资料范围', { exact: true }).waitFor();
  await page.getByLabel('资料范围', { exact: true }).selectOption(samples.imported.scope.projectId); await until(async () => (await page.evaluate(() => window.everyonecode.storage())).scope.projectId === samples.imported.scope.projectId);
  // A project restores its own saved active tab. Return to the real storage
  // entry before choosing the next scope rather than operating a hidden panel.
  await page.getByRole('tab', { name: '资料', exact: true }).click();
  await page.getByRole('button', { name: '读取本地资料', exact: true }).click();
  await page.getByLabel('资料范围', { exact: true }).selectOption(scope.projectId); await until(async () => (await page.evaluate(() => window.everyonecode.storage())).scope.projectId === scope.projectId);
  await page.getByRole('tab', { name: '项目预览', exact: true }).click(); await save('current-main-project-read-write-and-scope-roundtrip.json', { result: 'passed', before, after, importedScope: samples.imported.scope, finalScope: (await page.evaluate(() => window.everyonecode.storage())).scope });
}
async function closeApp() { if (!app) return; const owned = app, handle = owned.process(); app = undefined; await Promise.race([owned.close().catch(() => {}), new Promise(a => { const timer = setTimeout(a, 20000); timer.unref(); })]); await stop(handle); }
const panel = () => page.getByRole('region', { name: 'Android 设备与元素调试' });
const notes = () => page.getByRole('region', { name: '对象备注与关联', exact: true });
async function show(id, name, dart = false) {
  await panel().getByRole('button', { name: '扫描 Android SDK 与设备', exact: true }).click(); await panel().getByLabel('Android 历史任务', { exact: true }).selectOption(id); await panel().getByRole('button', { name: '读取 Android 状态与日志', exact: true }).click();
  if (dart) await panel().getByRole('heading', { name: 'Dart 定义', exact: true }).scrollIntoViewIfNeeded(); else await panel().getByRole('button', { name: '读取 Android 状态与日志', exact: true }).scrollIntoViewIfNeeded();
  const path = resolve(output, name + '.png'); await page.screenshot({ path }); files.add(path);
}
async function runMapped(prefix) {
  const plan = await android({ action: 'prepare', kind: 'run', appPath: '.', device: serial }); const id = plan.plan.spec.jobId; activeId = id; await save(prefix + '-plan.json', plan); await android({ action: 'authorize', jobId: id });
  const started = await until(async () => { const v = await android({ action: 'read', jobId: id }); return v.job && !['queued', 'running'].includes(v.job.state) || v.events.some(e => e.kind === 'log' && /"event":"app.started"/.test(e.payload.text ?? '')) ? v : false; }, 1200000);
  assert.equal(started.job.state, 'running', 'Actual Flutter machine app.started event is required before mapping'); await save(prefix + '-app-started.json', started);
  let v = await until(async () => { const r = await android({ action: 'inspect', jobId: id, mode: 'run' }, false); return r.ok === false ? false : r.connection === 'connected' ? r : false; }, 1200000);
  const node = v.nodes.find(n => n.label.includes(sample.ids.submit)); assert.ok(node);
  v = await android({ action: 'inspect', jobId: id, mode: 'select', pageId: sample.ids.page, runtimeId: node.runtimeId }); assert.equal(v.source?.confidence, 'exact'); assert.equal(v.selection?.stableId, sample.ids.submit); assert.equal(v.selection?.confidence, 'exact'); await save(prefix + '-mapped.json', v); await show(id, prefix + '-Dart', true);
  const nativeLogs = v.events.filter(e => e.kind === 'log').map(e => e.payload.text ?? '').join('');
  assert.ok(nativeLogs.includes('"event":"app.dtd"'), 'Real Flutter DTD diagnostic event must be observed');
  assert.ok(!/(?:wss?|https?):\/\/(?:127\.0\.0\.1|localhost|\[::1\]):\d+\/[A-Za-z0-9_+%=-]{6,}(?=["\s\\]|$)/i.test(nativeLogs), 'Actual persisted native log must not retain a loopback capability');
  await save(prefix + '-native-log-redaction.json', { result: 'passed', actualDtdEventObserved: true, persistedDiagnosticCapabilitiesRedacted: true, logEvidence: resolve(output, prefix + '-mapped.json') });
  return { id, view: v };
}
try {
  await save('scope-source-compatibility.json', { baseProof: { path: proofPath, sha256: sha(baseBytes), format: proof.format, result: proof.result, sourceFrozen: proof.sourceFrozen }, sourceDiff, currentConsumerBindings: coreEvidence ? proof.currentConsumerBindings : [], impact: coreEvidence ? 'Every Android execution/core/compiled dependency and real base artifact retains its original hash. The distinct core evidence cannot satisfy full external acceptance alone. Current desktop main account-epoch consumer is bound explicitly and re-exercised for local project writes, UI scope roundtrip, native run/mapping/notes/restart and active VM recovery; its account race branch has separately preserved actual T011 regression evidence.' : 'All current base product dependencies retain their original hashes; additional active VM and current UI checks execute.', currentSources });
  env = await discover(); assert.ok(env.adb && env.emulator && env.avds.includes('EveryoneCode_API36'));
  await launch(); await projectScopeRoundtrip(); await boot(); await android({ action: 'discover' });
  business = start(process.execPath, ['tooling/android/native-business.mjs', resolve(samples.directory, 'active-vm-business-' + Date.now())]); for (const s of [business.stdout, business.stderr]) s.on('data', b => { businessLog += b; }); await until(async () => businessLog.includes('persisted') && (await fetch('http://127.0.0.1:43128/items')).ok, 30000);
  const first = await runMapped('before-disconnect');
  await panel().getByRole('button', { name: '查看所选对象备注与关联', exact: true }).click(); await until(async () => (await notes().getByLabel('备注目标', { exact: true }).inputValue()).includes(sample.ids.submit));
  const body = '当前 Android 原生元素备注；活跃 VM 断连后保留稳定对象及原始实例来源 ' + Date.now();
  await notes().getByLabel('对象备注', { exact: true }).fill(body);
  await save('workbench-before-note-save-readonly-diagnostic.json', await page.evaluate(() => {
    const host = document.querySelector('main.workbench'), key = host && Object.keys(host).find(k => k.startsWith('__reactFiber$')); let fiber = key && host[key];
    while (fiber && !(fiber.memoizedProps?.previewTools && fiber.memoizedProps?.inspector)) fiber = fiber.return;
    const names = ['view','layout','ready','preview','error','status','query','target','recordId','url','storageDirty','projectDirty','busy','designDirty','documentDirty','memoryDirty','modelsDirty','gitDirty','previewDirty','changesDirty','chatDirty','noteDirty','structureDirty','apiDirty','workflowDirty','debugDirty','debugIntent','plannerDirty','orchestratorDirty','refactorDirty'];
    const summarize = f => { const states = {}; let h = f?.memoizedState; for (const name of names) { const value = h?.memoizedState; states[name] = typeof value === 'boolean' || typeof value === 'number' || value === null ? value : { type: typeof value, ...(name === 'layout' && value ? { activeTab: value.activeTab } : {}) }; h = h?.next; } return states; };
    return { purpose: 'Read-only React state observation to diagnose a disabled real save button; no state, props, DOM or handlers are mutated', current: summarize(fiber), alternate: summarize(fiber?.alternate) };
  }));
  await notes().getByRole('button', { name: '保存对象备注', exact: true }).click(); await until(async () => (await notes().getByLabel('对象备注', { exact: true }).inputValue()) === '');
  const savedNotes = await annotations({ action: 'read' }); const savedNote = savedNotes.notes.find(n => n.annotation.body === body); assert.ok(savedNote); assert.equal(savedNote.annotation.annotationInfo.selection.instanceId, first.view.selection.instanceId); await save('native-element-note.json', savedNote);
  await notes().getByText(body, { exact: true }).scrollIntoViewIfNeeded(); const noteScreenshot = resolve(output, 'current-workbench-native-note.png'); await page.screenshot({ path: noteScreenshot }); files.add(noteScreenshot);
  const draft = '未保存草稿必须保持属于当前 Android 对象'; await notes().getByLabel('对象备注', { exact: true }).fill(draft); assert.equal(await page.getByLabel('属性与上下文', { exact: true }).isDisabled(), true, 'Unsaved sidebar note must not be hidden'); await page.getByRole('tab', { name: '设计模型', exact: true }).click(); assert.equal(await notes().getByLabel('对象备注', { exact: true }).inputValue(), draft, 'A tab change must not erase or retarget the visible sidebar draft'); await notes().getByRole('button', { name: '放弃备注草稿', exact: true }).click();
  await page.getByRole('tab', { name: '设计模型', exact: true }).click(); await page.getByRole('tab', { name: '项目预览', exact: true }).click(); assert.equal(await page.getByRole('tab', { name: '项目预览', exact: true }).getAttribute('aria-selected'), 'true');
  await adb('active-device-disconnect', ['emu', 'kill']); await stop(emulator); emulator = undefined;
  await until(async () => !(await discover()).devices.some(d => d.serial === serial), 30000);
  const disconnected = await until(async () => { const v = await android({ action: 'read', jobId: first.id }); return v.connection !== 'connected' ? v : false; }, 30000); assert.equal(disconnected.nodes.length, 0); assert.equal(disconnected.selection, undefined); await save('active-disconnected-view.json', disconnected);
  const denied = await android({ action: 'inspect', jobId: first.id, mode: 'select', pageId: sample.ids.page, runtimeId: first.view.selected }, false); assert.equal(denied.ok, false); await save('old-instance-refused-while-disconnected.json', denied); await show(first.id, 'active-disconnected-desktop');
  await android({ action: 'stop', jobId: first.id }); await until(async () => { const v = await android({ action: 'read', jobId: first.id }); return v.job && !['queued', 'running'].includes(v.job.state) ? v : false; });
  await closeApp(); await launch(); const historical = await android({ action: 'read', jobId: first.id }); assert.notEqual(historical.job.state, 'running'); assert.equal(historical.connection, 'disconnected'); const reopenedNotes = await annotations({ action: 'read' }); assert.ok(reopenedNotes.notes.some(n => n.annotation.body === body)); await save('exit-reopen-history-note-preserved.json', { oldJob: historical, note: reopenedNotes.notes.find(n => n.annotation.body === body), replayed: false });
  await boot(); await android({ action: 'discover' }); const second = await runMapped('after-reconnect'); assert.notEqual(second.id, first.id); assert.notEqual(second.view.selection.instanceId, first.view.selection.instanceId); assert.equal(second.view.selection.stableId, first.view.selection.stableId);
  const oldAfterNew = await android({ action: 'inspect', jobId: first.id, mode: 'select', pageId: sample.ids.page, runtimeId: first.view.selected }, false); assert.equal(oldAfterNew.ok, false); await save('old-instance-refused-after-new-map.json', oldAfterNew);
  await panel().getByRole('button', { name: '查看所选对象备注与关联', exact: true }).click(); await until(async () => (await notes().getByLabel('备注目标', { exact: true }).inputValue()).includes(sample.ids.submit)); assert.ok((await annotations({ action: 'read' })).notes.some(n => n.annotation.body === body));
  checks.push({ name: 'current-workbench-native-run-selection-note-draft-tab-and-exit-reopen', result: 'passed' }, { name: 'active-VM-disconnect-visible-state-cancel-explicit-new-run-stale-instance-refusal', result: 'passed' });
  await android({ action: 'stop', jobId: second.id }); activeId = undefined;
} catch (error) { failure = error; console.error(String(error)); if (page) { const p = resolve(output, 'failure.png'); await page.screenshot({ path: p }).then(() => files.add(p)).catch(() => {}); } }
finally {
  if (activeId && page) await android({ action: 'stop', jobId: activeId }, false).catch(() => {});
  await closeApp().catch(() => {}); if (emulator) await stop(emulator); if (business) await stop(business);
  for (const [name, text] of [['emulator.log', emulatorLog.replace(/(androidboot\.qemu\.adb\.pubkey=)[^\r\n]+/g, '$1[omitted]')], ['business.log', businessLog]]) { const p = resolve(output, name); await writeFile(p, redactLog(text)); files.add(p); }
  const after = []; for (const s of currentSources) after.push({ path: s.path, sha256: sha(await readFile(resolve(root, s.path))) }); const frozen = JSON.stringify(after) === JSON.stringify(currentSources); if (!frozen && !failure) failure = new Error('Current re-exercised Android dependencies changed during the supplement');
  await save('source-freeze.json', { result: frozen ? 'passed' : 'failed', before: currentSources, after });
  const result = { result: failure ? 'failed' : 'passed', recordedAt: new Date().toISOString(), nativeAndroid: true, sandboxed: true, sourceFrozen: frozen, checks, error: failure ? String(failure) : undefined, baseProof: { path: proofPath, sha256: sha(baseBytes), originalResult: proof.result }, sourceDiff, releaseReady: false };
  const resultPath = await save('active-vm-verification.json', result);
  if (!failure) {
    const appended = []; for (const path of files) appended.push({ path, sha256: sha(await readFile(path)) });
    const combined = { ...proof, format: 'everyonecode.android-native-acceptance', acceptanceLayer: 'execution-core-and-current-desktop-consumer', consumerAcceptance: 'passed', result: 'passed', recordedAt: result.recordedAt, sources: currentSources, sourceFrozen: true, files: [...proof.files, { path: proofPath, sha256: sha(baseBytes) }, ...appended], checks: proof.checks.map(c => c.name === 'device-disconnect-and-reconnect' ? { ...c, evidence: [...c.evidence, resultPath, resolve(output, 'active-disconnected-view.json'), resolve(output, 'after-reconnect-mapped.json'), resolve(output, 'old-instance-refused-after-new-map.json')] } : c), evidenceCombination: { baseFormat: proof.format, originalCommandResult: coreEvidence ? proof.provenance.originalProof.result : proof.result, originalSourceFrozen: coreEvidence ? proof.provenance.originalProof.sourceFrozen : proof.sourceFrozen, originalProof: coreEvidence ? proof.provenance.originalProof : { path: proofPath, sha256: sha(baseBytes) }, executionCore: { path: proofPath, sha256: sha(baseBytes), sourceFrozen: proof.sourceFrozen }, currentConsumerSupplement: { path: resultPath, sha256: sha(await readFile(resultPath)) }, interpretation: coreEvidence ? 'Original overall source-change failure is preserved. Every native execution-core source and actual compiled artifact remains unchanged. Explicitly bound current desktop main consumer is separately verified through real project write/scope switching, native run/mapping/notes/restart, DTD log redaction and active VM reconnect/stale-instance rejection. The account-epoch branch has its own preserved actual local T011 regression. No original failed command or external OAuth/mail is rewritten as passed.' : 'Complete current native base and additional actual consumer/VM checks pass against unchanged bound dependencies.' }, additionalNativeChecks: checks, releaseReady: false };
    delete combined.error;
    await writeFile(resolve(dirname(proofPath), 'native-acceptance-combined.json'), JSON.stringify(combined, null, 2) + '\n'); await writeFile(resolve(root, 'artifacts/evidence/T028/native-acceptance.json'), JSON.stringify(combined, null, 2) + '\n');
  }
  console.log(JSON.stringify({ result: result.result, output, checks: checks.length, sourceFrozen: frozen }));
}
if (failure) process.exitCode = 1;
