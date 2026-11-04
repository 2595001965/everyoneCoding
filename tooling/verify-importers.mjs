import { routeCurrentVerification } from './release/route-current.mjs';
await routeCurrentVerification('T058');
import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from './process.mjs';
const taskRoot = resolve(root, 'artifacts/evidence/T058'), evidence = resolve(taskRoot, 'runs', new Date().toISOString().replaceAll(':', '-') + '-verify'); await mkdir(evidence, { recursive: true });
const taskIndex = JSON.parse(await readFile(resolve(root, 'docs/coding/tasks.json'), 'utf8'));
const task = taskIndex.tasks.find(t => t.id === 'T058');
const prerequisites = await Promise.all(task.dependencies.map(async id => {
  const item = taskIndex.tasks.find(t => t.id === id);
  if (!item || !(item.status === 'done' || item.status === 'implemented' && item.contractReady === true)) throw Error('T058 prerequisite unavailable: ' + id);
  return { id, status: item.status, contractReady: item.contractReady, report: item.report, reportSha256: createHash('sha256').update(await readFile(resolve(root, item.report))).digest('hex') };
}));
async function tree(roots, omit = []) { const rows = []; async function walk(path) { for (const e of await readdir(resolve(root, path), { withFileTypes: true })) { if (['dist', 'node_modules', '.git', '.dart_tool', 'build', ...omit].includes(e.name) || e.isSymbolicLink()) continue; const name = path + '/' + e.name; if (e.isDirectory()) await walk(name); else rows.push({ path: name, sha256: createHash('sha256').update(await readFile(resolve(root, name))).digest('hex') }); } } for (const path of roots) await walk(path); if (roots.includes('packages')) for (const name of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.base.json']) rows.push({ path: name, sha256: createHash('sha256').update(await readFile(resolve(root, name))).digest('hex') }); return rows.sort((a, b) => a.path.localeCompare(b.path)); }
const before = await tree(['apps/desktop/src', 'packages', 'tests', 'tooling']), previous = await tree(['artifacts/evidence'], ['T058']);
await writeFile(resolve(evidence, 'sources-before.json'), JSON.stringify(before, null, 2));
const tests = ['tests/integration/importers.test.mjs', 'tests/storage/persistence.test.mjs', 'tests/contracts/core.test.mjs', 'tests/contracts/documents.test.mjs', 'tests/contracts/memory.test.mjs', 'tests/contracts/context.test.mjs', 'tests/runtime/context-agent.test.mjs', 'tests/runtime/agent.test.mjs', 'tests/runtime/project-transfer.test.mjs'];
const adapterConsumers = ['opencode', 'codex', 'claude-code', 'workbuddy', 'deepseek-harness'].map(name => 'tests/integration/' + name + '-importer.test.mjs');
const stages = [['lint', ['tooling/workspace.mjs', 'lint']], ['typecheck', ['tooling/workspace.mjs', 'typecheck']], ['build', ['tooling/workspace.mjs', 'build']], ['contracts-and-consumers', ['--test', '--test-concurrency=1', ...tests]],
  ['adapter-and-skill-consumers', ['--test', '--test-concurrency=1', ...adapterConsumers, 'tests/integration/skills.test.mjs']],
  ...['importers', 'context', 'transfer', 'projects', 'documents', 'contracts', 'engineering'].map(name => [name + '-ui', ['tests/e2e/' + name + '-smoke.mjs']])];
const results = [];
for (const [name, args] of stages) { const dir = resolve(evidence, name); await mkdir(dir, { recursive: true }); console.log('Running ' + name);
  const result = await run(process.execPath, args, { timeout: 900000, echo: false, env: { ...process.env, EVERYONECODE_EVIDENCE_DIR: dir, EVERYONECODE_TEST_EVIDENCE_DIR: dir, EVERYONECODE_STORAGE_EVIDENCE_DIR: dir } });
  await writeFile(resolve(evidence, name + '.log'), result.output); results.push({ name, command: result.command, result: result.exitCode === 0 ? 'passed' : 'failed', exitCode: result.exitCode }); console.log(name + ': exit ' + result.exitCode); if (result.exitCode !== 0) break;
}
const after = await tree(['apps/desktop/src', 'packages', 'tests', 'tooling']), later = new Map((await tree(['artifacts/evidence'], ['T058'])).map(x => [x.path, x.sha256]));
await writeFile(resolve(evidence, 'sources-after.json'), JSON.stringify(after, null, 2));
const frozen = JSON.stringify(before) === JSON.stringify(after), preserved = previous.every(x => later.get(x.path) === x.sha256), passed = frozen && preserved && results.length === stages.length && results.every(r => r.exitCode === 0);
const inheritedExternalChecks = [
  { name: 'external-tool-adapters', result: 'incomplete', reason: '已注册五来源适配器与skill检查服务，本轮复验其契约；各来源真实版本/样本成功沿用T059～T064最新报告范围，未知写入器及真实模型受控skill调用待验，不因历史not_run否认已有成果', tasks: taskIndex.tasks.filter(t => ['T059','T060','T061','T062','T063','T064'].includes(t.id)).map(t => ({ id: t.id, status: t.status, report: t.report })) },
  { name: 'providers-Agent', result: 'incomplete', reason: '继承T013/T014/T016完整流、工具、缓存和用量外验及真实失败/未知费用；本次新任务参考用本地真实HTTP协议服务器验证，零外部模型请求' },
  { name: 'Apple-native', result: 'not_run', reason: '继承T043经T032/T031/T030/T029的认证macOS/Xcode/iOS运行、选择备注、修改重跑、构建签名及Apple故障；原报告已确认无环境，未用Windows/Android/浏览器替代' },
  { name: 'remaining-inherited', result: 'incomplete', reason: '继承T043/T018/T003/T016：邮件及Google/GitHub/微信真实回调、Git私库认证/AI建议/系统凭据、物理Android ARM64/USB/插件与生产签名、Windows干净机器/完整更新交接/物理断电/签名/云CI、生产/异机部署恢复/支付商业输入、T005/T006/T017旧证据缺口。T010契约、Flutter/本机Android/PostgreSQL/T055、T044本机原生安装修复和T065本地部署恢复已有成功保留其最新证据范围；不沿用旧报告的缺工具/安装失败结论' }
];
const summary = { task: 'T058', at: new Date().toISOString(), evidence, localResult: passed ? 'passed' : 'failed', externalResult: 'incomplete', releaseReady: false, sourceFrozen: frozen, predecessorEvidencePreserved: preserved, sourceFiles: before.length, predecessorEvidenceFiles: previous.length,
  prerequisites, taskAcceptanceResult: passed ? 'passed' : 'failed', results: [...results, ...stages.slice(results.length).map(([name, args]) => ({ name, args, result: 'not_run', reason: '前阶段失败，未执行' }))], inheritedExternalChecks };
await writeFile(resolve(evidence, 'verification.json'), JSON.stringify(summary, null, 2)); await writeFile(resolve(taskRoot, 'current-verification.json'), JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ evidence, localResult: summary.localResult, externalResult: 'incomplete', sourceFrozen: frozen, predecessorEvidencePreserved: preserved }));
if (!passed) process.exitCode = 1; else if (process.argv.includes('--strict-external')) process.exitCode = 2;
