import { routeCurrentVerification } from './release/route-current.mjs';
await routeCurrentVerification('T011');
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { root, run } from './process.mjs';
const strict = process.argv.includes('--strict-external');
const evidence = resolve(process.env.EVERYONECODE_TASK_EVIDENCE_DIR || 'artifacts/evidence/T011', 'run-' + new Date().toISOString().replace(/[:.]/g, '-'));
await mkdir(evidence, { recursive: true });
const index = JSON.parse(await readFile(resolve(root, 'docs/coding/tasks.json'), 'utf8'));
const eligible = index.tasks.filter(t => t.status === 'todo' && t.dependencies.every(id => { const p = index.tasks.find(t => t.id === id); return p.status === 'done' || !['T045', 'T066'].includes(t.id) && p.status === 'implemented' && p.contractReady; })).map(t => t.id);
const results = [];
const steps = [
  ['lint', ['tooling/workspace.mjs', 'lint']], ['typecheck', ['tooling/workspace.mjs', 'typecheck']], ['build', ['tooling/workspace.mjs', 'build']],
  ['auth-tests', ['--test', '--test-concurrency=1', 'tests/integration/desktop-auth.test.mjs', 'tests/integration/email-auth.test.mjs', 'tests/integration/oauth.test.mjs', 'tests/integration/wechat.test.mjs', 'tests/integration/wechat-http.test.mjs', 'tests/contracts/wechat-protocol.test.mjs', 'tests/integration/platform-accounts.test.mjs', 'tests/storage/persistence.test.mjs', 'tests/contracts/workbench.test.mjs']],
  ['desktop-auth-smoke', ['tests/e2e/desktop-auth-smoke.mjs']],
  ['oauth-session-smoke', ['tests/e2e/oauth-session-smoke.mjs']],
  ['workbench-smoke', ['tests/e2e/workbench-smoke.mjs']],
  ['contracts-smoke', ['tests/e2e/contracts-smoke.mjs']]
];
for (const [name, args] of steps) {
  const result = await run(process.execPath, args, { echo: false, timeout: 600000, env: { ...process.env, EVERYONECODE_EVIDENCE_DIR: resolve(evidence, name), EVERYONECODE_TEST_EVIDENCE_DIR: resolve(evidence, name), EVERYONECODE_STORAGE_EVIDENCE_DIR: resolve(evidence, name) } });
  await writeFile(resolve(evidence, name + '.log'), result.output);
  results.push({ name, command: result.command, exitCode: result.exitCode, result: result.exitCode === 0 ? 'passed' : 'failed' }); console.log(name + ': ' + results.at(-1).result);
  if (result.exitCode !== 0) { process.exitCode = 1; break; }
}
const external = [
  { name: 'real-email-delivery-and-desktop-login', result: 'not_run', requires: '指定测试邮箱、SMTP 实际收件与桌面登录证据（T008）' },
  { name: 'real-google-github-authorization-return', result: 'not_run', requires: '两家真实应用、固定 HTTPS 门户 /auth/desktop 回调和测试身份（T009）' },
  { name: 'real-wechat-authorization-return', result: 'not_run', requires: '真实微信网站应用、备案回调域、测试微信身份（T010）' }
];
const summary = { task: 'T011', createdAt: new Date().toISOString(), eligibleTodoAtVerification: eligible, results, external, contractReady: results.length === steps.length && results.every(r => r.result === 'passed'), externalResult: 'incomplete', releaseReady: false };
await writeFile(resolve(evidence, 'verification.json'), JSON.stringify(summary, null, 2));
await writeFile(resolve(root, 'artifacts/evidence/T011/latest.json'), JSON.stringify({ evidence, ...summary }, null, 2));
if (strict && !process.exitCode) process.exitCode = 2;
console.log(JSON.stringify({ evidence, local: summary.contractReady, external: 'incomplete', releaseReady: false }));
