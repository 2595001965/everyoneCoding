import { routeCurrentVerification } from './release/route-current.mjs';
await routeCurrentVerification('T028');
import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from './process.mjs';
import { configureAndroidEnvironment } from './android/environment.mjs';
configureAndroidEnvironment(root);
const base = resolve(root, 'artifacts/evidence/T028'); const evidence = resolve(base, 'runs', new Date().toISOString().replaceAll(':', '-')); await mkdir(evidence, { recursive: true });
const env = { ...process.env, EVERYONECODE_FLUTTER_SDK: process.env.EVERYONECODE_FLUTTER_SDK ?? resolve(root, 'artifacts/tools/flutter-3.47.7/flutter'), EVERYONECODE_TEST_EVIDENCE_DIR: resolve(evidence, 'contracts') };
delete env.EVERYONECODE_TEST_ELECTRON_NO_SANDBOX;
const results = []; const external = []; let failed = false;
async function fingerprints() {
  const files = [];
  async function walk(folder) { for (const entry of await readdir(folder, { withFileTypes: true })) { if (['node_modules', 'dist', 'build', '.dart_tool', '.gradle', '.git', '.cache', 'Pods'].includes(entry.name)) continue; const file = resolve(folder, entry.name); if (entry.isDirectory()) await walk(file); else if (entry.isFile()) files.push({ path: relative(root, file).replaceAll('\\', '/'), sha256: createHash('sha256').update(await readFile(file)).digest('hex') }); } }
  for (const folder of ['apps', 'packages', 'templates', 'tooling', 'tests']) await walk(resolve(root, folder));
  for (const file of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml']) files.push({ path: file, sha256: createHash('sha256').update(await readFile(resolve(root, file))).digest('hex') });
  return files.sort((a, b) => a.path.localeCompare(b.path));
}
const before = await fingerprints(); await writeFile(resolve(evidence, 'sources-before.json'), JSON.stringify(before, null, 2));
async function stage(name, args, extra = {}, timeout = 300000) {
  const result = await run(process.execPath, args, { env: { ...env, EVERYONECODE_EVIDENCE_DIR: resolve(evidence, name), ...extra }, echo: false, timeout }); await writeFile(resolve(evidence, name + '.log'), result.output);
  const row = { name, command: result.command, exitCode: result.exitCode, result: result.exitCode === 0 ? 'passed' : 'failed', log: name + '.log' }; results.push(row); console.log(`${name}: ${row.result}`); return result;
}
for (const name of ['lint', 'typecheck', 'build']) { if ((await stage(name, ['tooling/workspace.mjs', name])).exitCode !== 0) { failed = true; break; } }
if (!failed && (await stage('dart-bridge-compile', ['tooling/prepare-dart-bridge.mjs'])).exitCode !== 0) failed = true;
if (!failed) {
  const tests = ['tests/runtime/mobile-runtime.test.mjs', 'tests/runtime/codegen-flutter.test.mjs', 'tests/runtime/source-import.test.mjs', 'tests/runtime/jobs.test.mjs', 'tests/contracts/core.test.mjs', 'tests/contracts/workbench.test.mjs', 'tests/contracts/git-redaction.test.mjs'];
  if ((await stage('contracts-and-consumers', ['--test', '--test-concurrency=1', ...tests], {}, 1200000)).exitCode !== 0) failed = true;
}
if (!failed && (await stage('real-flutter-bridge', ['tooling/verify-android-bridge.mjs'], {}, 300000)).exitCode !== 0) failed = true;
if (!failed) {
  const ui = await stage('native-desktop-ui', ['tests/e2e/android-smoke.mjs'], {}, 300000);
  if (ui.exitCode === 2) {
    const report = JSON.parse(await readFile(resolve(evidence, 'native-desktop-ui/android-smoke.json'), 'utf8')); results.at(-1).result = report.result;
    external.push({ name: 'default-sandboxed-Electron-startup-and-UI', result: 'not_run', reason: report.reason, preflightExitCode: report.preflight.exitCode });
    // Diagnostic functional check only; no production flags or security gates are changed.
    if ((await stage('diagnostic-desktop-ui', ['tests/e2e/android-smoke.mjs'], { EVERYONECODE_TEST_ELECTRON_NO_SANDBOX: '1' }, 300000)).exitCode !== 0) failed = true;
  } else if (ui.exitCode !== 0) failed = true;
}
await stage('native-android-external', ['tooling/verify-android-external.mjs']);
const native = JSON.parse(await readFile(resolve(evidence, 'native-android-external/android-external.json'), 'utf8')); external.push(...native.checks);
const inherited = ['T026 final shared consumers (its report remains contractReady=false)', 'Authenticated macOS/Xcode Runner, iOS simulator/device/build/signing', 'External email/OAuth/WeChat identities and callbacks', 'Real OpenAI Chat/Responses and Anthropic endpoints and unfinished external Agent verification', 'Windows installer/update/signing, new-machine/CI verification', 'Authorized tool import samples, deployment/operations/recovery and commercial payment inputs'];
external.push(...inherited.map(reason => ({ name: 'inherited', result: 'not_run', reason })));
const after = await fingerprints(); await writeFile(resolve(evidence, 'sources-after.json'), JSON.stringify(after, null, 2)); const stable = JSON.stringify(before) === JSON.stringify(after); if (!stable) failed = true;
results.push({ name: 'frozen-source-fingerprint', result: stable ? 'passed' : 'failed', count: before.length });
const verification = { task: 'T028', recordedAt: new Date().toISOString(), evidence: relative(root, evidence).replaceAll('\\', '/'), localResult: failed ? 'failed' : 'passed', nativeResult: native.result, externalResult: 'incomplete', releaseReady: false, results, inheritedExternalChecks: external };
await writeFile(resolve(evidence, 'verification.json'), JSON.stringify(verification, null, 2)); await writeFile(resolve(base, 'verification.json'), JSON.stringify(verification, null, 2));
console.log(`T028 local=${verification.localResult}; external=incomplete; releaseReady=false; ${relative(root, evidence)}`);
if (failed) process.exitCode = 1; else if (process.argv.includes('--strict-external')) process.exitCode = 2;
