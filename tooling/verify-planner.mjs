import { routeCurrentVerification } from './release/route-current.mjs';
await routeCurrentVerification('T036');
import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T036/runs', new Date().toISOString().replaceAll(':', '-') + '-verify'); await mkdir(evidence, { recursive: true });
async function tree(dirs, skip = []) { const files = []; async function walk(dir) { for (const e of await readdir(dir, { withFileTypes: true })) { if (['node_modules', 'dist', '.git', '.dart_tool', 'build', ...skip].includes(e.name) || e.isSymbolicLink()) continue; const path = resolve(dir, e.name); if (e.isDirectory()) await walk(path); else if (e.isFile()) files.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: createHash('sha256').update(await readFile(path)).digest('hex') }); } } for (const dir of dirs) await walk(resolve(root, dir)); return files.sort((a, b) => a.path.localeCompare(b.path)); }
const before = await tree(['apps/desktop/src', 'packages', 'tests', 'tooling']), previous = await tree(['artifacts/evidence'], ['T036']); await writeFile(resolve(evidence, 'sources-before.json'), JSON.stringify(before, null, 2));
const stages = [
  ['lint', ['tooling/workspace.mjs', 'lint']], ['typecheck', ['tooling/workspace.mjs', 'typecheck']], ['build', ['tooling/workspace.mjs', 'build']],
  ['contracts-and-consumers', ['--test', '--test-concurrency=1', 'tests/contracts/planner.test.mjs', 'tests/contracts/workflow.test.mjs', 'tests/contracts/api-index.test.mjs', 'tests/contracts/documents.test.mjs', 'tests/contracts/design.test.mjs', 'tests/contracts/workbench.test.mjs', 'tests/runtime/changesets.test.mjs']],
  ['planner-ui', ['tests/e2e/planner-smoke.mjs']], ['workflow-ui', ['tests/e2e/workflow-smoke.mjs']], ['api-ui', ['tests/e2e/api-index-smoke.mjs']], ['documents-ui', ['tests/e2e/documents-smoke.mjs']], ['contracts-ui', ['tests/e2e/contracts-smoke.mjs']], ['engineering-ui', ['tests/e2e/engineering-smoke.mjs']]
];
const results = [];
for (const [name, args] of stages) { const dir = resolve(evidence, name); await mkdir(dir, { recursive: true }); const result = await run(process.execPath, args, { env: { ...process.env, EVERYONECODE_EVIDENCE_DIR: dir, EVERYONECODE_TEST_EVIDENCE_DIR: dir, EVERYONECODE_STORAGE_EVIDENCE_DIR: dir }, timeout: 900000, echo: false }); await writeFile(resolve(evidence, name + '.log'), result.output); results.push({ name, command: result.command, result: result.exitCode === 0 ? 'passed' : 'failed', exitCode: result.exitCode }); console.log(name + ': ' + result.exitCode); if (result.exitCode !== 0) break; }
const after = await tree(['apps/desktop/src', 'packages', 'tests', 'tooling']), priorAfter = new Map((await tree(['artifacts/evidence'], ['T036'])).map(x => [x.path, x.sha256]));
const frozen = JSON.stringify(before) === JSON.stringify(after), preserved = previous.every(x => priorAfter.get(x.path) === x.sha256);
const passed = frozen && preserved && results.length === stages.length && results.every(r => r.result === 'passed');
const external = [
  { name: 'T035-real-model-full-workflow', result: 'not_run', reason: '继承T035实际模型完整三端方案未验，本次零模型请求；确定性页面拆分不是AI业务推理' },
  { name: 'Apple-native', result: 'not_run', reason: '继承T029/T030/T031/T032/T033/T035认证macOS/Xcode/iOS运行、选择备注、重跑、构建签名与Apple故障；无Apple环境不缩减首发要求' },
  { name: 'other-inherited', result: 'incomplete', reason: '保留T033/T035全部Provider流/工具/缓存/用量及未知请求、物理Android/USB/插件/生产签名、T026后续消费者、邮件/OAuth/微信、Git私库认证/AI建议/系统凭据、Windows安装升级签名/新机器/云CI、五类授权样本、部署运维恢复与支付商业输入；已通过Flutter/Android/PostgreSQL/T055证据不改写为未安装' }
];
const summary = { task: 'T036', recordedAt: new Date().toISOString(), evidence, localResult: passed ? 'passed' : 'failed', externalResult: 'incomplete', releaseReady: false, sourceFrozen: frozen, predecessorEvidencePreserved: preserved, sourceFiles: before.length, predecessorEvidenceFiles: previous.length, results: [...results, ...stages.slice(results.length).map(([name, args]) => ({ name, args, result: 'not_run', reason: '前阶段失败，未执行' }))], inheritedExternalChecks: external };
await writeFile(resolve(evidence, 'verification.json'), JSON.stringify(summary, null, 2)); await writeFile(resolve(root, 'artifacts/evidence/T036/current-verification.json'), JSON.stringify(summary, null, 2)); console.log(JSON.stringify({ evidence, localResult: summary.localResult, externalResult: summary.externalResult }));
if (!passed) process.exitCode = 1; else if (process.argv.includes('--strict-external')) process.exitCode = 2;
