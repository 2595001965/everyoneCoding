import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile, access, readdir, realpath, copyFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { _electron } from 'playwright';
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
  const r = await run(powershell, ['-NoProfile', '-NonInteractive', '-Command', registryScript], { echo: false, env: { ...process.env, T044_REG_PRODUCT: productKey, T044_REG_UNINSTALL: uninstallKey } });
  assert.equal(r.exitCode, 0); return JSON.parse(r.output.trim());
}
const before = await registration();
assert.equal(before.productExists, false, 'An existing user installation must never be replaced by this test');
assert.equal(before.uninstallExists, false); assert.equal(before.shortcutExists, false);
const directory = await mkdtemp(resolve(root, 'artifacts/runtime/T044-installed-'));
// A Low-labelled source checkout is not a normal application installation
// directory. Install and run in place, with no relocation or sandbox fallback.
const applicationRoot = await realpath(await mkdtemp(resolve(process.env.LOCALAPPDATA, 'EC44-')));
const install = resolve(applicationRoot, 'installed'), data = resolve(directory, 'userData');
const project = resolve(directory, 'source-project'); await mkdir(project); await writeFile(resolve(project, 'keep.ts'), 'export const userSource = "preserve";\n');
const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: data }; delete env.ELECTRON_RUN_AS_NODE;
const results = []; let app, page;
const initialExe = resolve(initial.output, initial.manifest.file);
async function until(work, timeout = 120000) { const start = Date.now(); while (Date.now() - start < timeout) { if (await work()) return; await new Promise(r => setTimeout(r, 100)); } throw Error('Native installation did not reach expected state'); }
async function exists(path) { try { await access(path); return true; } catch (e) { if (e.code === 'ENOENT') return false; throw e; } }
async function native(exe, args, name) {
  const r = await run(exe, args, { echo: false, timeout: 180000, env });
  await writeFile(resolve(out, name + '.json'), JSON.stringify({ command: r.command, exitCode: r.exitCode, output: r.output }, null, 2)); return r;
}
async function launch() {
  app = await _electron.launch({ executablePath: resolve(install, 'EveryoneCode.exe'), args: [], env, cwd: applicationRoot, timeout: 30000 });
  page = await app.firstWindow(); await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor();
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setSize(1440, 1000); w.showInactive(); });
  const path = await app.evaluate(({ app }) => app.getAppPath()); assert.equal(path.toLowerCase(), resolve(install, 'resources/app').toLowerCase());
  const sandbox = await app.evaluate(({ app }) => app.getAppMetrics().filter(p => p.type === 'Tab').every(p => p.sandboxed)); assert.equal(sandbox, true);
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
  const view = await page.evaluate(() => window.everyonecode.storage());
  const created = await page.evaluate(c => window.everyonecode.storage(c), storageCommand(view.scope, { action: 'create-project', name: '安装升级保留项目' })); assert.equal(created.ok, true); const scope = created.value.scope;
  const memory = await page.evaluate(c => window.everyonecode.memory(c), command(scope, 'memory.execute', { action: 'create', category: 'project', name: '安装升级记忆', body: '原安装的真实持久记忆', objects: [] })); assert.equal(memory.ok, true);
  const snap = await page.evaluate(c => window.everyonecode.storage(c), storageCommand(scope, { action: 'snapshot', label: '安装升级前完整快照' })); assert.equal(snap.ok, true);
  await mkdir(resolve(install, 'user-project')); await writeFile(resolve(install, 'user-project/keep.txt'), 'user-owned nested file'); await writeFile(resolve(install, 'user-note.txt'), 'user-owned root file');
  results.push({ name: 'real-install-registration-readback-original-path-sandboxed-launch-and-low-uninstaller-refusal', result: 'passed', registration: registeredInitial });

  await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false }); }, resolve(upgrade.output, 'update.json'));
  const staged = await page.evaluate(() => window.everyonecode.release({ action: 'select-update' })); assert.equal(staged.update.version, upgrade.manifest.version);
  assert.match((await page.evaluate(() => window.everyonecode.release({ action: 'install-update' }))).message, /已取消更新/);
  // Capture the trusted spawn boundary under Playwright's debugger, then run
  // that exact real installer after the debugger detaches. File/registry/data
  // verification remains native; this does not claim an unobserved auto-update.
  await app.evaluate(({ dialog }, recordPath) => {
    const child = process.getBuiltinModule('child_process'); const { syncBuiltinESMExports } = process.getBuiltinModule('module'); const fs = process.getBuiltinModule('fs'); const events = process.getBuiltinModule('events');
    child.spawn = (exe, args, options) => { fs.writeFileSync(recordPath, JSON.stringify({ exe, args, options })); const pending = new events.EventEmitter(); pending.unref = () => {}; queueMicrotask(() => pending.emit('spawn')); return pending; };
    syncBuiltinESMExports(); dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
  }, resolve(out, 'requested-installer-handoff.json'));
  const requested = await page.evaluate(() => window.everyonecode.release({ action: 'install-update' })); assert.match(requested.message, /停止任务并备份/);
  await until(() => exists(resolve(out, 'requested-installer-handoff.json')));
  const handoff = JSON.parse(await readFile(resolve(out, 'requested-installer-handoff.json')));
  assert.deepEqual(handoff.args, ['/D=' + install]); assert.equal(handoff.options.detached, true);
  assert.ok(!handoff.exe.toLowerCase().startsWith(data.toLowerCase() + '\\'), 'Installer cache must not inherit a user-selected Low data directory');
  assert.equal(createHash('sha256').update(await readFile(handoff.exe)).digest('hex'), upgrade.manifest.sha256);
  await app.close().catch(() => {}); app = undefined;
  assert.equal(JSON.parse(await readFile(resolve(data, 'release/session.json'))).clean, true);
  const preBackups = await readdir(resolve(data, 'release/backups')); assert.ok(preBackups.length > 0);
  assert.equal((await native(handoff.exe, ['/S', ...handoff.args], 'native-update-from-product-cache')).exitCode, 0);
  const registeredUpgrade = await checkRegistered(upgrade.manifest.version);
  await launch(); assert.equal((await page.evaluate(() => window.everyonecode.release({ action: 'status' }))).version, upgrade.manifest.version);
  const selected = await page.evaluate(c => window.everyonecode.storage(c), storageCommand((await page.evaluate(() => window.everyonecode.storage())).scope, { action: 'select-scope', scope })); assert.equal(selected.ok, true);
  const records = await page.evaluate(() => window.everyonecode.storage()); assert.ok(records.records.some(r => r.entity.name === '安装升级记忆' && r.entity.body === '原安装的真实持久记忆')); assert.equal(records.snapshots.length, 1);
  const backups = await readdir(resolve(data, 'release/backups')); assert.ok(backups.length > preBackups.length);
  for (const b of backups) assert.ok(JSON.parse(await readFile(resolve(data, 'release/backups', b, 'backup.json'))).files.some(f => f.path === 'storage/everyonecode.sqlite'));
  await page.screenshot({ path: resolve(out, 'installed-upgraded.png') }); await app.close(); app = undefined;
  results.push({ name: 'real-product-stage-cancel-confirm-quiesce-backup-and-native-upgrade-cache', result: 'passed', registration: registeredUpgrade, preBackups, backups, automationBoundary: 'Dialogs and spawn captured under debugger; exact verified staged installer/argv executed afterwards with /S; automatic process handoff without debugger separately unverified' });

  assert.equal((await native(resolve(install, 'Uninstall EveryoneCode.exe'), ['/S', '_?=' + install], 'native-uninstall')).exitCode, 0);
  assert.equal(await exists(resolve(install, 'EveryoneCode.exe')), false); assert.deepEqual(await registration(), before);
  assert.equal(await readFile(resolve(install, 'user-project/keep.txt'), 'utf8'), 'user-owned nested file'); assert.equal(await readFile(resolve(install, 'user-note.txt'), 'utf8'), 'user-owned root file');
  await access(resolve(data, 'storage/everyonecode.sqlite')); assert.equal(await readFile(resolve(project, 'keep.ts'), 'utf8'), 'export const userSource = "preserve";\n');
  results.push({ name: 'real-uninstall-removes-registration-shortcut-and-payload-preserves-user-data', result: 'passed' });
  const report = { result: 'passed', installationAcceptance: 'passed-on-current-host-clean-environment-not-run', nativeInstalledPathLaunch: { result: 'passed', relocated: false, sandboxed: true }, productInstallerHandoff: { result: 'partial', reason: 'Staging, confirmation, quiesce, backup and exact native install validated; automatic handoff without debugger not_run' }, recordedAt: new Date().toISOString(), directory, install, userData: data, results, cleanWindowsVM: 'not_run', publicSigning: 'not_run' };
  await writeFile(resolve(out, 'installer-reliability.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report));
} catch (e) {
  await writeFile(resolve(out, 'installer-failure.json'), JSON.stringify({ message: String(e), directory, install, results, registration: await registration() }, null, 2));
  if (page && !page.isClosed()) await page.screenshot({ path: resolve(out, 'installer-failure.png'), timeout: 5000 }).catch(() => {}); throw e;
} finally { await app?.close().catch(() => {}); }
