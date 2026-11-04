import { readFile, writeFile, mkdir, copyFile, readdir, access } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { createHash } from 'node:crypto';
const out = 'artifacts/evidence/release-scope-docs-2026-10-26';
const manifest = JSON.parse(await readFile(`${out}/changes.json`, 'utf8'));
const sha = value => createHash('sha256').update(value).digest('hex');
async function update(path, transform) {
 const before=await readFile(path,'utf8'), after=transform(before); if(before===after)return;
 let record=manifest.changes.find(c=>c.path===path);
 if(!record){const dest=`${out}/before/${path}`;await mkdir(dirname(dest),{recursive:true});await copyFile(path,dest);record={path,beforeSha256:sha(before),original:dest};manifest.changes.push(record);}
 await writeFile(path,after);record.afterSha256=sha(after);
}
const currentCommands='`verify:task -- Txxx` 默认读取当前范围并运行该任务当前本地检查；T045／T066 默认执行证据聚合。`node tooling/verify-release.mjs s1|full --run-local` 运行全部纳入本地检查，`--run-external` 运行具备执行器的当前真实外验，`--check=<检查ID>` 只重跑指定纳入项。`Txxx.ui` 对应任务 UI，原验收子项以 `Txxx.acN.current`／`Txxx.acN.apple` 映射；实际 ID 以 JSON 清单为准。历史验证器仅通过 `--historical` 显式复现，当前 Apple 执行仍拒绝，不借历史入口恢复范围。';
const inputDecision='用户本轮后续回复“暂无，跳过，继续推进任务”，只表示暂不等待正式发布／签名／真实登录所需外部输入，继续独立开发和验证；不表示免验、验收通过或实际已发布。这些纳入项保持真实 not_run／failed 并继续阻止最终发布，Apple 专属暂停清单保持独立。';
await update('docs/releases/windows-web-android-scope.md', s=>s.replace('范围版本：**1.0**','范围版本：**1.0.0**').replace('## 原始证据与历史保留',`## 当前命令与输入决定\n\n${currentCommands}\n\n${inputDecision}\n\n## 原始证据与历史保留`));
await update('docs/coding/README.md',s=>s.replace('## 全部任务索引',`${currentCommands}\n\n${inputDecision}\n\n## 全部任务索引`));
await update('docs/engineering/commands.md',s=>s.replace('## T001 必须建立的工作区命令',`## 当前范围验证入口（2026-10-26）\n\n${currentCommands}\n\n${inputDecision}\n\n## 已建立的工作区命令`));
await update('docs/coding/02-执行顺序与验收.md',s=>s.replace('## 4. PRD 验收场景映射',`${currentCommands}\n\n${inputDecision}\n\n## 4. PRD 验收场景映射`));
await update('docs/releases/environment-handoff.md',s=>s.replace('## 环境负责人的最少输入',`## 当前外部输入决定\n\n${inputDecision}\n\n继续完成所有不依赖这些输入的实现／验收／制品／发布材料；只在确需相应外部操作时通过安全配置渠道补充具体目标、权限或凭据，不能写进源码／报告／包。\n\n## 环境负责人的最少输入`));
await update('README.md', s=>s.replace('# EveryoneCode', '# EveryoneCode\n\n当前发布范围：**windows-web-android-v1（2026-10-26）**，源码版本 **0.1.0**。交付 Windows 客户端、React Web、Flutter Android、平台 API／门户及全部其他非 Apple 功能；iOS／远程 macOS／Xcode／Apple 签名专属开发与验收暂停。已有 Apple 源码／资料可读和导出恢复保留，恢复须用户明确决定且环境就绪。范围、全部任务／需求／平台与证据映射见[统一清单](docs/releases/windows-web-android-scope.md)及[机器清单](docs/releases/windows-web-android-scope.json)。\n\n' + currentCommands + '\n\n' + inputDecision + '\n\n以下功能使用说明保留各任务原契约；涉及 iOS 的开发操作和旧“前置全部 done／三端同期”表述按当前范围覆盖，不代表 Apple 已验收或产品已发布。')
 .replace('进入“设计模型”选择 Android 或 iOS', '进入“设计模型”选择 Android（iOS 专属操作暂停）')
 .replace('Windows 可视化 AI 开发客户端。首发目标项目同时覆盖 Web、Android、iOS。', 'Windows 可视化 AI 开发客户端。本次目标项目覆盖 React Web、Flutter Android；Apple 专属操作暂停。')
 .replace('账户、Agent 与移动端按 [任务依赖图](docs/coding/tasks.json) 后续实施。', '账户、Agent、Android、服务端与导入生态已有后续实现；实际完成度按 [当前任务与证据](docs/coding/tasks.json) 核对，不沿用早期功能列表作为现状。')
 .replace('当前注册 T001～T006、T012～T016、T017、T018、T021～T023、T025、T027、T037、T041；未知或无检查清单的任务非零退出，任务状态不用于代替检查。', '当前任务／子项清单见 windows-web-android-scope.json；未知或无检查清单的任务非零退出，任务状态不用于代替检查，证据过期须重跑。')
 .replace('所有 Flutter analyze/test、Android/iOS 原生构建/运行未执行项都保持 unavailable，不计为 passed。', '所有当前未执行项按真实结果保留 not_run，不计 passed；Flutter／Android 后续已存在原生证据，须核对最新版本与指纹，Apple 专属项单独暂停。')
 .replace('`verify:release` 与 `package:windows` 分属 T045/T066、T044，当前尚未提供。T045/T066 必须等待所有前置 done，不能将 T001 的本地结果当成三端首发通过。', '`verify:release` 与 `package:windows` 已有实际入口，分别对应 T045／T066 与 T044。当前门禁检查全部纳入独立子项及有效证据，Apple 暂停另列；不把本地通过、本地安装包、草稿或 localhost 当实际发布。'));
