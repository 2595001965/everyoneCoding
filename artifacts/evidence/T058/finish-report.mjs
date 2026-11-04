import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
const v = JSON.parse(await readFile('artifacts/evidence/T058/current-verification.json', 'utf8'));
assert.equal(v.localResult, 'passed'); assert.equal(v.sourceFrozen, true); assert.equal(v.predecessorEvidencePreserved, true); assert.equal(v.results.length, 11); assert.ok(v.results.every(r => r.exitCode === 0));
let body = await readFile('docs/coding/reports/T058.md', 'utf8');
const edits = [
  ['- 当前状态：**in_progress / contractReady=false**；最终冻结聚合尚在运行，不能提前登记完成。', '- 最终状态：**implemented / contractReady=true**；实现、入口、失败处理和本地验收全部通过，继承外验未完成，externalResult=incomplete / releaseReady=false，不标done。'],
  ['审计44份报告的完整内容/哈希及结论', '审计44份既有报告的哈希、状态与结论'],
  ['## 验收证据（最终聚合运行中）', '## 验收证据'],
  ['尚未运行完的阶段不提前写passed。', '**11/11本地阶段原生退出0**；严格外验命令原生退出**2**（本次PowerShell外层同为2），因继承外验未完成，不是本地测试失败或整个命令成功。563份源码/清单前后冻结一致，17,775份前序证据哈希保持。该结果仅覆盖本任务及所列消费者，不代表完整产品回归。'],
  ['| 其余桌面消费者/最终冻结与旧证据守卫 | **in_progress**；完成后按最终verification.json登记，不以已有单项通过冒充完整聚合通过 |', '| 其余桌面消费者/最终冻结与旧证据守卫 | **passed**：上下文、导出、项目、文档、契约、工程入口均退出0；sourceFrozen=true / predecessorEvidencePreserved=true |'],
  ['当前冻结轮重新运行全部标准阶段。', '最终冻结轮重新运行全部11个标准阶段，全部本地通过；外部未完成项独立保留。`pnpm install --offline --frozen-lockfile` 对43个workspace退出0，锁文件无漂移，见 [安装日志](../../../artifacts/evidence/T058/frozen-install.log)。'],
  ['## 当前结论', '## 验收结论'],
  ['实现、入口及任务卡本地验收已交付；最终联合消费者和冻结守卫尚在运行，当前T058保持in_progress、contractReady=false。完成后只更新本任务status/contractReady/report。真实工具格式及继承外验仍incomplete，releaseReady=false；Web/Android/iOS同期首发与T045/T066 all_done门槛不变。', 'T058 = **implemented / contractReady=true**，report=`docs/coding/reports/T058.md`。实际交付可用导入框架、明确支持的交换适配器、桌面入口、失败恢复、历史搜索/新任务参考及可撤销持久化；任务卡三项本地验收通过。仅更新本任务status/contractReady/report，其余66项及顶层元数据、依赖/需求分配保持；开工44份既有报告和17,775份旧证据逐字节核对，563份最终冻结源码/清单和编译制品记录在 [handoff](../../../artifacts/evidence/T058/handoff.json)。真实工具格式及继承外验仍incomplete，releaseReady=false，不能宣称全生态兼容、三端首发或完整产品通过；Web/Android/iOS同期首发与T045/T066 all_done门槛不变。']
];
for (const [a, b] of edits) { assert.ok(body.includes(a), a); body = body.replace(a, b); }
await writeFile('docs/coding/reports/T058.md', body);
const path = 'docs/coding/tasks.json', tasks = JSON.parse(await readFile(path, 'utf8')), t = tasks.tasks.find(t => t.id === 'T058');
t.status = 'implemented'; t.contractReady = true; t.report = 'docs/coding/reports/T058.md';
await writeFile(path, JSON.stringify(tasks, null, 2) + '\n');
await writeFile('artifacts/evidence/T058/strict-exit.json', JSON.stringify({ task: 'T058', nativeExitCode: 2, outerShellExitCode: 2, localResult: 'passed', externalResult: 'incomplete', verification: v.evidence }, null, 2));
console.log('T058 report finalized; only its status/contractReady/report are authorized index changes.');
