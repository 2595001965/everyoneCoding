import { usePortalSession } from '../session.js';
import { useEffect, useRef, useState } from 'react';
import { catalogSnapshotSchema, catalogMutationSchema, defaultModelSettings, effectivePrice, platformErrorSchema, type CatalogSnapshot } from '@everyonecode/contracts';

export function CatalogPanel() {
  const { session } = usePortalSession();
  const [diagnosticToken, setAccess] = useState(''), [snapshot, setSnapshot] = useState<CatalogSnapshot>();
  const access = session?.accessToken ?? diagnosticToken;
  const [providerId, setProviderId] = useState(''), [providerName, setProviderName] = useState(''), [address, setAddress] = useState('');
  const [enabled, setEnabled] = useState(true), [endpoint, setEndpoint] = useState<'openai-chat' | 'openai-responses' | 'anthropic-messages'>('openai-chat');
  const [authentication, setAuthentication] = useState<'none' | 'bearer' | 'api-key'>('bearer');
  const [modelId, setModelId] = useState(''), [alias, setAlias] = useState(''), [selectedModel, setSelectedModel] = useState(''), [modelEnabled, setModelEnabled] = useState(true);
  const [metadata, setMetadata] = useState(JSON.stringify(defaultModelSettings(), null, 2)), [limit, setLimit] = useState('');
  const [currency, setCurrency] = useState('USD'), [unit, setUnit] = useState('1000000'), [source, setSource] = useState('运营公布'), [effective, setEffective] = useState('');
  const [rates, setRates] = useState({ input: '', output: '', cacheRead: '', cacheWrite: '' }), [tiers, setTiers] = useState('{}');
  const [busy, setBusy] = useState(false), [status, setStatus] = useState('读取目录后管理渠道、模型与价格'), [error, setError] = useState('');
  const controller = useRef<AbortController | null>(null), sequence = useRef(0);
  useEffect(() => () => controller.current?.abort(), []);
  const provider = snapshot?.directory.providers.find(p => p.id === providerId), model = snapshot?.directory.models.find(m => m.id === selectedModel);
  function chooseProvider(id: string) { const p = snapshot?.directory.providers.find(p => p.id === id); setProviderId(id); setProviderName(p?.name ?? ''); setAddress(p?.settings.baseUrl ?? ''); setEnabled(p?.enabled ?? true); setEndpoint(p?.endpointTypes[0] ?? 'openai-chat'); setAuthentication(p?.settings.authentication ?? 'bearer'); chooseModel(''); }
  function chooseModel(id: string) { const m = snapshot?.directory.models.find(m => m.id === id); setSelectedModel(id); setModelId(m?.model.modelId ?? ''); setAlias(m?.name ?? ''); setModelEnabled(m?.enabled ?? true); setMetadata(JSON.stringify(m?.settings ?? defaultModelSettings(), null, 2)); setLimit(m?.contextLimit.status === 'unknown' ? '' : String(m?.contextLimit.value ?? '')); }
  async function run(payload?: unknown) {
    const id = ++sequence.current, abort = new AbortController(); controller.current = abort; setBusy(true); setError(''); setStatus(payload ? '正在保存目录…' : '正在读取目录…');
    try {
      const body = payload ? catalogMutationSchema.parse(payload) : undefined;
      const response = await fetch('/api/v1/admin/catalog', { method: payload ? 'POST' : 'GET', signal: abort.signal, headers: { authorization: 'Bearer ' + access, ...(payload ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      const data: unknown = await response.json(); if (id !== sequence.current) return;
      if (!response.ok) { const failure = platformErrorSchema.parse(data); throw new Error(`${failure.message} ${failure.recovery} 请求 ${failure.requestId}`); }
      setSnapshot(catalogSnapshotSchema.parse(data)); setStatus(payload ? '目录已保存；价格发布后不可修改' : '目录已读取');
    } catch (cause) { if (id === sequence.current) { setError(cause instanceof Error ? cause.message : '目录服务不可用'); setStatus('操作失败，保留草稿；先读取实际结果后再提交'); } }
    finally { if (id === sequence.current) { setBusy(false); controller.current = null; } }
  }
  const submit = (payload: Record<string, unknown>) => void run({ schemaVersion: 1, expectedVersion: snapshot!.version, ...payload });
  function publish() {
    try {
      const advanced = JSON.parse(tiers); const rate = (key: keyof typeof rates) => rates[key] || advanced[key] ? { status: 'priced', unitTokens: Number(unit), mode: 'graduated', tiers: advanced[key] ?? [{ fromTokens: 0, amount: rates[key] }] } : { status: 'unknown', reason: '未公布该类别价格' };
      submit({ action: 'publish-price', id: crypto.randomUUID(), model: model!.model, effectiveFrom: effective || new Date(Date.now() + 1000).toISOString(), source, rules: { currency, input: rate('input'), output: rate('output'), cacheRead: rate('cacheRead'), cacheWrite: rate('cacheWrite') } });
    } catch (cause) { setError(String(cause)); }
  }
  const rateLabel = (price: ReturnType<typeof effectivePrice>, key: 'input' | 'output' | 'cacheRead' | 'cacheWrite') => {
    const rate = price?.rules[key];
    return rate?.status === 'priced' ? rate.tiers.map(t => `${t.fromTokens}+：${t.amount}`).join('；') + ` / ${rate.unitTokens} Token` : 'unknown（未公布）';
  };
  return <section className="panel account-panel" aria-label="模型目录运营"><h2>模型目录与定价管理</h2><p>管理公开渠道、模型能力、推荐默认和价格生效版本。调用入口须为客户端可访问地址；上游凭据由服务端另行保管。</p>
    {!session && <label>目录运营访问凭据<input readOnly={Boolean(session)} type="password" autoComplete="off" aria-label="目录运营访问凭据" value={access} disabled={busy} onChange={e => setAccess(e.target.value)} /></label>}
    <div className="actions"><button disabled={busy || !access} onClick={() => void run()}>读取运营目录</button><button disabled={busy || !access} onClick={() => { setAccess(''); setSnapshot(undefined); setStatus(session ? '目录视图已清除；账户退出请使用账户管理' : '目录会话已清除'); }}>{session ? '清除目录视图' : '清除目录会话'}</button>{busy && <button onClick={() => { sequence.current++; controller.current?.abort(); setBusy(false); setStatus('已取消等待；写入可能已提交，先读取目录核对'); }}>取消目录等待</button>}</div>
    <p role="status">{status}</p>{error && <p role="alert">{error}</p>}
    {snapshot && <><p>目录版本 {snapshot.version} · 更新时间 {snapshot.updatedAt} · 有效期 {snapshot.expiresAt}</p>
      <div className="catalog-grid"><div><h3>渠道</h3><label>编辑远程渠道<select aria-label="编辑远程渠道" disabled={busy} value={providerId} onChange={e => chooseProvider(e.target.value)}><option value="">新建渠道</option>{snapshot.directory.providers.map(p => <option key={p.id} value={p.id}>{p.name} · v{p.configVersion} · {p.enabled ? '启用' : '停用'}</option>)}</select></label>
        <label>渠道名称<input aria-label="远程渠道名称" disabled={busy} value={providerName} onChange={e => setProviderName(e.target.value)} /></label><label>公开调用地址<input aria-label="远程调用地址" disabled={busy} value={address} onChange={e => setAddress(e.target.value)} /></label>
        <label>协议<select aria-label="远程端点" disabled={busy} value={endpoint} onChange={e => setEndpoint(e.target.value as typeof endpoint)}><option value="openai-chat">OpenAI Chat</option><option value="openai-responses">OpenAI Responses</option><option value="anthropic-messages">Anthropic Messages</option></select></label>
        <label>调用鉴权<select aria-label="远程调用鉴权" disabled={busy} value={authentication} onChange={e => setAuthentication(e.target.value as typeof authentication)}><option value="bearer">Bearer</option><option value="api-key">API Key</option><option value="none">无需鉴权</option></select></label><label><input aria-label="远程渠道启用" type="checkbox" disabled={busy} checked={enabled} onChange={e => setEnabled(e.target.checked)} />启用渠道</label>
        <button disabled={busy || !providerName || !address} onClick={() => submit({ action: 'save-provider', provider: { id: provider?.id ?? crypto.randomUUID(), name: providerName, enabled, configVersion: (provider?.configVersion ?? 0) + 1, endpointTypes: provider?.endpointTypes.includes(endpoint) ? provider.endpointTypes : [endpoint], settings: { schemaVersion: 1, baseUrl: address, authentication, timeoutMs: 10000, retries: 0, parameters: {} } } })}>保存远程渠道</button>
      </div><div><h3>模型与推荐默认</h3><label>编辑远程模型<select aria-label="编辑远程模型" disabled={busy} value={selectedModel} onChange={e => chooseModel(e.target.value)}><option value="">新建模型</option>{snapshot.directory.models.filter(m => m.model.providerId === providerId).map(m => <option key={m.id} value={m.id}>{m.name} · {m.enabled ? '启用' : '停用'}</option>)}</select></label>
        <label>模型标识<input aria-label="远程模型标识" disabled={busy || Boolean(model)} value={modelId} onChange={e => setModelId(e.target.value)} /></label><label>模型名称<input aria-label="远程模型名称" disabled={busy} value={alias} onChange={e => setAlias(e.target.value)} /></label>
        <label>上下文上限<input aria-label="远程上下文上限" disabled={busy} placeholder="unknown" value={limit} onChange={e => setLimit(e.target.value)} /></label><label><input aria-label="远程模型启用" type="checkbox" disabled={busy} checked={modelEnabled} onChange={e => setModelEnabled(e.target.checked)} />启用模型</label>
        <details><summary>能力与限额</summary><p>unknown 保留未知值；声明支持不能替代真实适配验证。</p><textarea aria-label="远程模型能力" disabled={busy} value={metadata} onChange={e => setMetadata(e.target.value)} /></details>
        <button disabled={busy || !provider || !alias || !modelId} onClick={() => { try { submit({ action: 'save-model', model: { id: model?.id ?? crypto.randomUUID(), name: alias, enabled: modelEnabled, model: { providerId: provider!.id, modelId, endpointType: model?.model.endpointType ?? endpoint, configVersion: provider!.configVersion }, contextLimit: limit ? { status: 'estimated', value: Number(limit), source: '运营声明' } : { status: 'unknown', reason: '未公布上限' }, settings: JSON.parse(metadata) } }); } catch (cause) { setError(String(cause)); } }}>保存远程模型</button>
        <button disabled={busy || !model?.enabled || !provider?.enabled} onClick={() => submit({ action: 'set-default', model: model!.model })}>推荐此模型为默认</button><button disabled={busy || !snapshot.directory.defaultModel} onClick={() => submit({ action: 'set-default', model: null })}>清除远程推荐默认</button>
        <p>推荐默认：{snapshot.directory.defaultModel ? snapshot.directory.providers.find(p => p.id === snapshot.directory.defaultModel!.providerId)?.name + ' / ' + snapshot.directory.defaultModel.modelId : '未设置'}</p>
      </div></div>
      <h3>发布新的价格版本</h3><p>价格作用于上方选中的渠道/模型。发布后仅能追加版本，已发布版本保持原规则。空白类别显示 unknown。</p>
      <div className="catalog-grid"><label>价格币种<input aria-label="价格币种" value={currency} disabled={busy} onChange={e => setCurrency(e.target.value)} /></label><label>单位 Token 数<input aria-label="价格单位" value={unit} disabled={busy} onChange={e => setUnit(e.target.value)} /></label>
        {(['input', 'output', 'cacheRead', 'cacheWrite'] as const).map(key => <label key={key}>{({ input: '普通输入', output: '输出', cacheRead: '缓存读取', cacheWrite: '缓存写入' })[key]}<input aria-label={'价格 ' + key} placeholder="unknown" value={rates[key]} disabled={busy} onChange={e => setRates({ ...rates, [key]: e.target.value })} /></label>)}</div>
      <label>生效时间 UTC<input aria-label="价格生效时间" placeholder="留空为发布时生效；或 UTC ISO 时间" value={effective} disabled={busy} onChange={e => setEffective(e.target.value)} /></label><label>价格来源<input aria-label="价格来源" value={source} disabled={busy} onChange={e => setSource(e.target.value)} /></label>
      <details><summary>阶梯规则</summary><p>各类别分别计价，分段累进。例：input 的数组从 fromTokens:0 开始，金额为精确十进制文本。</p><textarea aria-label="价格阶梯规则" value={tiers} disabled={busy} onChange={e => setTiers(e.target.value)} /></details>
      <button disabled={busy || !model?.enabled || !provider?.enabled} onClick={publish}>发布价格版本</button>
      <div className="catalog-table"><table aria-label="远程目录价格"><thead><tr><th>渠道 / 模型</th><th>状态</th><th>生效价格（各类别分段计价）</th><th>来源 / 生效时间</th></tr></thead><tbody>{snapshot.directory.models.map(m => { const price = effectivePrice(snapshot, m.model); return <tr key={m.id}><td>{snapshot.directory.providers.find(p => p.id === m.model.providerId)?.name} / {m.model.modelId}</td><td>{m.enabled && snapshot.directory.providers.some(p => p.id === m.model.providerId && p.enabled) ? '启用' : '停用'}</td><td>{price ? <><strong>v{price.version} {price.rules.currency}</strong><p>输入：{rateLabel(price, 'input')}</p><p>输出：{rateLabel(price, 'output')}</p><p>缓存读取：{rateLabel(price, 'cacheRead')}</p><p>缓存写入：{rateLabel(price, 'cacheWrite')}</p></> : 'unknown：无当前生效价格'}</td><td>{price ? price.source + ' · ' + price.effectiveFrom : '未公布'}</td></tr>; })}</tbody></table></div>
      <details><summary>全部价格版本（含未来生效）</summary><ul>{snapshot.prices.map(p => <li key={p.id}>{snapshot.directory.providers.find(v => v.id === p.model.providerId)?.name} / {p.model.modelId} · v{p.version} · {p.effectiveFrom} · {p.rules.currency} · {p.source}</li>)}</ul></details>
    </>}
  </section>;
}
