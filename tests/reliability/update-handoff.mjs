// Native acceptance driver. Operate the real file picker and confirmation in
// the visible client, then close the automatically restarted client. This does
// not attach a debugger, inject dialogs or replace process dispatch.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile, readdir, access, realpath, appendFile } from 'node:fs/promises';
import { resolve, dirname, basename } from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { MemoryCenter } from '../../packages/memory/dist/index.js';
import { ReleaseUpdate } from '../../apps/desktop/dist/node/release-update.js';
import { root, run } from '../../tooling/process.mjs';

const out = resolve(process.env.EVERYONECODE_EVIDENCE_DIR ?? 'artifacts/evidence/T044/native-handoff'); await mkdir(out, { recursive: true });
const initial = JSON.parse(await readFile(process.env.T044_INITIAL_PACKAGE));
const upgrade = JSON.parse(await readFile(process.env.T044_UPGRADE_PACKAGE));
const args = process.argv.slice(2);
assert.ok(!args.length || args.length === 2 && args[0] === '--resume-fixture', 'Usage: update-handoff.mjs [--resume-fixture fixture.json]');
const resumed = args.length ? JSON.parse(await readFile(args[1])) : undefined;
if (resumed) {
  assert.ok(resolve(resumed.directory).startsWith(resolve(root, 'artifacts/runtime/T044-handoff-')));
  assert.equal(resumed.userData, resolve(resumed.directory, 'userData'));
  assert.equal(basename(resumed.install), 'installed');
  assert.ok(basename(dirname(resumed.install)).startsWith('EC44H-'));
  assert.equal(await realpath(resumed.install), resumed.install);
}
const directory = resumed?.directory ?? await mkdtemp(resolve(root, 'artifacts/runtime/T044-handoff-'));
const applicationRoot = resumed ? dirname(resumed.install) : await realpath(await mkdtemp(resolve(process.env.LOCALAPPDATA, 'EC44H-')));
const install = resolve(applicationRoot, 'installed'), data = resolve(directory, 'userData');
const exe = resolve(install, 'EveryoneCode.exe'), ps = resolve(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
const env = { ...process.env, EVERYONECODE_USER_DATA: data, T044_HANDOFF_INSTALL: install }; delete env.ELECTRON_RUN_AS_NODE; delete env.EVERYONECODE_AUTOMATED;
const checks = []; let child;
const hash = async path => createHash('sha256').update(await readFile(path)).digest('hex');
async function until(work, label, timeout = 300000) { const start = Date.now(); while (Date.now() - start < timeout) { if (await work()) return; await new Promise(r => setTimeout(r, 300)); } throw Error('Timed out: ' + label); }
async function exists(path) { try { await access(path); return true; } catch (e) { if (e.code === 'ENOENT') return false; throw e; } }
async function powershell(script) { const r = await run(ps, ['-NoProfile', '-NonInteractive', '-Command', script], { env, echo: false }); assert.equal(r.exitCode, 0, r.output); return r.output.trim(); }
async function registration() { return JSON.parse(await powershell("$p=Get-ItemProperty -LiteralPath 'HKCU:\\Software\\EveryoneCode\\Internal' -ErrorAction SilentlyContinue; $u=Get-ItemProperty -LiteralPath 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\EveryoneCodeInternal' -ErrorAction SilentlyContinue; [pscustomobject]@{exists=($null -ne $p);uninstall=($null -ne $u);dir=$p.InstallDir;version=$u.DisplayVersion;shortcut=(Test-Path -LiteralPath (Join-Path ([Environment]::GetFolderPath('Programs')) 'EveryoneCode Internal.lnk'))}|ConvertTo-Json -Compress")); }
async function processes() { return JSON.parse(await powershell("$target=Join-Path $env:T044_HANDOFF_INSTALL 'EveryoneCode.exe'; ConvertTo-Json -InputObject @((Get-CimInstance Win32_Process -Filter \"Name='EveryoneCode.exe'\") | Where-Object {$_.ExecutablePath -eq $target} | Select-Object ProcessId,ParentProcessId,ExecutablePath,CommandLine) -Compress")); }
async function native(file, args, name) { const r = await run(file, args, { env, echo: false, timeout: 120000 }); await writeFile(resolve(out, name + '.json'), JSON.stringify(r, null, 2)); return r; }
const registeredBefore = await registration();
const before = resumed ? { exists: false, uninstall: false, dir: null, version: null, shortcut: false } : registeredBefore;
if (resumed) {
  assert.equal(registeredBefore.dir?.toLowerCase(), install.toLowerCase(), 'Resume only this exact test installation');
  assert.equal(registeredBefore.version, initial.manifest.version);
  assert.equal(registeredBefore.exists && registeredBefore.uninstall && registeredBefore.shortcut, true);
  assert.equal((await processes()).length, 0, 'Close the previous test client before resuming');
  assert.equal(await exists(resolve(data, 'release/update-attempt.json')), false, 'An already dispatched or unknown update requires reconciliation, not replay');
} else { assert.equal(before.exists, false, 'Refuse to replace any existing installation'); assert.equal(before.uninstall, false); assert.equal(before.shortcut, false); }
try {
  if (!resumed) {
  assert.equal((await native(resolve(initial.output, initial.manifest.file), ['/S', '/D=' + install], 'install')).exitCode, 0);
  const originalHash = await hash(resolve(install, 'resources/app/package.json'));
  assert.equal((await native(resolve(upgrade.output, upgrade.manifest.file), ['/S', '/ECPID=' + process.pid, '/D=' + install], 'unrelated-parent')).exitCode, 23);
  assert.equal(await hash(resolve(install, 'resources/app/package.json')), originalHash);
  // Actual matching executable kept alive: native wait must time out without
  // replacing any files or registration. This probe is never called a GUI run.
  const waitScript = resolve(directory, 'wait.mjs'); await writeFile(waitScript, 'setInterval(() => {}, 1000);\n');
  const waiting = spawn(exe, [waitScript], { env: { ...env, ELECTRON_RUN_AS_NODE: '1' }, windowsHide: true, stdio: 'ignore' });
  try {
    await new Promise((accept, reject) => { waiting.once('spawn', accept); waiting.once('error', reject); });
    assert.equal((await native(resolve(upgrade.output, upgrade.manifest.file), ['/S', '/ECPID=' + waiting.pid, '/D=' + install], 'live-parent-timeout')).exitCode, 23);
    assert.equal(await hash(resolve(install, 'resources/app/package.json')), originalHash);
    assert.equal((await registration()).version, initial.manifest.version);
  } finally { waiting.kill(); await new Promise(accept => { if (waiting.exitCode !== null || waiting.signalCode !== null) accept(); else waiting.once('exit', accept); }); }
  checks.push('real-unrelated-parent-rejected-and-matching-live-parent-timeout-before-payload-or-registration-mutation');
  }
  const store = new LocalStore(resolve(data, 'storage/everyonecode.sqlite'));
  const identityId = resumed ? store.identities().find(i => i.name === '原生更新验收身份')?.id : store.createIdentity('原生更新验收身份').ref.stableId;
  assert.ok(identityId);
  const project = resumed ? store.projects(identityId).find(p => p.name === '原生更新保留项目') : store.createProject(identityId, '原生更新保留项目');
  assert.ok(project);
  const scope = { identityId, projectId: project.ref.stableId };
  const memory = resumed ? store.list(scope).find(r => r.entity.ref.kind === 'memory' && r.entity.name === '原生交接保留记忆')?.entity : new MemoryCenter(store).execute(scope, { action: 'create', category: 'project', name: '原生交接保留记忆', body: '真实进程升级后仍须保留此记忆', objects: [] }).current.memory;
  assert.ok(memory); assert.equal(memory.body, '真实进程升级后仍须保留此记忆');
  const snapshot = resumed ? store.snapshots(scope).find(s => s.label === '原生交接前完整快照') : store.snapshot(scope, '原生交接前完整快照');
  assert.ok(snapshot); store.close();
  if (resumed) { assert.equal(await readFile(resolve(install, 'user-source/preserve.ts'), 'utf8'), 'export const preserve = true;\n'); checks.push('resumed-exact-existing-fixture-project-memory-snapshot-and-extra-source-without-reseeding'); }
  else { await mkdir(resolve(install, 'user-source')); await writeFile(resolve(install, 'user-source/preserve.ts'), 'export const preserve = true;\n'); }
  child = spawn(exe, [], { env, cwd: applicationRoot, windowsHide: false, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '', exitCode;
  const log = b => { output += b; void appendFile(resolve(out, 'native-client.log'), b).catch(() => {}); };
  child.stdout.on('data', log); child.stderr.on('data', log); child.once('exit', code => { exitCode = code; });
  const fixture = { recordedAt: new Date().toISOString(), directory, install, userData: data, initialPid: child.pid, upgradeManifest: resolve(upgrade.output, 'update.json'), mainDebugger: false, dialogOverrides: false, spawnOverrides: false, ...(resumed ? { resumedFrom: resolve(args[1]) } : {}) };
  await writeFile(resolve(out, 'fixture.json'), JSON.stringify(fixture, null, 2));
  console.log('NATIVE_UI_READY ' + JSON.stringify(fixture));
  const attemptFile = resolve(data, 'release/update-attempt.json');
  await until(async () => { if (exitCode !== undefined) throw Error('Initial client exited before update confirmation: ' + exitCode); return exists(attemptFile); }, 'actual UI confirmation', 600000);
  let attempt;
  await until(async () => { attempt = JSON.parse(await readFile(attemptFile)); return attempt.phase === 'installer-started' || attempt.phase === 'failed'; }, 'native handoff acknowledgement');
  assert.equal(attempt.phase, 'installer-started'); assert.equal(attempt.pid, child.pid);
  assert.equal(await hash(attempt.executable), upgrade.manifest.sha256);
  assert.equal((await readFile(attempt.executable + '.handoff-ready.txt', 'utf8')).trim(), `${child.pid}\r\n${upgrade.manifest.version}`);
  await until(async () => exitCode !== undefined, 'original main process exit'); assert.equal(exitCode, 0);
  assert.equal(JSON.parse(await readFile(resolve(data, 'release/session.json'))).clean, true);
  await until(async () => {
    if (await exists(attempt.executable + '.install-error.txt')) throw Error('Native installer failed: ' + await readFile(attempt.executable + '.install-error.txt', 'utf8'));
    return exists(attempt.executable + '.install-result.txt');
  }, 'actual installer completion', 180000);
  await until(async () => (await processes()).some(p => !p.CommandLine.includes('--type=') && p.ProcessId !== child.pid), 'native automatically restarted main process', 120000);
  const observed = await processes();
  const restarted = observed.filter(p => !p.CommandLine.includes('--type=')); assert.equal(restarted.length, 1); assert.notEqual(restarted[0].ProcessId, child.pid);
  assert.equal(observed.some(p => /--inspect|--remote-debugging|--no-sandbox/.test(p.CommandLine)), false);
  assert.equal((await registration()).version, upgrade.manifest.version);
  const status = await new ReleaseUpdate(resolve(data, 'release'), resolve(process.env.APPDATA, 'EveryoneCode/InstallerCache'), install).status(upgrade.manifest.version);
  assert.equal(status.state, 'installed');
  await writeFile(resolve(out, 'automatically-restarted.json'), JSON.stringify({ fixture, attempt, observed, status }, null, 2));
  console.log('NATIVE_UI_UPGRADED: read the real update outcome and preserved project/memory, then close this test client normally.');
  await until(async () => (await processes()).length === 0, 'close the upgraded test client normally', 600000);
  const session = JSON.parse(await readFile(resolve(data, 'release/session.json'))); assert.equal(session.clean, true); assert.equal(session.version, upgrade.manifest.version);
  const afterStore = new LocalStore(resolve(data, 'storage/everyonecode.sqlite'));
  try { assert.equal(afterStore.get(scope, { kind: 'memory', stableId: memory.ref.stableId }).entity.body, memory.body); assert.deepEqual(afterStore.snapshots(scope), [snapshot]); assert.equal(afterStore.projects(scope.identityId)[0].ref.stableId, scope.projectId); } finally { afterStore.close(); }
  const backups = await readdir(resolve(data, 'release/backups')); assert.ok(backups.length >= 2);
  for (const b of backups) {
    const path = resolve(data, 'release/backups', b), manifest = JSON.parse(await readFile(resolve(path, 'backup.json')));
    assert.ok(manifest.files.some(f => f.path === 'storage/everyonecode.sqlite'));
    for (const f of manifest.files) assert.equal(await hash(resolve(path, f.path)), f.sha256);
  }
  checks.push('real-file-picker-confirmation-backup-native-parent-exit-automatic-install-restart-without-debugger-and-no-replacement-of-dispatch');
  checks.push('original-project-memory-history-snapshot-and-two-complete-private-backups-preserved');
  assert.equal((await native(resolve(install, 'Uninstall EveryoneCode.exe'), ['/S', '_?=' + install], 'uninstall')).exitCode, 0);
  assert.deepEqual(await registration(), before); assert.equal(await readFile(resolve(install, 'user-source/preserve.ts'), 'utf8'), 'export const preserve = true;\n'); await access(resolve(data, 'storage/everyonecode.sqlite'));
  checks.push('native-uninstall-cleans-registration-and-preserves-source-and-user-data');
  const report = { result: 'passed', recordedAt: new Date().toISOString(), ...fixture, restartedPid: restarted[0].ProcessId, checks, status, backups, initialInstallerSha256: initial.manifest.sha256, upgradeInstallerSha256: upgrade.manifest.sha256, cleanWindows: 'not_run', physicalPowerLoss: 'not_run', signing: 'not_run' };
  await writeFile(resolve(out, 'native-update-handoff.json'), JSON.stringify(report, null, 2)); await writeFile(resolve(out, 'native-client.log'), output); console.log(JSON.stringify(report));
} catch (e) {
  await writeFile(resolve(out, 'native-update-failure.json'), JSON.stringify({ result: 'failed', message: String(e), directory, install, userData: data, checks, registration: await registration() }, null, 2)); throw e;
}
