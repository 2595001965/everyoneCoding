import { useEffect, useRef, useState } from 'react';
import { catalogSnapshotSchema, entitySchemas, type JsonValue } from '@everyonecode/contracts';
import { GatewayClient } from '@everyonecode/providers/gateway';
import { estimateTokens } from '@everyonecode/usage';
import { gatewayClientViewSchema, gatewayInvokeSchema, type GatewayClientView } from '@everyonecode/providers/gateway/protocol';
export function GatewayPanel({ transport, locked=false, onBusy, sessionToken }: { transport?: (url:string,token:string,request:unknown)=>Promise<unknown>; locked?:boolean; sessionToken?:string; onBusy?:(busy:boolean)=>void }) {
  const client=useRef(new GatewayClient()), [url,setUrl]=useState(transport?'http://127.0.0.1:4310':'/api'), [diagnosticToken,setToken]=useState('');
  const token = sessionToken ?? diagnosticToken;
  const [directory,setDirectory]=useState<ReturnType<typeof catalogSnapshotSchema.parse>>(), [model,setModel]=useState(''), [fallback,setFallback]=useState(''), [text,setText]=useState(''), [advanced,setAdvanced]=useState('');
  const [accounting,setAccounting]=useState({projectId:'',sessionId:'',agentId:''});
  const [logicalId,setLogicalId]=useState<string>(crypto.randomUUID()), [budgetId,setBudgetId]=useState<string>(crypto.randomUUID()), [cap,setCap]=useState('1'), [maximum,setMaximum]=useState('0.1'), [currency,setCurrency]=useState('USD');
  const [view,setView]=useState<GatewayClientView>(), [result,setResult]=useState<unknown>(), [error,setError]=useState(''), [waiting,setWaiting]=useState(false), [status,setStatus]=useState('登录后读取平台目录；仅发送本次输入');
  const pending=useRef(false), busy=Boolean(view?.busy)||waiting;
  const streamToken=useRef<string|undefined>(undefined);
  const request=(input:unknown)=>{
    const action=(input as {action:string}).action;
    if(action==='gateway-start')streamToken.current=token;
    // Existing accepted streams can finish/cancel locally after a same-account refresh.
    // Account switches remount the portal panel and close the old client.
    const credential=sessionToken&&view?.busy&&['gateway-read','gateway-cancel'].includes(action)?streamToken.current??token:token;
    return transport?transport(url,credential,input):client.current.execute(url,credential,input);
  };
  useEffect(()=>{onBusy?.(busy);},[busy]);
  useEffect(()=>()=>{client.current.close();onBusy?.(false);},[]);
  useEffect(()=>{
    if(!view?.busy)return;
    let active=true,reading=false;
    const timer=setInterval(()=>{if(reading)return;reading=true;void request({action:'gateway-read'}).then(raw=>{if(active){const next=gatewayClientViewSchema.parse(raw);setView(next);setStatus(next.status);}}).catch(e=>{if(active){setError(String(e));setStatus('连接失联；保留原请求标识并查询服务器');setView(current=>current?{...current,busy:false}:current);clearInterval(timer);}}).finally(()=>{reading=false;});},250);
    return()=>{active=false;clearInterval(timer);};
  },[view?.busy,url,token]);
  async function act(kind:'catalog'|'start'|'cancel'|'query'|'reconcile') {
    if(pending.current)return;pending.current=true;setWaiting(true);setError('');
    try {
      let input: unknown;
      if(kind==='catalog')input={action:'gateway-catalog'};
      else if(kind==='cancel')input={action:'gateway-cancel'};
      else if(kind==='query')input={action:'gateway-query',logicalRequestId:logicalId};
      else if(kind==='reconcile') {
        const id = result && typeof result==='object' && 'attemptId' in result ? result.attemptId : view?.attemptId;
        input={action:'gateway-reconcile',attemptId:id};
      } else {
        const selected=directory?.directory.models.find(m=>m.id===model);if(!selected)throw new Error('先明确选择渠道 / 模型');
        const messages=selected.model.endpointType==='anthropic-messages'?{schemaVersion:1,messages:[{role:'user',content:[{type:'text',text}]}],tools:[],toolChoice:{type:'none'}}:{schemaVersion:1,messages:[{role:'user',content:text}],tools:[],toolChoice:'none'};
        input={action:'gateway-start',body:gatewayInvokeSchema.parse({schemaVersion:1,model:selected.model,logicalRequestId:logicalId,budgetId,budgetLimit:cap,maximum,currency,...(Object.values(accounting).some(Boolean)?{accounting:Object.fromEntries(Object.entries(accounting).filter(([,v])=>v))}:{}),input:advanced?JSON.parse(advanced):messages,...(fallback?{fallbackModel:directory!.directory.models.find(m=>m.id===fallback)!.model}:{})})};
      }
      const raw=await request(input);
      if(kind==='catalog'){setDirectory(catalogSnapshotSchema.parse(raw));setStatus('平台目录已读取；请求前核对渠道、地址及价格来源');}
      else if(kind==='start'||kind==='cancel'){setView(gatewayClientViewSchema.parse(raw));setStatus(kind==='cancel'?'正在取消；仍需查询费用状态':'调用已发起，使用原逻辑请求核对');}
      else {setResult(raw);setStatus(kind==='query'?'服务器原调用与账本已读取':'已核对服务器用量及可用的供应商逐笔日志；未重发模型');}
    } catch(e) {setError(String(e));setStatus('操作失败；输入与原逻辑请求标识保留');}
    finally {pending.current=false;setWaiting(false);}
  }
  function connectionChange(update:()=>void){update();setDirectory(undefined);setModel('');setFallback('');setView(undefined);setResult(undefined);}
  const selected=directory?.directory.models.find(m=>m.id===model), provider=directory?.directory.providers.find(p=>p.id===selected?.model.providerId);
  const outputEstimate=view?.text?estimateTokens(view.text):undefined;
  const supplierUsage=(()=>{try{return entitySchemas.usage.parse((result as {usage?:unknown})?.usage).supplierUsage;}catch{return undefined;}})();
  const seconds=view?.startedAt?((view.endedAt?Date.parse(view.endedAt):Date.now())-Date.parse(view.startedAt))/1000:0;
  return <section className="panel account-panel gateway-panel" aria-label="平台模型网关"><h2>平台模型网关</h2><p>使用平台会话调用官方渠道，服务器保存上游凭据并核对余额、预算及实际用量。工具返回是数据；在高级消息中明确提供受控工具结果。从账户入口登录后使用平台会话。</p>
    <fieldset disabled={busy||locked}><label>平台网关地址<input readOnly={Boolean(sessionToken)} aria-label="平台网关地址" value={url} onChange={e=>connectionChange(()=>setUrl(e.target.value))}/></label>{!sessionToken && <label>平台网关会话<input readOnly={Boolean(sessionToken)} type="password" autoComplete="off" aria-label="平台网关会话" value={token} onChange={e=>connectionChange(()=>setToken(e.target.value))}/></label>}<button disabled={!token} onClick={()=>void act('catalog')}>读取网关渠道</button>
    <label>网关渠道 / 模型<select aria-label="网关渠道 / 模型" value={model} onChange={e=>setModel(e.target.value)}><option value="">请选择</option>{directory?.directory.models.map(m=><option key={m.id} value={m.id}>{directory.directory.providers.find(p=>p.id===m.model.providerId)?.name} / {m.name} · {m.model.endpointType}{m.enabled?'':'（停用）'}</option>)}</select></label>
    {provider && <p aria-label="网关发送目标">目标 {provider.settings?.baseUrl} · {selected?.model.modelId} · 配置 v{selected?.model.configVersion} · 目录 v{directory?.version} · 数据范围：本次输入</p>}
    <label>明确备用渠道<select aria-label="明确备用渠道" value={fallback} onChange={e=>setFallback(e.target.value)}><option value="">停用自动备用</option>{directory?.directory.models.filter(m=>m.id!==model&&m.enabled).map(m=><option key={m.id} value={m.id}>{directory.directory.providers.find(p=>p.id===m.model.providerId)?.name} / {m.model.modelId} · {directory.directory.providers.find(p=>p.id===m.model.providerId)?.settings?.baseUrl}</option>)}</select></label>
    <label>网关输入<textarea aria-label="网关输入" value={text} onChange={e=>setText(e.target.value)}/></label><details><summary>工具及高级消息</summary><p>使用所选端点的既有消息契约。完整工具返回保留在结果中；下一轮以新逻辑请求提交工具结果。</p><textarea aria-label="网关高级消息" value={advanced} onChange={e=>setAdvanced(e.target.value)}/></details>
    <label>网关逻辑请求<input aria-label="网关逻辑请求" value={logicalId} onChange={e=>setLogicalId(e.target.value)}/></label><button onClick={()=>{setLogicalId(crypto.randomUUID());setView(undefined);setResult(undefined);}}>开始新的逻辑请求</button>
    <details><summary>请求所属项目、会话与 Agent</summary>{(['projectId','sessionId','agentId'] as const).map(k=><label key={k}>{k}<input aria-label={'网关 '+k} value={accounting[k]} onChange={e=>setAccounting({...accounting,[k]:e.target.value})}/></label>)}<p>不填写时统计显示未关联，只归全局预算。相同项目/会话在所有 Agent 使用相同 ID。</p></details><label>网关预算标识<input aria-label="网关预算标识" value={budgetId} onChange={e=>setBudgetId(e.target.value)}/></label><label>网关任务预算<input aria-label="网关任务预算" value={cap} onChange={e=>setCap(e.target.value)}/></label><label>网关预占上限<input aria-label="网关预占上限" value={maximum} onChange={e=>setMaximum(e.target.value)}/></label><label>网关币种<input aria-label="网关币种" value={currency} onChange={e=>setCurrency(e.target.value)}/></label>
    <p>预占和任务预算固定，超额或缺失用量保留待核对。输入 Token 为本地估算；输出上限由服务端配置约束。</p><button disabled={!token||!model||!text&&!advanced} onClick={()=>void act('start')}>发送平台模型请求</button></fieldset>
    {view?.accepted&&<p aria-label="网关实际路由">{view.accepted.fallback?'已使用明确备用渠道':'已使用所选渠道'}：{view.accepted.address} · {view.accepted.model.providerId} / {view.accepted.model.modelId} · 价格 {view.accepted.price.id} / v{view.accepted.price.version} · 来源 {view.accepted.price.source}</p>}
    {view?.busy&&<button onClick={()=>void act('cancel')}>取消网关调用</button>}<button disabled={waiting||!token||!logicalId} onClick={()=>void act('query')}>查询原网关请求</button><button disabled={busy||!token||!view?.attemptId&&!result} onClick={()=>void act('reconcile')}>恢复网关结算</button>
    <p role="status">{status}</p>{error&&<p role="alert">{error}</p>}{supplierUsage&&<p aria-label="网关计量来源">计量来源：供应商逐笔消费日志 · 输入 {supplierUsage.inputTokens} / 输出 {supplierUsage.outputTokens} Token · 缓存读取 {supplierUsage.cacheReadTokens} / 写入 {supplierUsage.cacheWriteTokens} Token（按供应商日志字段约定）。原流用量单独保留，请求 {supplierUsage.requestId}。</p>}{view&&<><p>逻辑请求 {view.logicalRequestId} · 调用 {view.attemptId??'尚未获知，按逻辑请求查询'}</p><p aria-label="网关实时指标">输出估算 {outputEstimate&&outputEstimate.status!=='unknown'?outputEstimate.value:'未知'} Token · 平均估算速率 {outputEstimate&&outputEstimate.status!=='unknown'&&seconds>0?(outputEstimate.value/seconds).toFixed(1)+' Token/s':'未知'}；按 UTF-8 字节数/4，非模型分词器。实际用量与缓存以服务器计量凭证为准。</p><pre aria-label="网关流式输出">{view.text}</pre><details><summary>流式事件与实时用量</summary><pre>{JSON.stringify(view.events,null,2)}</pre></details><pre aria-label="网关完整结果">{JSON.stringify(view.result??result??null,null,2)}</pre></>}{Boolean(result)&&<pre aria-label="网关查询结果">{JSON.stringify(result as JsonValue,null,2)}</pre>}
  </section>;
}
