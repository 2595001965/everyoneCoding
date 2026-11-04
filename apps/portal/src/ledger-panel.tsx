import { usePortalSession } from './session.js';
import { useEffect, useRef, useState } from 'react';
import { ledgerAdjustmentSchema, ledgerReceiptSchema, ledgerViewSchema, type LedgerReceipt, type LedgerView } from '@everyonecode/contracts';
import { quoteSchema, type Quote } from '@everyonecode/pricing/protocol';
export function LedgerPanel() {
  const { session } = usePortalSession();
  const [diagnosticToken, setToken] = useState(''), [target,setTarget] = useState(''), [currency,setCurrency] = useState('USD'), [value,setValue] = useState<LedgerView>(), [status,setStatus] = useState('尚未读取权威余额'), [error,setError] = useState(''), [busy,setBusy] = useState(false);
  const token = session?.accessToken ?? diagnosticToken;
  const [key,setKey] = useState<string>(crypto.randomUUID()), [amount,setAmount] = useState(''), [evidence,setEvidence] = useState(''), [action,setAction] = useState('credit'), [receipt,setReceipt] = useState<{response:LedgerReceipt;quote?:Quote}>();
  const control = useRef<AbortController | undefined>(undefined), pending = useRef(false);
  useEffect(() => () => control.current?.abort(), []);
  async function run(kind: 'read' | 'adjust' | 'release' | 'receipt' | 'next', attemptId?: string) {
    if (pending.current) return; pending.current = true; setBusy(true); setError(''); setStatus('正在核对账本，可取消等待'); const abort = new AbortController(); control.current = abort;
    try {
      const params = new URLSearchParams({currency, ...(target ? {userId:target} : {})});
      if (kind === 'next') { params.set('beforeEntry',String(value?.nextEntry ?? 1)); params.set('beforeAttempt',String(value?.nextAttempt ?? 1)); }
      let path = '/v1/ledger?' + params, body: unknown;
      if (kind === 'adjust') { path = '/v1/admin/ledger/adjust'; body = ledgerAdjustmentSchema.parse({schemaVersion:1,idempotencyKey:key,userId:target || value?.userId,currency,action,amount,evidence}); }
      if (kind === 'release') { path = '/v1/admin/ledger/release'; body = {schemaVersion:1,attemptId,evidence}; }
      if (kind === 'receipt') path = '/v1/ledger/receipts/' + attemptId;
      const response = await fetch('/api' + path, {method:body?'POST':'GET',headers:{authorization:'Bearer '+token,...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:abort.signal});
      const result = await response.json(); if (abort.signal.aborted) throw new Error('已取消等待');
      if (!response.ok) throw new Error(`HTTP ${response.status}：${result.message ?? '账本服务不可用'} ${result.recovery ?? '读取原记录核对后重试'}`);
      if (kind === 'receipt') { const response=ledgerReceiptSchema.parse(result); setReceipt({response,...(response.quote===null?{}:{quote:quoteSchema.parse(response.quote)})}); setStatus('已读取固定价格与实际用量凭证'); }
      else if (kind === 'adjust' || kind === 'release') { setStatus(result.replayed ? '原操作已存在，未重复入账；请读取余额核对' : '账本操作已提交，请读取余额核对'); setValue(undefined); setReceipt(undefined); }
      else { setValue(ledgerViewSchema.parse(result)); setReceipt(undefined); setStatus('权威余额与全量对账已读取'); }
    } catch (e) { setError(String(e)); setStatus(abort.signal.aborted ? '已取消等待；写入结果可能未知，保留原幂等键并读取核对' : '账本操作失败；保留草稿与原幂等键'); }
    finally { pending.current=false; control.current=undefined; setBusy(false); }
  }
  function scopeChange(update: () => void) { update(); setValue(undefined); setReceipt(undefined); }
  return <section className="panel account-panel" aria-label="账户余额与不可变账本"><h2>账户余额与不可变账本</h2>
    <p>读取平台权威余额、预占与实际费用。运营入账需核验依据；支付渠道尚未接入。取消等待后先核对原操作，不自动重复提交。</p>
    <fieldset disabled={busy}>{!session && <label>账本访问凭据<input readOnly={Boolean(session)} type="password" aria-label="账本访问凭据" autoComplete="off" value={token} onChange={e=>scopeChange(()=>setToken(e.target.value))} /></label>}
    <label>账本目标账户<input readOnly={session?.account.role === 'user'} aria-label="账本目标账户" placeholder="留空读取自己的账户" value={target} onChange={e=>scopeChange(()=>setTarget(e.target.value))}/></label>
    <label>账本币种<input aria-label="账本币种" value={currency} onChange={e=>scopeChange(()=>setCurrency(e.target.value))}/></label>
    <button disabled={!token} onClick={()=>void run('read')}>读取余额与对账</button>
    {session?.account.role !== 'user' && <details><summary>运营入账、调整与无费用释放</summary><p>仅运营角色可提交。确认原操作结果后，为一笔新调整生成新幂等键；重复请求保留原键。</p>
    <label>账本幂等键<input aria-label="账本幂等键" value={key} onChange={e=>setKey(e.target.value)}/></label><button onClick={()=>setKey(crypto.randomUUID())}>为新调整生成幂等键</button>
    <label>账本调整类型<select aria-label="账本调整类型" value={action} onChange={e=>setAction(e.target.value)}><option value="credit">核验入账</option><option value="adjust-credit">审计增加</option><option value="adjust-debit">审计扣减</option></select></label>
    <label>账本精确金额<input aria-label="账本精确金额" value={amount} onChange={e=>setAmount(e.target.value)}/></label>
    <label>账本核验依据<input aria-label="账本核验依据" value={evidence} onChange={e=>setEvidence(e.target.value)} placeholder="外部凭证号／无费用核验依据；勿填密钥"/></label>
    <button disabled={!token || !amount || !evidence} onClick={()=>void run('adjust')}>提交审计入账或调整</button></details>}</fieldset>
    {busy && <button onClick={()=>control.current?.abort()}>取消账本等待</button>}<p role="status">{status}</p>{error && <p role="alert">{error}</p>}
    {value && <div><p aria-label="权威余额">{value.currency} · {value.balance.status === 'actual' ? `余额 ${value.balance.total} · 预占 ${value.balance.reserved} · 可用 ${value.balance.available}` : `余额未知：${value.balance.reason}`}</p>
    <p aria-label="账本对账结果">{value.reconciliation.status}：{value.reconciliation.detail}</p>
    <p>读取时间以本次成功请求为准；入账或结算后请刷新。费用缺失表示未知。</p><h3>调用与结算</h3>{!value.attempts.length && <p>当前页暂无调用。</p>}<ul aria-label="账本调用记录">{value.attempts.map(a=><li key={a.attemptId}>{a.attemptId} · 逻辑请求 {a.logicalRequestId} · {a.status} · 上限 {a.maximum} · 实扣 {a.charged ?? '待核对'} · 价格 {a.priceId}<button disabled={busy} onClick={()=>void run('receipt',a.attemptId)}>查看费用凭证 {a.attemptId}</button>{session?.account.role !== 'user' && ['reserved','reconciling'].includes(a.status) && <button disabled={busy || evidence.length<3} onClick={()=>void run('release',a.attemptId)}>确认无费用并释放 {a.attemptId}</button>}</li>)}</ul>
    <h3>不可变流水</h3>{!value.entries.length && <p>当前页暂无流水。</p>}<ul aria-label="账本流水">{value.entries.map(e=><li key={e.id}>{e.kind} · 余额变动 {e.balanceDelta} · 预占变动 {e.reservedDelta} · {e.createdAt} · {e.evidence} · {e.attemptId ?? e.id}</li>)}</ul>
    {(value.nextEntry || value.nextAttempt) && <button disabled={busy} onClick={()=>void run('next')}>读取下一页账本</button>}
    </div>}{receipt && <section aria-label="账本费用凭证"><h3>固定价格与费用凭证</h3><p>结算状态 {receipt.response.status} · 价格 {receipt.response.price.id} / v{receipt.response.price.version} · {receipt.response.price.source}</p>
    {receipt.quote ? <><p>费用 {receipt.quote.total.status==='unknown' ? receipt.quote.total.reason : `${receipt.quote.total.amount} ${receipt.quote.total.currency}`} · 上游请求 {receipt.quote.upstreamRequestId}</p>
    <table><thead><tr><th>计费类别</th><th>实际数量</th><th>金额</th></tr></thead><tbody>{receipt.quote.lines.map((line,i)=><tr key={i}><td>{line.category}</td><td>{line.quantity ?? '未知'}</td><td>{line.money.status==='unknown'?line.money.reason:`${line.money.amount} ${line.money.currency}`}</td></tr>)}</tbody></table><p>用量校验值 {receipt.response.usageHash}</p></> : <p>尚无完整可信费用凭证，不能按零费用结算。</p>}
    <details><summary>展开原始用量与完整计价证据</summary><pre style={{maxHeight:'28em',overflow:'auto'}}>{JSON.stringify(receipt.response,null,2)}</pre></details></section>}
  </section>;
}
