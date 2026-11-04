import { routeCurrentVerification } from '../release/route-current.mjs';
await routeCurrentVerification('T065');
import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from '../process.mjs';

const args = process.argv.slice(2).filter(a => a !== '--');
if (args[0] !== 'T065' || args.slice(1).some(a => a !== '--strict-external')) throw Error('Usage: pnpm verify:task -- T065 [--strict-external]');
const taskRoot = resolve(root, 'artifacts/evidence/T065'), evidence = resolve(taskRoot, 'runs', new Date().toISOString().replaceAll(':', '-'));
await mkdir(evidence, { recursive: true });
async function sources() {
  const rows = [];
  async function walk(folder) {
    for (const e of await readdir(resolve(root, folder), { withFileTypes: true })) {
      if (e.isSymbolicLink() || ['dist', 'node_modules', 'build', '.dart_tool', '.git'].includes(e.name)) continue;
      const path = folder + '/' + e.name;
      if (e.isDirectory()) await walk(path);
      else rows.push({ path, sha256: createHash('sha256').update(await readFile(resolve(root, path))).digest('hex') });
    }
  }
  for (const folder of ['apps', 'packages', 'tooling', 'tests']) await walk(folder);
  for (const path of ['package.json', 'pnpm-lock.yaml']) rows.push({ path, sha256: createHash('sha256').update(await readFile(resolve(root, path))).digest('hex') });
  return rows.sort((a, b) => a.path.localeCompare(b.path));
}
const before = await sources(); await writeFile(resolve(evidence, 'sources-before.json'), JSON.stringify(before, null, 2));
const index = JSON.parse(await readFile(resolve(root, 'docs/coding/tasks.json'))), current = index.tasks.find(t => t.id === 'T065');
const inheritedReports = [];
for (const id of current.dependencies) {
  const task = index.tasks.find(t => t.id === id);
  if (!(task.status === 'done' || task.status === 'implemented' && task.contractReady === true)) throw Error('Dependency is not ready: ' + id);
  const body = await readFile(resolve(root, task.report), 'utf8');
  inheritedReports.push({ id, status: task.status, contractReady: task.contractReady, report: task.report, sha256: createHash('sha256').update(body).digest('hex') });
}
const consumers = ['tests/runtime/remote-build.test.mjs', 'tests/reliability/release.test.mjs', 'tests/integration/billing/ledger.test.mjs',
  'tests/integration/billing/gateway.test.mjs', 'tests/integration/portal-operations.test.mjs', 'tests/integration/budget.test.mjs', 'tests/integration/skills.test.mjs'];
const stages = [['lint', ['tooling/workspace.mjs', 'lint']], ['typecheck', ['tooling/workspace.mjs', 'typecheck']], ['build', ['tooling/workspace.mjs', 'build']],
  ['deployment-restore-ui', ['--test', '--test-concurrency=1', 'tests/integration/deployment.test.mjs']],
  ['prerequisite-contracts', ['--test', '--test-concurrency=1', ...consumers]]];
const results = [];
for (const [name, command] of stages) {
  console.log('Running ' + name);
  const result = await run(process.execPath, command, { echo: false, timeout: 900000,
    env: { ...process.env, EVERYONECODE_TEST_EVIDENCE_DIR: resolve(evidence, name), EVERYONECODE_EVIDENCE_DIR: resolve(evidence, name) } });
  await writeFile(resolve(evidence, name + '.log'), result.output);
  results.push({ name, command: result.command, exitCode: result.exitCode, result: result.exitCode === 0 ? 'passed' : 'failed' });
  console.log(name + ': exit ' + result.exitCode); if (result.exitCode !== 0) break;
}
const after = await sources(); await writeFile(resolve(evidence, 'sources-after.json'), JSON.stringify(after, null, 2));
const sourceFrozen = JSON.stringify(before) === JSON.stringify(after);
const inheritedExternalChecks = [
  { name: 'production-and-cross-host-recovery', result: 'not_run', reason: '生产主机、TLS/Nginx/systemd、异机/介质/停写切换、RPO/RTO未提供；本地原生PG演练不替代。' },
  { name: 'Apple-Runner', result: 'not_run', reason: 'T029/T030及依赖链：认证macOS/Xcode/iOS、launchd、运行/选择/映射/备注/修改/构建/签名与故障。' },
  { name: 'Windows-distribution', result: 'incomplete', reason: 'T044：干净/第二台Windows、正式签名、物理断电与云CI；现有内部包/本机升级恢复事实保留。' },
  { name: 'auth-and-upstream', result: 'incomplete', reason: 'T054/T055/T056及其前置：真实邮件/OAuth/微信、公网回调、未通过模型/流/工具/缓存/用量专项、旧unknown费用和供应商现金核账。T055两真实渠道既有成功不重置。' },
  { name: 'concurrency-Git-and-skills', result: 'incomplete', reason: 'T057/T064及全部前置：真实供应商多Agent并发/AI合并、Git私库与系统凭据/AI建议、五来源真实skill受控调用和声明版本限制；其他尚未通过的上游外验全部继承。' },
  { name: 'payment', result: 'not_run', reason: '自动支付/退款/发票及商业输入未定义；审计测试/人工入账不是支付接入。' }
];
const passed = sourceFrozen && results.length === stages.length && results.every(r => r.exitCode === 0);
const summary = { task: 'T065', at: new Date().toISOString(), node: process.version, platform: process.platform,
  evidence, localResult: passed ? 'passed' : 'failed', externalResult: 'incomplete', releaseReady: false, sourceFrozen, inheritedReports, inheritedExternalChecks,
  results: [...results, ...stages.slice(results.length).map(([name]) => ({ name, result: 'not_run', reason: '前阶段失败，未执行' }))] };
await writeFile(resolve(evidence, 'verification.json'), JSON.stringify(summary, null, 2));
await writeFile(resolve(taskRoot, 'current-verification.json'), JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ evidence, localResult: summary.localResult, externalResult: summary.externalResult, sourceFrozen, releaseReady: false }));
process.exitCode = passed ? args.includes('--strict-external') ? 2 : 0 : 1;
