import { routeCurrentVerification } from './release/route-current.mjs';
await routeCurrentVerification('T035');
import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T035/runs', new Date().toISOString().replaceAll(':', '-') + '-verify'); await mkdir(evidence, { recursive: true });
async function tree(dirs, skip = []) { const files = []; async function walk(dir) { for (const e of await readdir(dir, { withFileTypes: true })) { if (['node_modules', 'dist', '.git', '.dart_tool', 'build', ...skip].includes(e.name) || e.isSymbolicLink()) continue; const path = resolve(dir, e.name); if (e.isDirectory()) await walk(path); else if (e.isFile()) files.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: createHash('sha256').update(await readFile(path)).digest('hex') }); } } for (const dir of dirs) await walk(resolve(root, dir)); return files.sort((a, b) => a.path.localeCompare(b.path)); }
const before = await tree(['apps/desktop/src', 'packages', 'tests', 'tooling']), previous = await tree(['artifacts/evidence'], ['T035']); await writeFile(resolve(evidence, 'sources-before.json'), JSON.stringify(before, null, 2));
const stages = [
  ['lint', ['tooling/workspace.mjs', 'lint']], ['typecheck', ['tooling/workspace.mjs', 'typecheck']], ['build', ['tooling/workspace.mjs', 'build']],
  ['contracts-and-consumers', ['--test', '--test-concurrency=1', 'tests/contracts/workflow.test.mjs', 'tests/contracts/documents.test.mjs', 'tests/contracts/design.test.mjs', 'tests/contracts/context.test.mjs', 'tests/contracts/annotations.test.mjs', 'tests/contracts/workbench.test.mjs', 'tests/contracts/openai.test.mjs', 'tests/contracts/anthropic.test.mjs', 'tests/runtime/context-agent.test.mjs']],
  ['workflow-ui', ['tests/e2e/workflow-smoke.mjs']], ['documents-ui', ['tests/e2e/documents-smoke.mjs']], ['design-ui', ['tests/e2e/design-smoke.mjs']], ['context-ui', ['tests/e2e/context-smoke.mjs']], ['contracts-ui', ['tests/e2e/contracts-smoke.mjs']]
];
const results = [];
for (const [name, args] of stages) { const dir = resolve(evidence, name); await mkdir(dir, { recursive: true }); const result = await run(process.execPath, args, { env: { ...process.env, EVERYONECODE_EVIDENCE_DIR: dir, EVERYONECODE_TEST_EVIDENCE_DIR: dir, EVERYONECODE_STORAGE_EVIDENCE_DIR: dir }, timeout: 900000, echo: false }); await writeFile(resolve(evidence, name + '.log'), result.output); results.push({ name, command: result.command, result: result.exitCode === 0 ? 'passed' : 'failed', exitCode: result.exitCode }); console.log(name + ': ' + result.exitCode); if (result.exitCode !== 0) break; }
const after = await tree(['apps/desktop/src', 'packages', 'tests', 'tooling']), priorAfter = new Map((await tree(['artifacts/evidence'], ['T035'])).map(x => [x.path, x.sha256]));
const frozen = JSON.stringify(before) === JSON.stringify(after), preserved = previous.every(x => priorAfter.get(x.path) === x.sha256);
const passed = frozen && preserved && results.length === stages.length && results.every(r => r.result === 'passed');
const external = [
  { name: 'T035 real-model-description-to-three-target-designs-and-technical-workflow', result: 'not_run', reason: '专用真实模型凭据/地址/模型环境未配置；协议样本只验证处理，不替代真实AI验收' },
  { name: 'inherited-Apple', result: 'not_run', reason: 'T029/T030/T031/T032的认证macOS/Xcode/iOS原生运行、选择备注、重跑、构建签名与故障仍待验；用户此前确认无Apple环境' },
  { name: 'inherited-other-external-checks', result: 'incomplete', reason: '保留T016/T020/T023/T024/T031/T032报告中的Provider专项、物理Android/USB/插件网络/签名、OAuth/邮件、Git外部认证/AI建议、Windows升级、新机器、五类样本、部署恢复等未通过项；不重写已通过Flutter/Android/PostgreSQL事实' }
];
const summary = { task: 'T035', recordedAt: new Date().toISOString(), evidence, localResult: passed ? 'passed' : 'failed', externalResult: 'incomplete', releaseReady: false, sourceFrozen: frozen, predecessorEvidencePreserved: preserved, sourceFiles: before.length, predecessorEvidenceFiles: previous.length, results, inheritedExternalChecks: external };
await writeFile(resolve(evidence, 'verification.json'), JSON.stringify(summary, null, 2)); await writeFile(resolve(root, 'artifacts/evidence/T035/current-verification.json'), JSON.stringify(summary, null, 2)); console.log(JSON.stringify({ evidence, localResult: summary.localResult, externalResult: summary.externalResult }));
if (!passed) process.exitCode = 1; else if (process.argv.includes('--strict-external')) process.exitCode = 2;
