// Complete only the read-back/uninstall phase after a timed-out UI inspection.
// This command never launches an update or replays a previous attempt.
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, readdir, access, realpath } from 'node:fs/promises';
import { resolve, dirname, basename } from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { ReleaseUpdate } from '../../apps/desktop/dist/node/release-update.js';
import { root, run } from '../../tooling/process.mjs';

assert.equal(process.argv.length, 3, 'Usage: complete-update-handoff.mjs automatically-restarted.json');
const input = resolve(process.argv[2]), observed = JSON.parse(await readFile(input));
const { fixture, attempt } = observed, { install, userData } = fixture;
assert.ok(resolve(fixture.directory).startsWith(resolve(root, 'artifacts/runtime/T044-handoff-')));
assert.equal(userData, resolve(fixture.directory, 'userData'));
assert.equal(await realpath(install), install); assert.equal(basename(install), 'installed');
assert.ok(basename(dirname(install)).startsWith('EC44H-'));
assert.equal(attempt.installDirectory, install); assert.equal(attempt.pid, fixture.initialPid); assert.equal(attempt.phase, 'installer-started');
assert.equal(fixture.mainDebugger || fixture.dialogOverrides || fixture.spawnOverrides, false);
const main = observed.observed.filter(p => !p.CommandLine.includes('--type='));
assert.equal(main.length, 1); assert.notEqual(main[0].ProcessId, fixture.initialPid);
assert.equal(observed.observed.some(p => /--inspect|--remote-debugging|--no-sandbox/.test(p.CommandLine)), false);
assert.ok(observed.observed.some(p => p.CommandLine.includes('--enable-sandbox')));
const out = resolve(process.env.EVERYONECODE_EVIDENCE_DIR ?? dirname(input), 'completion'); await mkdir(out, { recursive: true });
const hash = async path => createHash('sha256').update(await readFile(path)).digest('hex');
const ps = resolve(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
const env = { ...process.env, T044_INSTALL: install };
async function shell(script) { const r = await run(ps, ['-NoProfile', '-NonInteractive', '-Command', script], { env, echo: false }); assert.equal(r.exitCode, 0, r.output); return JSON.parse(r.output.trim()); }
async function registration() { return shell("$p=Get-ItemProperty -LiteralPath 'HKCU:\\Software\\EveryoneCode\\Internal' -ErrorAction SilentlyContinue;$u=Get-ItemProperty -LiteralPath 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\EveryoneCodeInternal' -ErrorAction SilentlyContinue;[pscustomobject]@{exists=($null -ne $p);uninstall=($null -ne $u);dir=$p.InstallDir;version=$u.DisplayVersion;shortcut=(Test-Path -LiteralPath (Join-Path ([Environment]::GetFolderPath('Programs')) 'EveryoneCode Internal.lnk'))}|ConvertTo-Json -Compress"); }
assert.equal(await shell("$p=@(Get-CimInstance Win32_Process -Filter \"Name='EveryoneCode.exe'\"|Where-Object {$_.ExecutablePath -eq (Join-Path $env:T044_INSTALL 'EveryoneCode.exe')});$p.Count|ConvertTo-Json"), 0, 'Close the upgraded client normally before completing');
const registered = await registration(); assert.equal(registered.dir, install); assert.equal(registered.version, attempt.version);
const manifest = JSON.parse(await readFile(attempt.executable + '.json'));
assert.equal(await hash(attempt.executable), manifest.sha256); assert.equal(manifest.version, attempt.version);
assert.deepEqual(JSON.parse(await readFile(resolve(userData, 'release/update-attempt.json'))), attempt);
const status = await new ReleaseUpdate(resolve(userData, 'release'), dirname(attempt.executable), install).status(attempt.version); assert.equal(status.state, 'installed');
const session = JSON.parse(await readFile(resolve(userData, 'release/session.json'))); assert.equal(session.clean, true); assert.equal(session.version, attempt.version);
const backups = await readdir(resolve(userData, 'release/backups')); assert.equal(backups.length, 2);
function inspect(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    assert.equal(db.prepare('PRAGMA quick_check').get().quick_check, 'ok');
    const entries = db.prepare('SELECT json FROM entries ORDER BY id').all().map(r => JSON.parse(r.json));
    const project = entries.find(e => e.ref.kind === 'project' && e.name === '原生更新保留项目'); assert.ok(project);
    const memory = entries.find(e => e.ref.kind === 'memory' && e.name === '原生交接保留记忆'); assert.ok(memory);
    assert.equal(memory.body, '真实进程升级后仍须保留此记忆'); assert.equal(memory.ref.version, 1);
    assert.equal(memory.ref.projectId, project.ref.stableId);
    const history = db.prepare('SELECT json FROM history WHERE stable_id=? ORDER BY version').all(memory.ref.stableId).map(r => JSON.parse(r.json)); assert.deepEqual(history, [memory]);
    const snapshots = db.prepare('SELECT * FROM snapshots').all(); assert.equal(snapshots.length, 1); assert.equal(snapshots[0].label, '原生交接前完整快照');
    return { project, memory, history, snapshots: snapshots.map(s => ({ ...s })) };
  } finally { db.close(); }
}
const data = inspect(resolve(userData, 'storage/everyonecode.sqlite')), checkedBackups = [];
for (const name of backups) {
  const dir = resolve(userData, 'release/backups', name), backup = JSON.parse(await readFile(resolve(dir, 'backup.json')));
  for (const f of backup.files) assert.equal(await hash(resolve(dir, f.path)), f.sha256);
  const restored = inspect(resolve(dir, 'storage/everyonecode.sqlite')); assert.deepEqual(restored, data);
  checkedBackups.push({ name, files: backup.files.length, sourceCodeIncluded: backup.sourceCodeIncluded });
}
const uninstall = await run(resolve(install, 'Uninstall EveryoneCode.exe'), ['/S', '_?=' + install], { env, echo: false }); await writeFile(resolve(out, 'native-uninstall.json'), JSON.stringify(uninstall, null, 2)); assert.equal(uninstall.exitCode, 0);
const after = await registration(); assert.equal(after.exists || after.uninstall || after.shortcut, false);
assert.equal(await readFile(resolve(install, 'user-source/preserve.ts'), 'utf8'), 'export const preserve = true;\n'); await access(resolve(userData, 'storage/everyonecode.sqlite')); assert.deepEqual(inspect(resolve(userData, 'storage/everyonecode.sqlite')), data);
const result = { result: 'passed', task: 'T044', recordedAt: new Date().toISOString(), originalObservation: input, fixture, attempt, status, mainPid: main[0].ProcessId, cleanSession: session, manifestSha256: manifest.sha256, checkedBackups, projectId: data.project.ref.stableId, memoryId: data.memory.ref.stableId, checks: ['actual-native-handoff-install-and-automatic-restart-observation-verified', 'native-installed-version-and-outcome-match', 'clean-shutdown-project-memory-history-snapshot-and-two-verified-backups-preserved', 'native-uninstall-registration-shortcut-cleaned-extra-source-and-user-data-preserved'], updateReplayed: false, nativeUninstallExitCode: 0, cleanWindows: 'not_run', signing: 'not_run', physicalPowerLoss: 'not_run' };
await writeFile(resolve(out, 'native-update-handoff.json'), JSON.stringify(result, null, 2)); console.log(JSON.stringify(result));
