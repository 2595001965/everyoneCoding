import { routeCurrentVerification } from './release/route-current.mjs';
await routeCurrentVerification('T039');
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T039/runs', new Date().toISOString().replaceAll(':', '-') + '-verify'); await mkdir(evidence, { recursive: true });
async function tree(dirs, skip = []) { const files = []; async function walk(dir) { for (const e of await readdir(dir, { withFileTypes: true })) { if (['node_modules', 'dist', 'build', '.git', '.dart_tool', '.gradle', ...skip].includes(e.name) || e.isSymbolicLink()) continue; const path = resolve(dir, e.name); if (e.isDirectory()) await walk(path); else if (e.isFile()) files.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: createHash('sha256').update(await readFile(path)).digest('hex') }); } } for (const dir of dirs) await walk(resolve(root, dir)); return files.sort((a, b) => a.path.localeCompare(b.path)); }
const sources = ['apps/desktop/src', 'packages', 'templates', 'tests', 'tooling'], before = await tree(sources), previous = await tree(['artifacts/evidence'], ['T039']); await writeFile(resolve(evidence, 'sources-before.json'), JSON.stringify(before, null, 2));
const stages = [
  ['lint', ['tooling/workspace.mjs', 'lint']], ['typecheck', ['tooling/workspace.mjs', 'typecheck']], ['build', ['tooling/workspace.mjs', 'build']],
  ['contracts-and-consumers', ['--test', '--test-concurrency=1', 'tests/contracts/debug.test.mjs', 'tests/contracts/implementation.test.mjs', 'tests/contracts/context.test.mjs', 'tests/contracts/navigation.test.mjs', 'tests/runtime/changesets.test.mjs']],
  ['debug-ui', ['tests/e2e/debug-smoke.mjs']], ['implementation-ui', ['tests/e2e/implementation-smoke.mjs']], ['contracts-ui', ['tests/e2e/contracts-smoke.mjs']], ['engineering-ui', ['tests/e2e/engineering-smoke.mjs']]
];
const results = [];
for (const [name, args] of stages) { const dir = resolve(evidence, name); await mkdir(dir, { recursive: true }); const r = await run(process.execPath, args, { echo: false, timeout: 1200000, env: { ...process.env, EVERYONECODE_EVIDENCE_DIR: dir, EVERYONECODE_TEST_EVIDENCE_DIR: dir, EVERYONECODE_STORAGE_EVIDENCE_DIR: dir } }); await writeFile(resolve(evidence, name + '.log'), r.output); results.push({ name, command: r.command, result: r.exitCode === 0 ? 'passed' : 'failed', exitCode: r.exitCode }); console.log(name + ': ' + r.exitCode); if (r.exitCode !== 0) break; }
const after = await tree(sources), prior = new Map((await tree(['artifacts/evidence'], ['T039'])).map(f => [f.path, f.sha256])), sourceFrozen = JSON.stringify(before) === JSON.stringify(after), predecessorEvidencePreserved = previous.every(f => prior.get(f.path) === f.sha256);
const passed = sourceFrozen && predecessorEvidencePreserved && results.length === stages.length && results.every(r => r.result === 'passed');
const summary = { task: 'T039', recordedAt: new Date().toISOString(), evidence, node: process.version, localResult: passed ? 'passed' : 'failed', externalResult: 'incomplete', releaseReady: false, sourceFrozen, predecessorEvidencePreserved, sourceFiles: before.length, predecessorEvidenceFiles: previous.length, results: [...results, ...stages.slice(results.length).map(([name]) => ({ name, result: 'not_run', reason: '前阶段失败，未运行' }))], inheritedExternalChecks: [
  { name: 'real-model-diagnosis', result: 'not_run', reason: '未发现本轮可用的真实Provider验收配置；协议服务器只验证传输、契约、失败和集成，不计真实模型。产品复用现有Vault及三类真实Provider入口。' },
  { name: 'native-Android', result: 'separate_evidence_required', reason: '此聚合只运行主机侧契约和真实HTTP；Android原生复现/修改/回归通过 tooling/verify-debug-android.mjs 单独记录，不自动继承为本轮通过。' },
  { name: 'native-Apple', result: 'not_run', reason: '继承T029/T030/T031/T032/T033/T034/T038认证macOS/Xcode/iOS原生运行、映射、备注、局部重跑、构建/签名与故障恢复；无Apple环境，三端同期首发门槛不变。' },
  { name: 'other-inherited', result: 'incomplete', reason: '继承T020/T028/T030/T034/T037/T038全部仍未通过的外验：完整真实工作流/模型协议工具缓存及旧未知费用、物理Android/USB/原生插件/生产签名、邮件/Google/GitHub/微信、Git私库/系统凭据/AI建议与合并、Windows安装升级签名、新机器/云CI、五类授权样本、部署运维恢复和支付商业输入；已通过Flutter/Android/PostgreSQL/T055事实保持。历史证据缺口不伪造补齐。' }
] };
await writeFile(resolve(evidence, 'sources-after.json'), JSON.stringify(after, null, 2)); await writeFile(resolve(evidence, 'verification.json'), JSON.stringify(summary, null, 2)); await writeFile(resolve(root, 'artifacts/evidence/T039/current-verification.json'), JSON.stringify(summary, null, 2)); console.log(JSON.stringify({ evidence, localResult: summary.localResult, externalResult: summary.externalResult }));
if (!passed) process.exitCode = 1; else if (process.argv.includes('--strict-external')) process.exitCode = 2;
