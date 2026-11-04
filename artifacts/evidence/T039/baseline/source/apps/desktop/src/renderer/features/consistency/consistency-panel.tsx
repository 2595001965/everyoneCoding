import { useEffect, useState } from 'react';
import { commandResultSchema, contractErrorSchema, type Command } from '@everyonecode/contracts';
import { storageViewSchema } from '@everyonecode/storage/protocol';
import { consistencyCommand, viewSchema, type Binding, type ConsistencyView } from '@everyonecode/consistency/protocol';
import { ErrorNotice } from '@everyonecode/ui';
import type { EntityRef } from '@everyonecode/contracts';
export type RenameIntent={ref:EntityRef;name:string;nonce:number};
export function ConsistencyPanel({storage,execute,locked,onDirty,intent}:{intent?:RenameIntent|undefined;storage:()=>Promise<unknown>;execute:(c:Command)=>Promise<unknown>;locked:boolean;onDirty:(dirty:boolean)=>void}){
  const [view,setView]=useState<ConsistencyView>(),[targetId,setTarget]=useState(''),[newName,setName]=useState(''),[mode,setMode]=useState<'business'|'display'>('business'),[semanticId,setSemantic]=useState(''),[bindings,setBindings]=useState<Binding[]>([]),[materialId,setMaterial]=useState(''),[selection,setSelection]=useState({start:0,end:0}),[checks,setChecks]=useState('[]'),[policy,setPolicy]=useState<'safe-auto'|'preview'>('safe-auto'),[reviewed,setReviewed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const objectKey=(r:{kind:string;stableId:string})=>r.kind+':'+r.stableId,target=view?.objects.find(e=>objectKey(e.ref)===targetId),material=view?.materials.find(e=>objectKey(e.ref)===materialId),text=material&&'body'in material?material.body:'',audit=view?.audit,change=view?.change;
  useEffect(()=>{onDirty(busy||!!newName||bindings.length>0||checks!=='[]');},[busy,newName,bindings,checks]);useEffect(()=>()=>onDirty(false),[]);
  async function call(payload:unknown){const scope=view?.scope??storageViewSchema.parse(await storage()).scope,c=consistencyCommand(scope,payload),raw=await execute(c);if(raw&&typeof raw==='object'&&'runtimeError'in raw)throw Error(contractErrorSchema.parse(raw.runtimeError).message);const r=commandResultSchema.parse(raw);if(r.commandId!==c.commandId||r.correlation.requestId!==c.correlation.requestId)throw Error('全局改名响应关联不匹配；先读取持久结果');if(!r.ok)throw Error(r.error.issues?.map(i=>i.message).join('；')??r.error.message);const v=viewSchema.parse(r.value);if(v.scope.identityId!==scope.identityId||v.scope.projectId!==scope.projectId)throw Error('全局改名响应范围不匹配');setView(v);return v;}
  async function act(fn:()=>Promise<unknown>){setBusy(true);setError('');try{await fn();}catch(e){setError(String(e));}finally{setBusy(false);}}
  useEffect(()=>{if(!intent)return;void act(async()=>{const v=await call({action:'read'});if(v.scope.identityId!==intent.ref.identityId||v.scope.projectId!==intent.ref.projectId)throw Error('画布改名意图与当前项目不同；保留原范围');setTarget(objectKey(intent.ref));setName(intent.name);setMode('business');});},[intent]);
  const disabled=locked||busy;
  return <section aria-label="全局统一改名" className="refactor-panel"><h2>全局统一改名</h2><p>先在上方生成同一对象的代码语义计划，再合并业务名称、当前资料及结构引用。单独修改显示文本会列出独立范围。历史版本保留，未同步项始终可见。</p>
    <button disabled={disabled} onClick={()=>void act(()=>call({action:'read',...(change?.current?{id:change.current.ref.stableId}:{})}))}>读取全局改名记录</button>
    {error&&<ErrorNotice next="名称草稿和资料保留。先读取同一改名ID及变更集实际状态；恢复中断后重试，版本或源码变化时重新计划。取消不撤回已提交事务。">{error}</ErrorNotice>}
    <p role="status">{busy?'正在合成或验证统一变更…':view?.message??'读取当前项目后选择对象；资料只按明确引用证据同步。'}</p>
    <label>元素或业务对象<select aria-label="全局改名对象" disabled={disabled} value={targetId} onChange={e=>{setTarget(e.target.value);setBindings([]);setReviewed(false);}}><option value="">按稳定ID选择对象</option>{view?.objects.map(e=><option key={objectKey(e.ref)} value={objectKey(e.ref)}>{e.name} · {e.ref.kind} · {e.ref.stableId}</option>)}</select></label>
    <label>同步范围<select aria-label="全局改名范围" disabled={disabled} value={mode} onChange={e=>{setMode(e.target.value as typeof mode);setBindings([]);setSemantic('');}}><option value="business">业务名称与可靠资料引用（默认）</option><option value="display">仅界面显示文本</option></select></label>
    {target&&<p>当前业务名：{target.name} · {'displayText'in target?'显示文本：'+target.displayText+' · ':''}稳定ID {target.ref.stableId}，名称不会改变ID或数据库字段。</p>}
    <label>新业务名称或显示文本<input aria-label="全局新名称" disabled={disabled} value={newName} onChange={e=>{setName(e.target.value);setReviewed(false);}} /></label>
    <label>已验证的代码语义计划ID<input aria-label="合并语义计划ID" disabled={disabled||mode==='display'} value={semanticId} onChange={e=>setSemantic(e.target.value)} /></label>
    <details><summary>绑定确实引用此对象的正文范围</summary><p>关联资料中的自然语言可能提到其他同名对象。选择当前正文中的旧业务名，点击绑定；明确对象链接也会自动识别：[名称](ec://element/稳定ID)。</p>
      <select aria-label="绑定资料" disabled={disabled||mode==='display'} value={materialId} onChange={e=>{setMaterial(e.target.value);setSelection({start:0,end:0});}}><option value="">选择文档、记忆或备注</option>{view?.materials.map(e=><option key={objectKey(e.ref)} value={objectKey(e.ref)}>{e.name} · {e.ref.kind} · v{e.ref.version}</option>)}</select>
      <textarea aria-label="资料引用正文" readOnly value={text} onSelect={e=>setSelection({start:e.currentTarget.selectionStart,end:e.currentTarget.selectionEnd})}/>
      <button disabled={disabled||!target||!material||mode==='display'||selection.end===selection.start} onClick={()=>{if(material)setBindings(v=>[...v,{material:material.ref,offset:selection.start,before:text.slice(selection.start,selection.end)}]);}}>绑定选中文本到此对象</button>
      <ul>{bindings.map((b,i)=><li key={i}>{b.material.kind} · {b.material.stableId} · {b.offset} · {b.before}<button disabled={disabled} onClick={()=>setBindings(v=>v.filter((_,n)=>n!==i))}>移除绑定 {i+1}</button></li>)}</ul></details>
    <details><summary>代码验证命令及应用策略</summary><p>JSON数组使用现有受控工具名、参数和超时，例如 [{'{"name":"语法检查","tool":"node","argv":["--check","server.mjs"],"timeoutMs":10000}'}]。应用按钮授权所列命令在暂存修改后运行；失败会恢复代码与资料。构建和相关行为检查由项目实际命令覆盖。</p><textarea aria-label="统一改名验证命令" value={checks} disabled={disabled} onChange={e=>setChecks(e.target.value)} /></details>
    <label>应用策略<select aria-label="统一改名应用策略" disabled={disabled} value={policy} onChange={e=>setPolicy(e.target.value as typeof policy)}><option value="safe-auto">无歧义且可验证时自动应用（默认）</option><option value="preview">每次预览后手动应用</option></select></label>
    <button disabled={disabled||!target||!newName} onClick={()=>void act(async()=>{const v=await call({action:'plan',target:target!.ref,newName,mode,...(semanticId?{semanticPlanId:semanticId}:{}),bindings,checks:JSON.parse(checks)});setReviewed(false);if(policy==='safe-auto'&&v.audit?.autoEligible)await call({action:'apply',id:v.change!.current!.ref.stableId,policy,reviewedPending:false});setName('');setBindings([]);setChecks('[]');setSemantic('');})}>生成统一改名变更</button>
    <button disabled={busy} onClick={()=>{setName('');setBindings([]);setSemantic('');setChecks('[]');setError('');}}>放弃统一改名草稿</button>
    <ul aria-label="全局改名历史">{view?.catalog.map(c=><li key={c.id}><button disabled={disabled} onClick={()=>void act(()=>call({action:'read',id:c.id}))}>{c.name} · {c.status}</button></li>)}</ul>
    {audit&&change&&<section aria-label="统一改名审核"><h3>{audit.oldName} → {audit.newName}</h3><p>可靠更新 {audit.reliable} 项 · 未同步/待核对 {audit.issues.length} 项 · {audit.complete?'已识别引用无遗漏':'存在未同步项，不能声称全部同步'} · {change.phase}。变更集ID {change.current?.ref.stableId}</p>
      <p>旧名别名保留在此版本化改名记录中；历史会话、旧文档与Git历史没有回写。源码映射改变后需重新分析及实际运行。</p>
      <ul aria-label="未同步项">{audit.issues.map((i,n)=><li key={n}>{i.kind} · {i.reason}<p>{i.suggestion}</p></li>)}</ul>
      <details><summary>统一代码与资料差异（{change.items.length}项）</summary>{change.items.map(i=><article key={i.id}><h4>{i.label}</h4><pre>{i.before}</pre><pre>{i.after}</pre></article>)}</details>
      <ul>{change.current?.validations.map((v,i)=><li key={i}>{v.name} · {v.result} · {v.reason??v.evidence}</li>)}</ul>
      <label><input aria-label="已核对统一改名未同步项" type="checkbox" disabled={disabled} checked={reviewed} onChange={e=>setReviewed(e.target.checked)}/>已核对未同步项及兼容迁移方案，允许仅应用所列可靠修改</label>
      <button disabled={disabled||change.phase!=='draft'||audit.issues.length>0&&!reviewed} onClick={()=>void act(()=>call({action:'apply',id:change.current!.ref.stableId,policy:policy==='safe-auto'&&audit.autoEligible?'safe-auto':'preview',reviewedPending:reviewed}))}>应用统一改名</button>
      <button disabled={disabled||change.phase!=='applied'} onClick={()=>void act(()=>call({action:'undo',id:change.current!.ref.stableId}))}>一次撤销统一改名</button>
      <button disabled={disabled||!['applying','undoing','blocked'].includes(change.phase)} onClick={()=>void act(()=>call({action:'recover',id:change.current!.ref.stableId}))}>恢复中断的统一改名</button>
      <button disabled={!busy||!change.current} onClick={()=>void call({action:'cancel',id:change.current!.ref.stableId}).catch(e=>setError(String(e)))}>取消统一改名验证</button>
    </section>}
  </section>;
}
