import { catalogSnapshotSchema, jsonValue, providerUrlSchema, type JsonValue } from '@everyonecode/contracts';
import { readSSE } from '../openai/sse.js';
import { gatewayAcceptedSchema, gatewayActionSchema, gatewayClientViewSchema, gatewayEventSchema, type GatewayClientView } from './protocol.js';
type MutableView = { -readonly [K in keyof GatewayClientView]: GatewayClientView[K] };
// Shared by the portal and the trusted Electron main process. Session tokens stay
// in memory; call discovery uses the server's persistent logical request identity.
export class GatewayClient {
  #controller: AbortController | undefined;
  #connection: string | undefined;
  #view: MutableView = { schemaVersion:1,busy:false,text:'',status:'尚未调用平台网关',events:[] };
  close() { this.#controller?.abort(); this.#connection=undefined; this.#view={schemaVersion:1,busy:false,text:'',status:'连接已清除；用原逻辑请求标识查询服务器记录',events:[]}; }
  view() { return gatewayClientViewSchema.parse(structuredClone(this.#view)); }
  async execute(url: string, token: string, input: unknown): Promise<JsonValue> {
    const action = gatewayActionSchema.parse(input);
    if (url !== '/api') providerUrlSchema.parse(url);
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new Error('平台会话无效；通过已实现的账户入口登录');
    const connection = url + '|' + token;
    if (this.#view.busy && this.#connection !== connection) throw new Error('调用进行中，不能切换平台或账户');
    if (this.#connection !== connection) { this.#view={schemaVersion:1,busy:false,text:'',status:'平台与账户已切换',events:[]}; this.#connection=connection; }
    if (action.action==='gateway-read') return jsonValue.parse(this.view());
    if (action.action==='gateway-cancel') { this.#controller?.abort(); return jsonValue.parse(this.view()); }
    const fetchJson = async (path: string, body?: unknown) => {
      const response=await fetch(url.replace(/\/$/,'')+path,{method:body?'POST':'GET',headers:{authorization:'Bearer '+token,...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(15000)});
      const source = await response.text(); if(source.length>1000000) throw new Error('网关应答超限；按原请求标识核对');
      const result=JSON.parse(source); if(!response.ok) throw new Error(`HTTP ${response.status}：${result.message ?? '平台不可用'} ${result.recovery ?? '读取原逻辑请求核对，不自动重放'}`);
      return result;
    };
    if(action.action==='gateway-catalog') return jsonValue.parse(catalogSnapshotSchema.parse(await fetchJson('/catalog/v1')));
    if(action.action==='gateway-query') return jsonValue.parse(await fetchJson('/v1/gateway/calls?logicalRequestId='+action.logicalRequestId));
    if(action.action==='gateway-reconcile') return jsonValue.parse(await fetchJson('/v1/gateway/reconcile',{schemaVersion:1,attemptId:action.attemptId}));
    if(this.#view.busy) throw new Error('当前已有调用，先取消或等待');
    const controller=new AbortController(); this.#controller=controller;
    const view: MutableView = { schemaVersion:1,busy:true,logicalRequestId:action.body.logicalRequestId,text:'',status:'正在连接平台；未知结果不会自动重放',events:[],startedAt:new Date().toISOString() };
    this.#view=view;
    void (async()=>{
      const events: JsonValue[]=[]; let sequence=0, finished=false;
      const timer=setTimeout(()=>controller.abort(),1100000);
      try {
        const response=await fetch(url.replace(/\/$/,'')+'/v1/gateway/invoke',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json',accept:'text/event-stream'},body:JSON.stringify(action.body),redirect:'error',signal:controller.signal});
        if(!response.ok) { const result=await response.json(); throw new Error(`HTTP ${response.status}：${result.message ?? '平台不可用'} ${result.recovery ?? ''}`); }
        if(!response.body || !response.headers.get('content-type')?.startsWith('text/event-stream')) throw new Error('网关未返回流式协议');
        for await (const frame of readSSE(response.body)) {
          const event=gatewayEventSchema.parse(JSON.parse(frame.data));
          if(event.sequence!==++sequence || event.logicalRequestId!==action.body.logicalRequestId || view.attemptId && event.attemptId!==view.attemptId || events.length>=2100) throw new Error('网关事件身份、顺序或容量异常');
          view.attemptId=event.attemptId;
          const payload=event.payload;
          if(event.kind==='accepted') {
            view.accepted=gatewayAcceptedSchema.parse(payload);
            const target=view.accepted.fallback?action.body.fallbackModel:action.body.model;
            if(!target||JSON.stringify(view.accepted.model)!==JSON.stringify(target))throw new Error('服务器路由未获本请求明确选择；按原请求核对');
          }
          if(event.kind==='text' && payload && typeof payload==='object' && !Array.isArray(payload) && typeof payload.delta==='string') {
            if(view.text.length+payload.delta.length>100000) throw new Error('输出超限'); view.text+=payload.delta;
          }
          // Bound UI memory: text is assembled once, delta logs carry only event metadata.
          events.push({sequence:event.sequence,kind:event.kind,...(event.kind==='text'||event.kind==='tool-delta'?{}:{payload})}); view.events=events;
          view.status='正在接收：'+event.kind;
          if(event.kind==='result') { view.result=payload; view.status='调用结束；费用状态以平台结算为准'; finished=true; }
        }
        if(!finished) throw new Error('流中断或结算未完成；按原逻辑请求标识核对');
      } catch(error) { view.status=controller.signal.aborted?'已取消或超时；上游结果可能未知，先查询原请求':'调用失败：'+String(error).slice(0,700); }
      finally { clearTimeout(timer); view.busy=false; view.endedAt=new Date().toISOString(); if(this.#controller===controller)this.#controller=undefined; }
    })();
    return jsonValue.parse(this.view());
  }
}
