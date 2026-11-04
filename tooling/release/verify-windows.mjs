import { routeCurrentVerification } from './route-current.mjs';
await routeCurrentVerification('T044');
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from '../process.mjs';
const args = process.argv.slice(2).filter(v => v !== '--');
if (args[0] !== 'T044' || args.slice(1).some(v => !['--strict-external', '--native-ui'].includes(v))) throw Error('Usage: verify:task -- T044 [--strict-external] [--native-ui]');
const index = JSON.parse(await readFile(resolve(root, 'docs/coding/tasks.json'))), task = index.tasks.find(t => t.id === 'T044');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const dependencies = [];
for (const id of task.dependencies) { const d = index.tasks.find(t => t.id === id); if (d.status !== 'done' && !(d.status === 'implemented' && d.contractReady)) throw Error('Prerequisite unavailable: ' + id); dependencies.push({ id, status: d.status, contractReady: d.contractReady, report: d.report, reportSha256: sha(await readFile(resolve(root, d.report))) }); }
const evidence = resolve(root, 'artifacts/evidence/T044'), out = resolve(evidence, 'runs', new Date().toISOString().replace(/[:.]/g, '-')); await mkdir(out, { recursive: true });
async function source() {
  const result = [];
  async function walk(path) { for (const d of await readdir(resolve(root, path), { withFileTypes: true })) { if (['node_modules', 'dist', 'build', '.git', '.dart_tool', 'ephemeral', '.gradle'].includes(d.name)) continue; const p = path + '/' + d.name; if (d.isDirectory()) await walk(p); else if (d.isFile()) result.push({ path: p, sha256: sha(await readFile(resolve(root, p))) }); } }
  for (const p of ['apps', 'packages', 'tooling', 'tests', 'templates']) await walk(p);
  for (const p of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml']) result.push({ path: p, sha256: sha(await readFile(resolve(root, p))) });
  return result.sort((a, b) => a.path.localeCompare(b.path));
}
const before = await source(), results = [];
const baseEnv = { ...process.env, EVERYONECODE_TEST_EVIDENCE_DIR: resolve(out, 'services'), EVERYONECODE_STORAGE_EVIDENCE_DIR: resolve(out, 'storage') };
async function stage(name, command, extra = {}, timeout = 900000) {
  const r = await run(process.execPath, command, { env: { ...baseEnv, EVERYONECODE_EVIDENCE_DIR: resolve(out, name), ...extra }, echo: false, timeout }); await writeFile(resolve(out, name + '.log'), r.output);
  results.push({ name, command: r.command, exitCode: r.exitCode, result: r.exitCode === 0 ? 'passed' : 'failed' }); console.log(name + ': ' + results.at(-1).result); return r.exitCode === 0;
}
const stages = [
  ['lint', ['tooling/workspace.mjs', 'lint']], ['typecheck', ['tooling/workspace.mjs', 'typecheck']], ['build', ['tooling/workspace.mjs', 'build']],
  ['reliability-and-consumers', ['--test', '--test-concurrency=1', 'tests/reliability/release.test.mjs', 'tests/storage/persistence.test.mjs', 'tests/runtime/jobs.test.mjs', 'tests/runtime/changesets.test.mjs', 'tests/runtime/source-import.test.mjs', 'tests/runtime/project-transfer.test.mjs', 'tests/contracts/workbench.test.mjs', 'tests/contracts/budget-statistics.test.mjs']],
  ['desktop-reliability', ['tests/reliability/desktop-smoke.mjs']], ['index-benchmark', ['tests/reliability/index-benchmark.mjs']],
  ['contracts-ui', ['tests/e2e/contracts-smoke.mjs']], ['workbench-ui', ['tests/e2e/workbench-smoke.mjs']]
];
let passed = true;
for (const [name, command] of stages) if (!await stage(name, command)) { passed = false; break; }
let initial, upgrade, installerPassed;
if (passed) {
  passed = await stage('package-initial', ['--use-system-ca', '--use-env-proxy', 'tooling/release/package-windows.mjs']);
  if (passed) { initial = await readFile(resolve(evidence, 'latest-package.json')); await writeFile(resolve(out, 'initial-package.json'), initial); }
}
if (passed) {
  passed = await stage('package-upgrade-fixture', ['--use-system-ca', '--use-env-proxy', 'tooling/release/package-windows.mjs', '--version', '0.1.1']);
  if (passed) { upgrade = await readFile(resolve(evidence, 'latest-package.json')); await writeFile(resolve(out, 'upgrade-package.json'), upgrade); }
}
if (passed) installerPassed = await stage('installer-reliability', ['tests/reliability/installer-smoke.mjs'], { T044_INITIAL_PACKAGE: resolve(out, 'initial-package.json'), T044_UPGRADE_PACKAGE: resolve(out, 'upgrade-package.json') });
let nativeHandoff;
if (passed && installerPassed && args.includes('--native-ui')) {
  console.log('native-update-handoff: actual client UI will open; choose the upgrade manifest in ' + resolve(out, 'upgrade-package.json') + ', confirm, then inspect and close the restarted client.');
  await stage('native-update-handoff', ['tests/reliability/update-handoff.mjs'], { T044_INITIAL_PACKAGE: resolve(out, 'initial-package.json'), T044_UPGRADE_PACKAGE: resolve(out, 'upgrade-package.json') });
  try { nativeHandoff = JSON.parse(await readFile(resolve(out, 'native-update-handoff/native-update-handoff.json'))); } catch { /* failed stage is preserved */ }
}
const after = await source(), sourceFrozen = JSON.stringify(before) === JSON.stringify(after);
let installerAcceptance;
try { installerAcceptance = JSON.parse(await readFile(resolve(out, 'installer-reliability/installer-reliability.json'))); } catch { /* failed stage is already retained */ }
const reportsPreserved = (await Promise.all(dependencies.map(async d => sha(await readFile(resolve(root, d.report))) === d.reportSha256))).every(Boolean);
const result = { task: 'T044', recordedAt: new Date().toISOString(), runDirectory: relative(root, out).replaceAll('\\', '/'), localResult: passed && results.every(r => r.result === 'passed') && sourceFrozen && reportsPreserved ? 'passed' : 'failed', externalResult: installerPassed === false ? 'failed' : 'incomplete', releaseReady: false, sourceFrozen, reportsPreserved, dependencies, results, sourceHashes: after,
  packages: { ...(initial ? { initial: JSON.parse(initial) } : {}), ...(upgrade ? { upgradeFixture: JSON.parse(upgrade) } : {}) },
  installationAcceptance: installerAcceptance?.installationAcceptance ?? (installerPassed === false ? 'failed-before-installed-runtime-acceptance' : 'incomplete'),
  pendingAcceptance: [{ name: 'native-installed-path-launch-on-current-host', ...(installerAcceptance?.nativeInstalledPathLaunch ?? { result: 'not_run' }) }, { name: 'product-update-handoff-complete-in-installed-runtime', ...(nativeHandoff?.result === 'passed' ? { result: 'passed', evidence: relative(root, resolve(out, 'native-update-handoff/native-update-handoff.json')).replaceAll('\\', '/'), mainDebugger: false, dialogOverrides: false, spawnOverrides: false } : installerAcceptance?.productInstallerHandoff ?? { result: 'not_run', reason: 'Complete product installer handoff not verified in this run' }) }, { name: 'clean-Windows-11-x64-install-upgrade-uninstall', result: 'not_run', reason: 'Current development host is not a clean VM or second machine' }, { name: 'physical-power-loss-and-disk-fault', result: 'not_run', reason: 'Process kill and transactional recovery tests do not emulate physical power loss' }, { name: 'public-Authenticode-signing-and-distribution', result: 'not_run', reason: 'Unsigned internal package only; no signing identity or publishing performed' }],
  inheritedExternalChecks: [{ reports: ['T011', 'T008', 'T009', 'T010'], result: 'incomplete', detail: 'Real email delivery, Google/GitHub/WeChat applications, HTTPS callbacks and controlled identities remain unverified' }, { reports: ['T041', 'T043', 'T016', 'T015', 'T005', 'T006', 'T022', 'T037'], result: 'incomplete', detail: 'Inherit every unresolved check in predecessor reports: external Git helper/private remote and AI commit; real Chat/Provider generation/stream/tool/cache/usage specializations; authenticated macOS/Xcode/iOS native run/select/annotate/edit/rebuild/signing; Android physical ARM64/USB and plugin/production-signing limits; five-source target-version/skill compatibility; deployment/recovery/payment/cloud CI; prior evidence-loss incidents. Later Android/PostgreSQL/live gateway successes retain their actual scope and are not reset to missing.' }],
  releaseGates: index.tasks.filter(t => ['T045', 'T066'].includes(t.id)).map(t => ({ id: t.id, policy: t.dependencyPolicy, unmet: t.dependencies.filter(id => index.tasks.find(d => d.id === id).status !== 'done') })) };
await writeFile(resolve(out, 'verification.json'), JSON.stringify(result, null, 2)); await writeFile(resolve(evidence, 'current-verification.json'), JSON.stringify(result, null, 2));
console.log(`T044 local=${result.localResult}; external=${result.externalResult}; releaseReady=false`);
process.exitCode = result.localResult !== 'passed' || result.externalResult === 'failed' ? 1 : args.includes('--strict-external') ? 2 : 0;
