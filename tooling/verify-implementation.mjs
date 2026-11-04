import { routeCurrentVerification } from './release/route-current.mjs';
await routeCurrentVerification('T038');
import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from './process.mjs';
import { configureAndroidEnvironment } from './android/environment.mjs';
configureAndroidEnvironment(root);
const evidence = resolve(root, 'artifacts/evidence/T038/runs', new Date().toISOString().replaceAll(':', '-') + '-verify'); await mkdir(evidence, { recursive: true });
async function tree(dirs, skip = []) { const files = []; async function walk(dir) { for (const e of await readdir(dir, { withFileTypes: true })) { if (['node_modules', 'dist', '.git', '.dart_tool', '.gradle', 'build', ...skip].includes(e.name) || e.isSymbolicLink()) continue; const path = resolve(dir, e.name); if (e.isDirectory()) await walk(path); else if (e.isFile()) files.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: createHash('sha256').update(await readFile(path)).digest('hex') }); } } for (const dir of dirs) await walk(resolve(root, dir)); return files.sort((a, b) => a.path.localeCompare(b.path)); }
const before = await tree(['apps/desktop/src', 'packages', 'templates', 'tests', 'tooling']), previous = await tree(['artifacts/evidence'], ['T038']); await writeFile(resolve(evidence, 'sources-before.json'), JSON.stringify(before, null, 2));
const stages = [
  ['lint', ['tooling/workspace.mjs', 'lint']], ['typecheck', ['tooling/workspace.mjs', 'typecheck']], ['build', ['tooling/workspace.mjs', 'build']],
  ['contracts-and-consumers', ['--test', '--test-concurrency=1', 'tests/contracts/implementation.test.mjs', 'tests/contracts/implementation-stream.test.mjs', 'tests/contracts/planner.test.mjs', 'tests/contracts/workflow.test.mjs', 'tests/contracts/context.test.mjs', 'tests/contracts/api-index.test.mjs', 'tests/contracts/openai.test.mjs', 'tests/contracts/anthropic.test.mjs', 'tests/runtime/changesets.test.mjs', 'tests/runtime/agent.test.mjs']],
  ['implementation-ui', ['tests/e2e/implementation-smoke.mjs']], ['planner-ui', ['tests/e2e/planner-smoke.mjs']], ['workflow-ui', ['tests/e2e/workflow-smoke.mjs']], ['changesets-ui', ['tests/e2e/changesets-smoke.mjs']], ['contracts-ui', ['tests/e2e/contracts-smoke.mjs']], ['engineering-ui', ['tests/e2e/engineering-smoke.mjs']]
];
const results = [];
for (const [name, args] of stages) {
  const dir = resolve(evidence, name); await mkdir(dir, { recursive: true }); const result = await run(process.execPath, args, { env: { ...process.env, EVERYONECODE_EVIDENCE_DIR: dir, EVERYONECODE_TEST_EVIDENCE_DIR: dir, EVERYONECODE_STORAGE_EVIDENCE_DIR: dir }, timeout: 1200000, echo: false });
  await writeFile(resolve(evidence, name + '.log'), result.output); results.push({ name, command: result.command, result: result.exitCode === 0 ? 'passed' : 'failed', exitCode: result.exitCode }); console.log(name + ': ' + result.exitCode); if (result.exitCode !== 0) break;
}
const after = await tree(['apps/desktop/src', 'packages', 'templates', 'tests', 'tooling']), priorAfter = new Map((await tree(['artifacts/evidence'], ['T038'])).map(x => [x.path, x.sha256]));
const frozen = JSON.stringify(before) === JSON.stringify(after), preserved = previous.every(x => priorAfter.get(x.path) === x.sha256), passed = frozen && preserved && results.length === stages.length && results.every(r => r.result === 'passed');
await writeFile(resolve(evidence, 'sources-after.json'), JSON.stringify(after, null, 2));
const summary = { task: 'T038', recordedAt: new Date().toISOString(), evidence, localResult: passed ? 'passed' : 'failed', externalResult: 'incomplete', releaseReady: false, sourceFrozen: frozen, predecessorEvidencePreserved: preserved, sourceFiles: before.length, predecessorEvidenceFiles: previous.length, results: [...results, ...stages.slice(results.length).map(([name, args]) => ({ name, args, result: 'not_run', reason: '前阶段失败，未执行' }))], inheritedExternalChecks: [
  { name: 'Apple-native', result: 'not_run', reason: '继承T029/T030/T031/T032/T033/T035/T036认证macOS/Xcode/iOS原生运行、选择备注、修改重跑、构建/签名与Apple故障；无环境不缩减三端首发要求' },
  { name: 'real-generation-and-three-native-clients', result: 'separate_evidence_required', reason: '本命令零付费模型请求；真实生成、实际业务提交和各端构建须关联独立证据，协议服务不能替代' },
  { name: 'other-inherited', result: 'incomplete', reason: '保留前置报告中的模型专项/旧未知请求费用、物理Android/USB/原生插件/签名、邮件/OAuth/微信、Git外部认证/系统凭据/AI建议、Windows安装升级、新机器/云CI、五类授权样本、部署运维/恢复与支付商业输入；已通过Flutter/Android/PostgreSQL/T055事实不改写为未通过' }
] };
await writeFile(resolve(evidence, 'verification.json'), JSON.stringify(summary, null, 2)); await writeFile(resolve(root, 'artifacts/evidence/T038/current-verification.json'), JSON.stringify(summary, null, 2)); console.log(JSON.stringify({ evidence, localResult: summary.localResult, externalResult: summary.externalResult }));
if (!passed) process.exitCode = 1; else if (process.argv.includes('--strict-external')) process.exitCode = 2;
