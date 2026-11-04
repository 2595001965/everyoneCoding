import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
const scopeLink='[windows-web-android-v1 / 1.0.0](../../releases/windows-web-android-scope.md)';
const idList=['T024','T026','T029','T030','T031','T035','T036','T046','T047','T048','T049','T050','T051','T065'];
const details={
 T024:'本次完整纳入 Flutter Android 生成、Dart／组件测试、增量回写、错误和原生消费者；已有 iOS 源码／配置／契约保留，iOS 专属生成／运行／构建暂停。原 done／contractReady 仅保留原引用范围历史语义，不能代替当前范围全部有效证据。',
 T026:'本次完整纳入普通 Flutter 源码导入、Dart 分析、Android 能力／运行计划、语义映射和错误恢复；保留已有 ios 目录为源码／资料，不启动暂停 Apple 运行。当前未自动消除原消费者复验／证据有效性要求。',
 T029:'T029 的 macOS／Xcode Runner 专属开发、部署、连接、构建、设备／签名与外验全部暂停，不计本次必验阻塞；原 not_run／失败与契约／历史证据保持原义，不标 passed／done。共用进程执行、认证、取消、unknown／恢复仍由真实非 Apple 消费者及 T004 等验收。恢复须用户明确恢复范围并且授权环境就绪，不索要或采购 Apple 设备。',
 T030:'T030 的 iOS 原生运行／预览／选择／构建／签名及外验全部暂停，不计本次必验阻塞，原 not_run／失败不回填 passed／done。共享 Flutter／Dart 映射、认证、取消／恢复继续按 Android／其他非 Apple 消费者验证，已有 iOS 项目资料与历史保留可读／导出恢复。只有用户明确恢复范围且授权环境就绪才恢复。',
 T031:'本次分别纳入 Web／Android 真实元素备注、稳定对象关联、改名与上下文；仅 iOS 原生选择部分暂停。原 T030 依赖不再整项阻断 Web／Android；当前 sourceHash／有效证据仍须逐子项复核。',
 T035:'本次完整纳入真实模型驱动的需求→Web／Android 界面→技术方案三节点确认、资料版本、错误／取消／恢复；原三端流程的 iOS 专属执行另列暂停。',
 T036:'本次完整纳入所有非 Apple 计划、依赖、项目进度与恢复，不得沿 T029／T030 旧依赖链排除整项，也不得调度暂停 Apple 专属工作。',
 T046:'本次纳入 TypeScript／共享 Dart 语义引用、改名、同名不误改、变更集、Web／Android 构建／运行回归；iOS 原生构建／联调暂停，共享语义契约继续维护。',
 T047:'本次纳入代码与全部资料的一致性、语义改名／恢复、Web／Android 与共享 Dart 消费者；保留原 iOS 设计／历史资料的数据完整性，仅暂停 Apple 专属开发／原生执行。',
 T048:'本次完整纳入 Web／Android 指定位置接口增删、绑定、真实请求及取消／恢复与回归；只暂停 iOS 专属联调。',
 T049:'本次完整纳入所有非 Apple 全局排查、真实日志／请求、问题记忆、修复／独立回归和错误恢复；仅暂停 iOS 原生场景。',
 T050:'本次完整纳入真实多 Agent、非 Apple 工作区隔离、并发／取消／恢复、Git 和预算；不因 Apple 依赖整项暂停，不调度 Apple 专属任务。',
 T051:'本次完整纳入非 Apple Agent 合并、语义／资料冲突、真实模型／Git、联合验证和费用去重；仅暂停 iOS 原生联合运行。',
 T065:'本次完整纳入 Windows／平台 API／门户／PostgreSQL 部署运维、密钥注入、迁移健康、只读账本核对及备份恢复；macOS Runner／launchd／Apple 签名／备份恢复专属演练暂停。已有历史说明保留供明确恢复后使用；平台生产目标、域名／TLS、签名及实际服务访问仍不因 Apple 暂停而免验。'
};
const currentEvidence={
 T031:'artifacts/evidence/windows-web-android-v1/runs/2026-10-26T05-35-23-138Z-T031.ui/receipt.json',
 T035:'artifacts/evidence/windows-web-android-v1/runs/2026-10-26T05-38-27-176Z-T035.ui/receipt.json',
 T036:'artifacts/evidence/windows-web-android-v1/runs/2026-10-26T05-45-08-241Z-T036.ui/receipt.json',
 T048:'artifacts/evidence/windows-web-android-v1/runs/2026-10-26T05-54-18-469Z-T048.ui/receipt.json',
 T049:'artifacts/evidence/windows-web-android-v1/runs/2026-10-26T06-03-00-180Z-T049.ui/receipt.json'
};
const changes=[];
for(const id of idList){
 const path=`docs/coding/reports/${id}.md`,before=await readFile(path,'utf8');
 const heading='## 2026-10-26 当前范围迁移与证据核对';if(before.includes(heading))continue;
 let evidence='当前检查项与指纹由[机器清单](../../releases/windows-web-android-scope.json)及严格聚合逐子项判定。本追加没有重跑本卡全部专项，没有把既有报告结论直接迁移为本次通过；当前缺失／过期／失败证据保留 not_run／failed，纳入项继续阻止最终发布。';
 if(currentEvidence[id]){
  const r=JSON.parse(await readFile(currentEvidence[id]));evidence=`本轮已实际执行的[专项收据](../../../${currentEvidence[id]})：原生退出码 ${r.exitCode}，记录结果 **${r.result}**${r.reason?'，原因：'+r.reason:''}。这属于该快照的原始事实；此后源码／工具又有修复，当前 readReceipts 会因指纹变化要求重跑，不能把进程退出0直接改写成当前范围 passed。`;
 }
 let extra='';
 if(['T024','T026','T031','T035','T036','T046','T047','T048','T049','T050','T051'].includes(id))extra='\n\n共享真实回归追加：[原账本12项](../../../artifacts/evidence/current/exploration-regressions/ledger-final.tap.log)、[执行内核8项与脱敏2项](../../../artifacts/evidence/current/exploration-regressions/runtime-pipe-exit-final.tap.log)、[Web真实修复闭环](../../../artifacts/evidence/current/exploration-regressions/debug-web-pipe-exit-fixed.tap.log)、[全局排查9项](../../../artifacts/evidence/current/exploration-regressions/global-debug-final.tap.log)，均保留各自实际快照和日志。它们不能替代本卡真实外验、Android原生或最终完整回归。最新 Android 诊断仍发现同步持久回调约5950ms饿死心跳，guardian正确125退出、无目标X，不伪造success；[原始退出诊断](../../../artifacts/evidence/T028/native/2026-10-26T07-30-25-395Z/host-exit-diagnostic.json)。当前正在修复独立监督路径，原包／专项不当作修复后最终native通过，后续必须新内核真实补验。';
 if(id==='T065')extra='\n\n用户后续回复“暂无，跳过，继续推进任务”仅表示暂不等待正式渠道／签名／真实登录等输入，继续独立工作；不表示豁免验收或已经发布。平台生产目标／域名／TLS／权限、Windows正式签名与已定义范围真实外验仍保留准确 not_run／failed。两份C短目录候选包已逐文件和公开内容核验，但为内部未签名快照；原生升级用户picker仍待输入，生产部署与公开分发均not_run。见[候选与续作交接](../../releases/windows-web-android-candidate-2026-10-26.md)，禁止将本机PG／localhost或本地包记为生产发布成功。';
 const appended=`\n\n${heading}\n\n本次依据${scopeLink}及用户已确认变更。${details[id]}原报告正文保留记录时点的历史语义，其中“三端同期／全部旧前置done／每轮只做一项”不覆盖本轮明确范围与连续执行授权。\n\n${evidence}${extra}\n\n任务状态仍为原有五种，本追加不修改 tasks.json／contractReady，不把暂停塞入 paused／skipped，也不因父任务 implemented 或 done 而绕过当前子项证据。T045／T066 由当前范围聚合器汇总，Apple 暂停不算passed、不进入本次阻塞数；所有非 Apple failed／not_run／过期项仍阻止发布。尚未实际分发／部署，不宣称已发布。\n`;
 await writeFile(path,before+appended);changes.push(path);
}
await writeFile('artifacts/evidence/release-scope-docs-2026-10-26/report-append.json',JSON.stringify({recordedAt:new Date().toISOString(),scopeId:'windows-web-android-v1',reports:changes,taskStatesChanged:false,historicalReportsOverwritten:false},null,2)+'\n');
console.log(JSON.stringify({reports:changes.length,paths:changes}));
