import { useEffect, useRef, useState } from 'react';
import { accountBindingsSchema, effectivePrice, portalOverviewSchema, platformErrorSchema, type CatalogSnapshot } from '@everyonecode/contracts';
import { portalErrorMessage, usePortalSession } from './session.js';

export function PortalOverview() {
  const { session, setSession } = usePortalSession();
  const [catalog, setCatalog] = useState<CatalogSnapshot>(), [bindings, setBindings] = useState<ReturnType<typeof accountBindingsSchema.parse>>();
  const [status, setStatus] = useState('登录后刷新目录与账户；余额和账单在下方读取'), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const controller = useRef<AbortController | null>(null);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => { clearInterval(timer); controller.current?.abort(); }; }, []);
  async function request(path: string, signal: AbortSignal, body?: unknown) {
    const response = await fetch('/api' + path, { signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]), method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer ' + session?.accessToken, ...(body ? { 'content-type':'application/json' } : {}) }, ...(body ? { body:JSON.stringify(body) } : {}) });
    const data: unknown = await response.json();
    if (!response.ok) { const failure = platformErrorSchema.parse(data); if (failure.code === 'UNAUTHORIZED') setSession(undefined); throw new Error(`${failure.message} ${failure.recovery} 请求 ${failure.requestId}`); }
    return data;
  }
  async function refresh(id?: string) {
    const abort = new AbortController(); controller.current = abort; setBusy(true); setError(''); setStatus(id ? '正在解除登录方式' : '正在同步用户门户');
    try {
      if (id) await request('/v1/account/unbind', abort.signal, {schemaVersion:1,id});
      const result=portalOverviewSchema.parse(await request('/v1/portal',abort.signal));
      if (abort.signal.aborted) return;
      const current = result.account;
      if (current.userId !== session?.account.userId) throw new Error('账户范围变化，请重新登录');
      setCatalog(result.catalog); setBindings(result.bindings);
      setStatus(id ? '登录方式已解除并重新核对；唯一有效方式由服务端保护' : `门户已同步 · ${new Date().toLocaleString()}`);
    } catch (cause) { if (!abort.signal.aborted) { setError(portalErrorMessage(cause)); setStatus('同步失败；上次读取结果可能已过期'); } }
    finally { if (controller.current === abort) { controller.current=null;setBusy(false); } }
  }
  return <section className="panel account-panel" aria-label="用户门户"><h2>用户门户</h2>
    {session ? <p>当前账户 {session.account.displayName} · {session.account.userId} · {session.account.role === 'operator' ? '运营管理员' : '普通用户'}。各面板共用当前登录态。</p> : <p>通过下方邮箱、Google、GitHub 或微信入口登录；凭据只在当前页面内存保存，刷新网页后需重新登录。</p>}
    <button disabled={!session || busy} onClick={() => void refresh()}>刷新用户门户</button>
    {busy && <button onClick={() => { controller.current?.abort(); setBusy(false); setStatus('已取消等待；变更可能已提交，请重新读取登录方式核对'); }}>取消门户等待</button>}
    <p role="status">{status}</p>{error && <p role="alert">{error}</p>}
    {bindings && <><h3>账户登录方式</h3><ul aria-label="账户登录方式">{bindings.bindings.map(binding => <li key={binding.id}>{binding.provider} · {binding.label}<button disabled={busy || !bindings.canUnbind} onClick={() => void refresh(binding.id)}>解除 {binding.provider} 登录方式</button></li>)}</ul><p>绑定操作使用下方相应登录入口；恢复密码使用邮箱入口。</p></>}
    {catalog && <><p aria-label="用户目录版本">服务器目录 v{catalog.version} · {catalog.updatedAt} · {now > Date.parse(catalog.expiresAt) ? '缓存已过期，请刷新；价格可能已变化' : '最近读取的缓存；调用前由服务器固定实际生效价格'}</p>
      {!catalog.directory.models.length && <p>尚未公布可用模型。</p>}
      <table aria-label="用户渠道与价格"><thead><tr><th>渠道 / 模型</th><th>状态 / 能力</th><th>生效价格</th></tr></thead><tbody>{catalog.directory.models.map(model => {
        const provider=catalog.directory.providers.find(p=>p.id===model.model.providerId),price=effectivePrice(catalog,model.model,now);
        return <tr key={model.id}><td>{provider?.name} / {model.model.modelId} · {model.model.endpointType}</td><td>{provider?.enabled && model.enabled ? '可用' : '已停用'} · 上下文 {model.contextLimit.status === 'unknown' ? '未知' : model.contextLimit.value}<details><summary>模型能力</summary><pre>{JSON.stringify(model.settings,null,2)}</pre></details></td><td>{price ? <><p>价格 v{price.version} · {price.rules.currency} · {price.effectiveFrom} · {price.source}</p>{(['input','output','cacheRead','cacheWrite'] as const).map(key=><p key={key}>{key}：{price.rules[key].status==='priced' ? price.rules[key].tiers.map(t=>`${t.fromTokens}+ ${t.amount}`).join('；')+` / ${price.rules[key].unitTokens} Token` : '未知（未公布）'}</p>)}<details><summary>完整计价规则</summary><pre>{JSON.stringify(price.rules,null,2)}</pre></details></> : '价格未知，未公布当前生效版本'}</td></tr>;
      })}</tbody></table></>}
    {session?.account.role === 'user' && <p>运营后台需要管理员权限；普通用户的账本和费用凭证仅限本人。</p>}
  </section>;
}
