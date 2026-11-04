import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile, readdir, cp, copyFile, unlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { _electron } from 'playwright';
import { root, run, start, stop } from '../process.mjs';
import { configureAndroidEnvironment } from './environment.mjs';
import { discover, discoveryEnvironment } from '../../packages/mobile-runtime/dist/android/environment.js';
import { sdk } from '../../packages/codegen-flutter/dist/index.js';
import { VmService } from '../../packages/mobile-runtime/dist/android/vm.js';
import { redactLog } from '../../packages/runtime/dist/redact.js';

// A real device driver. The business service, ADB, Flutter, VM, desktop IPC and
// APKs are real; no transport, picker, spawn or model response is substituted.
// It owns only newly-created samples, a read-only AVD on its reserved port and
// the processes it starts. Existing devices and user projects are untouched.
const args = process.argv.slice(2);
const value = flag => { const i = args.indexOf(flag); return i < 0 ? undefined : args[i + 1]; };
const allowed = new Set(['--prepare', '--samples', '--output', '--port']);
for (let i = 0; i < args.length; i++) { assert.ok(allowed.has(args[i]), 'Unknown option: ' + args[i]); if (args[i] !== '--prepare') { assert.ok(args[i + 1] && !args[i + 1].startsWith('--')); i++; } }
configureAndroidEnvironment(root);
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const output = resolve(value('--output') ?? resolve(root, 'artifacts/evidence/T028/native', stamp));
await mkdir(output, { recursive: true });
const port = Number(value('--port') ?? 5566);
assert.ok(Number.isInteger(port) && port >= 5554 && port <= 5680 && port % 2 === 0);
const serial = 'emulator-' + port;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const checks = []; const files = new Set(); let samples, app, page, emulator, business, env, tool, active;
let emulatorLog = '', businessLog = '', failure;
async function save(name, data) { const p = resolve(output, name); await mkdir(dirname(p), { recursive: true }); await writeFile(p, JSON.stringify(data, null, 2) + '\n'); files.add(p); return p; }
async function command(name, exe, argv, cwd = root, options = {}) {
  const result = await run(exe, argv, { cwd, echo: false, timeout: 1200000, ...options });
  const p = resolve(output, name + '.log'); await writeFile(p, redactLog(result.output)); files.add(p);
  await save(name + '.command.json', { command: result.command, cwd, exitCode: result.exitCode, result: result.exitCode === 0 ? 'passed' : 'failed' });
  return result;
}
async function required(name, exe, argv, cwd, options) { const r = await command(name, exe, argv, cwd, options); assert.equal(r.exitCode, 0, name + ': ' + r.output.slice(-3000)); return r; }
async function until(work, timeout = 180000, description = 'Readiness') {
  const end = Date.now() + timeout; let last;
  while (Date.now() < end) { try { const result = await work(); if (result) return result; } catch (e) { if (String(e).includes('Native job reached terminal state')) throw e; last = e; } await new Promise(accept => setTimeout(accept, 1000)); }
  throw new Error(description + ' timed out' + (last ? ': ' + String(last) : ''));
}
async function adb(name, argv, strict = true) { const r = await command(name, env.adb, ['-s', serial, ...argv], root, { timeout: 30000 }); if (strict) assert.equal(r.exitCode, 0, r.output); return r; }
async function flutter(name, argv, cwd) {
  const git = execFileSync('where.exe', ['git'], { encoding: 'utf8', windowsHide: true }).trim().split(/\r?\n/)[0];
  return required(name, resolve(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', resolve(root, 'tooling/android/run-tool.ps1'), '-Mode', 'Flutter', '-SdkRoot', tool.root, '-AndroidRoot', env.sdk, '-JavaRoot', resolve(env.java, '../..'), '-GitExe', git, '-ArgumentsBase64', Buffer.from(JSON.stringify(argv)).toString('base64')], cwd);
}
async function fingerprints() {
  const result = [];
  async function walk(path) { for (const d of await readdir(resolve(root, path), { withFileTypes: true })) { if (['node_modules', 'dist', 'build', '.git', '.dart_tool', '.gradle', 'Pods'].includes(d.name)) continue; const p = path + '/' + d.name; if (d.isDirectory()) await walk(p); else if (d.isFile()) result.push({ path: p, sha256: sha(await readFile(resolve(root, p))) }); } }
  for (const p of ['packages/mobile-runtime', 'packages/project-adapters', 'packages/codegen-flutter', 'packages/codegen-core', 'packages/design-engine', 'packages/design-schema', 'packages/projects', 'packages/runtime', 'packages/storage', 'packages/contracts', 'packages/domain', 'packages/identity', 'packages/import-source', 'packages/changesets', 'packages/engineering', 'packages/ui', 'templates/flutter-app', 'tooling/android', 'tooling/dart']) await walk(p);
  for (const p of ['apps/desktop/package.json', 'apps/desktop/src/node/main.ts', 'apps/desktop/src/node/preload.cts', 'apps/desktop/src/node/runtime-worker.ts', 'apps/desktop/src/node/storage-worker.ts', 'apps/desktop/src/renderer/main.tsx', 'apps/desktop/src/renderer/features/devices/android-panel.tsx', 'pnpm-lock.yaml', 'tests/fixtures/android-imported.dart', 'tests/fixtures/flutter-design.mjs', 'tests/fixtures/web/design.mjs']) result.push({ path: p, sha256: sha(await readFile(resolve(root, p))) });
  // Bind the actual JavaScript used by this native execution, including nested
  // supervision workers. Unrelated Agent/provider packages are verified by the
  // complete product gate rather than invalidating a native-only experiment.
  async function compiled(path) { for (const entry of await readdir(resolve(root, path), { withFileTypes: true })) { const p = path + '/' + entry.name; if (entry.isDirectory()) await compiled(p); else if (entry.isFile() && /\.(?:js|cjs|html|css)$/.test(entry.name)) result.push({ path: p, sha256: sha(await readFile(resolve(root, p))) }); } }
  for (const p of ['packages/mobile-runtime', 'packages/project-adapters', 'packages/codegen-flutter', 'packages/codegen-core', 'packages/design-engine', 'packages/design-schema', 'packages/projects', 'packages/runtime', 'packages/storage', 'packages/contracts', 'packages/domain', 'packages/identity', 'packages/import-source', 'packages/changesets', 'packages/engineering', 'packages/ui']) await compiled(p + '/dist');
  for (const path of ['apps/desktop/dist/node/main.js', 'apps/desktop/dist/node/preload.cjs', 'apps/desktop/dist/node/runtime-worker.js', 'apps/desktop/dist/node/storage-worker.js']) result.push({ path, sha256: sha(await readFile(resolve(root, path))) });
  await compiled('apps/desktop/dist/renderer');
  return result.sort((a, b) => a.path.localeCompare(b.path));
}
function envelope(name, payload, scope) { return { protocolVersion: { major: 1, minor: 0 }, name, commandId: randomUUID(), correlation: { requestId: randomUUID() }, ...scope, issuedAt: new Date().toISOString(), payload }; }
async function ipc(payload, scope = active.scope, strict = true) {
  const r = await page.evaluate(cmd => window.everyonecode.android(cmd), envelope('android.execute', payload, scope));
  if (strict) assert.equal(r.ok, true, JSON.stringify(r)); return r.ok ? r.value : r;
}
async function select(sample) {
  const current = (await page.evaluate(() => window.everyonecode.storage())).scope;
  const r = await page.evaluate(cmd => window.everyonecode.storage(cmd), envelope('storage.execute', { action: 'select-scope', scope: sample.scope }, current)); assert.equal(r.ok, true, JSON.stringify(r));
  await page.reload(); await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor(); active = sample;
  assert.deepEqual((await page.evaluate(() => window.everyonecode.storage())).scope, sample.scope);
  await page.getByRole('tab', { name: '项目预览', exact: true }).click();
  await ipc({ action: 'discover' });
}
async function job(kind, prefix) {
  if (kind === 'build-debug' || kind === 'build-release') {
    const prior = resolve(active.root, 'build/app/outputs/flutter-apk/app-' + (kind === 'build-release' ? 'release' : 'debug') + '.apk');
    if (existsSync(prior)) {
      // Retain prior acceptance bytes, then remove only this isolated sample's
      // copied output so a cached build must produce a fresh verified result.
      const archived = resolve(output, prefix + '-prior-output.apk'); await copyFile(prior, archived); files.add(archived);
      await save(prefix + '-prior-output.json', { path: prior, archived, sha256: sha(await readFile(archived)), purpose: 'Prior isolated acceptance output preserved before fresh reviewed build' });
      await unlink(prior);
    }
  }
  const plan = await ipc({ action: 'prepare', kind, appPath: '.', ...(kind === 'run' ? { device: serial } : {}) });
  await save(prefix + '-plan.json', plan); const jobId = plan.plan.spec.jobId;
  const authorized = await ipc({ action: 'authorize', jobId }); await save(prefix + '-authorized.json', authorized); return jobId;
}
async function readJob(id, prefix, expect = 'completed') {
  const result = await until(async () => { const v = await ipc({ action: 'read', jobId: id }); if (v.job && !['queued', 'running'].includes(v.job.state)) return v; }, 1200000, prefix);
  await save(prefix + '-result.json', result); assert.ok((Array.isArray(expect) ? expect : [expect]).includes(result.job.state), prefix + ': ' + JSON.stringify(result.events.slice(-6))); return result;
}
async function display(id, prefix) {
  const panel = page.getByRole('region', { name: 'Android 设备与元素调试' });
  await panel.getByRole('button', { name: '扫描 Android SDK 与设备', exact: true }).click();
  await panel.getByLabel('Android 历史任务', { exact: true }).selectOption(id);
  await panel.getByRole('button', { name: '读取 Android 状态与日志', exact: true }).click();
  await panel.scrollIntoViewIfNeeded(); const p = resolve(output, prefix + '-desktop.png'); await page.screenshot({ path: p }); files.add(p);
}
async function screenshot(prefix) { await adb(prefix + '-capture', ['shell', 'screencap', '-p', '/sdcard/everyonecode-release.png']); const p = resolve(output, prefix + '-device.png'); await adb(prefix + '-pull', ['pull', '/sdcard/everyonecode-release.png', p]); files.add(p); }
async function uiNodes(prefix) {
  await adb(prefix + '-dump', ['shell', 'uiautomator', 'dump', '/sdcard/everyonecode-release.xml']); const result = await adb(prefix + '-xml', ['shell', 'cat', '/sdcard/everyonecode-release.xml']);
  return [...result.output.matchAll(/<node\b([^>]+)>?/g)].map(m => { const attrs = Object.fromEntries([...m[1].matchAll(/([\w-]+)="([^"]*)"/g)].map(x => [x[1], x[2]])); const b = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(attrs.bounds ?? ''); return { ...attrs, x: b ? Math.floor((Number(b[1]) + Number(b[3])) / 2) : 0, y: b ? Math.floor((Number(b[2]) + Number(b[4])) / 2) : 0 }; });
}
async function submit(prefix, title) {
  let nodes = await uiNodes(prefix + '-before'); const input = nodes.find(n => n.class === 'android.widget.EditText'); assert.ok(input, 'Native semantics input missing: ' + JSON.stringify(nodes));
  await adb(prefix + '-focus', ['shell', 'input', 'tap', String(input.x), String(input.y)]);
  // Use actual Android key events and verify native semantics. Ctrl+A is not
  // handled consistently by Flutter IMEs; one huge input command can outrun
  // state updates. Neither is permission to assume the intended text arrived.
  await adb(prefix + '-move-end', ['shell', 'input', 'keyevent', '123']);
  await adb(prefix + '-clear', ['shell', 'input', 'keyevent', ...Array(Math.max(1, input.text.length + 5)).fill('67')]);
  const cleared = await uiNodes(prefix + '-cleared'); assert.equal(cleared.find(n => n.class === 'android.widget.EditText')?.text, '', 'Native old input must be cleared before typing');
  for (let offset = 0; offset < title.length; offset += 8) { await adb(prefix + '-input-' + offset, ['shell', 'input', 'text', title.slice(offset, offset + 8)]); await new Promise(accept => setTimeout(accept, 150)); }
  await adb(prefix + '-hide-keyboard', ['shell', 'input', 'keyevent', '4']);
  nodes = await uiNodes(prefix + '-filled'); const button = nodes.find(n => n.enabled === 'true' && /Create imported item|创建事项/.test(n['content-desc'] + ' ' + n.text)); assert.ok(button, 'Native submit semantics missing: ' + JSON.stringify(nodes));
  assert.equal(nodes.find(n => n.class === 'android.widget.EditText')?.text, title, 'Actual native text must match the requested sample before submit');
  await adb(prefix + '-submit', ['shell', 'input', 'tap', String(button.x), String(button.y)]);
}
async function boot() {
  const before = await discover(); assert.ok(!before.devices.some(d => d.serial === serial), 'Reserved emulator port already in use; do not take over');
  emulator = start(env.emulator, ['-avd', 'EveryoneCode_API36', '-port', String(port), '-read-only', '-no-snapshot-load', '-no-snapshot-save', '-no-window'], { env: discoveryEnvironment(env.emulator) });
  for (const stream of [emulator.stdout, emulator.stderr]) stream.on('data', b => { emulatorLog += b; });
  await save('owned-emulator-' + Date.now() + '.json', { pid: emulator.pid, serial, readOnly: true, noSnapshotLoad: true, noSnapshotSave: true, existingDevices: before.devices });
  await until(async () => { const r = await run(env.adb, ['-s', serial, 'shell', 'getprop', 'sys.boot_completed'], { echo: false, timeout: 10000 }); return r.exitCode === 0 && r.output.trim() === '1'; }, 300000, 'Owned native AVD boot');
  await adb('unlock-' + Date.now(), ['shell', 'input', 'keyevent', '82']); await save('booted-' + Date.now() + '.json', await discover());
}
async function startBusiness() {
  business = start(process.execPath, ['tooling/android/native-business.mjs', resolve(samples.directory, 'business-' + stamp)]);
  for (const stream of [business.stdout, business.stderr]) stream.on('data', b => { businessLog += b; });
  await until(async () => businessLog.includes('persisted') && (await fetch('http://127.0.0.1:43128/items')).ok, 30000, 'Isolated SQLite service');
}
function zipEntries(bytes) {
  let eocd = bytes.length - 22; while (eocd >= bytes.length - 65558 && bytes.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  assert.ok(eocd >= 0); const count = bytes.readUInt16LE(eocd + 10); let p = bytes.readUInt32LE(eocd + 16); const entries = [];
  for (let i = 0; i < count; i++) { assert.equal(bytes.readUInt32LE(p), 0x02014b50); const size = bytes.readUInt32LE(p + 20), length = bytes.readUInt16LE(p + 28), extra = bytes.readUInt16LE(p + 30), comment = bytes.readUInt16LE(p + 32), offset = bytes.readUInt32LE(p + 42), method = bytes.readUInt16LE(p + 10), name = bytes.subarray(p + 46, p + 46 + length).toString('utf8'); const start = offset + 30 + bytes.readUInt16LE(offset + 26) + bytes.readUInt16LE(offset + 28); entries.push({ name, size, read: () => method === 0 ? bytes.subarray(start, start + size) : inflateRawSync(bytes.subarray(start, start + size)) }); p += 46 + length + extra + comment; }
  return entries;
}
async function apkAudit(path, prefix, release) {
  const artifact = resolve(output, prefix + '.apk'); await copyFile(path, artifact); files.add(artifact); const bytes = await readFile(artifact);
  const aapt = resolve(env.sdk, 'build-tools/36.0.0/aapt2.exe'); const badging = await required(prefix + '-badging', aapt, ['dump', 'badging', artifact]);
  const packageName = /package: name='([^']+)'/.exec(badging.output)?.[1]; assert.ok(packageName); const debuggable = /application-debuggable/.test(badging.output); assert.equal(debuggable, !release);
  const entries = zipEntries(bytes), bridgeMatches = [];
  for (const e of entries.filter(e => /\.dex$|kernel_blob\.bin$|libapp\.so$/.test(e.name))) { const raw = e.read(); for (const marker of ['ext.everyonecode.version', 'installEveryoneCodeDebugBridge']) if (raw.includes(Buffer.from(marker))) bridgeMatches.push({ entry: e.name, marker }); }
  assert.equal(bridgeMatches.length > 0, !release, 'Actual APK debug bridge separation');
  if (release) for (const abi of ['arm64-v8a', 'x86_64']) assert.ok(entries.some(e => e.name === 'lib/' + abi + '/libapp.so'));
  const result = { result: 'passed', release, path: artifact, sha256: sha(bytes), bytes: bytes.length, packageName, debuggable, bridgeMatches, entries: entries.map(e => ({ name: e.name, compressedBytes: e.size })) };
  await save(prefix + '-apk.json', result); return result;
}

let before;
try {
  env = await discover(); tool = await sdk(); assert.ok(env.sdk && env.java && env.adb && env.emulator && env.avds.includes('EveryoneCode_API36'), 'Existing authorized Android SDK/JDK/AVD required');
  await save('environment.json', { ...env, flutter: { root: tool.root, version: tool.version }, nativePlatform: 'Android', appleScope: 'suspended' });
  if (value('--samples')) samples = JSON.parse(await readFile(resolve(value('--samples')), 'utf8'));
  else {
    const parent = resolve(process.env.USERPROFILE, 'EveryoneCode-release-android'); await mkdir(parent, { recursive: true });
    await required('prepare-samples', process.execPath, ['tooling/android/prepare-native-samples.mjs', parent]); samples = JSON.parse(await readFile(resolve(parent, 'current-samples.json'), 'utf8'));
    // Only isolated acceptance projects are changed. TLS remains verified using
    // the native Windows trust provider already used by the previous samples.
    for (const [kind, sample] of Object.entries({ generated: samples.generated, imported: samples.imported })) {
      const properties = resolve(sample.root, 'android/gradle.properties'); let text = await readFile(properties, 'utf8'); text = text.replace(/^org\.gradle\.jvmargs=(.*)$/m, 'org.gradle.jvmargs=$1 -Djavax.net.ssl.trustStore=NONE -Djavax.net.ssl.trustStoreType=Windows-ROOT'); await writeFile(properties, text);
      const gradle = resolve(sample.root, 'android/app/build.gradle.kts'); await writeFile(gradle, (await readFile(gradle, 'utf8')).replace(/applicationId = "[^"]+"/, 'applicationId = "com.everyonecode.release' + kind + '"'));
      const cache = resolve(sample.root, '.dart_tool/pub-cache'); if (!existsSync(cache) && existsSync(resolve(root, 'artifacts/tools/dart-pub-cache'))) await cp(resolve(root, 'artifacts/tools/dart-pub-cache'), cache, { recursive: true });
      await flutter(kind + '-pub-get', ['pub', 'get'], sample.root); await flutter(kind + '-analyze', ['analyze'], sample.root);
    }
  }
  await save('samples.json', samples); await save('prepared.json', { result: 'passed', samples: resolve(output, 'samples.json'), mode: args.includes('--prepare') ? 'preparation-only-no-native-acceptance' : 'prepared-for-native-acceptance', expectedCommand: 'node tooling/android/verify-native-acceptance.mjs --samples ' + resolve(output, 'samples.json') });
  if (args.includes('--prepare')) { console.log('Native samples prepared: ' + resolve(output, 'samples.json')); }
  else {
    before = await fingerprints(); await save('sources-before.json', before);
    await boot(); await startBusiness();
    const launchEnv = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: samples.profile }; delete launchEnv.ELECTRON_RUN_AS_NODE; delete launchEnv.EVERYONECODE_TEST_ELECTRON_NO_SANDBOX;
    app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env: launchEnv, timeout: 45000 }); page = await app.firstWindow(); page.setDefaultTimeout(60000);
    await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor();
    const security = await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0], p = w.webContents.getLastWebPreferences(); return { sandboxed: p.sandbox, nodeIntegration: p.nodeIntegration, contextIsolation: p.contextIsolation, webSecurity: p.webSecurity, version: process.versions.electron }; }); assert.equal(security.sandboxed, true); assert.equal(security.nodeIntegration, false); assert.equal(security.contextIsolation, true); await save('desktop-security.json', security);
    const running = {};
    for (const [kind, sample] of Object.entries({ generated: samples.generated, imported: samples.imported })) {
      await select(sample); const original = await readFile(resolve(sample.root, 'lib/main.dart')); const id = await job('run', kind + '-native'); running[kind] = id;
      let view = await until(async () => {
        const state = await ipc({ action: 'read', jobId: id });
        if (state.job && !['queued', 'running'].includes(state.job.state)) { await save(kind + '-unexpected-terminal.json', state); throw new Error('Native job reached terminal state before VM mapping: ' + state.job.state); }
        const r = await ipc({ action: 'inspect', jobId: id, mode: 'run' }, sample.scope, false); return r.ok === false ? false : r.connection === 'connected' ? r : false;
      }, 1200000, kind + ' actual native VM');
      const plan = JSON.parse(await readFile(resolve(output, kind + '-native-plan.json'), 'utf8'));
      const target = JSON.parse(Buffer.from(plan.plan.commands[0].argv.at(-1), 'base64').toString()).find(x => x.startsWith('--vmservice-out-file=')).slice('--vmservice-out-file='.length);
      const vm = await VmService.connect(await readFile(target, 'utf8')); const machine = await vm.call('getVM'); const badging = await apkAudit(resolve(sample.root, 'build/app/outputs/flutter-apk/app-debug.apk'), kind + '-instrumented-debug', false); const pid = (await adb(kind + '-pid', ['shell', 'pidof', badging.packageName])).output.trim(); assert.equal(machine.operatingSystem, 'android'); assert.equal(String(machine.pid), pid); vm.close();
      await save(kind + '-native-vm.json', { result: 'passed', nativeAndroid: true, operatingSystem: machine.operatingSystem, vmPid: machine.pid, adbPid: pid, hostCPU: machine.hostCPU, targetCPU: machine.targetCPU, jobId: id });
      checks.push({ name: kind + '-sample-native-run', result: 'passed', evidence: [resolve(output, kind + '-native-vm.json')] });
      const pageId = kind === 'generated' ? sample.ids.page : sample.importedPageId; const node = kind === 'generated' ? view.nodes.find(n => n.label.includes(sample.ids.submit)) : view.nodes.find(n => n.location?.file.endsWith('/lib/main.dart') && /ElevatedButton/.test(n.label)); assert.ok(node, 'Actual native selected Widget exists');
      view = await ipc({ action: 'inspect', jobId: id, mode: 'select', pageId, runtimeId: node.runtimeId }); assert.equal(view.source?.confidence, 'exact'); assert.ok(view.source.path.endsWith('.dart')); if (kind === 'generated') { assert.equal(view.selection?.stableId, sample.ids.submit); assert.equal(view.selection?.confidence, 'exact'); }
      await save(kind + '-selected-Dart.json', view); await display(id, kind + '-selected-Dart');
      // Inspector group disposal refreshes runtime handles. Preserve the actual
      // selected object and page when leaving selection mode, without replaying
      // an ID retained from the previous object group.
      await ipc({ action: 'inspect', jobId: id, mode: 'run', pageId }); await ipc({ action: 'declare-data-source', jobId: id, dataSource: 'real', reason: 'Isolated persistent SQLite native-business.mjs; native POST and transaction audit verified in this run.' });
      const title = 'Release-' + kind + '-' + Date.now(); await submit(kind + '-real-submit', title); await until(async () => (await (await fetch('http://127.0.0.1:43128/items')).json()).some(x => x.title === title), 30000, 'Native POST persistence');
      view = await ipc({ action: 'inspect', jobId: id, mode: 'run', pageId }); assert.ok(view.traces.some(t => t.transport === 'dart-io' && /POST .*HTTP 201/.test(t.message))); await save(kind + '-real-request.json', view); await screenshot(kind + '-created');
      // A true HTTP 422 from the backend, rather than client-side validation.
      await submit(kind + '-server-reject', 'X'.repeat(201)); await until(async () => (await (await fetch('http://127.0.0.1:43128/audit')).json()).some(x => x.method === 'POST' && x.status === 422), 30000, 'Native HTTP 422');
      const invalid = await uiNodes(kind + '-failed-input'); assert.ok(invalid.some(n => (n.text ?? '').includes('X'.repeat(20))), 'Failed native submission retains original input'); await screenshot(kind + '-failed-input-preserved');
      await ipc({ action: 'stop', jobId: id }); await readJob(id, kind + '-stopped', ['cancelled', 'completed']); assert.equal(sha(await readFile(resolve(sample.root, 'lib/main.dart'))), sha(original), 'Debug wrapper must preserve original main.dart');
      const buildId = await job('build-release', kind + '-release'); const built = await readJob(buildId, kind + '-release'); assert.ok(built.artifact?.kind === 'release-apk'); const release = await apkAudit(resolve(sample.root, built.artifact.path), kind + '-release', true);
      await adb(kind + '-release-install', ['install', '-r', release.path]); const badge = await required(kind + '-launch-metadata', resolve(env.sdk, 'build-tools/36.0.0/aapt2.exe'), ['dump', 'badging', release.path]); const activity = /launchable-activity: name='([^']+)'/.exec(badge.output)?.[1]; assert.ok(activity); await adb(kind + '-release-launch', ['shell', 'am', 'start', '-W', '-n', release.packageName + '/' + activity]);
      assert.ok((await adb(kind + '-release-pid', ['shell', 'pidof', release.packageName])).output.trim()); const denied = await adb(kind + '-release-run-as', ['shell', 'run-as', release.packageName, 'id'], false); assert.notEqual(denied.exitCode, 0); await screenshot(kind + '-release'); await display(buildId, kind + '-release');
      const noInspector = await ipc({ action: 'inspect', jobId: buildId, mode: 'select' }, sample.scope, false); assert.equal(noInspector.ok, false); await save(kind + '-release-inspector-denied.json', noInspector);
    }
    const ledger = { items: await (await fetch('http://127.0.0.1:43128/items')).json(), audit: await (await fetch('http://127.0.0.1:43128/audit')).json() }; await save('business-before-restart.json', ledger); assert.equal(ledger.items.length, 2); await stop(business); business = undefined; await startBusiness(); const restored = await (await fetch('http://127.0.0.1:43128/items')).json(); assert.deepEqual(restored, ledger.items); await save('business-durable-ledger.json', { result: 'passed', before: ledger.items, afterRestart: restored, requests: ledger.audit });
    await select(samples.generated); const main = resolve(samples.generated.root, 'lib/main.dart'), original = await readFile(main); try { await writeFile(main, Buffer.concat([original, Buffer.from('\nthis is an intentional compile failure;\n')])); const id = await job('build-debug', 'intentional-compile-failure'); const result = await readJob(id, 'intentional-compile-failure', 'failed'); assert.notEqual(result.job.steps[0].exitCode, 0); assert.equal(result.artifact, undefined); } finally { await writeFile(main, original); }
    const recovery = await job('build-debug', 'compile-recovery'); const recovered = await readJob(recovery, 'compile-recovery'); assert.ok(recovered.artifact); await save('compile-restored.json', { result: 'passed', mainSha256: sha(await readFile(main)), originalSha256: sha(original) });
    // Permission failure is exercised by the installed release application's
    // actual run-as refusal above, followed by the recovered debug APK.
    const packageName = 'com.everyonecode.releasegenerated'; await adb('debug-permission-reinstall', ['install', '-r', resolve(samples.generated.root, recovered.artifact.path)]); const granted = await adb('debug-run-as-restored', ['shell', 'run-as', packageName, 'id']); assert.match(granted.output, /uid=/); await save('android-permission-recovery.json', { result: 'passed', releaseRunAs: 'refused', recoveredDebugRunAs: 'granted', scope: 'Android real debug/release package permission; physical USB authorization not exercised' });
    await adb('owned-device-disconnect', ['emu', 'kill']); await stop(emulator); emulator = undefined; await until(async () => !(await discover()).devices.some(d => d.serial === serial), 30000, 'Owned emulator disconnect'); await save('device-disconnected.json', await discover()); await boot(); await save('device-reconnected.json', await discover());
    checks.push({ name: 'desktop-device-selection-to-Dart', result: 'passed', evidence: [resolve(output, 'generated-selected-Dart.json'), resolve(output, 'imported-selected-Dart.json')] }, { name: 'real-form-request-and-backend-result', result: 'passed', evidence: [resolve(output, 'business-durable-ledger.json'), resolve(output, 'generated-real-request.json'), resolve(output, 'imported-real-request.json')] }, { name: 'device-disconnect-and-reconnect', result: 'passed', evidence: [resolve(output, 'device-disconnected.json'), resolve(output, 'device-reconnected.json')] }, { name: 'native-build-failure-and-permission-recovery', result: 'passed', evidence: [resolve(output, 'intentional-compile-failure-result.json'), resolve(output, 'compile-recovery-result.json'), resolve(output, 'android-permission-recovery.json')] }, { name: 'debug-APK-hash-and-install-target', result: 'passed', evidence: [resolve(output, 'generated-instrumented-debug-apk.json'), resolve(output, 'imported-instrumented-debug-apk.json')] }, { name: 'release-APK-without-debug-bridge', result: 'passed', evidence: [resolve(output, 'generated-release-apk.json'), resolve(output, 'imported-release-apk.json')] });
  }
} catch (error) { failure = error; console.error(String(error)); if (page) { const p = resolve(output, 'failure-desktop.png'); await page.screenshot({ path: p }).then(() => files.add(p)).catch(() => {}); } }
finally {
  if (app) {
    const processHandle = app.process(); const closing = app.close().catch(() => {});
    await Promise.race([closing, new Promise(accept => { const timer = setTimeout(accept, 20000); timer.unref(); })]);
    await stop(processHandle);
  }
  if (emulator) { await adb('final-native-logcat', ['logcat', '-d'], false).catch(() => {}); await screenshot('final').catch(() => {}); await stop(emulator); }
  if (business) await stop(business);
  for (const [name, text] of [['emulator.log', emulatorLog.replace(/(androidboot\.qemu\.adb\.pubkey=)[^\r\n]+/g, '$1[omitted]')], ['business.log', businessLog]]) { const p = resolve(output, name); await writeFile(p, redactLog(text)); files.add(p); }
  const after = before ? await fingerprints() : undefined; const frozen = before ? JSON.stringify(before) === JSON.stringify(after) : null; if (frozen === false && !failure) failure = new Error('Relevant product source changed during native acceptance; rerun current sources');
  if (before) await save('sources-after.json', after);
  const manifest = []; for (const path of files) manifest.push({ path, sha256: sha(await readFile(path)) });
  const result = { format: 'everyonecode.android-native-acceptance', schemaVersion: 1, scopeId: 'windows-web-android-v1', recordedAt: new Date().toISOString(), result: failure ? 'failed' : args.includes('--prepare') ? 'not_run' : 'passed', nativeAndroid: !args.includes('--prepare'), sandboxed: !args.includes('--prepare'), releaseReady: false, evidenceDirectory: output, sources: before ?? [], files: manifest, checks, sourceFrozen: frozen, error: failure ? String(failure) : undefined, limitations: ['API36 x86_64 native AVD; physical ARM64/USB authorization and native-plugin network not exercised', 'Release APK uses isolated acceptance/debug signing; no production signing or distribution claim', 'Apple scope suspended; no Apple acceptance performed'] };
  await writeFile(resolve(output, 'native-acceptance.json'), JSON.stringify(result, null, 2) + '\n');
  if (!failure && !args.includes('--prepare')) { assert.equal(checks.length, 8); await writeFile(resolve(root, 'artifacts/evidence/T028/native-acceptance.json'), JSON.stringify(result, null, 2) + '\n'); }
  console.log(JSON.stringify({ result: result.result, output, checks: checks.length, sourceFrozen: frozen }));
}
if (failure) process.exitCode = 1;
