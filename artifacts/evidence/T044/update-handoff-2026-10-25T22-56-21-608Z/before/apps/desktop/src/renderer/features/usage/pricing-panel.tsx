import { useEffect, useRef, useState } from 'react';
import { commandResultSchema, type Command, type ModelRef } from '@everyonecode/contracts';
import { storageViewSchema } from '@everyonecode/storage/protocol';
import { pricingCommand, pricingViewSchema, type PricingView } from '@everyonecode/pricing/protocol';
import { sumQuotes, convertMoney } from '@everyonecode/pricing';
import { ErrorNotice } from '@everyonecode/ui';
export function PricingPanel({ model, storage, execute }: { model?: ModelRef | undefined; storage: () => Promise<unknown>; execute: (command: Command) => Promise<unknown> }) {
  const [view, setView] = useState<PricingView>(), [error, setError] = useState(''), [status, setStatus] = useState('尚未读取费用'), [busy, setBusy] = useState(false), [syncing, setSyncing] = useState(false);
  const [currency, setCurrency] = useState('USD'), [unit, setUnit] = useState('1000000'), [rates, setRates] = useState({ input: '', output: '', cacheRead: '', cacheWrite: '' }), [billing, setBilling] = useState(''), [evidence, setEvidence] = useState(''), [upstream, setUpstream] = useState('');
  const [fx, setFx] = useState(''), [fxAmount, setFxAmount] = useState(''), [converted, setConverted] = useState('');
  const generation = useRef(0), pending = useRef(false);
  async function act(payload: Record<string, unknown>, sync = false) {
    if (pending.current && payload.action !== 'pricing-cancel') return; const token = generation.current; const cancelling = payload.action === 'pricing-cancel';
    if (!cancelling) { pending.current = true; setBusy(true); setSyncing(sync); setStatus(sync ? '正在从原厂官网同步价格，可取消' : '正在核对费用资料'); }
    try {
      const scope = storageViewSchema.parse(await storage()).scope, command = pricingCommand(scope, payload), result = commandResultSchema.parse(await execute(command));
      if (result.commandId !== command.commandId || result.correlation.requestId !== command.correlation.requestId) throw new Error('费用应答不属于当前请求'); if (!result.ok) throw new Error(result.error.issues?.map(item => item.message).join('；') || result.error.message);
      const next = pricingViewSchema.parse(result.value), current = storageViewSchema.parse(await storage()).scope;
      if (JSON.stringify(next.scope) !== JSON.stringify(scope) || JSON.stringify(current) !== JSON.stringify(scope)) throw new Error('费用范围变化；重新读取');
      if (token === generation.current) { setView(next); setError(''); setStatus(next.message); }
    } catch (error) { if (token === generation.current) { setError(String(error)); setStatus('费用操作失败；已保存的历史保持，草稿保留'); } }
    finally { if (!cancelling) { pending.current = false; if (token === generation.current) { setBusy(false); setSyncing(false); } } }
  }
  useEffect(() => { generation.current++; pending.current = false; setView(undefined); setBusy(false); setSyncing(false); void act({ action: 'pricing-read' }); return () => { generation.current++; }; }, [model?.providerId, model?.modelId, model?.configVersion]);
  const summary = view && sumQuotes(view.quotes);
  const rate = (amount: string) => amount ? { status: 'priced', unitTokens: Number(unit), mode: 'graduated', tiers: [{ fromTokens: 0, amount }] } : { status: 'unknown', reason: '未声明该分项价格' };
  async function saveLocal() { try { const rules = { currency, ...Object.fromEntries(Object.entries(rates).map(([key, amount]) => [key, rate(amount)])), ...(billing.trim() ? { billing: JSON.parse(billing) } : {}) }; await act({ action: 'pricing-save-local', expectedVersion: view?.version, model, rules, evidence }); } catch (error) { setError(String(error)); } }
  return <section aria-label="价格与费用核对"><h3>价格与费用核对</h3><p>服务端固定价格优先。原厂回退需明确身份绑定；自定义价格只作本地参考估算，从保存时生效。费用快照保留原币种与版本，已保存历史不会随新价格重算。</p>
    <div className="storage-actions"><button className="secondary" disabled={busy} onClick={() => void act({ action: 'pricing-read' })}>重新核对费用</button><span role="status">{status}</span>{syncing && <button className="secondary" onClick={() => void act({ action: 'pricing-cancel' })}>取消官网同步</button>}</div>
    {error && <ErrorNotice next="保留原文件和草稿；连接或格式恢复后重新读取。同步结果未知时先读价格版本，再决定重试。">{error}</ErrorNotice>}
    {view?.problems.map(problem => <p key={problem} role="alert">{problem}</p>)}
    <p aria-label="费用结算状态">服务端已结算金额：未提供（账本尚未接入）。以下全部为未结算计价/参考估算；不提供余额。</p>
    {summary && <div aria-label="费用按币种汇总">{summary.currencies.map(item => <p key={item.currency}>{item.currency} 已知费用小计 {item.amount}（未结算）</p>)}<p>待核对请求 {summary.unknownCount}；未知金额不按 0 计费。不同币种分别列出，未配置可核验汇率时不换算。</p></div>}
    <details><summary>按明确来源汇率换算参考金额</summary><label>原币种金额<input aria-label="汇率换算原金额" value={fxAmount} onChange={e => setFxAmount(e.target.value)} /></label><label>汇率与来源<textarea aria-label="汇率与来源" value={fx} onChange={e => setFx(e.target.value)} placeholder="JSON：schemaVersion=1、base、quote、rate、asOf、fetchedAt、source、version" /></label><button onClick={() => { try { setConverted(JSON.stringify(convertMoney(fxAmount, JSON.parse(fx)), null, 2)); setError(''); } catch (error) { setError(String(error)); setConverted(''); } }}>计算参考换算金额</button>{converted && <pre aria-label="汇率换算结果">{converted}</pre>}<p>汇率必须有来源、版本和 24 小时内的有效时间；换算只作展示，原币种费用保持。</p></details>
    {model ? <details><summary>配置当前模型价格与确认原厂身份</summary><p>渠道 {model.providerId} / 模型 {model.modelId} / 配置 v{model.configVersion}。</p>
      <label>价格核验依据<input aria-label="价格核验依据" value={evidence} onChange={e => setEvidence(e.target.value)} placeholder="官网地址或渠道提供的价格规则与核验说明" /></label>
      <label>价格原币种<input aria-label="价格原币种" value={currency} onChange={e => setCurrency(e.target.value)} /></label><label>每单位 Token 数<input aria-label="价格 Token 单位" value={unit} onChange={e => setUnit(e.target.value)} /></label>
      {(Object.keys(rates) as (keyof typeof rates)[]).map(key => <label key={key}>{key} 单价<input aria-label={'本地价格 ' + key} value={rates[key]} placeholder="待核对" onChange={e => setRates({ ...rates, [key]: e.target.value })} /></label>)}
      <label>进阶计费规则<textarea aria-label="进阶计费规则" value={billing} onChange={e => setBilling(e.target.value)} placeholder={'可选 JSON：schemaVersion、rounding、cacheWriteTtl、contextBands、tokenMultiplier、requestFee、extras'} /></label>
      <button disabled={busy || !view || !evidence} onClick={() => void saveLocal()}>保存本地参考价格</button>
      <label>已核验 Anthropic 原厂模型 ID<input aria-label="原厂模型 ID" value={upstream} onChange={e => setUpstream(e.target.value)} placeholder="例如 claude-haiku-4-5；兼容协议不代表原厂身份" /></label>
      <button disabled={busy || !view || !upstream || !evidence || model.endpointType !== 'anthropic-messages'} onClick={() => void act({ action: 'pricing-confirm-origin', expectedVersion: view!.version, model, vendor: 'anthropic', upstreamModelId: upstream, evidence })}>确认原厂模型身份</button>
      <button disabled={busy || !view || !view.origins.some(origin => JSON.stringify(origin.model) === JSON.stringify(model))} onClick={() => void act({ action: 'pricing-sync-official', expectedVersion: view!.version, model }, true)}>从原厂官网同步价格</button>
      <p>当前自动同步支持已验证的 Anthropic 标准全球文本模型，其他厂商/档位/模型使用人工核验入口。官网格式变化、无唯一价格、未知模型均显示失败并保留旧价格。</p>
    </details> : <p>选择 Provider / Model 后可配置参考价格或明确确认原厂身份。</p>}
    <details><summary>价格来源与不可变版本（{view?.sources.length ?? 0}）</summary>{view?.sources.map(source => <div key={source.price.id}><p>{source.kind} · {source.price.model.modelId} · v{source.price.version} · {source.price.rules.currency} · 生效 {source.price.effectiveFrom} · 抓取/保存 {source.capturedAt}</p><p>{source.evidence} · 原文 SHA256 {source.contentHash ?? '人工录入，无官网原文摘要'}</p><pre>{JSON.stringify(source.price.rules, null, 2)}</pre></div>)}</details>
    {view?.quotes.map(quote => <details key={quote.id}><summary>请求 {quote.attemptId} · {quote.total.status === 'unknown' ? '待核对' : quote.total.amount + ' ' + quote.total.currency + (quote.total.status === 'estimated' ? '（参考估算）' : '（计价）')} · 未结算</summary>
      <p>{quote.source ? `${quote.source.kind} / 价格 v${quote.source.price.version} / ${quote.source.evidence}` : '无可信价格'} · 请求 {quote.requestAt}</p>{quote.total.status === 'unknown' && <p role="alert">{quote.total.reason}</p>}
      <table aria-label="逐项费用明细"><thead><tr><th>分项</th><th>数量</th><th>单价 / 单位</th><th>费用</th></tr></thead><tbody>{quote.lines.map((line, i) => <tr key={i}><td>{line.category}{line.from !== undefined ? ` [${line.from},${line.to})` : ''}</td><td>{line.quantity ?? '未知'}</td><td>{line.rate ?? '待核对'} / {line.unitQuantity ?? '未知'}</td><td>{line.money.status === 'unknown' ? line.money.reason : line.money.amount + ' ' + line.money.currency}</td></tr>)}</tbody></table><p>已知小计 {quote.knownSubtotal}；总额统一按 {quote.rounding.decimalPlaces} 位 / {quote.rounding.mode} 舍入，明细逐行展示的舍入值可能不等于总额。</p>
      <pre>{JSON.stringify(quote, null, 2)}</pre></details>)}
  </section>;
}
