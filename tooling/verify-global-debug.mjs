import { routeCurrentVerification } from './release/route-current.mjs';
await routeCurrentVerification('T049');
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T049/runs', new Date().toISOString().replaceAll(':', '-') + '-verify'); await mkdir(evidence, { recursive: true });
async function tree(dirs, skip = []) { const files = []; async function walk(dir) { for (const e of await readdir(dir, { withFileTypes: true })) { if (['node_modules', 'dist', 'build', '.git', '.dart_tool', '.gradle', ...skip].includes(e.name) || e.isSymbolicLink()) continue; const path = resolve(dir, e.name); if (e.isDirectory()) await walk(path); else if (e.isFile()) files.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: createHash('sha256').update(await readFile(path)).digest('hex') }); } } for (const dir of dirs) await walk(resolve(root, dir)); return files.sort((a, b) => a.path.localeCompare(b.path)); }
const sourceDirs = ['apps/desktop/src', 'packages', 'templates', 'tests', 'tooling'], before = await tree(sourceDirs), previous = await tree(['artifacts/evidence'], ['T049']); await writeFile(resolve(evidence, 'sources-before.json'), JSON.stringify(before, null, 2));
const stages = [
  ['lint', ['tooling/workspace.mjs', 'lint']], ['typecheck', ['tooling/workspace.mjs', 'typecheck']], ['build', ['tooling/workspace.mjs', 'build']],
  ['global-debug-ui', ['tests/e2e/global-debug-smoke.mjs']],
  ['contracts-and-consumers', ['--test', '--test-concurrency=1', 'tests/contracts/global-debug.test.mjs', 'tests/contracts/debug.test.mjs', 'tests/contracts/problem-memory.test.mjs', 'tests/contracts/api-index.test.mjs', 'tests/contracts/api-authoring.test.mjs', 'tests/runtime/changesets.test.mjs']],
  ['debug-ui', ['tests/e2e/debug-smoke.mjs']], ['problem-memory-ui', ['tests/e2e/problem-memory-smoke.mjs']], ['contracts-ui', ['tests/e2e/contracts-smoke.mjs']], ['engineering-ui', ['tests/e2e/engineering-smoke.mjs']]
];
const results = [];
for (const [name, args] of stages) { const dir = resolve(evidence, name); await mkdir(dir, { recursive: true }); const r = await run(process.execPath, args, { echo: false, timeout: 1200000, env: { ...process.env, EVERYONECODE_EVIDENCE_DIR: dir, EVERYONECODE_TEST_EVIDENCE_DIR: dir, EVERYONECODE_STORAGE_EVIDENCE_DIR: dir } }); await writeFile(resolve(evidence, name + '.log'), r.output); results.push({ name, command: r.command, result: r.exitCode === 0 ? 'passed' : 'failed', exitCode: r.exitCode }); console.log(name + ': ' + r.exitCode); if (r.exitCode !== 0) break; }
const after = await tree(sourceDirs), prior = new Map((await tree(['artifacts/evidence'], ['T049'])).map(f => [f.path, f.sha256])), sourceFrozen = JSON.stringify(before) === JSON.stringify(after), predecessorEvidencePreserved = previous.every(f => prior.get(f.path) === f.sha256);
const passed = sourceFrozen && predecessorEvidencePreserved && results.length === stages.length && results.every(r => r.result === 'passed');
const inheritedExternalChecks = [
  { name: 'real-model-and-native-global-scan', result: 'not_run', reason: '本轮修复为明确人工审阅补丁，未提供T039/T048的授权真实模型专项参数；不调用旧凭据、不重发未知请求。本轮移动区域明确未检查，既有Android原生通过事实保持；真实iOS及完整三端全局专项仍待验。' },
  { name: 'Apple', result: 'not_run', reason: '继承T029/T030/T031/T033/T039/T048认证macOS/Xcode/iOS原生运行、映射、备注、局部重跑、构建/签名与Apple故障；没有Apple环境，三端首发要求不变。' },
  { name: 'other-inherited', result: 'incomplete', reason: '继承T033/T039/T040/T048所有未完成外验：真实邮件/Google/GitHub/微信及T010契约、Provider/Agent完整协议工具缓存/旧未知费用、完整真实工作流、物理Android/USB/插件/生产签名、Git私库/系统凭据/AI建议与合并、Windows安装更新签名、新机器/云CI、五来源完整样本与调用、部署运维备份恢复和支付商业输入；T026及最终消费者原复核项、T005/T006/T017历史证据缺口保持。已通过Flutter/Android/PostgreSQL/T055事实不降为缺失。' }
];
const reports = await Promise.all(['T033', 'T039', 'T040', 'T048'].map(async task => { const path = 'docs/coding/reports/' + task + '.md'; return { task, path, sha256: createHash('sha256').update(await readFile(resolve(root, path))).digest('hex') }; }));
const artifacts = await tree(['packages/debugger/dist', 'packages/api-index/dist', 'apps/desktop/dist']);
const summary = { task: 'T049', recordedAt: new Date().toISOString(), evidence, node: process.version, localResult: passed ? 'passed' : 'failed', externalResult: 'incomplete', releaseReady: false, sourceFrozen, predecessorEvidencePreserved, sourceFiles: before.length, predecessorEvidenceFiles: previous.length, results: [...results, ...stages.slice(results.length).map(([name]) => ({ name, result: 'not_run', reason: '前阶段失败，未运行' }))], inheritedExternalChecks, inheritedReports: reports, artifacts };
await writeFile(resolve(evidence, 'sources-after.json'), JSON.stringify(after, null, 2)); await writeFile(resolve(evidence, 'verification.json'), JSON.stringify(summary, null, 2)); await writeFile(resolve(root, 'artifacts/evidence/T049/current-verification.json'), JSON.stringify(summary, null, 2)); console.log(JSON.stringify({ evidence, localResult: summary.localResult, externalResult: summary.externalResult }));
if (!passed) process.exitCode = 1; else if (process.argv.includes('--strict-external')) process.exitCode = 2;
