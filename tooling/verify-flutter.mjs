import { routeCurrentVerification } from './release/route-current.mjs';
await routeCurrentVerification('T024');
import { readFile, writeFile, mkdir, mkdtemp, access, readdir } from 'node:fs/promises';
import { resolve, delimiter, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { windowsElectronBaseline } from './desktop-runtime.mjs';
import { root, run } from './process.mjs';
import { doctor } from './doctor.mjs';
const args = process.argv.slice(2).filter(x => x !== '--');
if (args[0] !== 'T024' || args.slice(1).some(x => x !== '--strict-external')) { console.error('Usage: pnpm verify:task -- T024 [--strict-external]'); process.exit(2); }
const evidenceRoot = resolve(root, 'artifacts/evidence/T024');
const evidence = resolve(evidenceRoot, 'runs', new Date().toISOString().replaceAll(':', '-'));
await mkdir(evidence, { recursive: true });
await writeFile(resolve(evidenceRoot, 'verification.json'), JSON.stringify({ recordedAt: new Date().toISOString(), task: 'T024', evidenceDirectory: evidence, localResult: 'not_run', reason: 'Verification in progress; previous runs remain in their own directories', releaseReady: false }, null, 2));
async function sourceSnapshot() {
  const files = [];
  async function walk(folder) {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      if (['node_modules', 'dist', 'build', '.dart_tool', '.gradle', '.idea', 'obj'].includes(entry.name) || entry.name.startsWith('.env') && entry.name !== '.env.example') continue;
      const path = resolve(folder, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile() && !['local.properties', 'Generated.xcconfig', 'flutter_export_environment.sh'].includes(entry.name) && !/\.(iml|exe|dll|pdb)$/.test(entry.name)) files.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: createHash('sha256').update(await readFile(path)).digest('hex') });
    }
  }
  for (const folder of ['apps', 'packages', 'templates', 'tooling', 'tests']) await walk(resolve(root, folder));
  for (const name of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.base.json', 'eslint.config.mjs']) files.push({ path: name, sha256: createHash('sha256').update(await readFile(resolve(root, name))).digest('hex') });
  return files.sort((a, b) => a.path.localeCompare(b.path));
}
const beforeSources = await sourceSnapshot();
await writeFile(resolve(evidence, 'source-before.json'), JSON.stringify(beforeSources, null, 2));
const electron = createRequire(import.meta.url)('electron');
const electronBefore = { executable: electron, version: (await readFile(resolve(electron, '../version'), 'utf8')).trim().replace(/^v/, ''), sha256: createHash('sha256').update(await readFile(electron)).digest('hex') };
await writeFile(resolve(evidence, 'electron-runtime-before.json'), JSON.stringify(electronBefore, null, 2));
const sdkRoot = process.env.EVERYONECODE_FLUTTER_SDK || resolve(root, 'artifacts/tools/flutter-3.47.7/flutter');
const dart = resolve(sdkRoot, 'bin/cache/dart-sdk/bin/dart.exe');
try { await access(dart); } catch { await writeFile(resolve(evidenceRoot, 'verification.json'), JSON.stringify({ task: 'T024', recordedAt: new Date().toISOString(), localResult: 'not_run', releaseReady: false, reason: 'Pinned Flutter SDK unavailable; install Flutter 3.47.7 / Dart 3.13.5 and configure EVERYONECODE_FLUTTER_SDK' }, null, 2)); process.exit(2); }
await mkdir(resolve(root, 'artifacts/runtime'), { recursive: true });
const temporary = await mkdtemp(resolve(root, 'artifacts/runtime/T024-verification-temp-'));
const env = { ...process.env, TEMP: temporary, TMP: temporary, DASH__SUPPRESS_ANALYTICS: 'true', FLUTTER_SUPPRESS_ANALYTICS: 'true', PUB_CACHE: resolve(root, 'artifacts/tools/dart-pub-cache'), EVERYONECODE_FLUTTER_SDK: sdkRoot, FLUTTER_ROOT: sdkRoot, PATH: resolve(sdkRoot, 'bin') + delimiter + process.env.PATH, EVERYONECODE_TEST_EVIDENCE_DIR: resolve(evidence, 'contracts') };
delete env.ELECTRON_RUN_AS_NODE;
const results = [];
const stages = [
  ['electron-sdk', electron, ['--version'], root, 30000],
  ['flutter-sdk', dart, [resolve(sdkRoot, 'bin/cache/flutter_tools.snapshot'), '--suppress-analytics', '--version', '--machine'], root, 30000],
  ['dart-bridge', process.execPath, ['tooling/prepare-dart-bridge.mjs'], root, 180000],
  ...['lint', 'typecheck', 'test', 'build'].map(stage => [stage, process.execPath, ['tooling/workspace.mjs', stage], root, stage === 'test' ? 2400000 : 300000]),
  ['template-install', dart, ['pub', 'get', '--enforce-lockfile'], resolve(root, 'templates/flutter-app'), 180000],
  ['template-analyze', dart, ['analyze'], resolve(root, 'templates/flutter-app'), 180000],
  ['template-format', dart, ['format', '--output=none', '--set-exit-if-changed', 'lib', 'test'], resolve(root, 'templates/flutter-app'), 30000],
  ['flutter-ui', process.execPath, ['tests/e2e/codegen-flutter-smoke.mjs'], root, 900000],
  ...['codegen-web', 'designer', 'design', 'projects', 'changesets', 'workbench', 'contracts', 'engineering'].map(name => [name + '-regression', process.execPath, ['tests/e2e/' + name + '-smoke.mjs'], root, ['codegen-web', 'changesets'].includes(name) ? 900000 : 300000]),
];
for (const [name, executable, argv, cwd, timeout] of stages) {
  const stageEnv = { ...env, EVERYONECODE_EVIDENCE_DIR: resolve(evidence, name), EVERYONECODE_STORAGE_EVIDENCE_DIR: resolve(evidence, 'storage-regression') };
  // Exercise normal desktop inheritance. The approved Flutter command itself
  // must create its project-scoped temporary directory, even when the host's
  // default TEMP cannot be written by Dart.
  if (name === 'flutter-ui') for (const key of ['TEMP', 'TMP']) { if (process.env[key] === undefined) delete stageEnv[key]; else stageEnv[key] = process.env[key]; }
  const result = await run(executable, argv, { cwd, timeout, echo: false, env: stageEnv });
  await writeFile(resolve(evidence, name + '.log'), result.output); results.push({ name, command: result.command, exitCode: result.exitCode, result: result.exitCode === 0 ? 'passed' : 'failed', log: name + '.log' }); console.log(name + ': ' + results.at(-1).result);
  if (result.exitCode !== 0) { process.exitCode = 1; break; }
}
const previousPath = process.env.PATH; process.env.PATH = env.PATH; const environment = await doctor({ outputDir: evidence }); process.env.PATH = previousPath;
const stagesPassed = results.length === stages.length && results.every(x => x.result === 'passed');
let sdkVersion;
try { sdkVersion = JSON.parse(await readFile(resolve(evidence, 'flutter-sdk.log'), 'utf8')); } catch { /* failed probe remains explicit below */ }
const sdkPassed = results.find(x => x.name === 'flutter-sdk')?.result === 'passed' && sdkVersion?.frameworkVersion === '3.47.7' && sdkVersion?.dartSdkVersion === '3.13.5' && sdkVersion?.frameworkRevision === 'abaf9c523780a608bd46686fd5e53740a07077f8';
const afterSources = await sourceSnapshot();
await writeFile(resolve(evidence, 'source-after.json'), JSON.stringify(afterSources, null, 2));
const sourceUnchanged = JSON.stringify(beforeSources) === JSON.stringify(afterSources);
const electronAfter = { executable: electron, version: (await readFile(resolve(electron, '../version'), 'utf8')).trim().replace(/^v/, ''), sha256: createHash('sha256').update(await readFile(electron)).digest('hex') };
await writeFile(resolve(evidence, 'electron-runtime-after.json'), JSON.stringify(electronAfter, null, 2));
const electronRuntimeUnchanged = JSON.stringify(electronBefore) === JSON.stringify(electronAfter);
const electronPassed = results.find(x => x.name === 'electron-sdk')?.result === 'passed' && (await readFile(resolve(evidence, 'electron-sdk.log'), 'utf8')).trim() === `v${windowsElectronBaseline.version}` && electronBefore.version === windowsElectronBaseline.version && electronBefore.sha256 === windowsElectronBaseline.executableSha256;
const localPassed = stagesPassed && sdkPassed && sourceUnchanged && electronPassed && electronRuntimeUnchanged;
// Keep doctor's batch-launcher observation, and record the actual native SDK probe separately.
const external = environment.checks.filter(x => x.result !== 'passed' && !(sdkPassed && x.name === 'flutter-sdk') && !(localPassed && ['flutter-analyze', 'flutter-test'].includes(x.name)));
const sources = ['packages/codegen-flutter/src/index.ts', 'packages/codegen-flutter/src/service.ts', 'packages/codegen-core/src/index.ts', 'tooling/dart/bin/bridge.dart', 'templates/flutter-files.json'];
const verification = { recordedAt: new Date().toISOString(), task: 'T024', evidenceDirectory: evidence, node: process.version, localResult: localPassed ? 'passed' : 'failed', sourceUnchanged, sdkVersion, electronRuntime: electronBefore, electronRuntimePassed: electronPassed, electronRuntimeUnchanged, externalResult: external.length ? 'incomplete' : 'passed', releaseReady: false, results, inheritedExternalChecks: external, sourceHashes: await Promise.all(sources.map(async path => ({ path, sha256: createHash('sha256').update(await readFile(resolve(root, path))).digest('hex') }))) };
await writeFile(resolve(evidence, 'verification.json'), JSON.stringify(verification, null, 2) + '\n');
await writeFile(resolve(evidenceRoot, 'verification.json'), JSON.stringify(verification, null, 2) + '\n');
if (!localPassed || !sdkPassed || environment.checks.some(x => x.result === 'failed' && x.name !== 'flutter-sdk')) process.exitCode = 1;
if (localPassed && args.includes('--strict-external') && external.length) process.exitCode = 2;
console.log(`T024 local=${localPassed ? 'passed' : 'failed'}; external=incomplete; releaseReady=false`);
