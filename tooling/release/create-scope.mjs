// One-time, reviewable migration. Refuses to overwrite an existing scope.
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { root } from '../process.mjs';
import { scopeFile } from './scope.mjs';

const index = JSON.parse(await readFile(resolve(root, 'docs/coding/tasks.json'), 'utf8'));
const productVersion = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8')).version;
const scope = { schemaVersion: 1, id: 'windows-web-android-v1', version: '1.0.0', productVersion, date: '2026-10-26', timezone: 'Asia/Shanghai',
  authority: 'User instruction 2026-10-26: complete all non-Apple features, real acceptance and actual publication; Apple work suspended until explicitly resumed and environment ready.',
  document: 'docs/releases/windows-web-android-scope.md', historicalIndex: 'artifacts/evidence/release-scope/2026-10-26/before/docs__coding__tasks.json',
  includedPlatforms: ['windows', 'web', 'android', 'platform-api', 'portal', 'shared'],
  suspendedPlatforms: ['ios', 'macos'], resumeCondition: '用户明确恢复 Apple 范围且授权 macOS/Xcode/设备/签名等所需环境就绪；不得自动恢复。',
  checks: [], tasks: [], acceptance: [], requirements: [], scenarios: [], nonFunctional: [] };
function check(id, kind, command, extra = {}) { scope.checks.push({ id, kind, ...(command ? { command } : {}), ...extra }); return id; }
const common = ['lint', 'typecheck', 'build', 'test'].map(stage => check('engineering.' + stage, 'local', ['tooling/workspace.mjs', stage], { timeoutMs: stage === 'test' ? 3600000 : 900000 }));
check('scope.policy', 'local', ['--test', 'tests/integration/release-scope.test.mjs']); common.push('scope.policy');
const ui = {
  T000:'engineering',T001:'dev',T002:'contracts',T003:'storage',T004:'runtime',T005:'workbench',T006:'projects',T007:'platform-accounts',
  T008:'email-auth',T009:'oauth-wechat',T010:'wechat',T011:'desktop-auth',T012:'providers',T013:'openai',T014:'anthropic',T015:'usage',T016:'agent',T017:'documents',T018:'memory',T019:'memory-extraction',T020:'context',T021:'design',T022:'designer',T023:'codegen-web',T024:'codegen-flutter',T025:'source-import',T026:'codegen-flutter',T027:'preview-web',T028:'android',T031:'annotations',T032:'structure',T033:'api-index',T034:'navigation',T035:'workflow',T036:'planner',T037:'changesets',T038:'implementation',T039:'debug',T040:'problem-memory',T041:'git',T042:'git-conflicts',T043:'transfer',T046:'refactor',T047:'consistency',T048:'api-authoring',T049:'global-debug',T050:'orchestrator',T051:'agent-merge',T052:'catalog',T053:'pricing',T054:'ledger',T055:'gateway',T056:'portal',T057:'budget',T058:'importers',T059:'opencode',T060:'codex',T061:'claude-code',T062:'workbuddy',T063:'deepseek-harness',T064:'skills'
};
const bindings = Object.fromEntries(index.tasks.map(t => [t.id, [...common]]));
for (const [task, name] of Object.entries(ui)) bindings[task].push(check(task + '.ui', 'local', ['tests/e2e/' + name + '-smoke.mjs'], { timeoutMs: 1200000 }));
function external(id, tasks, description, inputs, command, report) {
  check(id, 'external', command, { description, inputs, ...(report ? { report } : {}), timeoutMs: 1200000 });
  for (const task of tasks) bindings[task].push(id);
}
external('auth.mail', ['T008','T011'], '真实邮件注册、验证、恢复、退出和重复投递', ['SMTP TLS/发件身份配置、真实测试收件身份、可访问邮件门户']);
external('auth.google', ['T009','T011'], 'Google 真实授权、注册、绑定、取消和回调', ['Google 应用与精确 HTTPS redirect、安全凭据、用户完成授权']);
external('auth.github', ['T009','T011'], 'GitHub 真实授权、注册、绑定、取消和回调', ['GitHub 应用与精确 HTTPS redirect、安全凭据、用户完成授权']);
external('auth.wechat', ['T010','T011'], '微信真实扫码、网站应用回调、注册与绑定', ['微信网站应用和备案回调域、安全凭据、用户扫码']);
external('provider.openai', ['T013','T015','T016'], 'Chat/Responses 两端点真实生成、流、工具、取消与用量', ['EVERYONECODE_OPENAI_CHAT_*、EVERYONECODE_OPENAI_RESPONSES_* 安全配置'], ['tooling/verify-openai-external.mjs'], { file: 'openai-external.json', array: 'results' });
external('provider.anthropic', ['T014','T015','T016'], 'Anthropic 真实生成、流、工具、缓存和用量专项', ['EVERYONECODE_ANTHROPIC_* 安全配置'], ['tooling/verify-anthropic-external.mjs'], { file: 'anthropic-external.json', array: 'results' });
external('agent.tools', ['T016'], '真实 Agent 文件工具读写及恢复', ['已授权真实 Provider 配置'], ['tooling/verify-agent-external.mjs'], { file: 'agent-external.json', array: 'results' });
external('memory.extraction', ['T019'], '真实模型自动长期记忆与冲突处理', ['真实模型调用配置'], ['tooling/verify-memory-extraction-external.mjs'], { file: 'memory-extraction-external.json', array: 'results' });
external('workflow.model', ['T035','T036'], '真实模型需求/界面/技术方案、确认与依赖计划', ['具备结构化生成能力的已授权模型']);
external('android.native', ['T024','T026','T028','T031'], '从零/源码导入原生运行、选择备注、真实请求、重连、构建和恢复', ['已授权 Android 原生模拟器/设备，当前源码和制品匹配的原生验收证据'], ['tooling/verify-android-external.mjs', '--strict-external'], { file: 'android-external.json', array: 'checks' });
external('implementation.model', ['T038'], '真实模型生成、ChangeSet、Web 与真实后端业务闭环', ['T038_BASE_URL / T038_MODEL / T038_ENDPOINT / 安全注入 T038_MODEL_KEY'], ['tooling/verify-implementation-external.mjs', '--strict-external'], { file: 'external.json', array: 'checks', allowPartial: true });
external('implementation.android', ['T038'], '本版本模型生成产物在原生 Android 运行、修改、业务提交和构建', ['真实生成产物清单、原生 Android 样本验收']);
external('debug.model', ['T039','T040','T049'], '真实模型页面/功能/全局修复、失败记录和回归', ['授权模型配置、实际 Web/Android 故障样本']);
external('git.remote', ['T025','T041','T042','T043'], '真实认证远端克隆、推拉、冲突、凭据辅助器和 AI 提交建议', ['明确授权的 Git 测试仓库与系统凭据辅助器、模型配置']);
external('refactor.android', ['T046','T047'], 'Dart 语义改名后原生 Android、跨资料恢复与无关对象保留', ['当前版本 Android 原生运行和恢复证据']);
external('api.model', ['T048'], '真实模型接口增删/绑定/依赖与实际业务提交', ['T048_BASE_URL / T048_MODEL / T048_ENDPOINT / 安全注入 T048_MODEL_KEY'], ['tooling/verify-api-authoring-external.mjs', '--strict-external'], { file: 'external.json', array: 'checks', allowPartial: true });
external('api.android', ['T048','T049'], '接口修改/排查后的 Android 原生业务与构建', ['真实接口修改产物及当前原生验收']);
external('agents.real', ['T050','T051','T057'], '真实多 Agent 并发、冲突合并、取消恢复及费用去重', ['授权真实模型与费用核对范围、实际并发证据']);
external('billing.reconciliation', ['T054','T055','T056','T057'], '供应商请求/用量/账单对账，旧 unknown 结果的明确结案', ['授权供应商请求/用量对账入口及测试金额范围']);
for (const [task, source] of Object.entries({ T059:'opencode',T060:'codex',T061:'claude-code',T062:'workbuddy',T063:'deepseek-harness' })) external('imports.' + source, [task], '真实已声明版本的 ' + source + ' 样本与兼容边界验证', ['授权真实样本及写入器版本，按已有只读适配器核验']);
external('skills.real', ['T064'], '五来源 skill 经真实模型受控调用', ['真实工具模型配置及五来源授权样本'], ['tooling/verify-skills-external.mjs', '--strict-external'], { file: 'skills-external.json', array: 'results' });
for (const [id, description] of Object.entries({ installed:'安装后正常入口、升级交接、失败回退及退出恢复', clean:'干净 Windows/独立环境安装、升级、卸载及资料保护', signing:'正式 Windows 代码签名、签名链和校验', fault:'Windows 中断、磁盘故障和恢复专项' })) external('windows.' + id, ['T044'], description, [id === 'signing' ? '现有签名材料或私有签名服务及权限' : '对应原生安装环境与当前包验收记录']);
external('operations.production', ['T065'], '平台 API/门户正式部署、TLS、健康检查、登录/网关访问', ['已有授权部署主机、域名/TLS、服务账户、独立数据库与密钥配置']);
external('operations.recovery', ['T065'], '异机灾备恢复、备份介质、RPO/RTO与回滚', ['授权灾备目标、备份保管位置和恢复验收条件']);
external('distribution.published', ['T066'], '实际上传/分发、下载校验、安装、发布后检查与回滚目标', ['明确授权的实际发布渠道和访问权限；所有当前必验项先通过']);
for (const [id, command] of Object.entries({ 'windows.reliability':['--test','--test-concurrency=1','tests/reliability/release.test.mjs'], 'windows.desktop':['tests/reliability/desktop-smoke.mjs'], 'windows.performance':['tests/reliability/index-benchmark.mjs'], 'operations.local':['--test','--test-concurrency=1','tests/integration/deployment.test.mjs'] })) bindings[id.startsWith('windows') ? 'T044' : 'T065'].push(check(id, 'local', command, { timeoutMs: 1200000 }));
const mixed = new Set(['T000','T021','T022','T024','T026','T031','T032','T033','T034','T035','T036','T037','T038','T039','T040','T043','T045','T046','T047','T048','T049','T050','T051','T065','T066']);
for (const task of index.tasks) {
  const appleOnly = ['T029','T030'].includes(task.id);
  const acceptance = [];
  for (const [i, text] of task.acceptance.entries()) {
    const platforms = appleOnly ? ['ios','macos'] : mixed.has(task.id) ? ['shared','web','android'] : ['shared'];
    const id = task.id + '.ac' + (i + 1) + (appleOnly ? '.apple' : '.current');
    scope.acceptance.push({ id, task: task.id, originalCriterion: i + 1, text, platforms, disposition: appleOnly ? 'suspended' : 'included', checks: appleOnly ? [] : [...bindings[task.id]], ...(appleOnly ? { reason: 'User-authorized Apple pause', resumeCondition: scope.resumeCondition } : {}), historicalReport: task.reportFile }); acceptance.push(id);
    if (mixed.has(task.id)) {
      const apple = task.id + '.ac' + (i + 1) + '.apple';
      scope.acceptance.push({ id: apple, task: task.id, originalCriterion: i + 1, text: '原条目涉及 Apple 目标的开发/联调/运行/构建/签名部分；共有逻辑、Android/Web、历史资料读取和导出仍纳入。', platforms: ['ios','macos'], disposition: 'suspended', checks: [], reason: 'User-authorized Apple pause', resumeCondition: scope.resumeCondition, historicalReport: task.reportFile }); acceptance.push(apple);
    }
  }
  if (task.id === 'T029') { const id = 'T029.shared-contracts'; scope.acceptance.push({ id, task: task.id, text: '非 Apple 消费者使用的共享执行、认证、取消、恢复协议保持回归', platforms: ['shared'], disposition: 'included', checks: [...common], historicalReport: task.reportFile }); acceptance.push(id); }
  scope.tasks.push({ id: task.id, originalTitle: task.title, originalDependencies: task.dependencies, historicalStatus: task.status, historicalContractReady: task.contractReady, requirements: task.requirements, implementationPaths: task.paths, report: task.reportFile, acceptance, scope: appleOnly ? 'apple-suspended-with-shared-contracts' : mixed.has(task.id) ? 'mixed' : 'included' });
}
// Gate tasks reference individual required checks, never the old parent's done flag.
for (const gate of ['T045','T066']) {
  const required = [...new Set(scope.acceptance.filter(a => a.disposition === 'included' && a.task < gate).flatMap(a => a.checks))];
  for (const item of scope.acceptance.filter(a => a.task === gate && a.disposition === 'included')) item.checks = [...new Set([...item.checks, ...required])];
}
for (const id of [...new Set(index.tasks.flatMap(t => t.requirements))]) scope.requirements.push({ id, disposition: 'included', acceptance: scope.tasks.filter(t => !['T045','T066'].includes(t.id) && t.requirements.includes(id)).flatMap(t => t.acceptance) });
const scenarios = [ ['T007','T008','T009','T010','T011'],['T035','T036','T038'],['T020','T031','T038'],['T018','T019','T020'],['T039','T040'],['T021','T032'],['T025','T026','T027'],['T033','T034','T048'],['T027','T028','T030','T038'],['T034'],['T037','T046','T047'],['T012','T013','T014','T052'],['T052','T053','T054','T055','T056','T057'],['T015','T053','T054','T055','T057'],['T042','T050','T051','T057'],['T058','T059','T060','T061','T062','T063','T064'],['T043'],['T041','T042'],['T039','T040','T049'],['T003','T004','T016','T029','T037','T044'],['T023','T024','T025','T026','T027','T028','T030','T038','T045'] ];
for (const [i, tasks] of scenarios.entries()) scope.scenarios.push({ id: 'AC-' + String(i + 1).padStart(2,'0'), tasks, acceptance: scope.tasks.filter(t => tasks.includes(t.id)).flatMap(t => t.acceptance) });
for (const [id,tasks] of Object.entries({ 'NFR-7.1':['T003','T004','T037','T043','T044'], 'NFR-7.2':['T028','T044','T050','T057'], 'NFR-7.3':['T004','T005','T007','T011','T012','T020','T027','T043','T064','T065'], 'NFR-7.4':['T000','T002','T013','T014','T025','T026','T058','T059','T060','T061','T062','T063','T064'] })) scope.nonFunctional.push({ id, tasks, acceptance: scope.tasks.filter(t => tasks.includes(t.id)).flatMap(t => t.acceptance) });
await writeFile(resolve(root, scopeFile), JSON.stringify(scope, null, 2) + '\n', { flag: 'wx' });
index.currentReleaseScope = { id: scope.id, version: scope.version, path: scopeFile, date: scope.date };
index.status = 'implementation_and_acceptance_in_progress';
index.statePolicy.currentScopeGate = 'All included acceptance checks passed with current source/evidence hashes; Apple suspended is separate from task status';
for (const task of index.tasks) {
  task.currentScope = { id: scope.id, acceptance: scope.tasks.find(t => t.id === task.id).acceptance };
  if (['T045','T066'].includes(task.id)) { task.previousScope = { title: task.title, status: task.status, dependencyPolicy: task.dependencyPolicy }; task.title = task.id === 'T045' ? '执行 Windows 客户端 Web/Android 联合验收与交付清单' : '执行全部非 Apple 功能回归、需求覆盖与发布验收'; task.dependencyPolicy = 'all_included_acceptance_passed'; task.status = 'in_progress'; }
}
await writeFile(resolve(root, 'docs/coding/tasks.json'), JSON.stringify(index, null, 2) + '\n');
console.log(JSON.stringify({ scope: scope.id, tasks: scope.tasks.length, requirements: scope.requirements.length, checks: scope.checks.length, acceptance: scope.acceptance.length }));
