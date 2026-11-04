import { useEffect, useRef, useState } from 'react';
import { operationsPageSchema, platformErrorSchema, type OperationsPage } from '@everyonecode/contracts';
import { portalErrorMessage, usePortalSession } from '../session.js';

export function OperationsPanel() {
  const { session } = usePortalSession();
  const [kind,setKind]=useState<'requests'|'audit'>('requests'),[user,setUser]=useState(''),[provider,setProvider]=useState('');
  const [page,setPage]=useState<OperationsPage>(),[busy,setBusy]=useState(false),[status,setStatus]=useState('读取请求记录或运营审计'),[error,setError]=useState('');
  const controller=useRef<AbortController|null>(null);
  useEffect(()=>()=>controller.current?.abort(),[]);
  async function read(next=false) {
    const control=new AbortController();controller.current=control;setBusy(true);setError('');setStatus('正在读取运营记录');
    try {
      const query=new URLSearchParams({kind,...(user?{userId:user}:{}),...(kind==='requests'&&provider?{providerId:provider}:{}),...(next&&page?.next?{beforeId:page.next}:{})});
      const response=await fetch('/api/v1/admin/operations?'+query,{signal:AbortSignal.any([control.signal,AbortSignal.timeout(15000)]),headers:{authorization:'Bearer '+session?.accessToken}});
      const data:unknown=await response.json();if(control.signal.aborted)return;
      if(!response.ok){const failure=platformErrorSchema.parse(data);throw new Error(`HTTP ${response.status}：${failure.message} ${failure.recovery} 请求 ${failure.requestId}`);}
      setPage(operationsPageSchema.parse(data));setStatus('已读取运营记录；新事件或结算更新请刷新首页');
    }catch(cause){if(!control.signal.aborted){setError(portalErrorMessage(cause));setStatus('读取失败；上次记录可能已过期，请恢复连接后重试');}}
    finally{if(controller.current===control){controller.current=null;setBusy(false);}}
  }
  return <section className="panel account-panel" aria-label="运营诊断与审计"><h2>运营诊断与审计</h2><p>仅显示请求标识、费用状态与审计元数据。未知费用保持待核对；使用原请求查询，不重发模型。</p>
    <fieldset disabled={busy}><label>运营记录类型<select aria-label="运营记录类型" value={kind} onChange={e=>{setKind(e.target.value as typeof kind);setPage(undefined);}}><option value="requests">请求诊断</option><option value="audit">运营审计</option></select></label>
    <label>运营账户过滤<input aria-label="运营账户过滤" value={user} onChange={e=>{setUser(e.target.value);setPage(undefined);}} placeholder="留空查看全部"/></label>
    {kind==='requests'&&<label>运营渠道过滤<input aria-label="运营渠道过滤" value={provider} onChange={e=>{setProvider(e.target.value);setPage(undefined);}}/></label>}
    <button onClick={()=>void read()}>刷新运营记录</button>{page?.next&&<button onClick={()=>void read(true)}>下一页运营记录</button>}</fieldset>
    {busy&&<button onClick={()=>{controller.current?.abort();setBusy(false);setStatus('已取消读取；可重新读取首页');}}>取消运营读取</button>}
    <p role="status">{status}</p>{error&&<p role="alert">{error}</p>}
    {page&&<><p>读取时间 {page.observedAt} · 每页最多50项，{page.next?'还有记录':'已到末页'}</p>
      {!page.requests.length&&!page.events.length&&<p>当前条件下暂无记录。</p>}
      <ul aria-label="运营请求列表">{page.requests.map(r=><li key={r.attemptId}><p>{r.attemptId} · 逻辑请求 {r.logicalRequestId} · 账户 {r.userId}</p><p>{r.providerId} / {r.modelId} · {r.endpoint} · {r.state} · 账本 {r.ledgerState??'尚未同步'}</p><p>费用 {r.charged===null?'未知，待核对':r.charged+' '+r.currency} · 用量 {r.usageRecorded?'已持久化':'尚无完整用量'} · 价格 {r.priceId??'尚未同步'}</p><p>最近传输 {r.latestHttp ? `${r.latestHttp.id} · ${r.latestHttp.state} · HTTP ${r.latestHttp.status??'未知'}` : '尚无传输记录'}</p><p>请求 {r.requestId} · 上游 {r.upstreamId??'未知'} · 更新 {r.updatedAt}</p></li>)}</ul>
      <ul aria-label="运营审计列表">{page.events.map(e=><li key={e.id}>{e.createdAt} · {e.action} · {e.outcome} · {e.code} · 操作者 {e.actorId??'未认证'} · 请求 {e.requestId}</li>)}</ul></>}
  </section>;
}
