import { useEffect, useRef, useState } from 'react';
import { catalogSnapshotSchema, literal, object, platformErrorSchema, stableIdSchema, boolean } from '@everyonecode/contracts';
import { portalErrorMessage, usePortalSession } from '../session.js';
const savedSchema=object({schemaVersion:literal(1),providerId:stableIdSchema,configured:boolean});
export function ChannelSecretPanel() {
  const {session}=usePortalSession();
  const [providers,setProviders]=useState<{id:string;name:string}[]>([]),[provider,setProvider]=useState(''),[secret,setSecret]=useState(''),[busy,setBusy]=useState(false),[status,setStatus]=useState('上游凭据加密保存在服务端；不会回显'),[error,setError]=useState('');
  const controller=useRef<AbortController|null>(null);
  useEffect(()=>()=>controller.current?.abort(),[]);
  async function run(action:'read'|'save'|'remove') {
    const control=new AbortController();controller.current=control;setBusy(true);setError('');setStatus('正在处理渠道凭据');
    try {
      const response=await fetch('/api/v1/admin/'+(action==='read'?'catalog':'gateway/secrets'),{signal:AbortSignal.any([control.signal,AbortSignal.timeout(15000)]),method:action==='read'?'GET':'POST',headers:{authorization:'Bearer '+session?.accessToken,...(action==='read'?{}:{'content-type':'application/json'})},...(action==='read'?{}:{body:JSON.stringify({schemaVersion:1,providerId:provider,secret:action==='save'?secret:null})})});
      const data:unknown=await response.json();if(control.signal.aborted)return;
      if(!response.ok){const failure=platformErrorSchema.parse(data);throw new Error(`${failure.message} ${failure.recovery} 请求 ${failure.requestId}`);}
      if(action==='read'){setProviders(catalogSnapshotSchema.parse(data).directory.providers);setStatus('渠道已读取；选择需要更新凭据的渠道');}
      else {const result=savedSchema.parse(data);setStatus(result.configured?'渠道凭据已加密保存，未回显':'渠道凭据已移除；后续调用将被拒绝');}
    }catch(cause){if(!control.signal.aborted){setError(portalErrorMessage(cause));setStatus('操作失败或结果未知；凭据输入已清除，先核对服务端审计');}}
    finally{if(action!=='read')setSecret('');if(controller.current===control){controller.current=null;setBusy(false);}}
  }
  return <section className="panel account-panel" aria-label="渠道上游凭据"><h2>渠道上游凭据</h2><p>仅运营管理员可更新。不在网页读取现有密钥；改动与移除都有审计记录。</p>
    <fieldset disabled={busy}><button onClick={()=>void run('read')}>读取凭据配置渠道</button><label>凭据目标渠道<select aria-label="凭据目标渠道" value={provider} onChange={e=>{setProvider(e.target.value);setSecret('');}}><option value="">选择渠道</option>{providers.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
    <label>新的渠道密钥<input aria-label="新的渠道密钥" type="password" autoComplete="off" value={secret} onChange={e=>setSecret(e.target.value)}/></label><button disabled={!provider||!secret} onClick={()=>void run('save')}>保存渠道密钥</button><button disabled={!provider} onClick={()=>void run('remove')}>移除渠道密钥</button></fieldset>
    {busy&&<button onClick={()=>{controller.current?.abort();setSecret('');setBusy(false);setStatus('已取消等待；先核对运营审计，不能假定写入已撤销');}}>取消凭据等待</button>}<p role="status">{status}</p>{error&&<p role="alert">{error}</p>}
  </section>;
}
