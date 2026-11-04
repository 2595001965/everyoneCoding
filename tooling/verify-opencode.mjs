import { routeCurrentVerification } from './release/route-current.mjs';
await routeCurrentVerification('T059');
import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from './process.mjs';
const taskRoot = resolve(root, 'artifacts/evidence/T059'), evidence = resolve(taskRoot, 'runs', new Date().toISOString().replaceAll(':', '-') + '-verify'); await mkdir(evidence, { recursive: true });
async function tree(roots, omit = []) { const rows = []; async function walk(path) { for (const e of await readdir(resolve(root, path), { withFileTypes: true })) { if (['dist', 'node_modules', '.git', '.dart_tool', 'build', ...omit].includes(e.name) || e.isSymbolicLink()) continue; const name = path + '/' + e.name; if (e.isDirectory()) await walk(name); else rows.push({ path: name, sha256: createHash('sha256').update(await readFile(resolve(root, name))).digest('hex') }); } } for (const path of roots) await walk(path); if (roots.includes('packages')) for (const name of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.base.json']) rows.push({ path: name, sha256: createHash('sha256').update(await readFile(resolve(root, name))).digest('hex') }); return rows.sort((a, b) => a.path.localeCompare(b.path)); }
const before = await tree(['apps/desktop/src', 'packages', 'tests', 'tooling']), previous = await tree(['artifacts/evidence'], ['T059']); await writeFile(resolve(evidence, 'sources-before.json'), JSON.stringify(before, null, 2));
const tests = ['tests/integration/opencode-importer.test.mjs', 'tests/integration/importers.test.mjs', 'tests/storage/persistence.test.mjs', 'tests/contracts/core.test.mjs', 'tests/contracts/documents.test.mjs', 'tests/contracts/memory.test.mjs', 'tests/contracts/context.test.mjs', 'tests/runtime/context-agent.test.mjs', 'tests/runtime/agent.test.mjs', 'tests/runtime/project-transfer.test.mjs'];
const stages = [['lint', ['tooling/workspace.mjs', 'lint']], ['typecheck', ['tooling/workspace.mjs', 'typecheck']], ['build', ['tooling/workspace.mjs', 'build']], ['native-export', ['tooling/capture-opencode.mjs']], ['contracts-and-consumers', ['--test', '--test-concurrency=1', ...tests]], ...['opencode', 'importers', 'contracts', 'engineering'].map(name => [name + '-ui', ['tests/e2e/' + name + '-smoke.mjs']])];
const results = [];
for (const [name, args] of stages) {
  const dir = resolve(evidence, name); await mkdir(dir, { recursive: true }); console.log('Running ' + name);
  const result = await run(process.execPath, args, { timeout: 900000, echo: false, env: { ...process.env, EVERYONECODE_EVIDENCE_DIR: dir, EVERYONECODE_TEST_EVIDENCE_DIR: dir, EVERYONECODE_STORAGE_EVIDENCE_DIR: dir } });
  await writeFile(resolve(evidence, name + '.log'), result.output); results.push({ name, command: result.command, result: result.exitCode === 0 ? 'passed' : 'failed', exitCode: result.exitCode }); console.log(name + ': exit ' + result.exitCode); if (result.exitCode !== 0) break;
}
const after = await tree(['apps/desktop/src', 'packages', 'tests', 'tooling']), later = new Map((await tree(['artifacts/evidence'], ['T059'])).map(x => [x.path, x.sha256])); await writeFile(resolve(evidence, 'sources-after.json'), JSON.stringify(after, null, 2));
const frozen = JSON.stringify(before) === JSON.stringify(after), preserved = previous.every(x => later.get(x.path) === x.sha256), passed = frozen && preserved && results.length === stages.length && results.every(r => r.exitCode === 0);
const inheritedExternalChecks = [
  { name: 'OpenCode-scope', result: 'limited', reason: '支持1.18.32实际官方CLI导出及目录skill；真实用户shell事件，不含LLM完成。未知版本拒绝，skill无版本降级且禁用。未读取用户历史数据库、远程附件/技能URL或继承原权限，不代表T064启用调用通过' },
  { name: 'other-tool-adapters-and-skills', result: 'not_run', reason: '继承T058：Codex/Claude Code/WorkBuddy/DeepSeek Harness真实版本样本及T064检查启用/调用仍由各自任务验证' },
  { name: 'providers-Agent', result: 'incomplete', reason: '继承T013/T014/T016完整流、工具、缓存和用量外验及真实失败/未知费用；本次零外部模型请求，不用CLI shell样本冒充LLM完成' },
  { name: 'Apple-native', result: 'not_run', reason: '继承T043经T032/T031/T030/T029认证macOS/Xcode/iOS运行、选择备注、修改重跑、构建签名与故障；既有无环境结论保留' },
  { name: 'remaining-T058-inherited', result: 'incomplete', reason: '真实邮件/OAuth/微信(T010.contractReady=false)、Git私库/系统凭据/AI合并建议、物理Android ARM64/USB/插件生产签名、T026后续消费者、Windows安装更新签名/新机器/云CI、部署恢复/支付、T005/T006/T017旧证据缺口。Flutter/本机Android/PostgreSQL/T055既有通过事实保留原范围' }
];
const summary = { task: 'T059', at: new Date().toISOString(), evidence, localResult: passed ? 'passed' : 'failed', externalResult: 'incomplete', releaseReady: false, sourceFrozen: frozen, predecessorEvidencePreserved: preserved, sourceFiles: before.length, predecessorEvidenceFiles: previous.length, results: [...results, ...stages.slice(results.length).map(([name, args]) => ({ name, args, result: 'not_run', reason: '前阶段失败，未执行' }))], inheritedExternalChecks };
await writeFile(resolve(evidence, 'verification.json'), JSON.stringify(summary, null, 2)); await writeFile(resolve(taskRoot, 'current-verification.json'), JSON.stringify(summary, null, 2)); console.log(JSON.stringify({ evidence, localResult: summary.localResult, externalResult: 'incomplete', sourceFrozen: frozen, predecessorEvidencePreserved: preserved }));
if (!passed) process.exitCode = 1; else if (process.argv.includes('--strict-external')) process.exitCode = 2;