const architectureBanner='> 当前范围 windows-web-android-v1（2026-10-26）以[发布范围](../releases/windows-web-android-scope.md)及[机器清单](../releases/windows-web-android-scope.json)为准。下文保留原模块契约、格式和历史验证机制；旧“三端同期／全部前置 done”门槛由当前独立验收子项与有效证据替代。Apple 专属执行暂停且后台拒绝，原资料与证据可读／导出保留；所有非 Apple 和共享逻辑完整验收。\n';
for(const file of await readdir('docs/architecture')){
 if(!file.endsWith('.md')||file.startsWith('ADR-'))continue;
 const path=`docs/architecture/${file}`, text=await readFile(path,'utf8');
 if(!/Apple|iOS|macOS|all_done|T045|T066/.test(text))continue;
 await update(path,s=>{const i=s.indexOf('\n');return s.slice(0,i+1)+'\n'+architectureBanner+s.slice(i+1);});
}
await update('docs/engineering/wechat-auth.md',s=>s.replace('T045/T066 仍要求全部前置 done，三端同期首发要求不变。','T045／T066 按 windows-web-android-v1 当前纳入独立子项与有效证据验收，真实微信授权仍必验；Apple 专属项单独暂停，不计本次阻塞也不记 passed。'));
manifest.recordedAt=new Date().toISOString();
manifest.currentPrdSha256=sha(await readFile('docs/软件需求文档.md','utf8'));
await writeFile(`${out}/changes.json`,JSON.stringify(manifest,null,2)+'\n');
const badLinks=[];
for(const {path} of manifest.changes){
 const text=await readFile(path,'utf8');
 for(const match of text.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)){
  const target=match[1];if(/^(?:https?:|#|mailto:|codex:)/.test(target)||target.includes('<'))continue;
  try{await access(resolve(dirname(path),target.split('#')[0]));}catch{badLinks.push({path,target});}
 }
}
const report={recordedAt:new Date().toISOString(),scopeId:'windows-web-android-v1',scopeVersion:JSON.parse(await readFile('docs/releases/windows-web-android-scope.json','utf8')).version,changedFiles:manifest.changes.length,requirementCount:manifest.requirementCount,taskCount:manifest.taskCount,badLinks};
await writeFile(`${out}/validation.json`,JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));
