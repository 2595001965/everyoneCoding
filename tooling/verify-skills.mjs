import { routeCurrentVerification } from './release/route-current.mjs';
await routeCurrentVerification('T064');
import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from './process.mjs';
const taskRoot = resolve(root, 'artifacts/evidence/T064'), evidence = resolve(taskRoot, 'runs', new Date().toISOString().replaceAll(':', '-') + '-verify'); await mkdir(evidence, { recursive: true });
async function tree(roots, omit = []) {
  const rows = [];
  async function walk(path) { for (const e of await readdir(resolve(root, path), { withFileTypes: true })) { if (['dist', 'node_modules', '.git', '.dart_tool', 'build', ...omit].includes(e.name) || e.isSymbolicLink()) continue; const name = path + '/' + e.name; if (e.isDirectory()) await walk(name); else rows.push({ path: name, sha256: createHash('sha256').update(await readFile(resolve(root, name))).digest('hex') }); } }
  for (const path of roots) await walk(path);
  if (roots.includes('packages')) for (const name of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.base.json']) rows.push({ path: name, sha256: createHash('sha256').update(await readFile(resolve(root, name))).digest('hex') });
  return rows.sort((a, b) => a.path.localeCompare(b.path));
}
const before = await tree(['apps/desktop/src', 'packages', 'tests', 'tooling']), previous = await tree(['artifacts/evidence'], ['T064']); await writeFile(resolve(evidence, 'sources-before.json'), JSON.stringify(before, null, 2)); await writeFile(resolve(evidence, 'predecessors-before.json'), JSON.stringify(previous, null, 2));
const tests = ['tests/integration/skills.test.mjs', 'tests/integration/deepseek-harness-importer.test.mjs', 'tests/integration/workbuddy-importer.test.mjs', 'tests/integration/claude-code-importer.test.mjs', 'tests/integration/codex-importer.test.mjs', 'tests/integration/opencode-importer.test.mjs', 'tests/integration/importers.test.mjs', 'tests/storage/persistence.test.mjs', 'tests/contracts/core.test.mjs', 'tests/contracts/documents.test.mjs', 'tests/contracts/memory.test.mjs', 'tests/contracts/context.test.mjs', 'tests/runtime/context-agent.test.mjs', 'tests/runtime/agent.test.mjs', 'tests/runtime/project-transfer.test.mjs'];
const stages = [['lint', ['tooling/workspace.mjs', 'lint']], ['typecheck', ['tooling/workspace.mjs', 'typecheck']], ['build', ['tooling/workspace.mjs', 'build']], ['contracts-and-consumers', ['--test', '--test-concurrency=1', ...tests]], ...['skills', 'agent', 'context', 'deepseek-harness', 'workbuddy', 'claude-code', 'codex', 'opencode', 'importers', 'contracts', 'engineering'].map(name => [name + '-ui', ['tests/e2e/' + name + '-smoke.mjs']])];
const results = [];
for (const [name, args] of stages) {
  const dir = resolve(evidence, name); await mkdir(dir, { recursive: true }); console.log('Running ' + name);
  const result = await run(process.execPath, args, { timeout: 900000, echo: false, env: { ...process.env, EVERYONECODE_EVIDENCE_DIR: dir, EVERYONECODE_TEST_EVIDENCE_DIR: dir, EVERYONECODE_STORAGE_EVIDENCE_DIR: dir } });
  await writeFile(resolve(evidence, name + '.log'), result.output); results.push({ name, command: result.command, result: result.exitCode === 0 ? 'passed' : 'failed', exitCode: result.exitCode }); console.log(name + ': exit ' + result.exitCode); if (result.exitCode !== 0) break;
}
const after = await tree(['apps/desktop/src', 'packages', 'tests', 'tooling']), later = new Map((await tree(['artifacts/evidence'], ['T064'])).map(x => [x.path, x.sha256])); await writeFile(resolve(evidence, 'sources-after.json'), JSON.stringify(after, null, 2));
const frozen = JSON.stringify(before) === JSON.stringify(after), preserved = previous.every(x => later.get(x.path) === x.sha256), passed = frozen && preserved && results.length === stages.length && results.every(r => r.exitCode === 0);
const inheritedExternalChecks = [
  { name: 'Harness-scope', result: 'limited', reason: '继承T063：Session v4真实本机样本已核对，写入器应用版本未知；旧版/未来版本及原插件运行时未声明支持' },
  { name: 'other-tool-adapters-and-skills', result: 'not_run', reason: '五来源Skill兼容/启用/受控工具调用本地检查由本任务执行；外部真实模型结果单独记录，不以协议服务器代替。T058及T059～T063的版本/来源限制保持原范围' },
  { name: 'providers-Agent', result: 'incomplete', reason: '继承T013/T014/T016完整流、工具、缓存和用量外验及真实失败/未知费用；本次零新外部模型请求，历史真实会话不是当前Agent外验' },
  { name: 'Apple-native', result: 'not_run', reason: '继承T058→T043→T032/T031/T030/T029认证macOS/Xcode/iOS运行、选择备注、修改重跑、构建签名与故障；既有无环境结论保留' },
  { name: 'remaining-T058-inherited', result: 'incomplete', reason: '真实邮件/OAuth/微信(T010.contractReady=false)、Git私库/系统凭据/AI合并建议、物理Android ARM64/USB/插件生产签名、T026后续消费者、Windows安装更新签名/新机器/云CI、部署恢复/支付、T005/T006/T017旧证据缺口。Flutter/本机Android/PostgreSQL/T055已有通过事实保持原范围' }
];
const external = await run(process.execPath, ['tooling/verify-skills-external.mjs'], { timeout: 1800000, echo: false, env: { ...process.env, EVERYONECODE_TEST_EVIDENCE_DIR: resolve(evidence, 'external') } }); await writeFile(resolve(evidence, 'external.log'), external.output); const externalReport = JSON.parse(await readFile(resolve(evidence, 'external/skills-external.json'), 'utf8'));
const summary = { externalSkillResult: externalReport.result, externalSkillExitCode: external.exitCode, task: 'T064', at: new Date().toISOString(), evidence, localResult: passed ? 'passed' : 'failed', externalResult: 'incomplete', releaseReady: false, sourceFrozen: frozen, predecessorEvidencePreserved: preserved, sourceFiles: before.length, predecessorEvidenceFiles: previous.length, results: [...results, ...stages.slice(results.length).map(([name, args]) => ({ name, args, result: 'not_run', reason: '前阶段失败，未执行' }))], inheritedExternalChecks };
await writeFile(resolve(evidence, 'verification.json'), JSON.stringify(summary, null, 2)); await writeFile(resolve(taskRoot, 'current-verification.json'), JSON.stringify(summary, null, 2)); console.log(JSON.stringify({ evidence, localResult: summary.localResult, externalResult: 'incomplete', sourceFrozen: frozen, predecessorEvidencePreserved: preserved }));
if (!passed) process.exitCode = 1; else if (process.argv.includes('--strict-external')) process.exitCode = 2;
