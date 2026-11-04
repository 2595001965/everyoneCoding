import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, access, realpath, readdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from '../../../tooling/process.mjs';
import { loadScope, readReceipts } from '../../../tooling/release/scope.mjs';
const current = resolve(root, 'artifacts/evidence/T044/current-scope-native-2026-10-26T14-26-06-222Z'), initial = JSON.parse(await readFile(resolve(current, 'initial-package.json')));
const previous = JSON.parse(await readFile(resolve(root, 'artifacts/evidence/current/old-installed-fixture-preservation-before.json'))), old = JSON.parse(await readFile(resolve(root, previous.ownerEvidence)));
const oldInstall = old.install, profile = previous.profile, expectedOld = 'C:/Users/hdl/AppData/Local/Packages/OpenAI.Codex_2p2nqsd0c76g0/LocalCache/Local/EC44-PajTVE/installed';
const same = (a, b) => resolve(a).toLowerCase() === resolve(b).toLowerCase(), hash = bytes => createHash('sha256').update(bytes).digest('hex');
assert.ok(same(oldInstall, expectedOld)); assert.ok(same(await realpath(oldInstall), oldInstall));
const sourceBuild = JSON.parse(await readFile(resolve(initial.output, 'source-build.json'))), scope = await loadScope(), build = (await readReceipts(scope))['engineering.build'];
assert.equal(build.result, 'passed', build.reason); assert.equal(sourceBuild.sourceHash, build.sourceHash); assert.equal(sourceBuild.finalValidation.result, 'passed'); assert.equal(sourceBuild.finalValidation.runtimeResourceSourcesRechecked, true);
const installer = resolve(initial.output, initial.manifest.file); assert.equal(hash(await readFile(installer)), initial.manifest.sha256); assert.equal(initial.manifest.version, '0.1.0');
const out = resolve(current, 'installed-current-' + new Date().toISOString().replace(/[:.]/g, '-')); await mkdir(out);
const windows = process.env.SystemRoot ?? 'C:/Windows', ps = resolve(windows, 'System32/WindowsPowerShell/v1.0/powershell.exe');
const env = Object.fromEntries(['SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'PATH'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
async function powershell(code, extra = {}) { const result = await run(ps, ['-NoProfile', '-NonInteractive', '-Command', code], { env: { ...env, ...extra }, echo: false, timeout: 30000 }); assert.equal(result.exitCode, 0, result.output); return result.output.trim(); }
async function registration() { return JSON.parse(await powershell("$p=Get-ItemProperty -LiteralPath 'HKCU:\\Software\\EveryoneCode\\Internal' -ErrorAction SilentlyContinue;$u=Get-ItemProperty -LiteralPath 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\EveryoneCodeInternal' -ErrorAction SilentlyContinue;[pscustomobject]@{dir=$p.InstallDir;location=$u.InstallLocation;version=$u.DisplayVersion;name=$u.DisplayName;uninstall=$u.UninstallString;shortcut=(Test-Path -LiteralPath (Join-Path ([Environment]::GetFolderPath('Programs')) 'EveryoneCode Internal.lnk'))}|ConvertTo-Json -Compress")); }
async function originalFiles() { const files = []; for (const file of previous.files) { const bytes = await readFile(file.path), sha256 = hash(bytes); assert.equal(sha256, file.sha256, 'Original fixture data changed: ' + file.path); files.push({ ...file, sha256 }); } return files; }
async function absent(path) { try { await access(path); return false; } catch (error) { if (error.code === 'ENOENT') return true; throw error; } }
const results = [];
try {
  const before = await registration(); assert.ok(same(before.dir, oldInstall)); assert.ok(same(before.location, oldInstall)); assert.equal(before.uninstall, '"' + resolve(oldInstall, 'Uninstall EveryoneCode.exe') + '"'); assert.equal(before.name, 'EveryoneCode Internal'); assert.equal(before.version, '0.1.0');
  const processes = JSON.parse(await powershell("$a=@(Get-CimInstance Win32_Process -Filter \"Name='EveryoneCode.exe'\"|Where-Object {$_.ExecutablePath -eq $env:EC_OLD_EXE}|Select-Object ProcessId,ExecutablePath);ConvertTo-Json -InputObject $a -Compress", { EC_OLD_EXE: resolve(oldInstall, 'EveryoneCode.exe') })); assert.equal(processes.length, 0, 'Never uninstall a running fixture');
  await writeFile(resolve(out, 'before.json'), JSON.stringify({ registration: before, originalFiles: await originalFiles(), processCount: processes.length, profile, defaultUserProfileTouched: false }, null, 2));
  const uninstalled = await run(resolve(oldInstall, 'Uninstall EveryoneCode.exe'), ['/S', '_?=' + oldInstall], { cwd: dirname(oldInstall), env, echo: false, timeout: 180000 }); await writeFile(resolve(out, 'old-native-uninstall.json'), JSON.stringify(uninstalled, null, 2)); assert.equal(uninstalled.exitCode, 0);
  const cleared = await registration(); assert.equal(cleared.dir, null); assert.equal(cleared.version, null); assert.equal(cleared.shortcut, false); assert.equal(await absent(resolve(oldInstall, 'EveryoneCode.exe')), true); await originalFiles();
  results.push({ name: 'exact-old-owned-native-uninstall-keeps-original-database-source-and-user-files', result: 'passed' });
  const base = resolve(process.env.USERPROFILE, 'EC44-Final-20261026'); await mkdir(base, { recursive: true }); const install = resolve(base, 'installed');
  if (!await absent(install)) assert.deepEqual(await readdir(install), [], 'New installation target must be empty');
  const installed = await run(installer, ['/S', '/D=' + install], { cwd: base, env, echo: false, timeout: 240000 }); await writeFile(resolve(out, 'current-native-install.json'), JSON.stringify(installed, null, 2)); assert.equal(installed.exitCode, 0);
  const registered = await registration(); assert.ok(same(registered.dir, install)); assert.ok(same(registered.location, install)); assert.equal(registered.version, '0.1.0'); assert.equal(registered.shortcut, true); assert.equal(JSON.parse(await readFile(resolve(install, 'install-ready.json'))).version, '0.1.0');
  const payload = JSON.parse(await readFile(resolve(initial.output, 'payload-sha256.json'))); for (const file of payload) assert.equal(hash(await readFile(resolve(install, file.path))), file.sha256, 'Installed payload differs: ' + file.path);
  const preserved = await originalFiles(); await access(resolve(profile, 'settings/runtime-paths.json'));
  results.push({ name: 'actual-current-C-short-native-install-registration-and-all-payload-hashes-original-userdata-kept', result: 'passed', payloadFiles: payload.length });
  const fixture = { recordedAt: new Date().toISOString(), result: 'passed', installationAcceptance: 'installer-and-payload-only', out, install, executable: resolve(install, 'EveryoneCode.exe'), userData: profile, originalFixture: old.directory, originalInstall: oldInstall,
    initialPackage: resolve(current, 'initial-package.json'), upgradePackage: resolve(current, 'upgrade-package.json'), sourceHash: sourceBuild.sourceHash, registered, preserved, results, clientStarted: false, defaultUserProfileTouched: false, signing: 'unsigned-internal', publication: 'not_run', pending: ['normal-client-entry', 'installed-native-Android-consumers', 'upgrade-handoff-and-rollback', 'final-uninstall-data-preservation'] };
  await writeFile(resolve(out, 'fixture.json'), JSON.stringify(fixture, null, 2)); await writeFile(resolve(current, 'installed-fixture.json'), JSON.stringify(fixture, null, 2)); console.log(JSON.stringify({ result: 'passed', out, install, executable: fixture.executable, userData: profile, clientStarted: false, publication: 'not_run' }));
} catch (error) { await writeFile(resolve(out, 'failure.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: 'failed', message: String(error), results, profile, originalInstall: oldInstall, publication: 'not_run' }, null, 2)); throw error; }
