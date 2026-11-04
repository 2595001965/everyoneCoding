import {readFile,writeFile,readdir} from 'node:fs/promises';
import {resolve,relative} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const root=process.cwd(),base=resolve(root,'artifacts/evidence/T046'),kickoff=JSON.parse(await readFile(resolve(base,'kickoff.json'),'utf8')),verification=JSON.parse(await readFile(resolve(base,'latest-verification.json'),'utf8'));
assert.equal(verification.localResult,'passed');assert.equal(verification.results.length,9);assert.deepEqual(verification.changed,[]);
const runRoot=resolve(root,verification.path,'..'),ui=JSON.parse(await readFile(resolve(runRoot,'refactor-ui/result.json'),'utf8')),flutter=JSON.parse(await readFile(resolve(runRoot,'flutter-widget/result.json'),'utf8'));
assert.equal(ui.result,'passed');assert.equal(ui.checks.length,8);assert.equal(flutter.result,'passed');
const log=await readFile(resolve(runRoot,'contracts-and-consumers.log'),'utf8'),count=Number(/tests (\d+)/.exec(log)?.[1]);assert(count>60);
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
for(const f of verification.frozen)assert.equal(sha(await readFile(resolve(root,f.path))),f.hash,'Frozen source changed before handoff: '+f.path);
const allowed=new Set(['README.md','apps/desktop/package.json','apps/desktop/src/node/main.ts','apps/desktop/src/node/preload.cts','apps/desktop/src/node/runtime-worker.ts','apps/desktop/src/renderer/main.tsx','packages/ui/src/workbench-protocol.ts','packages/ui/src/workbench.tsx','packages/changesets/src/protocol.ts','packages/changesets/src/index.ts','packages/changesets/package.json','pnpm-lock.yaml','tooling/workspace.mjs','tooling/verify-task.mjs','tests/e2e/contracts-smoke.mjs','tests/e2e/engineering-smoke.mjs','docs/coding/tasks.json']);
const modified=[];for(const f of kickoff.files){const actual=sha(await readFile(resolve(root,f.path)));if(actual!==f.sha256){modified.push({path:f.path,before:f.sha256,after:actual});assert(allowed.has(f.path),'Unexpected original modification: '+f.path);}}
const taskPath=resolve(root,'docs/coding/tasks.json'),before=await readFile(taskPath,'utf8'),graph=JSON.parse(before),old=graph.tasks.find(t=>t.id==='T046');assert.deepEqual(old,kickoff.graph.tasks.find(t=>t.id==='T046'));
const start=before.indexOf('"id": "T046"'),end=before.indexOf('"id": "T047"',start);assert(start>0&&end>start);let block=before.slice(start,end);
for(const [a,b]of [['"status": "todo"','"status": "implemented"'],['"contractReady": false','"contractReady": true'],['"report": null','"report": "docs/coding/reports/T046.md"']]){assert.equal(block.split(a).length,2);block=block.replace(a,b);}
const after=before.slice(0,start)+block+before.slice(end),updated=JSON.parse(after);for(const t of graph.tasks){if(t.id!=='T046')assert.deepEqual(updated.tasks.find(n=>n.id===t.id),t);else assert.deepEqual(updated.tasks.find(n=>n.id===t.id),{...t,status:'implemented',contractReady:true,report:'docs/coding/reports/T046.md'});}
const report=`# T046 执行报告

- 任务：实现 TypeScript/Dart 语义引用与代码改名；SYNC-01/02/03/04/05/09 中的可靠代码引用部分。本次只推进 T046 及必要集成，没有启动其他任务或 Agent。
- 日期/环境：2026-10-23，Asia/Shanghai；Windows x64、Node 24.21.0、pnpm 12.6.0、TypeScript 6.0.3、Electron 44.7.0；固定 Flutter 3.47.7 / Dart 3.13.5、真实 Windows Dart 编译器、Flutter Tester 和实际 Edge/React 页面。JSON 时间为 UTC。
- 最终状态：**implemented / contractReady=true**。实现、可视化、失败处理与本地验收通过；继承的 Apple 等外验仍 incomplete，releaseReady=false，不标 done。

## 依赖选择与原文件保护

读取 coding README、通用执行指令、工程基线、PRD 相关条目、执行顺序/验收、tasks.json、ADR/支持矩阵及已有报告；核对源码与实际契约。开工解析48份报告的状态/未通过事项；直接依赖 T023/T026/T032/T033/T037 的实现和报告另行读取核对。

依赖图的 todo 可执行前沿为 **T038、T046、T050、T062、T063**；选择 T046，连接已有源码、结构/接口索引和统一变更集，为后续一致性任务提供可靠引用能力，并非按编号顺推。T023/T026/T037 为 done；T032/T033 为 implemented 且 contractReady=true，本轮实际复验所用接口。T026.contractReady=false 保留，其 done 状态满足普通任务依赖政策；本轮完成其 T046 消费者验证，不代改 T026 或宣称 T047/T050 已验证。

工作区没有 Git 元数据或适用 AGENTS.md；未初始化/还原用户仓库。开工保存984份既有文件的副本与SHA256，见 [kickoff](../../../artifacts/evidence/T046/kickoff.json)。所有必要修改以当前文件为基础；仅更新 T046 的 status/contractReady/report，其余66个任务、依赖和需求分配保持。最终冻结源码检查和原文件变更白名单见 [handoff](../../../artifacts/evidence/T046/handoff.json)。初次前置复验使用了标准 current 临时输出；正式验收全部写入 T046 独立运行目录，不声称对开工所有前序证据做过全量字节快照。

## 实际交付

1. [refactor](../../../packages/refactor/src/index.ts) 复用当前稳定对象和 SourceLocation：真实 TS LanguageService、Dart analysis_server 的声明/引用、元素 AST 关联、新名称/影响位置/动态项、基线检查、版本化索引/计划、取消、自动增量及重开读取。
2. [TypeScript](../../../packages/refactor/src/typescript.ts) 处理相对模块、重载、导入别名、对象简写；去除重复引用，检查新增编译诊断与可能捕获的新名称声明，逐位置列出冲突。findInStrings/findInComments 关闭，同名无关变量、普通字符串和注释保持。
3. [Dart](../../../packages/refactor/src/dart.ts) 在源码副本运行固定SDK真实分析服务器；不加载用户插件、analysis_options、package_config或脚本。解析服务器可靠 SourceEdit；potentialEdits不纳入自动补丁。分析工程与服务器缓存/profile分离，等待真实分析状态；取消或失败终止子进程，不退回正则替换。
4. [桌面入口](../../../apps/desktop/src/renderer/features/consistency/refactor-panel.tsx)：工作台 **代码语义改名**。选择对象及声明、填写新代码名、审核位置/冲突/待核对、转存原生变更集；在既有变更集中心应用、验证、恢复或撤销。显示文本、业务名称与代码符号分别说明；进度读取不覆盖新的计划结果，失败保留名称草稿及持久结果。
5. [ChangeSet](../../../packages/changesets/src/index.ts) 新增可选 semanticBaseline，进入不可变快照摘要。转存及实际应用取得源码租约后核对全部受支持源码的路径/哈希，新增/删除/外部修改均拒绝旧计划。所有改名文件互相依赖，不能应用半个重命名。重复转存核验原差异后返回同一ID。
6. 前后端接口展示消费现有 ApiIndex 的稳定接口、调用方和处理函数来源；main/preload/runtime worker/renderer 共用窄v1协议，保留注册窗口、主frame、产品URL、范围及响应关联检查。只追加精确 preload 白名单；无第二套身份或SQL迁移。既有 proposal 的可选字段缺省时兼容，相关生成/变更集/Agent消费者实际回归。

使用、支持范围、容量及恢复：[semantic-refactor-v1](../../architecture/semantic-refactor-v1.md)。自然语言、网络/数据库契约迁移、跨资料更新与别名历史仍由 T047 协调；本任务没有擅自修改显示名称、业务资料或历史。

## 验收证据

复现：\`pnpm install --offline --frozen-lockfile\`；\`pnpm verify:task -- T046\`。严格外验命令为 \`pnpm verify:task -- T046 --strict-external\`，当前外验清单未齐会非零；本轮最终执行的是普通本地汇总命令。

最终 [verification](../../../${verification.path})：**9/9阶段退出0，${count}/${count}契约/消费者测试通过、0失败、0跳过，8/8真实桌面场景通过，Flutter analyze与2项真实Widget点击测试通过**。冻结检查 changed=[]；冻结后仅补报告、任务三个字段和交接证据，无产品或测试改动。

| 任务卡验收/检查 | 实际结果 | 证据 |
| --- | --- | --- |
| 真实元素关联 TS/Dart 改名与行为 | TS元素AST内声明引用形成ChangeSet；实际React按钮改名后点击仍更新计数，UI撤销恢复原源码。Dart跨文件函数/类关联改名，实际dart analyze、compile exe及运行输出3/7/submit；真实Flutter组件两种平台策略下点击回调仍返回3 | [桌面8项](../../../${relative(root,resolve(runRoot,'refactor-ui/result.json')).replaceAll('\\','/')}), [React运行](../../../${relative(root,resolve(runRoot,'refactor-ui/real-react-after-rename.png')).replaceAll('\\','/')}), [Flutter记录](../../../${relative(root,resolve(runRoot,'flutter-widget/result.json')).replaceAll('\\','/')}), contracts-and-consumers.log |
| 同名无关对象/字符串不误改 | 重载与import alias正确；对象简写保留字段语义；无关局部submit=7、字符串及注释保持，Dart可执行文件和Widget测试核对实际值 | [专项代码](../../../tests/contracts/refactor.test.mjs), 最终contracts-and-consumers.log |
| 旧基线/重载/别名/动态冲突可见 | 新增或外部修改源码后旧计划拒绝，原字节保持；捕获冲突显示具体位置且按钮禁用；动态/未解析依赖要显式核对；无全仓字符串替换 | [捕获冲突](../../../${relative(root,resolve(runRoot,'refactor-ui/capture-conflict.png')).replaceAll('\\','/')}), [计划数据](../../../${relative(root,resolve(runRoot,'refactor-ui/plan.json')).replaceAll('\\','/')}), 最终专项日志 |
| 失败/取消/隔离/重开 | 缺SDK、取消、链接/范围越界、后台刷新竞争、重复转存均实测；未注册窗口确实收到Rejected IPC sender；完整重启保留计划；移除真实IPC handler后显示可恢复错误 | [断连](../../../${relative(root,resolve(runRoot,'refactor-ui/ipc-outage.png')).replaceAll('\\','/')}), [重开](../../../${relative(root,resolve(runRoot,'refactor-ui/reopened-plan.png')).replaceAll('\\','/')}), 最终UI记录 |
| 工程与既有消费者 | lint/typecheck/build通过；工作台、源码租约、导航/结构/接口、变更集/二进制、两类生成器、Agent契约，以及变更集/契约/工程UI回归通过 | 最终verification及其同目录日志 |

开工前置复验35/35通过。首次汇总的静态/构建及66项契约通过，UI在foreign sender错误取证处失败，保留 [原汇总](../../../artifacts/evidence/T046/runs/2026-10-23T08-30-45-730Z-verify/verification.json)。第二次汇总75项契约通过，但Vite热更新与手动reload竞争造成ERR_ABORTED，保留 [第二次汇总](../../../artifacts/evidence/T046/runs/2026-10-23T08-39-20-227Z-verify/verification.json)。改为实际生产构建/静态预览核对行为后重新执行完整汇总，没有删除失败断言或把跳过当通过。

早期失败还包括：重载引用重复、Dart服务器未稳定/缓存与分析目录互相影响、缺少Flutter package_graph测试准备、验收fixture保留运行库租约、未勾选动态核对以及测试脚本转义错误；分别修复后真实重跑。各attempt日志/截图在T046目录保留。最终成功轮验证当前冻结代码。截图已实际查看，JSON保存完整位置；不声称单帧包含所有长列表。

## 继承外验与发布门槛

- T029/T030/T031/T032/T033 的认证macOS/Xcode、iOS原生运行/元素选择、改名后重跑/构建/签名继续 **not_run**。Flutter Tester的Android/iOS平台策略不等于两个原生设备通过。
- 已有本机Android x86_64、Flutter/Dart、PostgreSQL和T055渠道证据保持，不再把历史“未安装/未验证”当当前事实；物理ARM64/USB、插件网络、生产签名等矩阵外验边界继续保留。
- 真实邮件及Google/GitHub/微信应用/回调、T010.contractReady=false；Provider/Agent完整外验；T041真实AI提交建议、系统凭据管理器和外部私库认证；Windows安装/更新/签名/新机器/云CI；五类授权导入版本/样本、运维恢复和支付商业输入继续按原报告继承。
- T026的T046消费者已在本轮验证，T047/T050等尚未执行的完整消费者验证不被消除；T005/T006/T017既有历史证据缺口也不以哈希补写成已恢复。

**externalResult=incomplete / releaseReady=false**。T045/T066仍必须所有前置done，当前不可执行；没有推进它们、跳过外验或削减Web/Android/iOS同期首发要求。

## 恢复与限制

缺环境、超限、语法/类型冲突、旧映射、外部编辑或链接路径明确失败并保留源码/旧计划。进度取消不代表已创建变更集不存在；断连先读取同一ID。仅已完整应用且后来没有被他人编辑的修改可撤销；中断按现有ChangeSet日志恢复。源码租约不能阻止外部编辑器，应用前的完整哈希检查负责拒绝过期结果。

TypeScript快照只解析固定lib和相对模块，不执行项目配置/插件；Dart快照只启用可信SDK映射。第三方依赖、用户package别名/paths、动态成员、快照外消费者及不支持节点不伪造可靠引用。原生构建、跨资料统一和外部契约迁移分别验收。源码改名后原对象映射因哈希变化而过期，须通过现有导入/结构/设计流程重新分析，不按同名接管。

回退时逐文件核对开工副本和用户后续修改；先保留SQLite、索引/计划和ChangeSet快照/日志。不要整体还原仓库、删除用户工程或改摘要绕过校验。仅T046状态登记为implemented、contractReady=true，报告路径为本文件。
`;
await writeFile(resolve(root,'docs/coding/reports/T046.md'),report,{flag:'wx'});await writeFile(taskPath,after);const taskChange=modified.find(f=>f.path==='docs/coding/tasks.json');if(taskChange)taskChange.after=sha(after);else modified.push({path:'docs/coding/tasks.json',before:kickoff.files.find(f=>f.path==='docs/coding/tasks.json').sha256,after:sha(after)});
const artifacts=[];async function hashTree(folder){for(const e of await readdir(folder,{withFileTypes:true})){const p=resolve(folder,e.name);if(e.isDirectory())await hashTree(p);else if(e.isFile())artifacts.push({path:relative(root,p).replaceAll('\\','/'),sha256:sha(await readFile(p))});}}
for(const p of ['packages/refactor/dist','packages/changesets/dist','packages/ui/dist','apps/desktop/dist'])await hashTree(resolve(root,p));
await writeFile(resolve(base,'handoff.json'),JSON.stringify({recordedAt:new Date().toISOString(),task:'T046',status:'implemented',contractReady:true,report:'docs/coding/reports/T046.md',verification:verification.path,modifiedOriginals:modified,originalCount:kickoff.files.length,unchangedOriginals:kickoff.files.length-modified.length,taskMutation:{fields:['status','contractReady','report'],other66TasksUnchanged:true},frozenSourceChangedDuringVerification:verification.changed,postVerificationChanges:['docs/coding/reports/T046.md','docs/coding/tasks.json'],artifacts,externalResult:'incomplete',releaseReady:false},null,2));
console.log(JSON.stringify({task:'T046',status:'implemented',contractReady:true,checks:verification.results.length,contractTests:count,uiChecks:ui.checks.length,artifactCount:artifacts.length,modifiedOriginals:modified.map(f=>f.path)}));
