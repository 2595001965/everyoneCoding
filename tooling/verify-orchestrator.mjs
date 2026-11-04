import { routeCurrentVerification } from './release/route-current.mjs';
await routeCurrentVerification('T050');
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from './process.mjs';
const args = process.argv.filter(a => a !== '--').slice(2); if (args.some(a => !['T050', '--strict-external'].includes(a))) throw new Error('Usage: verify:task -- T050 [--strict-external]');
const evidence = resolve(root, 'artifacts/evidence/T050/runs', new Date().toISOString().replaceAll(':', '-') + '-verify'); await mkdir(evidence, { recursive: true });
async function tree(dirs, skip = []) { const files = []; async function walk(dir) { for (const e of await readdir(dir, { withFileTypes: true })) { if (e.isSymbolicLink() || ['node_modules', 'dist', '.git', '.dart_tool', 'build', ...skip].includes(e.name)) continue; const path = resolve(dir, e.name); if (e.isDirectory()) await walk(path); else if (e.isFile()) files.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: createHash('sha256').update(await readFile(path)).digest('hex') }); } } for (const d of dirs) await walk(resolve(root, d)); return files.sort((a, b) => a.path.localeCompare(b.path)); }
const before = await tree(['apps/desktop/src', 'packages', 'tests', 'tooling']), previous = await tree(['artifacts/evidence'], ['T050']);
await writeFile(resolve(evidence, 'sources-before.json'), JSON.stringify(before, null, 2));
const stages = [
  ['lint', ['tooling/workspace.mjs', 'lint']], ['typecheck', ['tooling/workspace.mjs', 'typecheck']], ['build', ['tooling/workspace.mjs', 'build']],
  ['contracts-and-consumers', ['--test', '--test-concurrency=1', '--test-timeout=600000', 'tests/runtime/orchestrator.test.mjs', 'tests/runtime/agent.test.mjs', 'tests/runtime/context-agent.test.mjs', 'tests/contracts/planner.test.mjs', 'tests/runtime/changesets.test.mjs', 'tests/runtime/git-conflicts.test.mjs', 'tests/contracts/workbench.test.mjs', 'tests/contracts/openai.test.mjs', 'tests/contracts/anthropic.test.mjs']],
  ['orchestrator-ui', ['tests/e2e/orchestrator-smoke.mjs']], ['agent-ui', ['tests/e2e/agent-smoke.mjs']], ['planner-ui', ['tests/e2e/planner-smoke.mjs']], ['contracts-ui', ['tests/e2e/contracts-smoke.mjs']], ['engineering-ui', ['tests/e2e/engineering-smoke.mjs']]
];
const results = [];
for (const [name, command] of stages) { const dir = resolve(evidence, name); await mkdir(dir, { recursive: true }); const r = await run(process.execPath, command, { env: { ...process.env, EVERYONECODE_EVIDENCE_DIR: dir, EVERYONECODE_TEST_EVIDENCE_DIR: dir, EVERYONECODE_STORAGE_EVIDENCE_DIR: dir }, timeout: name === 'contracts-and-consumers' ? 1800000 : 900000, echo: false }); await writeFile(resolve(evidence, name + '.log'), r.output); results.push({ name, command: r.command, exitCode: r.exitCode, result: r.exitCode === 0 ? 'passed' : 'failed' }); console.log(name + ': ' + r.exitCode); if (r.exitCode !== 0) break; }
const after = await tree(['apps/desktop/src', 'packages', 'tests', 'tooling']), previousAfter = new Map((await tree(['artifacts/evidence'], ['T050'])).map(f => [f.path, f.sha256]));
const sourceFrozen = JSON.stringify(before) === JSON.stringify(after), predecessorEvidencePreserved = previous.every(f => previousAfter.get(f.path) === f.sha256);
const passed = results.length === stages.length && results.every(r => r.result === 'passed') && sourceFrozen && predecessorEvidencePreserved;
const inheritedExternalChecks = [
  { name: 'real-provider-parallel-Agents', result: 'not_run', reason: '本轮四Agent负载为明确SSE协议样本；文件/SQLite/ChangeSet/进程/桌面真实。不以协议样本冒充实际外部模型并发。T013/T014完整流/工具/缓存/用量、旧未知费用及T035真实三端工作流仍待验' },
  { name: 'Apple-native', result: 'not_run', reason: '继承T029/T030/T031/T032/T033/T036认证macOS/Xcode/iOS运行、备注选择、修改重跑、构建签名及故障；不以Windows/Android/Flutter Tester代替' },
  { name: 'Git-and-other-inherited', result: 'incomplete', reason: 'T042真实AI合并、T041系统Git凭据/外部私库/真实AI建议；真实邮件/Google/GitHub/微信回调（T010契约仍false）、Android物理ARM64/USB/插件生产签名、T026最终消费者、Windows安装更新签名/新机器/云CI、五来源实际skill调用、部署运维恢复和支付商业输入、T005/T006/T017旧证据缺口均保持。已通过Flutter/Android/PostgreSQL/T055事实不改写为缺工具' }
];
const summary = { task: 'T050', recordedAt: new Date().toISOString(), evidence, localResult: passed ? 'passed' : 'failed', externalResult: 'incomplete', releaseReady: false, sourceFrozen, predecessorEvidencePreserved, sourceFiles: before.length, predecessorEvidenceFiles: previous.length, results: [...results, ...stages.slice(results.length).map(([name]) => ({ name, result: 'not_run' }))], inheritedExternalChecks };
await writeFile(resolve(evidence, 'verification.json'), JSON.stringify(summary, null, 2)); await writeFile(resolve(root, 'artifacts/evidence/T050/current-verification.json'), JSON.stringify(summary, null, 2)); console.log(JSON.stringify({ evidence, localResult: summary.localResult, externalResult: summary.externalResult }));
if (!passed) process.exitCode = 1; else if (args.includes('--strict-external')) process.exitCode = 2;
