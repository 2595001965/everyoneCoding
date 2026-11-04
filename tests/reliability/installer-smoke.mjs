import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile, access, readdir, realpath, copyFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { launchInstalledClient } from './installed-client.mjs';
import { root, run } from '../../tooling/process.mjs';
import { storageCommand } from '../../packages/storage/dist/service.js';
import { createStableId } from '../../packages/domain/dist/index.js';

const out = resolve(process.env.EVERYONECODE_EVIDENCE_DIR ?? 'artifacts/evidence/T044/installer'); await mkdir(out, { recursive: true });
const initial = JSON.parse(await readFile(process.env.T044_INITIAL_PACKAGE));
const upgrade = JSON.parse(await readFile(process.env.T044_UPGRADE_PACKAGE));
const windows = process.env.SystemRoot ?? 'C:\\Windows';
const powershell = resolve(windows, 'System32/WindowsPowerShell/v1.0/powershell.exe');
const productKey = 'Software\\EveryoneCode\\Internal';
const uninstallKey = 'Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\EveryoneCodeInternal';
const registryScript = `
$product=Get-ItemProperty -LiteralPath ('HKCU:\\'+$env:T044_REG_PRODUCT) -ErrorAction SilentlyContinue
$uninstall=Get-ItemProperty -LiteralPath ('HKCU:\\'+$env:T044_REG_UNINSTALL) -ErrorAction SilentlyContinue
$shortcut=Join-Path ([Environment]::GetFolderPath('Programs')) 'EveryoneCode Internal.lnk'
[pscustomobject]@{productExists=($null -ne $product);installDir=$product.InstallDir;uninstallExists=($null -ne $uninstall);displayName=$uninstall.DisplayName;version=$uninstall.DisplayVersion;location=$uninstall.InstallLocation;uninstallString=$uninstall.UninstallString;icon=$uninstall.DisplayIcon;shortcutExists=(Test-Path -LiteralPath $shortcut)} | ConvertTo-Json -Compress
`;
async function registration() {
  const r = await run(powershell, ['-NoProfile', '-NonInteractive', '-Command', registryScript], { cwd: windows, echo: false, env: { ...process.env, T044_REG_PRODUCT: productKey, T044_REG_UNINSTALL: uninstallKey } });
  assert.equal(r.exitCode, 0); return JSON.parse(r.output.trim());
}
const processAudit = await run(powershell, ['-NoProfile', '-NonInteractive', '-Command', '$rows=@(Get-CimInstance Win32_Process | Where-Object {($_.Name -like "EveryoneCode*" -or $_.Name -like "*setup.exe" -or $_.Name -like "*installer*.exe" -or $_.Name -like "Un_*" -or $_.Name -like "Au_*") -and ($_.ExecutablePath -like "*EveryoneCode*" -or $_.CommandLine -like "*EC44-*" -or $_.CommandLine -like "*EveryoneCode-*-setup.exe*")} | Select-Object ProcessId,ParentProcessId,CreationDate,Name,ExecutablePath,CommandLine); ConvertTo-Json -InputObject $rows -Depth 3 -Compress'], { cwd: windows, echo: false });
assert.equal(processAudit.exitCode, 0); const preexistingProcesses = JSON.parse(processAudit.output.trim());
await writeFile(resolve(out, 'preexisting-native-processes.json'), JSON.stringify(preexistingProcesses, null, 2));
assert.deepEqual(preexistingProcesses, [], 'Finish or reconcile earlier native test processes before starting another installer run');
const before = await registration();
assert.equal(before.productExists, false, 'An existing user installation must never be replaced by this test');
assert.equal(before.uninstallExists, false); assert.equal(before.shortcutExists, false);
console.log('NATIVE_INSTALLER_STAGE existing-installation-absent');
const runtimeRoot = process.env.EVERYONECODE_TEST_RUNTIME_ROOT ?? resolve(root, 'artifacts/runtime'); await mkdir(runtimeRoot, { recursive: true });
const directory = await mkdtemp(resolve(runtimeRoot, 'T044-installed-'));
// A Low-labelled source checkout is not a normal application installation
// directory. Install and run in place, with no relocation or sandbox fallback.
const applicationRoot = await realpath(await mkdtemp(resolve(process.env.LOCALAPPDATA, 'EC44-')));
const install = resolve(applicationRoot, 'installed'), data = resolve(directory, 'userData');
const project = resolve(directory, 'source-project'); await mkdir(project); await writeFile(resolve(project, 'keep.ts'), 'export const userSource = "preserve";\n');
const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: data }; delete env.ELECTRON_RUN_AS_NODE;
const results = []; let app, page, launchCount = 0;
const initialExe = resolve(initial.output, initial.manifest.file);
console.log('NATIVE_INSTALLER_STAGE isolated-paths-ready ' + JSON.stringify({ directory, install, data }));
const timeline = [];
async function recordFiles(phase) {
  const files = [];
  for (const name of ['EveryoneCode.exe', 'Uninstall EveryoneCode.exe', 'chrome_elf.dll', 'ffmpeg.dll', 'libEGL.dll', 'libGLESv2.dll', 'vulkan-1.dll', 'resources/app/package.json']) {
    const path = resolve(install, name);
    try { const info = await stat(path); files.push({ path: name, bytes: info.size, modifiedAt: info.mtime.toISOString(), sha256: createHash('sha256').update(await readFile(path)).digest('hex') }); }
    catch (error) { files.push({ path: name, result: error.code === 'ENOENT' ? 'missing' : 'unreadable', code: error.code }); }
  }
  timeline.push({ recordedAt: new Date().toISOString(), phase, files });
  await writeFile(resolve(out, 'installed-files-timeline.json'), JSON.stringify(timeline, null, 2));
}
async function exists(path) { try { await access(path); return true; } catch (e) { if (e.code === 'ENOENT') return false; throw e; } }
async function native(exe, args, name) {
  await recordFiles('before-' + name);
  const r = await run(exe, args, { cwd: applicationRoot, echo: false, timeout: 180000, env });
  await recordFiles('after-' + name);
  await writeFile(resolve(out, name + '.json'), JSON.stringify({ command: r.command, exitCode: r.exitCode, output: r.output }, null, 2)); return r;
}
async function launch() {
  app = await launchInstalledClient({ executablePath: resolve(install, 'EveryoneCode.exe'), env, cwd: applicationRoot, evidence: out, label: 'installed-' + ++launchCount });
  let startupOutput = '';
  const capture = chunk => { startupOutput += String(chunk); };
  app.process().stdout?.on('data', capture); app.process().stderr?.on('data', capture);
  try {
    page = app.page; await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor();
  } catch (error) {
    const observed = app.observed;
    await writeFile(resolve(out, 'installed-launch-diagnostic.json'), JSON.stringify({ error: String(error), executable: resolve(install, 'EveryoneCode.exe'), pid: app.process().pid, exitCode: app.process().exitCode, observed, startupOutput }, null, 2));
    throw error;
  } finally { app.process().stdout?.off('data', capture); app.process().stderr?.off('data', capture); }
  assert.ok(app.observed.renderers.every(p => p.CommandLine.includes('--enable-sandbox')));
}
function command(scope, name, payload) { return { protocolVersion: { major: 1, minor: 0 }, name, commandId: createStableId(), correlation: { requestId: createStableId() }, issuedAt: new Date().toISOString(), ...scope, payload }; }
async function checkRegistered(version) {
  const state = await registration(); assert.equal(state.productExists, true); assert.equal(state.uninstallExists, true);
  assert.equal(state.installDir.toLowerCase(), install.toLowerCase()); assert.equal(state.location.toLowerCase(), install.toLowerCase());
  assert.equal(state.version, version); assert.equal(state.displayName, 'EveryoneCode Internal'); assert.equal(state.icon.toLowerCase(), resolve(install, 'EveryoneCode.exe').toLowerCase());
  assert.equal(state.uninstallString.toLowerCase(), '"' + resolve(install, 'Uninstall EveryoneCode.exe').toLowerCase() + '"'); assert.equal(state.shortcutExists, true); return state;
}
try {
  const lowInstaller = resolve(directory, 'low-installer.exe'); await copyFile(initialExe, lowInstaller);
  assert.equal((await run(resolve(windows, 'System32/icacls.exe'), [lowInstaller, '/setintegritylevel', 'L'], { echo: false })).exitCode, 0);
  assert.equal(createHash('sha256').update(await readFile(lowInstaller)).digest('hex'), initial.manifest.sha256);
  const lowTarget = resolve(applicationRoot, 'low-installer-target'); assert.equal((await native(lowInstaller, ['/S', '/D=' + lowTarget], 'low-installer')).exitCode, 21);
  assert.equal(await exists(lowTarget), false); assert.deepEqual(await registration(), before);
  const lowFolder = resolve(directory, 'low-target'); await mkdir(lowFolder);
  assert.equal((await run(resolve(windows, 'System32/icacls.exe'), [lowFolder, '/setintegritylevel', '(OI)(CI)L'], { echo: false })).exitCode, 0);
  assert.equal((await native(initialExe, ['/S', '/D=' + lowFolder], 'low-target')).exitCode, 22);
  assert.deepEqual(await readdir(lowFolder), []); assert.deepEqual(await registration(), before);
  results.push({ name: 'real-low-installer-and-target-rejected-without-registration-or-payload', result: 'passed' });

  assert.equal((await native(initialExe, ['/S', '/D=' + install], 'native-install')).exitCode, 0);
  assert.equal(JSON.parse(await readFile(resolve(install, 'install-ready.json'))).version, initial.manifest.version);
  const registeredInitial = await checkRegistered(initial.manifest.version);
  const lowUninstaller = resolve(directory, 'low-uninstaller.exe'); await copyFile(resolve(install, 'Uninstall EveryoneCode.exe'), lowUninstaller);
  assert.equal((await run(resolve(windows, 'System32/icacls.exe'), [lowUninstaller, '/setintegritylevel', 'L'], { echo: false })).exitCode, 0);
  assert.equal((await native(lowUninstaller, ['/S', '_?=' + install], 'low-uninstaller')).exitCode, 21);
  assert.equal(await exists(resolve(install, 'EveryoneCode.exe')), true); assert.deepEqual(await registration(), registeredInitial);
  await launch(); const status = await page.evaluate(() => window.everyonecode.release({ action: 'status' })); assert.equal(status.packaged, true); assert.equal(status.version, initial.manifest.version);
  const runningPayload = createHash('sha256').update(await readFile(resolve(install, 'resources/app/package.json'))).digest('hex');
  assert.equal((await native(resolve(upgrade.output, upgrade.manifest.file), ['/S', '/D=' + install], 'running-client-refused')).exitCode, 17);
  assert.equal(createHash('sha256').update(await readFile(resolve(install, 'resources/app/package.json'))).digest('hex'), runningPayload);
  await checkRegistered(initial.manifest.version);
  assert.match(await readFile(resolve(upgrade.output, upgrade.manifest.file + '.install-error.txt'), 'utf8'), /installer-exit=17/);
  results.push({ name: 'running-client-native-upgrade-refused-with-error-receipt-and-unchanged-payload-registration', result: 'passed' });
  const view = await page.evaluate(() => window.everyonecode.storage());
  const created = await page.evaluate(c => window.everyonecode.storage(c), storageCommand(view.scope, { action: 'create-project', name: '安装升级保留项目' })); assert.equal(created.ok, true); const scope = created.value.scope;
  const memory = await page.evaluate(c => window.everyonecode.memory(c), command(scope, 'memory.execute', { action: 'create', category: 'project', name: '安装升级记忆', body: '原安装的真实持久记忆', objects: [] })); assert.equal(memory.ok, true);
  const snap = await page.evaluate(c => window.everyonecode.storage(c), storageCommand(scope, { action: 'snapshot', label: '安装升级前完整快照' })); assert.equal(snap.ok, true);
  await mkdir(resolve(install, 'user-project')); await writeFile(resolve(install, 'user-project/keep.txt'), 'user-owned nested file'); await writeFile(resolve(install, 'user-note.txt'), 'user-owned root file');
  results.push({ name: 'real-install-registration-readback-original-path-sandboxed-launch-and-low-uninstaller-refusal', result: 'passed', registration: registeredInitial });

  console.log('NATIVE_PICKER_READY ' + JSON.stringify({ pid: app.process().pid, install, manifest: resolve(upgrade.output, 'update.json') }));
  const staged = await page.evaluate(() => window.everyonecode.release({ action: 'select-update' })); assert.equal(staged.update.version, upgrade.manifest.version);
  console.log('NATIVE_CANCEL_CONFIRMATION_READY ' + JSON.stringify({ pid: app.process().pid, install }));
  assert.match((await page.evaluate(() => window.everyonecode.release({ action: 'install-update' }))).message, /已取消更新/);
  // Real native file selection and cancel are required here. This suite verifies
  // a direct native upgrade. The separate handoff suite
  // runs the actual client without a main-process debugger or spawn override.
  await app.close(); app = undefined;
  assert.equal(JSON.parse(await readFile(resolve(data, 'release/session.json'))).clean, true);
  const preBackups = await readdir(resolve(data, 'release/backups')).catch(e => { if (e.code === 'ENOENT') return []; throw e; });
  assert.equal((await native(resolve(upgrade.output, upgrade.manifest.file), ['/S', '/D=' + install], 'native-direct-upgrade')).exitCode, 0);
  const registeredUpgrade = await checkRegistered(upgrade.manifest.version);
  await launch(); assert.equal((await page.evaluate(() => window.everyonecode.release({ action: 'status' }))).version, upgrade.manifest.version);
  const selected = await page.evaluate(c => window.everyonecode.storage(c), storageCommand((await page.evaluate(() => window.everyonecode.storage())).scope, { action: 'select-scope', scope })); assert.equal(selected.ok, true);
  const records = await page.evaluate(() => window.everyonecode.storage()); assert.ok(records.records.some(r => r.entity.name === '安装升级记忆' && r.entity.body === '原安装的真实持久记忆')); assert.equal(records.snapshots.length, 1);
  const backups = await readdir(resolve(data, 'release/backups')); assert.ok(backups.length > preBackups.length);
  for (const b of backups) assert.ok(JSON.parse(await readFile(resolve(data, 'release/backups', b, 'backup.json'))).files.some(f => f.path === 'storage/everyonecode.sqlite'));
  await page.screenshot({ path: resolve(out, 'installed-upgraded.png') }); await app.close(); app = undefined;
  results.push({ name: 'real-product-stage-cancel-and-direct-native-upgrade', result: 'passed', registration: registeredUpgrade, preBackups, backups, automationBoundary: 'Real Windows picker/cancel/Close, renderer CDP only, no main debugger or dialog override; direct native upgrade only; actual automatic handoff remains verified separately by update-handoff.mjs' });

  assert.equal((await native(resolve(install, 'Uninstall EveryoneCode.exe'), ['/S', '_?=' + install], 'native-uninstall')).exitCode, 0);
  assert.equal(await exists(resolve(install, 'EveryoneCode.exe')), false); assert.deepEqual(await registration(), before);
  assert.equal(await readFile(resolve(install, 'user-project/keep.txt'), 'utf8'), 'user-owned nested file'); assert.equal(await readFile(resolve(install, 'user-note.txt'), 'utf8'), 'user-owned root file');
  await access(resolve(data, 'storage/everyonecode.sqlite')); assert.equal(await readFile(resolve(project, 'keep.ts'), 'utf8'), 'export const userSource = "preserve";\n');
  results.push({ name: 'real-uninstall-removes-registration-shortcut-and-payload-preserves-user-data', result: 'passed' });
  const report = { result: 'passed', installationAcceptance: 'passed-on-current-host-clean-environment-not-run', nativeInstalledPathLaunch: { result: 'passed', relocated: false, sandboxed: true }, productInstallerHandoff: { result: 'partial', reason: 'Staging/cancel and direct native upgrade validated; use the separate no-debugger handoff acceptance' }, recordedAt: new Date().toISOString(), directory, install, userData: data, results, cleanWindowsVM: 'not_run', publicSigning: 'not_run' };
  await writeFile(resolve(out, 'installer-reliability.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report));
} catch (e) {
  await writeFile(resolve(out, 'installer-failure.json'), JSON.stringify({ message: String(e), directory, install, results, registration: await registration() }, null, 2));
  if (page && !page.isClosed()) await page.screenshot({ path: resolve(out, 'installer-failure.png'), timeout: 5000 }).catch(() => {}); throw e;
} finally { await app?.close().catch(() => {}); await recordFiles('after-driver-finally'); }
