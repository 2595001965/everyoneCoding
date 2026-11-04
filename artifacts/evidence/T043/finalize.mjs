import assert from 'node:assert/strict';
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, relative } from 'node:path';
const root = process.cwd(), evidence = resolve(root, 'artifacts/evidence/T043');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const kickoff = JSON.parse(await readFile(resolve(evidence, 'kickoff.json'), 'utf8'));
const latest = JSON.parse(await readFile(resolve(evidence, 'latest-verification.json'), 'utf8'));
const verified = JSON.parse(await readFile(resolve(latest.path, 'verification.json'), 'utf8'));
assert.equal(verified.localResult, 'passed'); assert.equal(verified.sourceFrozen, true); assert.ok(verified.results.every(r => r.exitCode === 0));
for (const file of verified.sourceAfter) assert.equal(hash(await readFile(resolve(root, file.path))), file.hash, 'Frozen source changed: ' + file.path);
const tests = await readFile(resolve(latest.path, 'contracts-and-consumers.log'), 'utf8');
const count = name => { const result = [...tests.matchAll(new RegExp('ℹ ' + name + ' (\\d+)', 'g'))].at(-1); assert.ok(result, 'Missing actual ' + name); return Number(result[1]); };
const total = count('tests'); assert.equal(count('pass'), total); assert.equal(count('fail'), 0); assert.equal(count('skipped'), 0); assert.equal(count('cancelled'), 0);
const ui = JSON.parse(await readFile(resolve(latest.path, 'transfer-ui/transfer-smoke.json'), 'utf8')); assert.equal(ui.result, 'passed'); assert.equal(ui.checks.length, 5);
const prdHash = hash(await readFile('docs/软件需求文档.md')); assert.equal(prdHash, '672aa39151fdd34789fec44a430f66abc9469578d5148a8578f52c34ea3e41ff');
const indexFile = resolve(root, 'docs/coding/tasks.json'), raw = await readFile(indexFile, 'utf8'), index = JSON.parse(raw);
assert.equal(index.tasks.length, kickoff.tasks.tasks.length); assert.deepEqual({ ...index, tasks: [] }, { ...kickoff.tasks, tasks: [] });
for (const task of index.tasks) assert.deepEqual(task, kickoff.tasks.tasks.find(t => t.id === task.id));
const taskStart = raw.indexOf('"id": "T043"'), taskEnd = raw.indexOf('"id": "T044"', taskStart); assert.ok(taskStart > 0 && taskEnd > taskStart);
const changed = raw.slice(taskStart, taskEnd).replace('"status": "todo"', '"status": "implemented"').replace('"contractReady": false', '"contractReady": true').replace('"report": null', '"report": "docs/coding/reports/T043.md"');
const updatedRaw = raw.slice(0, taskStart) + changed + raw.slice(taskEnd); const updated = JSON.parse(updatedRaw);
for (const task of updated.tasks) { const original = kickoff.tasks.tasks.find(t => t.id === task.id); if (task.id !== 'T043') assert.deepEqual(task, original); else assert.deepEqual(task, { ...original, status: 'implemented', contractReady: true, report: 'docs/coding/reports/T043.md' }); }
await writeFile(indexFile, updatedRaw);
const runPath = relative(root, latest.path).replaceAll('\\', '/'), link = file => '../../../' + runPath + '/' + file;
const report = `# T043 执行报告

- 任务：实现源码/完整资料导出和恢复；EXPORT-01～07、IMPORT-01。本次只实现 T043 和必要集成，没有启动其他任务或 Agent。
- 日期/环境：2026-10-22（Asia/Shanghai），Windows x64、Node ${process.version}、pnpm 12.6.0、TypeScript 6.0.3、Electron 44.7.0。证据 JSON 时间为 UTC。PRD V1.1 SHA256 \`${prdHash}\` 未变。
- 状态：**implemented / contractReady=true**。实现、可视化入口、失败恢复、任务卡三项本地验收及前置消费者通过；继承外验未完成，externalResult=incomplete、releaseReady=false。

## 任务选择与基线保护

按实际 dependencies/dependencyPolicy 计算 todo 前沿为 T035、T043、T046，选择 T043，为后续 T058 生态资料迁移及 T044 导出消费者提供基础。T003/T017/T018/T037 done；T032/T041 implemented 且 contractReady=true，已核对并实际复验所用存储、资料、结构、项目/Git 租约契约。T011 仍受 T010.contractReady=false 限制，T045/T066 全部前置 done 条件未满足，没有按编号顺推。

目录无 Git 元数据或适用 AGENTS.md。开工保存 813 份现存文件哈希和实际源码/报告副本，见 [kickoff.json](../../../artifacts/evidence/T043/kickoff.json) 中的 backup 路径。读取 coding README、通用指令、工程基线、任务图、任务卡、PRD 关联条目、ADR/支持矩阵、验收说明和全部直接前置报告，并核对真实实现。没有初始化 Git、还原用户工作区、修改需求或对外发布。

## 实际交付

1. [ProjectTransfer](../../../packages/project-transfer/src/index.ts) 提供普通源码/完整资料导出、普通目录/标准 ZIP、文件/资料清单及完整恢复。完整资料使用公开 JSON 历史、Markdown 当前正文和 SHA256 索引，覆盖文档、五类记忆、三端设计、备注、结构及关系，包括归档与所有保留版本。
2. 长期记忆默认不选，可以选全部或逐项调整；历史中的其他项目来源/摘录也按范围过滤。可选本产品会话、真实 Runtime 任务/事件、项目 skill 及 Git bundle 保持只读资料；恢复不运行历史命令、不注册作业、不启用 skill、不重复计费。Git 历史使用实际注册 Git 完整核验可达对象和敏感路径，拒绝泄密历史；只允许当前项目仓库根，不能通过子目录导出父级/无关项目历史。
3. [LocalStore](../../../packages/storage/src/index.ts) 新增一致事务读取完整历史及新项目原子导入；不新增 SQL 迁移，不替换既有领域身份。恢复前校验版本、每个文件、正文/附件、设计/结构、历史连续性与引用闭包；身份/ID 冲突展示复制映射，现有版本不覆盖。引用映射保留业务正文/任意组件属性；结构指纹复用原服务的纯函数，已知索引顶层 root 绑定新目录。
4. 导出复用项目源码租约，前后核对独立文件摘要和资料修订，预览后执行再次核对；写入目标后读取真实字节校验。已有目录/ZIP、链接/硬链接、越界、大小写碰撞、未知版本/缺失历史均明确拒绝。密钥路径、检测到凭据的源码、缓存/构建产物、活动 .git 和产品私有资料过滤并列出；Windows 大小写变体同样过滤。
5. 入口：**项目控制台 → 源码与完整资料导出恢复**。[面板](../../../apps/desktop/src/renderer/features/transfer/transfer-panel.tsx) 展示目标、范围、长期记忆选择、文件/过滤清单、ID 映射、进度、结果、取消、失败及核对恢复。main/preload/runtime worker 使用窄 transfer.execute，验证来源、主 frame、协议/当前范围及响应关联；renderer 没有通用文件或进程权限。旧源码打开/导入入口发现完整清单时明确引导到恢复中心，避免静默丢弃资料。
6. 真实进程在提交前/后 exit73 的恢复路径已验证。中断不重放；只读核对完整目标和已提交历史后可完成记录，部分文件或未提交项目拒绝补写并保留目录。用法、格式、容量和恢复见 [project-transfer-v1.md](../../architecture/project-transfer-v1.md)。

## 验收证据

实际执行 \`node tooling/verify-task.mjs -- T043\`（等价 pnpm 标准入口）；每轮使用独立目录。最终完整轮 **${verified.results.length}/${verified.results.length} 阶段 native exit 0**、**${total}/${total} 专项及前置消费者测试 passed，0 failed/cancelled/skipped**；源码冻结前后相同。不是全仓所有功能或三端原生回归的通过声明。

| 验收项 | 实际验证与结果 | 证据 |
| --- | --- | --- |
| 完整导出后新目录恢复 | passed：五类记忆、全部文档历史/确认、三端设计、备注/结构/关系，真实 owner 服务读取；同身份 ID 冲突复制和新身份保留 ID 均核对；原项目、CRLF 源码与旧版本保留 | [专项及消费者日志](${link('contracts-and-consumers.log')})、[专项结果](${link('contracts-and-consumers/project-transfer-tests.json')}) |
| 凭据排除及精确损坏定位 | passed：敏感路径/源码/缓存和大小写私有目录排除，Git 历史凭据拒绝，来源不变；篡改 main.ts 明确报告路径；未来版本、缺清单、无效历史引用拒绝 | 同上；[实际错误截图](${link('transfer-ui/transfer-corrupted-path.png')}) |
| 并发写入一致性 | passed：源码写入和第二 SQLite 写入使快照失败；预览后变化拒绝；身份修订或历史引用错误整批回滚，无部分对象；已有目标保留 | contracts-and-consumers.log |
| 失败/取消/中断 | passed：实际取消留文件、两次 native exit73；提交前不重放，提交后核对恢复不追加版本；可选真实完成的 Node 作业和会话/skill 数据恢复后不执行 | project-transfer-tests.json、native-before/native-after-stderr.txt |
| 标准 ZIP 与普通源码 | passed：Windows .NET ZipFile 打开生成 ZIP，真实 CRC/路径解码；普通源码无专有元数据可恢复，脚本不执行；真实 Git bundle verify | contracts-and-consumers.log |
| 可视化及安全边界 | passed，5/5：真实 Electron/worker/IPC/SQLite/文件；导出、复制映射/恢复、打开项目、校验错误、原生选择取消、foreign sender/范围隔离、完整重启和实际移除 handler 后断连 | [UI 结果](${link('transfer-ui/transfer-smoke.json')})、[完整 ID 表截图](${link('transfer-ui/transfer-id-map-readable.png')}) |
| 工程及前置消费者 | passed：lint/typecheck/生产 build；存储/核心/文档/记忆/设计/备注/结构/租约/项目/源码导入/变更集测试；导出、源码导入、项目、文档、记忆、变更集、契约和工程入口八项 UI 阶段 | [最终 verification.json](${link('verification.json')}) |

UI 自动化只在系统选择器返回边界提供隔离样本路径；文件、SQLite、后台、IPC、渲染和重启均真实执行，未声称自动操作系统文件对话框。已实际查看范围选择、完整 ID 表和损坏路径错误截图；完整表格另行通过只预览 ZIP 补采，没有执行额外恢复。失败与修复记录见 [attempt-notes.md](../../../artifacts/evidence/T043/attempt-notes.md)，原失败日志/截图保留；前四次聚合主动终止，没有拼接为最终通过轮。制品及源码哈希、其他任务与报告保护见 [handoff.json](../../../artifacts/evidence/T043/handoff.json)。

## 依赖、契约与继承外验

沿用 T002 Entity/EntityRef、Command/Result；T003 SQLite、不可变历史/CAS；T017/T018 资料和来源；T032 结构；T037/项目源码租约与失败恢复规则；T041 注册 Git/共享写入边界。新增 storage 公开归档 schema/方法、structureFingerprint 与浏览器安全 transfer 协议，实际桌面及全部上述消费者通过。没有复制对象身份或改变 SQL 迁移/核心模型。只新增 workspace 依赖，外部依赖未升级。

必须继续继承的未通过项：

- T029/T030/T031/T032 的认证 macOS/Xcode/iOS 原生运行、选择/备注、修改后重跑、构建、签名和 Apple 故障 not_run。
- 邮件、Google/GitHub/微信真实应用/回调与身份；T010.contractReady=false；Provider/Agent 完整外验仍 incomplete。
- T041 真实 AI 提交建议、系统凭据辅助器、外部私库认证未通过；本次本地 bundle 不替代这些验证。
- Android 物理 ARM64/USB、原生插件网络/生产签名边界；T026 后续 T046/T047/T050 共享消费者未验。
- Windows 安装/更新/签名、新机器/云 CI，五类授权目标版本/导入样本，部署/运维恢复和商业支付输入仍待所属任务验证。
- T005/T006/T017 已披露的旧证据缺口不因本次哈希或复验恢复。继承 T007/T054 真实 PostgreSQL、T055 自身真实渠道及已完成 Flutter/Dart/本机 Android 的事实，不把旧报告“未安装”当作当前事实；本次没有重新执行这些外验。

完整继承清单在最终 verification.json。未知不补 0，externalResult=incomplete，releaseReady=false。T045/T066 的 all_done、需求分配和 Web/Android/iOS 同期首发不变；本次没有启动或跳过这两个验收任务。

## 未完成项、限制与恢复

T043 任务卡三项本地验收均通过，继承外验未完成因此保持 implemented。完整产品、生态适配/skill 启用、Apple 和发布验收仍由原任务负责。容量为 5000 文件、单文件 4 MiB、总内容 32 MiB、ZIP 输入 64 MiB；同时受共享 JSON 节点/深度限制。超限整体失败，不截断历史。运行配置/默认 Provider 需在新环境重设并授权；旧源码映射仍须由原服务核对当前哈希，不把历史映射当作运行成功。

取消/断连先读取日志及目标；已经提交的资料不能当作“未执行”。完整已提交结果用“核对已写入结果并恢复”；部分文件保留，使用新名称重新预览。不要删除原源码、SQLite/journal/备份或私有快照，也不要手改清单/哈希绕过校验。代码回滚只逐文件撤销本次新增及必要集成，并与开工副本/用户后续修改合并，不整体还原工作区。

## 验收结论

T043 = **implemented，contractReady=true**，report=\`docs/coding/reports/T043.md\`。仅更新 tasks.json 中 T043 的 status/contractReady/report；其余 66 项、依赖图、需求分配与发布门槛保持。实际交付源码/完整资料导出恢复及其可视化和失败处理，全部本地验收通过，尚未通过的外部验证如上保留。
`;
await writeFile('docs/coding/reports/T043.md', report);
const allowed = new Set(['apps/desktop/package.json','apps/desktop/src/node/main.ts','apps/desktop/src/node/preload.cts','apps/desktop/src/node/runtime-worker.ts','apps/desktop/src/renderer/features/projects/project-panel.tsx','apps/desktop/src/renderer/main.tsx','packages/import-source/src/index.ts','packages/projects/src/index.ts','packages/storage/src/index.ts','packages/storage/src/protocol.ts','packages/structure-index/src/index.ts','tooling/verify-task.mjs','tooling/workspace.mjs','tests/e2e/contracts-smoke.mjs','tests/e2e/engineering-smoke.mjs','pnpm-lock.yaml','docs/coding/tasks.json']);
const changedFiles = [], unchangedFiles = [];
for (const file of kickoff.files) { const current = hash(await readFile(file.path)); if (current !== file.hash) { assert.ok(allowed.has(file.path), 'Unexpected existing file change: ' + file.path); changedFiles.push({ path: file.path, before: file.hash, after: current }); } else unchangedFiles.push(file.path); }
const artifacts = []; async function walk(path) { for (const e of await readdir(path, { withFileTypes: true })) { const file = resolve(path, e.name); if (e.isDirectory()) await walk(file); else artifacts.push({ path: relative(root, file).replaceAll('\\', '/'), hash: hash(await readFile(file)) }); } }
for (const path of ['packages/project-transfer/dist','packages/storage/dist','packages/structure-index/dist','apps/desktop/dist']) await walk(resolve(root, path));
const gate = id => { const t = updated.tasks.find(t => t.id === id); return { id, policy: t.dependencyPolicy, missingDone: t.dependencies.filter(id => updated.tasks.find(x => x.id === id).status !== 'done') }; };
await writeFile(resolve(evidence, 'handoff.json'), JSON.stringify({ at: new Date().toISOString(), task: 'T043', status: 'implemented', contractReady: true, verification: runPath + '/verification.json', tests: total, transferUiChecks: ui.checks.length, sourceFrozen: true, sourceFiles: verified.sourceAfter.length, changedFiles, unchangedFiles, artifacts, otherTasksUnchanged: 66, allOtherTaskFieldsAndTopLevelUnchanged: true,
  gates: [gate('T045'), gate('T066')], inheritedExternalChecks: verified.inheritedExternalChecks, externalResult: 'incomplete', releaseReady: false }, null, 2));
console.log(JSON.stringify({ task: 'T043', status: 'implemented', tests: total, stages: verified.results.length, changed: changedFiles.length, unchanged: unchangedFiles.length, artifacts: artifacts.length, runPath }));
