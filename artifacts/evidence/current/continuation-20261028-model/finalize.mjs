import { readFile, writeFile, appendFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { root } from '../../../../tooling/process.mjs';
import { loadScope, readReceipts, evaluateGate } from '../../../../tooling/release/scope.mjs';

const scope=await loadScope(),receipts=await readReceipts(scope),gate=evaluateGate(scope,receipts),s1=evaluateGate(scope,receipts,'s1');
const counts={passed:0,failed:0,not_run:0};for(const value of Object.values(receipts))counts[value.result]++;
const ui=scope.checks.filter(c=>c.id.endsWith('.ui')),open=scope.checks.filter(c=>receipts[c.id].result!=='passed');
const stamp=new Date().toISOString(),directory='artifacts/evidence/current/continuation-20261028-model';
const inventory=JSON.parse(await readFile(resolve(root,directory,'release-artifact-inventory.json')));
const mapping=items=>items.map(item=>({id:item.id,task:item.task,disposition:item.disposition,checks:(item.checks??[]).map(id=>({id,result:receipts[id].result,evidence:receipts[id].evidence,reason:receipts[id].reason}))}));
const audit={recordedAt:stamp,scopeId:scope.id,scopeVersion:scope.version,productVersion:scope.productVersion,checkCounts:counts,ui:{total:ui.length,passed:ui.filter(c=>receipts[c.id].result==='passed').length},acceptance:{included:gate.included.length,passed:gate.included.length-gate.blockers.length,open:gate.blockers.length,suspendedApple:gate.suspended.length},acceptanceReady:gate.acceptanceReady,releaseReady:gate.releaseReady,publication:receipts['distribution.published'].result,requirements:scope.requirements.map(r=>({...r,evidence:mapping(scope.acceptance.filter(a=>r.acceptance.includes(a.id)))})),scenarios:scope.scenarios.map(r=>({...r,evidence:mapping(scope.acceptance.filter(a=>r.acceptance.includes(a.id)))})),nonFunctional:scope.nonFunctional.map(r=>({...r,evidence:mapping(scope.acceptance.filter(a=>r.acceptance.includes(a.id)))})),checks:scope.checks.map(c=>({id:c.id,kind:c.kind,result:receipts[c.id].result,evidence:receipts[c.id].evidence,reason:receipts[c.id].reason})),suspendedApple:gate.suspended,artifacts:inventory.packages,userDecision:{externalInputs:'暂无新增配置，继续独立验收',nativeUI:'暂时无法操作，继续其他验收'},gitMetadata:false};
await writeFile(resolve(root,directory,'final-audit.json'),JSON.stringify(audit,null,2)+'\n');
for(const check of ui){
  const id=check.id.slice(0,4),r=receipts[check.id];if(!r.evidence||!r.recordedAt?.startsWith('2026-10-28'))continue;
  const task=evaluateGate(scope,receipts,id);
  await appendFile(resolve(root,'docs/coding/reports',id+'.md'),`\n\n## 2026-10-28 当前源码最终 UI 收据\n\n当前范围 ${scope.id}/${scope.version}，${check.id}：**${r.result}**，原生命令退出${r.exitCode}；[不可变收据](../../../${r.evidence})记录命令、源码指纹和截图/日志文件哈希。当前任务聚合 ${task.result}，未关闭检查：${[...new Set(task.blockers.flatMap(b=>b.checks.filter(c=>c.result!=='passed').map(c=>c.id)))].join('、')||'无'}。该结论只适用上述子项和源码；旧失败/旧范围/Apple暂停及任务原状态保持，不把本地UI或协议夹具当真实外验/发布。\n`);
}
const artifactRows=inventory.packages.map(p=>`| ${p.manifest.version} | ${p.actualBytes} | \`${p.actualSha256}\` | [安装器](../../${p.directory}/${p.manifest.file}) |`).join('\n');
const lines=[
'# 2026-10-28 非 Apple 验收与发布记录','',
`范围 **${scope.id}/${scope.version}**；产品源码版本 **${scope.productVersion}**。工作区没有Git元数据，未重建或reset。用户确认暂无新增正式发布/签名/登录/Git配置，暂不能操作原生更新对话框，继续独立验收。`,'',
`当前 **未发布**：publication=${receipts['distribution.published'].result}，releaseReady=${gate.releaseReady}。没有正式下载或服务地址，也没有实际生产部署、正式分发或发布后成功声明。`,'',
`107个检查：${counts.passed} passed、${counts.failed} failed、${counts.not_run} not_run；61组UI中${audit.ui.passed}通过。196个纳入验收子项中${gate.included.length-gate.blockers.length}通过、${gate.blockers.length}未闭合；${gate.suspended.length}个Apple子项单列暂停，不算通过、不计本次阻塞。检查数和验收子项数是不同口径。`,'',
'## 实际完成','',
'复用仍有效的产品构建、类型及模型协议证据，重跑过期UI与真实模型消费者；补齐三协议Agent、记忆提取、多Agent七场景、三节点工作流、前后端生成、接口模型、五来源导入/skill、Android核心及模型生成产物原生恢复。各结果以最终审计逐项状态为准，不把部分成功合并成整体验收。','',
'修复五个验收文件：记忆UI等待工作台就绪；Flutter Android UI只执行当前Android策略并保留原双平台夹具；Debug等待新的持久版本及同请求Provider记录；Git冲突整串作业状态等待与真实操作规模匹配；Windows性能测试定位当前Web/Android设计器。产品源码未改变，断言/安全门禁未关闭。原始失败、两轮因验收输入变更而停止的工程日志均保留。','',
'## 当前检查证据','',
...scope.checks.filter(c=>['engineering.lint','engineering.typecheck','engineering.build','engineering.test','engineering.clean','scope.policy','android.native','implementation.android','refactor.android','api.android','windows.desktop','windows.reliability','windows.performance','operations.local'].includes(c.id)).map(c=>`- ${c.id}：${receipts[c.id].result}${receipts[c.id].evidence?`；[收据](../../${receipts[c.id].evidence})`:''}`),'',
'## 尚未闭合','',
...open.map(c=>`- ${c.id}：${receipts[c.id].result}；${receipts[c.id].reason?.split('\n')[0]??c.description??'无当前有效证据'}。${!c.command?c.inputs.join('；'):''}`),'',
'缺少的发布输入仍为：已授权生产主机/独立库、域名/TLS/部署账户、正式下载更新渠道及上传权限、Windows签名流程、SMTP/真实收件身份、Google/GitHub/微信应用及精确HTTPS回调、安全凭据位置、授权Git测试远端、供应商权威核账及所需异机/故障验收环境。凭据只通过安全配置，不写入聊天/源码/公开包。本轮不重复索取Apple环境。','',
'## 内部制品','',
'两包均为 unsigned-internal，源码/编译清单与当前构建一致，公开载荷检查passed；本轮重新核对安装器实际字节和更新清单。0.1.1仅为升级演练版本，不是已发布的新功能版本。','',
'| 版本 | 字节 | SHA-256 | 本地制品 |','| --- | ---: | --- | --- |',artifactRows,'',
'当前0.1.0原测试安装已刷新，1112文件逐项一致，原项目/记忆/快照和私有备份保留；真实选择器定位失败、等待超时且未派发更新。未完成升级/失败回退/卸载/签名/干净机，不能据静默安装或本地包声称已发布。','',
'回滚须先正常关闭客户端，保留源码、SQLite/历史/未知请求和匹配私有备份，使用兼容0.1.0安装器及对应数据副本；不覆盖活跃库、不手改版本、不重放unknown。完整原生回退本轮仍未验，操作细节见[Windows运维](../operations/windows-client.md)。','',
'## Apple 暂停','',
'iOS、macOS/Xcode Runner、Apple设备/预览/运行/构建/签名与对应验收继续暂停。现有源码/契约/资料/导出保留；恢复须用户明确恢复范围且授权环境就绪，不将本轮结果追溯改为原三端passed。','',
`171需求、21个AC、4组NFR及逐项证据映射见[完整审计](../../${directory}/final-audit.json)。T045严格聚合 ${s1.result}，T066 ${gate.result}，均按当前范围执行；未验/失败继续阻止发布。`,''];
await writeFile(resolve(root,'docs/releases/verification-2026-10-28.md'),lines.join('\n'));
await writeFile(resolve(root,'docs/releases/publication-status-2026-10-28.md'),`# 2026-10-28 发布状态\n\n**未发布**。范围${scope.id}/${scope.version}，releaseReady=${gate.releaseReady}；没有正式下载/服务地址、实际生产部署或正式分发。${counts.passed}检查通过、${counts.failed}失败、${counts.not_run}未验；Apple暂停${gate.suspended.length}子项单列。详见[验收记录](verification-2026-10-28.md)和[机器审计](../../${directory}/final-audit.json)。内部0.1.0/0.1.1包均未签名，不作为发布完成。\n`);
for(const [id,g]of[['T045',s1],['T066',gate]])await appendFile(resolve(root,'docs/coding/reports',id+'.md'),`\n\n## 2026-10-28 最终当前范围聚合\n\n${scope.id}/${scope.version}：${g.included.length-g.blockers.length}/${g.included.length}纳入验收子项通过；Apple暂停${g.suspended.length}单列。result=${g.result}，releaseReady=${g.releaseReady}。检查口径${counts.passed}passed/${counts.failed}failed/${counts.not_run}not_run；[完整交付与剩余事项](../../releases/verification-2026-10-28.md)、[逐需求/AC/NFR审计](../../../${directory}/final-audit.json)。当前仍未发布，没有正式地址，状态不标done；用户暂不提供外部输入/原生操作不是豁免。\n`);
console.log(JSON.stringify({scope:scope.id,counts,ui:audit.ui,releaseReady:gate.releaseReady,publication:receipts['distribution.published'].result,report:'docs/releases/verification-2026-10-28.md'}));
