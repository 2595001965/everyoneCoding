import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { _electron } from 'playwright';
import { root, run, start, stop } from '../process.mjs';
import { configureAndroidEnvironment } from './environment.mjs';
import { discover, discoveryEnvironment } from '../../packages/mobile-runtime/dist/android/environment.js';
import { redactLog } from '../../packages/runtime/dist/redact.js';
const [samplesPath, previousProofPath] = process.argv.slice(2); assert.ok(samplesPath && previousProofPath, 'Usage: verify-imported-native-note.mjs <samples.json> <previous-complete-proof>');
configureAndroidEnvironment(root);
const samples = JSON.parse(await readFile(resolve(samplesPath), 'utf8')), sample = samples.imported, scope = sample.scope, sha = b => createHash('sha256').update(b).digest('hex');
const previous = JSON.parse(await readFile(resolve(previousProofPath), 'utf8')); assert.equal(previous.result, 'passed'); assert.equal(previous.consumerAcceptance, 'passed');
const out = resolve(root, 'artifacts/evidence/T028/imported-note', new Date().toISOString().replace(/[:.]/g, '-')); await mkdir(out, { recursive: true });
const sourceBefore = [], files = new Set();
// Source and backend execution bytes are unchanged. The assembled renderer may
// include separately validated unrelated context UI changes; bind its actual
// current bytes and exercise the current native consumer instead of old hashes.
for (const s of previous.sources.filter(s => !s.path.startsWith('apps/desktop/dist/renderer/'))) { const h = sha(await readFile(s.path)); assert.equal(h, s.sha256, 'A native source/backend dependency changed: ' + s.path); sourceBefore.push(s); }
async function renderer(path) { for (const e of await readdir(resolve(root, path), { withFileTypes: true })) { const p = path + '/' + e.name; if (e.isDirectory()) await renderer(p); else if (/\.(?:js|css|html)$/.test(e.name)) sourceBefore.push({ path: p, sha256: sha(await readFile(p)) }); } }
await renderer('apps/desktop/dist/renderer'); sourceBefore.push({ path: 'tooling/android/verify-imported-native-note.mjs', sha256: sha(await readFile(resolve(root, 'tooling/android/verify-imported-native-note.mjs'))) });
let app, page, emulator, business, env, jobId, failure, emulatorLog = '', businessLog = ''; const checks = [], serial = 'emulator-5570';
const originalSource = sha(await readFile(resolve(sample.root, 'lib/main.dart')));
async function save(name, value) { const p = resolve(out, name); await writeFile(p, JSON.stringify(value, null, 2) + '\n'); files.add(p); return p; }
async function until(work, timeout = 180000) { const end = Date.now() + timeout; while (Date.now() < end) { const value = await work(); if (value) return value; await new Promise(a => setTimeout(a, 1000)); } throw new Error('Actual imported Android consumer did not settle'); }
function cmd(name, payload, target = scope) { return { protocolVersion: { major: 1, minor: 0 }, name, commandId: randomUUID(), correlation: { requestId: randomUUID() }, ...target, issuedAt: new Date().toISOString(), payload }; }
async function android(payload, strict = true) { const r = await page.evaluate(c => window.everyonecode.android(c), cmd('android.execute', payload)); if (strict) assert.equal(r.ok, true, JSON.stringify(r)); return r.ok ? r.value : r; }
async function notesRead() { const r = await page.evaluate(c => window.everyonecode.annotations(c), cmd('annotations.execute', { action: 'read' })); assert.equal(r.ok, true, JSON.stringify(r)); return r.value; }
async function adb(name, args) { const r = await run(env.adb, ['-s', serial, ...args], { echo: false, timeout: 30000 }); const p = resolve(out, name + '.log'); await writeFile(p, redactLog(r.output)); files.add(p); assert.equal(r.exitCode, 0, r.output); await save(name + '.json', { command: r.command, exitCode: r.exitCode }); }
async function launch() {
  const childEnv = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: samples.profile }; delete childEnv.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env: childEnv, timeout: 45000 }); page = await app.firstWindow(); page.setDefaultTimeout(45000);
  await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor(); const current = (await page.evaluate(() => window.everyonecode.storage())).scope;
  const changed = await page.evaluate(c => window.everyonecode.storage(c), cmd('storage.execute', { action: 'select-scope', scope }, current)); assert.equal(changed.ok, true); await page.reload(); await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor();
  assert.deepEqual((await page.evaluate(() => window.everyonecode.storage())).scope, scope); await page.getByRole('tab', { name: '项目预览', exact: true }).click();
  const security = await app.evaluate(({ BrowserWindow }) => { const p = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences(); return { sandbox: p.sandbox, contextIsolation: p.contextIsolation, nodeIntegration: p.nodeIntegration, webSecurity: p.webSecurity }; }); assert.equal(security.sandbox, true); assert.equal(security.contextIsolation, true); assert.equal(security.nodeIntegration, false); await save('desktop-security-' + Date.now() + '.json', security);
}
async function close() { if (!app) return; const owned = app, handle = owned.process(); app = undefined; await Promise.race([owned.close().catch(() => {}), new Promise(a => { const t = setTimeout(a, 20000); t.unref(); })]); await stop(handle); }
try {
  await save('source-before.json', sourceBefore); await save('previous-proof-binding.json', { path: resolve(previousProofPath), sha256: sha(await readFile(resolve(previousProofPath))), interpretation: 'Previous passed proof remains unchanged. This run validates the ordinary imported temporary-instance note and actual current assembled renderer; it is additional evidence, not a replacement hash for the old execution.' });
  env = await discover(); assert.ok(env.adb && env.emulator && env.avds.includes('EveryoneCode_API36')); assert.ok(!env.devices.some(d => d.serial === serial));
  emulator = start(env.emulator, ['-avd', 'EveryoneCode_API36', '-port', '5570', '-read-only', '-no-snapshot-load', '-no-snapshot-save', '-no-window'], { env: discoveryEnvironment(env.emulator) }); for (const s of [emulator.stdout, emulator.stderr]) s.on('data', b => { emulatorLog += b; }); await save('owned-emulator.json', { pid: emulator.pid, serial, readOnly: true, noSnapshotSave: true, existingDevices: env.devices });
  await until(async () => { const r = await run(env.adb, ['-s', serial, 'shell', 'getprop', 'sys.boot_completed'], { echo: false, timeout: 10000 }); return r.exitCode === 0 && r.output.trim() === '1'; }, 300000); await adb('unlock', ['shell', 'input', 'keyevent', '82']);
  business = start(process.execPath, ['tooling/android/native-business.mjs', resolve(samples.directory, 'imported-note-business-' + Date.now())]); for (const s of [business.stdout, business.stderr]) s.on('data', b => { businessLog += b; }); await until(async () => businessLog.includes('persisted') && (await fetch('http://127.0.0.1:43128/items')).ok, 30000);
  await launch(); await android({ action: 'discover' }); const plan = await android({ action: 'prepare', kind: 'run', appPath: '.', device: serial }); jobId = plan.plan.spec.jobId; await save('imported-run-plan.json', plan); await android({ action: 'authorize', jobId });
  let view = await until(async () => { const r = await android({ action: 'inspect', jobId, mode: 'run' }, false); if (r.ok === false) { const j = await android({ action: 'read', jobId }); if (j.job && !['running', 'queued'].includes(j.job.state)) throw new Error('Native imported job terminated: ' + j.job.state); return false; } return r.connection === 'connected' ? r : false; }, 1200000);
  const node = view.nodes.find(n => /ElevatedButton/.test(n.label) && n.location?.file.endsWith('/lib/main.dart')); assert.ok(node);
  view = await android({ action: 'inspect', jobId, mode: 'select', pageId: sample.importedPageId, runtimeId: node.runtimeId }); assert.equal(view.source?.confidence, 'exact'); assert.equal(view.source.path, 'lib/main.dart'); assert.equal(view.selection?.confidence, 'unavailable'); assert.equal(view.selection.stableId, undefined); await save('imported-exact-source-temporary-instance.json', view);
  const devicePanel = page.getByRole('region', { name: 'Android 设备与元素调试' }); await devicePanel.getByRole('button', { name: '扫描 Android SDK 与设备', exact: true }).click(); await devicePanel.getByLabel('Android 历史任务', { exact: true }).selectOption(jobId); await devicePanel.getByRole('button', { name: '读取 Android 状态与日志', exact: true }).click(); await devicePanel.getByRole('button', { name: '查看所选对象备注与关联', exact: true }).click();
  const notes = page.getByRole('region', { name: '对象备注与关联', exact: true }); await until(async () => (await notes.getByLabel('备注目标', { exact: true }).inputValue()).endsWith(sample.importedPageId));
  const body = '普通导入 Android 真实实例备注：源码精确但无稳定元素，保持待关联 ' + Date.now(); await notes.getByLabel('对象备注', { exact: true }).fill(body);
  await page.evaluate(() => { window.__everyonecodeNoteClicks = []; document.addEventListener('click', e => { const b = e.target?.closest?.('button'); if (b?.textContent === '保存对象备注') window.__everyonecodeNoteClicks.push({ at: Date.now(), trusted: e.isTrusted, disabled: b.disabled }); }, true); });
  await notes.getByRole('button', { name: '保存对象备注', exact: true }).click();
  try { await until(async () => { const errors = await notes.getByRole('alert').allTextContents(); if (errors.length) throw new Error('Actual pending-note UI rejected save: ' + errors.join(' | ')); return (await notes.getByLabel('对象备注', { exact: true }).inputValue()) === ''; }); }
  finally { await save('pending-save-ui-observation.json', { clicks: await page.evaluate(() => window.__everyonecodeNoteClicks ?? []), errors: await notes.getByRole('alert').allTextContents(), bodyRetained: (await notes.getByLabel('对象备注', { exact: true }).inputValue()) === body }); }
  const note = (await notesRead()).notes.find(n => n.annotation.body === body); assert.ok(note); assert.equal(note.state, 'pending'); assert.equal(note.annotation.annotationInfo.selection.confidence, 'unavailable'); assert.equal(note.annotation.annotationInfo.selection.stableId, undefined); assert.equal(note.annotation.annotationInfo.selection.instanceId, view.selection.instanceId); await save('imported-pending-note.json', note);
  await notes.getByText(body, { exact: true }).scrollIntoViewIfNeeded(); const image = resolve(out, 'imported-pending-note.png'); await page.screenshot({ path: image }); files.add(image);
  await android({ action: 'stop', jobId }); await until(async () => { const v = await android({ action: 'read', jobId }); return !['queued', 'running'].includes(v.job.state); }); jobId = undefined;
  await close(); await launch(); const reopened = (await notesRead()).notes.find(n => n.annotation.ref.stableId === note.annotation.ref.stableId); assert.equal(reopened.state, 'pending'); assert.equal(reopened.annotation.body, body); assert.equal(reopened.annotation.annotationInfo.selection.instanceId, note.annotation.annotationInfo.selection.instanceId); await save('imported-note-reopened.json', reopened);
  assert.equal(sha(await readFile(resolve(sample.root, 'lib/main.dart'))), originalSource); checks.push({ name: 'ordinary-imported-native-exact-Dart-temporary-instance-pending-note-preserves-source-and-reopens', result: 'passed' });
} catch (error) { failure = error; console.error(String(error)); if (page) { const p = resolve(out, 'failure.png'); await page.screenshot({ path: p }).then(() => files.add(p)).catch(() => {}); } }
finally {
  if (jobId && page) await android({ action: 'stop', jobId }, false).catch(() => {}); await close().catch(() => {}); if (emulator) await stop(emulator); if (business) await stop(business);
  for (const [name, text] of [['emulator.log', emulatorLog.replace(/(androidboot\.qemu\.adb\.pubkey=)[^\r\n]+/g, '$1[omitted]')], ['business.log', businessLog]]) { const p = resolve(out, name); await writeFile(p, redactLog(text)); files.add(p); }
  const after = []; for (const s of sourceBefore) after.push({ path: s.path, sha256: sha(await readFile(s.path)) }); const frozen = JSON.stringify(after) === JSON.stringify(sourceBefore); if (!frozen && !failure) failure = new Error('Native imported consumer dependency changed during verification'); await save('source-after.json', after);
  const manifest = []; for (const path of files) manifest.push({ path, sha256: sha(await readFile(path)) }); await writeFile(resolve(out, 'verification.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: failure ? 'failed' : 'passed', nativeAndroid: true, sandboxed: true, sourceFrozen: frozen, checks, sources: sourceBefore, files: manifest, previousProof: { path: resolve(previousProofPath), sha256: sha(await readFile(resolve(previousProofPath))) }, error: failure ? String(failure) : undefined, limits: ['No stable element ID fabricated; pending annotation does not claim association', 'No external model call or production signing/distribution', 'Native API36 x86_64 read-only emulator'], releaseReady: false }, null, 2)); console.log(JSON.stringify({ result: failure ? 'failed' : 'passed', out, sourceFrozen: frozen }));
}
if (failure) process.exitCode = 1;
