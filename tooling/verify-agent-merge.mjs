import { routeCurrentVerification } from './release/route-current.mjs';
await routeCurrentVerification('T051');
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from './process.mjs';
const args = process.argv.filter(a => a !== '--').slice(2); if (args.some(a => !['T051', '--strict-external'].includes(a))) throw new Error('Usage: verify:task -- T051 [--strict-external]');
const evidence = resolve(root, 'artifacts/evidence/T051/runs', new Date().toISOString().replaceAll(':', '-') + '-verify'); await mkdir(evidence, { recursive: true });
async function tree(dirs, skip = []) { const files = []; async function walk(dir) { for (const e of await readdir(dir, { withFileTypes: true })) { if (e.isSymbolicLink() || ['node_modules', 'dist', '.git', '.dart_tool', 'build', ...skip].includes(e.name)) continue; const path = resolve(dir, e.name); if (e.isDirectory()) await walk(path); else if (e.isFile()) files.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: createHash('sha256').update(await readFile(path)).digest('hex') }); } } for (const d of dirs) await walk(resolve(root, d)); return files.sort((a, b) => a.path.localeCompare(b.path)); }
const before = await tree(['apps/desktop/src', 'packages', 'tests', 'tooling']), previous = await tree(['artifacts/evidence'], ['T051']); await writeFile(resolve(evidence, 'sources-before.json'), JSON.stringify(before, null, 2));
const stages = [
  ['lint', ['tooling/workspace.mjs', 'lint']], ['typecheck', ['tooling/workspace.mjs', 'typecheck']], ['build', ['tooling/workspace.mjs', 'build']],
  ['contracts-and-consumers', ['--test', '--test-concurrency=1', '--test-timeout=600000', 'tests/runtime/agent-merge.test.mjs', 'tests/runtime/orchestrator.test.mjs', 'tests/runtime/changesets.test.mjs', 'tests/contracts/consistency.test.mjs', 'tests/contracts/api-index.test.mjs', 'tests/contracts/usage.test.mjs', 'tests/contracts/pricing.test.mjs', 'tests/contracts/planner.test.mjs']],
  ['git-conflict-consumer', ['--test', '--test-name-pattern=real three-way text conflict', 'tests/runtime/git-conflicts.test.mjs']],
  ['agent-merge-ui', ['tests/e2e/agent-merge-smoke.mjs']], ['orchestrator-ui', ['tests/e2e/orchestrator-smoke.mjs']], ['changesets-ui', ['tests/e2e/changesets-smoke.mjs']], ['consistency-ui', ['tests/e2e/consistency-smoke.mjs']], ['contracts-ui', ['tests/e2e/contracts-smoke.mjs']], ['engineering-ui', ['tests/e2e/engineering-smoke.mjs']]
];
const results = [];
for (const [name, command] of stages) {
  const dir = resolve(evidence, name); await mkdir(dir, { recursive: true }); const r = await run(process.execPath, command, { env: { ...process.env, EVERYONECODE_EVIDENCE_DIR: dir, EVERYONECODE_TEST_EVIDENCE_DIR: dir, EVERYONECODE_STORAGE_EVIDENCE_DIR: dir, EVERYONECODE_FLUTTER_SDK: process.env.EVERYONECODE_FLUTTER_SDK ?? resolve(root, 'artifacts/tools/flutter-3.47.7/flutter') }, timeout: name === 'contracts-and-consumers' ? 1800000 : 900000, echo: false });
  await writeFile(resolve(evidence, name + '.log'), r.output); results.push({ name, command: r.command, exitCode: r.exitCode, result: r.exitCode === 0 ? 'passed' : 'failed' }); console.log(name + ': ' + r.exitCode); if (r.exitCode !== 0) break;
}
const after = await tree(['apps/desktop/src', 'packages', 'tests', 'tooling']), previousAfter = new Map((await tree(['artifacts/evidence'], ['T051'])).map(f => [f.path, f.sha256]));
const sourceFrozen = JSON.stringify(before) === JSON.stringify(after), predecessorEvidencePreserved = previous.every(f => previousAfter.get(f.path) === f.sha256);
const passed = results.length === stages.length && results.every(r => r.result === 'passed') && sourceFrozen && predecessorEvidencePreserved;
const inheritedExternalChecks = [
  { name: 'T050-real-provider-concurrency-and-T042-real-AI-merge', result: 'not_run', reason: '本任务使用明确协议样本生产Agent产物；真实文件/SQLite/Git/Runtime/桌面验证不冒称真实外部模型并发、AI冲突建议或原生三端业务验收。本轮0新外部模型请求' },
  { name: 'Apple-native-and-complete-model-workflow', result: 'not_run', reason: 'T029/T030/T031/T032/T033/T036/T047/T050：认证macOS/Xcode/iOS运行、选择/备注/改名后重跑/构建签名及故障；T035真实模型完整三端流程、T013/T014完整流/工具/缓存/用量和旧未知费用、T019 Responses不完整流问题仍保持，不用Dart analyzer或Windows代替' },
  { name: 'other-inherited', result: 'incomplete', reason: 'T041系统Git凭据/外部私库/真实AI建议；真实邮件/Google/GitHub/微信回调（T010契约false）、Android物理ARM64/USB/插件生产签名、Windows安装更新签名/新机器/云CI、五来源真实skill调用、部署运维恢复/支付商业输入、T005/T006/T017旧证据缺口保持。已通过Flutter/Dart、本机x86_64 Android/PostgreSQL/T055渠道事实不改写为缺工具' }
];
const summary = { task: 'T051', recordedAt: new Date().toISOString(), evidence, node: process.version, platform: process.platform, localResult: passed ? 'passed' : 'failed', externalResult: 'incomplete', releaseReady: false, sourceFrozen, predecessorEvidencePreserved, sourceFiles: before.length, predecessorEvidenceFiles: previous.length,
  results: [...results, ...stages.slice(results.length).map(([name]) => ({ name, result: 'not_run' }))], inheritedExternalChecks };
await writeFile(resolve(evidence, 'verification.json'), JSON.stringify(summary, null, 2)); await writeFile(resolve(root, 'artifacts/evidence/T051/current-verification.json'), JSON.stringify(summary, null, 2)); console.log(JSON.stringify({ evidence, localResult: summary.localResult, externalResult: summary.externalResult }));
if (!passed) process.exitCode = 1; else if (args.includes('--strict-external')) process.exitCode = 2;
