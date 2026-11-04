// Historical partial acceptance harness; retained as evidence in version history.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile, access, readdir, realpath, cp } from 'node:fs/promises';
import { resolve } from 'node:path';
import { _electron } from 'playwright';
import { root, run } from '../../tooling/process.mjs';
import { storageCommand } from '../../packages/storage/dist/service.js';
import { createStableId } from '../../packages/domain/dist/index.js';
const out = resolve(process.env.EVERYONECODE_EVIDENCE_DIR ?? 'artifacts/evidence/T044/installer'); await mkdir(out, { recursive: true });
const initial = JSON.parse(await readFile(process.env.T044_INITIAL_PACKAGE)); const upgrade = JSON.parse(await readFile(process.env.T044_UPGRADE_PACKAGE));
const registryProbe = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "@(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -in @('EveryoneCode','EveryoneCode Internal') }).Count"], { echo: false });
assert.equal(registryProbe.exitCode, 0); assert.equal(registryProbe.output.trim(), '0', 'An existing user installation must never be replaced by this test');
const directory = await mkdtemp(resolve(root, 'artifacts/runtime/T044-installed-'));
if (!process.env.LOCALAPPDATA) throw Error('Per-user Windows application directory unavailable');
const install = resolve(directory, 'installed'), data = resolve(directory, 'userData'); const project = resolve(directory, 'source-project'); await mkdir(project); await writeFile(resolve(project, 'keep.ts'), 'export const userSource = "preserve";\n');
let app, page, nativeInstalledPathLaunch = { result: 'not_run' }; const results = [];
const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: data }; delete env.ELECTRON_RUN_AS_NODE;
async function until(work, timeout = 120000) { const start = Date.now(); while (Date.now() - start < timeout) { try { if (await work()) return; } catch { /* installer is still replacing payload */ } await new Promise(r => setTimeout(r, 300)); } throw Error('Installer did not reach expected real disk state'); }
async function launch() {
  let execution = install;
  if (nativeInstalledPathLaunch.result === 'not_run') {
    const probe = await run(resolve(install, 'EveryoneCode.exe'), [], { env, echo: false, timeout: 5000 });
    await writeFile(resolve(out, 'native-installed-path-probe.json'), JSON.stringify({ command: probe.command, exitCode: probe.exitCode, output: probe.output }, null, 2));
    nativeInstalledPathLaunch = probe.output.includes('EveryoneCode desktop ready') ? { result: 'passed' } : { result: 'failed', nativeExitCode: probe.exitCode, reason: 'Actual native Electron cannot launch sandboxed from the installation path in the current AppX host. This does not pass installation acceptance; no --no-sandbox fallback is used.' };
  }
  if (nativeInstalledPathLaunch.result === 'failed') {
    // Continue independent installed-payload/update/data tests with the exact
    // NSIS-extracted files, copied into a host-compatible execution directory.
    // This real packaged runtime does NOT replace the failed install-path test.
    execution = await realpath(await mkdtemp(resolve(process.env.LOCALAPPDATA, 'EC44-runtime-')));
    await cp(install, execution, { recursive: true });
    await writeFile(resolve(out, 'runtime-relocation.json'), JSON.stringify({ execution, install, data }, null, 2));
  }
  app = await _electron.launch({ executablePath: resolve(execution, 'EveryoneCode.exe'), args: [], env, cwd: directory, timeout: 30000 });
  page = await app.firstWindow(); await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor();
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setSize(1440, 1000); w.showInactive(); });
  results.push({ name: 'packaged-runtime-launch', result: 'passed', execution, installedPath: install, relocated: execution !== install });
}
function command(scope, name, payload) { return { protocolVersion: { major: 1, minor: 0 }, name, commandId: createStableId(), correlation: { requestId: createStableId() }, issuedAt: new Date().toISOString(), ...scope, payload }; }
try {
  const initialExe = resolve(initial.output, initial.manifest.file);
  const installResult = await run(initialExe, ['/S', '/D=' + install], { echo: false, timeout: 180000 }); await writeFile(resolve(out, 'native-install.json'), JSON.stringify({ command: installResult.command, exitCode: installResult.exitCode }, null, 2));
  if (installResult.exitCode !== 0) {
    const failure = await readFile(initialExe + '.install-error.txt', 'utf8').catch(() => 'Native installer did not produce a complete receipt');
    await writeFile(resolve(out, 'installer-reliability.json'), JSON.stringify({ result: 'failed', installationAcceptance: 'failed-before-installed-runtime-acceptance', nativeInstall: { result: 'failed', exitCode: installResult.exitCode, detail: failure }, nativeInstalledPathLaunch: { result: 'not_run', reason: 'This final installer did not finish; earlier installation-path native launch failure remains in T044 evidence' }, directory, install, userData: data, results }, null, 2));
  }
  assert.equal(installResult.exitCode, 0);
  await until(async () => { await access(resolve(install, 'EveryoneCode.exe')); return JSON.parse(await readFile(resolve(install, 'resources/app/package.json'))).version === initial.manifest.version; });
  await launch(); const status = await page.evaluate(() => window.everyonecode.release({ action: 'status' })); assert.equal(status.packaged, true); assert.equal(status.version, initial.manifest.version);
  const view = await page.evaluate(() => window.everyonecode.storage());
  const created = await page.evaluate(c => window.everyonecode.storage(c), storageCommand(view.scope, { action: 'create-project', name: '安装升级保留项目' })); assert.equal(created.ok, true); const scope = created.value.scope;
  const memory = await page.evaluate(c => window.everyonecode.memory(c), command(scope, 'memory.execute', { action: 'create', category: 'project', name: '安装升级记忆', body: '原安装的真实持久记忆', objects: [] })); assert.equal(memory.ok, true);
  const snap = await page.evaluate(c => window.everyonecode.storage(c), storageCommand(scope, { action: 'snapshot', label: '安装升级前完整快照' })); assert.equal(snap.ok, true);
  await mkdir(resolve(install, 'user-project')); await writeFile(resolve(install, 'user-project/keep.txt'), 'user-owned nested file'); await writeFile(resolve(install, 'user-note.txt'), 'user-owned root file');
  results.push({ name: 'real-nsis-payload-and-packaged-first-run', result: 'passed', version: status.version, appPath: await app.evaluate(({ app }) => app.getAppPath()), nativeInstalledPathLaunch });
  await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false }); }, resolve(upgrade.output, 'update.json'));
  const staged = await page.evaluate(() => window.everyonecode.release({ action: 'select-update' })); assert.equal(staged.update.version, upgrade.manifest.version);
  const requested = await page.evaluate(() => window.everyonecode.release({ action: 'install-update' })); assert.match(requested.message, /已取消更新/);
  await app.close(); app = undefined;
  // Native installation and version-transition backup are independently
  // reproducible despite this host's failed installed-path runtime launch.
  // Product handoff/automatic installer execution remains explicitly unpassed.
  const upgradeResult = await run(resolve(upgrade.output, upgrade.manifest.file), ['/S', '/D=' + install], { echo: false, timeout: 180000 });
  await writeFile(resolve(out, 'native-upgrade.json'), JSON.stringify({ command: upgradeResult.command, exitCode: upgradeResult.exitCode }, null, 2)); assert.equal(upgradeResult.exitCode, 0);
  await until(async () => JSON.parse(await readFile(resolve(install, 'install-ready.json'))).version === upgrade.manifest.version && JSON.parse(await readFile(resolve(install, 'resources/app/package.json'))).version === upgrade.manifest.version);
  await launch(); const upgraded = await page.evaluate(() => window.everyonecode.release({ action: 'status' })); assert.equal(upgraded.version, upgrade.manifest.version); assert.equal(upgraded.packaged, true);
  const selected = await page.evaluate(c => window.everyonecode.storage(c), storageCommand((await page.evaluate(() => window.everyonecode.storage())).scope, { action: 'select-scope', scope })); assert.equal(selected.ok, true);
  const records = await page.evaluate(() => window.everyonecode.storage()); assert.ok(records.records.some(r => r.entity.name === '安装升级记忆' && r.entity.body === '原安装的真实持久记忆')); assert.equal(records.snapshots.length, 1);
  const backups = await readdir(resolve(data, 'release/backups')); assert.ok(backups.length >= 1); for (const b of backups) { const receipt = JSON.parse(await readFile(resolve(data, 'release/backups', b, 'backup.json'))); assert.ok(receipt.files.some(f => f.path === 'storage/everyonecode.sqlite')); }
  assert.equal(await readFile(resolve(install, 'user-project/keep.txt'), 'utf8'), 'user-owned nested file'); assert.equal(await readFile(resolve(install, 'user-note.txt'), 'utf8'), 'user-owned root file');
  await page.screenshot({ path: resolve(out, 'installed-upgraded.png') }); await app.close(); app = undefined;
  results.push({ name: 'real-update-staging-confirmation-cancel-independent-nsis-upgrade-version-backup-and-packaged-data-retention', result: 'passed', from: initial.manifest.version, to: upgraded.version, backups, nativeConfirmation: 'automated only at dialog return boundary; actual package validation, cancellation, separately invoked NSIS upgrade, startup version backup and disk/restart checks executed', productInstallerHandoff: 'not_run-complete: current-host installation-path launch remains failed; direct native upgrade does not replace this acceptance' });
  const uninstall = await run(resolve(install, 'Uninstall EveryoneCode.exe'), ['/S', '_?=' + install], { echo: false, timeout: 180000 }); assert.equal(uninstall.exitCode, 0);
  await until(async () => { try { await access(resolve(install, 'EveryoneCode.exe')); return false; } catch { return true; } });
  assert.equal(await readFile(resolve(install, 'user-project/keep.txt'), 'utf8'), 'user-owned nested file'); assert.equal(await readFile(resolve(install, 'user-note.txt'), 'utf8'), 'user-owned root file');
  await access(resolve(data, 'storage/everyonecode.sqlite')); assert.equal(await readFile(resolve(project, 'keep.ts'), 'utf8'), 'export const userSource = "preserve";\n');
  results.push({ name: 'real-uninstall-retains-data-source-and-user-files-inside-install-dir', result: 'passed', exitCode: uninstall.exitCode });
  await writeFile(resolve(out, 'installer-reliability.json'), JSON.stringify({ result: 'passed', installationAcceptance: nativeInstalledPathLaunch.result === 'passed' ? 'incomplete-clean-host-unverified' : 'failed-on-current-host', nativeInstalledPathLaunch, recordedAt: new Date().toISOString(), directory, install, userData: data, results, cleanWindowsVM: 'not_run: this is the current Windows development host with isolated installation/userData; not a clean VM', publicSigning: 'not_run: unsigned internal packages; nothing published' }, null, 2)); console.log(JSON.stringify({ result: 'passed', nativeInstalledPathLaunch, directory, results }));
} catch (e) { if (page && !page.isClosed()) await page.screenshot({ path: resolve(out, 'installer-failure.png') }).catch(() => {}); throw e; }
finally { await app?.close().catch(() => {}); }
