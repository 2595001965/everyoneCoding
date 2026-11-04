import { useEffect, useState } from 'react';
import { commandResultSchema, contractErrorSchema, type Command } from '@everyonecode/contracts';
import { storageViewSchema } from '@everyonecode/storage/protocol';
import { refactorCommand, viewSchema, type RefactorView } from '@everyonecode/refactor/protocol';
import { ErrorNotice } from '@everyonecode/ui';
import './refactor.css';
import { ConsistencyPanel, type RenameIntent } from './consistency-panel.js';
export function RefactorPanel({storage,execute,globalExecute,locked,onDirty,intent}:{intent?:RenameIntent|undefined;storage:()=>Promise<unknown>;execute:(c:Command)=>Promise<unknown>;globalExecute:(c:Command)=>Promise<unknown>;locked:boolean;onDirty:(v:boolean)=>void}){
  const [view,setView]=useState<RefactorView>(),[symbolId,setSymbol]=useState(''),[objectId,setObject]=useState(''),[newName,setName]=useState(''),[reviewed,setReviewed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const symbol=view?.symbols.find(s=>s.id===symbolId),target=view?.objects.find(o=>o.ref.stableId===objectId),plan=view?.plan;
  const [globalDirty,setGlobalDirty]=useState(false);
  useEffect(()=>{onDirty(busy||!!newName||globalDirty);},[busy,newName,globalDirty]);useEffect(()=>()=>onDirty(false),[]);
  async function call(payload:unknown,poll=false){const scope=view?.scope??storageViewSchema.parse(await storage()).scope,c=refactorCommand(scope,payload),raw=await execute(c);if(raw&&typeof raw==='object'&&'runtimeError'in raw)throw Error(contractErrorSchema.parse(raw.runtimeError).message);const r=commandResultSchema.parse(raw);if(r.commandId!==c.commandId||r.correlation.requestId!==c.correlation.requestId)throw Error('语义改名响应不匹配；读取持久结果后核对');if(!r.ok)throw Error(r.error.issues?.map(i=>i.message).join('；')??r.error.message);const v=viewSchema.parse(r.value);if(v.scope.identityId!==scope.identityId||v.scope.projectId!==scope.projectId)throw Error('语义改名响应范围不匹配；重新读取当前项目');setView(previous=>poll&&previous?{...previous,busy:v.busy,message:v.message}:v);return v;}
  async function act(work:()=>Promise<unknown>){setBusy(true);setError('');try{await work();}catch(e){setError(String(e));}finally{setBusy(false);}}
  useEffect(()=>{if(!busy&&!view?.busy)return;const timer=setInterval(()=>{void call({action:'read'},true).catch(()=>{});},1500);return()=>clearInterval(timer);},[busy,view?.busy]);
  const disabled=locked||busy;
  return <section className="panel refactor-panel" aria-label="代码语义改名"><h2>代码语义引用与改名</h2>
    <p>显示文本、业务名称、代码符号分别处理。语义计划可在下方“全局统一改名”合并当前资料后统一应用。本次执行 Web / Android；Apple 专属开发暂停，既有资料保留。</p>
    <button disabled={disabled} onClick={()=>void act(()=>call({action:'read'}))}>读取语义索引与计划</button>
    <button disabled={disabled} onClick={()=>void act(()=>call({action:'scan'}))}>扫描代码符号</button>
    <button disabled={!busy&&!view?.busy} onClick={()=>void call({action:'cancel'}).catch(e=>setError(String(e)))}>取消语义分析</button>
    {error&&<ErrorNotice next="草稿与源码保留。重新读取持久结果；源码或对象变化时重新扫描、选择符号并计划。已转为变更集后，到变更集入口读取同一 ID，再决定应用或恢复。">{error}</ErrorNotice>}
    <p role="status">{busy?'语义分析/核对进行中… ':''}{view?.message??'先读取当前活动项目。未绑定源码或缺SDK时显示实际原因。'}</p>
    {view?.stale&&<p role="alert">索引尚未建立或源码已变化，旧计划不可应用；重新扫描后选择新声明位置。</p>}
    <label>关联对象<select aria-label="改名关联对象" disabled={disabled} value={objectId} onChange={e=>{setObject(e.target.value);setSymbol('');}}><option value="">仅代码符号（无业务对象关联）</option>{view?.objects.filter(o=>o.source).map(o=><option key={o.ref.stableId} value={o.ref.stableId}>{o.name} · {o.ref.kind} · {o.ref.stableId}</option>)}</select></label>
    {target&&<p>业务名称：{target.name} · 稳定 ID：{target.ref.stableId} · {target.source?.path}。关联须有落在该元素 AST 范围内的真实语义引用。</p>}
    <label>代码声明<select aria-label="改名代码声明" disabled={disabled||view?.stale} value={symbolId} onChange={e=>{setSymbol(e.target.value);setReviewed(false);}}><option value="">按路径与声明位置选择，避免同名误选</option>{view?.symbols.map(s=><option key={s.id} value={s.id}>{s.name} · {s.path}:{s.line} · {s.kind}</option>)}</select></label>
    <label>新代码名称<input aria-label="新代码名称" disabled={disabled} value={newName} onChange={e=>{setName(e.target.value);setReviewed(false);}} /></label>
    <button disabled={disabled||!symbol||!newName||view?.stale} onClick={()=>void act(()=>call({action:'plan',symbol:symbol!,newName,...(target?{object:target.ref}:{})}))}>生成语义改名计划</button>
    <button className="secondary" disabled={busy} onClick={()=>{setName('');setReviewed(false);setError('');}}>放弃名称草稿</button>
    <details><summary>前后端接口关联（按稳定 ID 和真实源码位置）</summary>{view?.interfaces.length?view.interfaces.map(i=><article key={i.ref.stableId}><strong>{i.name}</strong> · {i.stale?'索引过期，先刷新接口索引':'静态关联，运行行为须另验'}<pre>{JSON.stringify(i,null,2)}</pre></article>):<p>尚无已扫描接口；在接口索引先分析源工程。改名不会自动迁移 URL、JSON 字段或跨语言网络契约。</p>}</details>
    {plan&&<section aria-label="语义改名计划"><h3>{plan.symbol.name} → {plan.newName}</h3><p>计划 {plan.id} · {plan.edits.length} 个可靠引用位置 · {plan.files.length} 份源码基线。应用时重新检查新增、删除和外部编辑。</p>
      {plan.object&&<p>关联对象稳定 ID：{plan.object.stableId} · v{plan.object.version}</p>}
      <ul aria-label="语义改名诊断">{plan.diagnostics.map((d,i)=><li key={i}>{d.blocking?'阻塞冲突':'待核对'}：{d.message}</li>)}</ul>
      <ol aria-label="语义引用位置">{plan.edits.map((e,i)=><li key={i}>{e.path}:{e.line} · offset {e.offset}<pre>{e.before+' → '+e.after}</pre></li>)}</ol>
      <label><input aria-label="已核对动态引用与别名" type="checkbox" disabled={disabled} checked={reviewed} onChange={e=>setReviewed(e.target.checked)} />已逐项核对动态引用、别名与保留的同名字符串</label>
      <button disabled={disabled||!!plan.changeId||view?.stale||plan.diagnostics.some(d=>d.blocking)||plan.diagnostics.some(d=>!d.blocking)&&!reviewed} onClick={()=>void act(async()=>{await call({action:'stage',id:plan.id,reviewedPending:reviewed});setName('');})}>保存为可恢复变更集</button>
      {plan.changeId&&<p role="status">已保存变更集 {plan.changeId}。打开“变更集”，读取“语义改名 · {plan.id}”，审核完整差异、应用、构建/行为验证或撤销。保存计划和应用源码分别记录。</p>}
    </section>}
    <ConsistencyPanel storage={storage} execute={globalExecute} intent={intent} locked={locked||busy||!!newName} onDirty={setGlobalDirty}/>
  </section>;
}
