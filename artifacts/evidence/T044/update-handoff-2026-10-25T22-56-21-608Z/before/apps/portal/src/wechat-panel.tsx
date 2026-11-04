import { usePortalSession } from './session.js';
import { useEffect, useRef, useState } from 'react';
import { literal, object, platformErrorSchema, union, wechatBindingSchema, wechatCallbackSchema, wechatCodeSchema, wechatConflictSchema, wechatPendingSchema, wechatPendingStatusSchema, wechatResultSchema, wechatStateSchema, type WechatPending, type WechatPendingStatus } from '@everyonecode/contracts';
import './account-panel.css';

const failureSchema = union(platformErrorSchema, wechatConflictSchema);
const cancelledSchema = object({ schemaVersion: literal(1), status: literal('cancelled') });
const unboundSchema = object({ schemaVersion: literal(1), status: literal('unbound') });
const labels: Record<WechatPendingStatus['status'], string> = {
  pending: '等待微信授权', exchanging: '正在交换授权；若服务中断，请重新发起，勿重复提交旧回调',
  consumed: '授权已处理；若本页未收到登录结果，请重新登录', expired: '授权已过期，请重新发起',
  cancelled: '授权已取消', failed: '授权失败，请核对配置或登录态后重新发起',
  unknown: '上游结果未知，请重新发起授权，勿重复提交旧回调', conflict: '微信身份已绑定其他账户，请使用原账户登录或先解绑'
};

/** Same-origin landing for WECHAT_REDIRECT_URI. Proofs stay in memory only. */
export function WechatCallbackLanding() {
  const [message, setMessage] = useState('正在返回发起授权的窗口…');
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    window.history.replaceState(null, '', window.location.pathname);
    let channel: BroadcastChannel | undefined; let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const code = wechatCodeSchema.parse(query.get('code'));
      const state = wechatStateSchema.parse(query.get('state'));
      // Same-origin channel plus the random, one-use state also works when
      // browser COOP policies sever window.opener during external navigation.
      channel = new BroadcastChannel('everyonecode.wechat.' + state);
      channel.onmessage = event => {
        if (event.data?.type !== 'received') return;
        clearTimeout(timer); channel?.close(); setMessage('授权已返回发起窗口，请在原窗口查看处理结果并关闭本页。');
      };
      channel.postMessage({ type: 'everyonecode.wechat.callback', code, state });
      timer = setTimeout(() => { channel?.close(); setMessage('未找到同一站点的发起窗口，请回到原窗口或重新发起微信授权。'); }, 10000);
    } catch (cause) { setMessage(cause instanceof Error ? cause.message : '微信未返回有效授权，请重新发起。'); }
    return () => { clearTimeout(timer); channel?.close(); };
  }, []);
  return <main><h1>返回微信登录</h1><p role="status">{message}</p></main>;
}

export function WechatPanel() {
  const [pending, setPending] = useState<WechatPending>();
  const [code, setCode] = useState(''); const [returnedState, setReturnedState] = useState('');
  const { session, setSession, scopeGeneration, sessionBusy, beginSessionOperation } = usePortalSession();
  const [status, setStatus] = useState('通过浏览器扫码授权，完成后自动返回本窗口。');
  const [error, setError] = useState(''); const [localBusy, setBusy] = useState(false);
  const [bindings, setBindings] = useState(''); const [canUnbind, setCanUnbind] = useState(false);
  const busy = localBusy || sessionBusy;
  const controller = useRef<AbortController | null>(null); const sequence = useRef(0); const busyRef = useRef(false);
  const poller = useRef<ReturnType<typeof setInterval> | null>(null); const pollController = useRef<AbortController | null>(null);
  const popup = useRef<Window | null>(null); const changesSession = useRef(false);
  const transactionScope = useRef<number | undefined>(undefined);
  const callbackHandler = useRef<(code: string, state: string) => Promise<void>>(async () => {});
  function stopPoll() { if (poller.current) clearInterval(poller.current); poller.current = null; pollController.current?.abort(); pollController.current = null; }
  useEffect(() => () => { sequence.current++; controller.current?.abort(); stopPoll(); }, []);
  useEffect(() => {
    if (!pending) return;
    const channel = new BroadcastChannel('everyonecode.wechat.' + pending.state);
    channel.onmessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; code?: string; state?: string } | null;
      if (!data || data.type !== 'everyonecode.wechat.callback') return;
      if (data.state !== pending.state) { setError('微信回调 state 不匹配，请重新发起授权。'); return; }
      if (busyRef.current) { setError('请等待当前操作结束，再提交微信回调。'); return; }
      channel.postMessage({ type: 'received' });
      void callbackHandler.current(data.code ?? '', data.state);
    };
    return () => channel.close();
  }, [pending]);
  async function call<T>(path: string, body: unknown, schema: { parse(value: unknown): T }, token?: string, method = 'POST'): Promise<T | undefined> {
    const releaseSession = beginSessionOperation(); if (!releaseSession) return;
    const id = ++sequence.current; const abort = new AbortController(); controller.current = abort;
    busyRef.current = true; setBusy(true); setError('');
    try {
      const response = await fetch('/api' + path, { method, signal: abort.signal,
        headers: { ...(method === 'POST' ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: 'Bearer ' + token } : {}) },
        ...(method === 'POST' ? { body: JSON.stringify(body) } : {}) });
      const payload: unknown = await response.json(); if (id !== sequence.current) return;
      if (!response.ok) { const failure = failureSchema.parse(payload); throw new Error(`${failure.message} ${failure.recovery} 请求 ${failure.requestId}`); }
      return schema.parse(payload);
    } catch (cause) {
      if (id !== sequence.current) return;
      setError(cause instanceof Error && cause.name !== 'TypeError' ? cause.message : '无法连接微信授权服务。先查询状态；结果未知时不要重复提交旧回调，请重新发起授权。');
      return;
    } finally { releaseSession(); if (id === sequence.current) { busyRef.current = false; setBusy(false); controller.current = null; } }
  }
  async function start(binding = false) {
    changesSession.current = false; stopPoll(); setPending(undefined); setCode(''); setReturnedState('');
    setStatus('正在创建微信授权事务（10 分钟有效）');
    const request = call('/v1/auth/wechat/start', { schemaVersion: 1, flow: 'qr_connect', lang: 'cn',
      bindToSession: binding && session ? { schemaVersion: 1, accessToken: session.accessToken } : undefined }, wechatPendingSchema);
    const expected = sequence.current; const next = await request; if (expected !== sequence.current) return;
    if (!next) { setStatus('创建授权失败，请查看原因后重试'); return; }
    transactionScope.current = scopeGeneration;
    setPending(next); setStatus('等待微信授权：打开微信授权页面，扫码后返回此窗口。');
    poller.current = setInterval(() => void poll(next.transactionId), next.pollAfterSeconds * 1000);
  }
  async function poll(transactionId: string) {
    // Polling has its own cancellation and never invalidates a foreground write.
    if (busyRef.current || pollController.current) return;
    const abort = new AbortController(); pollController.current = abort;
    try {
      const response = await fetch(`/api/v1/auth/wechat/transactions/${transactionId}`, { signal: abort.signal });
      const payload: unknown = await response.json(); if (abort.signal.aborted || busyRef.current) return;
      if (!response.ok) { const failure = failureSchema.parse(payload); throw new Error(`${failure.message} ${failure.recovery}`); }
      const parsed = wechatPendingStatusSchema.parse(payload); setStatus(labels[parsed.status]);
      if (parsed.status !== 'pending') stopPoll();
    } catch (cause) { if (!abort.signal.aborted) { stopPoll(); setError(cause instanceof Error ? cause.message : '自动状态查询失败，请手动查询或重新发起授权。'); } }
    finally { if (pollController.current === abort) pollController.current = null; }
  }
  async function refreshStatus() {
    if (!pending) return;
    changesSession.current = false;
    const parsed = await call(`/v1/auth/wechat/transactions/${pending.transactionId}`, undefined, wechatPendingStatusSchema, undefined, 'GET');
    if (parsed) { setStatus(labels[parsed.status]); if (parsed.status !== 'pending') stopPoll(); }
  }
  async function submitCallback(nextCode = code, nextState = returnedState) {
    if (transactionScope.current !== scopeGeneration) { stopPoll(); setPending(undefined); setCode(''); setReturnedState(''); setError('账户范围已变化，请重新发起微信授权'); return; }
    if (!pending) { setError('请先发起微信授权'); return; }
    let body;
    try {
      body = wechatCallbackSchema.parse({ schemaVersion: 1, transactionId: pending.transactionId, code: nextCode, state: nextState });
      if (body.state !== pending.state) throw new Error('state mismatch');
    } catch { setError('回调 code 或 state 不合法或不匹配，请使用同一次微信授权返回的参数。'); return; }
    stopPoll(); changesSession.current = true; setStatus('正在提交微信授权回调，请等待处理结果');
    const request = call('/v1/auth/wechat/callback', body, wechatResultSchema);
    const expected = sequence.current; const result = await request; if (expected !== sequence.current) return;
    if (!result) { setStatus('回调未完成：先查询状态，勿重复提交旧回调；需要时重新发起授权'); setCode(''); setReturnedState(''); return; }
    setSession(result.session); setPending(undefined); setCode(''); setReturnedState(''); setBindings(''); setCanUnbind(false);
    setStatus(`微信${result.status === 'registered' ? '已注册并登录' : result.status === 'bound' ? '已绑定到当前账户' : '登录成功'}，可以正常使用`);
  }
  callbackHandler.current = submitCallback;
  function openAuthorization() {
    if (!pending) return;
    popup.current = window.open(pending.authorizationUrl, '_blank');
    if (!popup.current) setError('浏览器阻止了授权窗口，请允许此站点打开窗口后重试。');
  }
  async function cancel() {
    if (!pending) return;
    stopPoll(); changesSession.current = false; setStatus('正在取消微信授权事务');
    const request = call(`/v1/auth/wechat/transactions/${pending.transactionId}/cancel`, { schemaVersion: 1 }, cancelledSchema);
    const expected = sequence.current; const result = await request; if (expected !== sequence.current) return;
    if (result) { setPending(undefined); setCode(''); setReturnedState(''); setStatus('微信授权事务已取消'); }
    else setStatus('取消未完成，请查询状态');
  }
  async function loadBindings() {
    if (!session) return;
    changesSession.current = false;
    const parsed = await call('/v1/account/wechat/bindings', undefined, wechatBindingSchema, session.accessToken, 'GET');
    if (parsed) { setBindings(`共 ${parsed.bindings.length} 个微信绑定${parsed.canUnbind ? '（可解绑，将解除最近绑定）' : '（唯一登录方式，不可解绑）'}`); setCanUnbind(parsed.canUnbind && parsed.bindings.length > 0); setStatus('微信绑定已读取'); }
  }
  async function unbind() {
    if (!session) return;
    changesSession.current = false;
    const result = await call('/v1/account/wechat/unbind', { schemaVersion: 1, provider: 'wechat' }, unboundSchema, session.accessToken);
    if (result) { setBindings(''); setCanUnbind(false); setStatus('微信绑定已解除'); }
  }
  function abortWait() {
    sequence.current++; controller.current?.abort(); controller.current = null; stopPoll(); busyRef.current = false; setBusy(false);
    if (changesSession.current) { setSession(undefined); setBindings(''); setCanUnbind(false); }
    setCode(''); setReturnedState(''); setStatus('已取消等待；服务端结果未知时先查状态或重新发起，不要重复提交旧回调。');
  }
  return <section className="panel account-panel" aria-labelledby="wechat-title">
    <h2 id="wechat-title">微信登录与绑定</h2>
    <p>使用已配置的微信网站应用，在浏览器扫码后自动返回。密钥仅保存在服务端。AppSecret 永不出现在客户端。</p>
    <div className="actions">
      <button disabled={busy} onClick={() => void start()}>发起微信授权（登录/注册）</button>
      <button disabled={busy || !session} onClick={() => void start(true)}>绑定其他微信到当前账户</button>
      <button disabled={busy || !pending} onClick={() => void cancel()}>取消微信事务</button>
      <button disabled={busy || !pending} onClick={() => void refreshStatus()}>查询状态</button>
    </div>
    {pending && <>
      <p>有效期至 {pending.expiresAt}</p>
      <button disabled={busy} onClick={openAuthorization}>打开微信授权页面</button>
      <details><summary>手动提交回调</summary>
        <p>自动返回需要网站应用的回调地址指向本站 /auth/wechat/callback；也可填写同一次授权实际返回的参数。</p>
        <label>微信回调 code<input value={code} disabled={busy} onChange={e => setCode(e.target.value)} autoComplete="off" /></label>
        <label>微信回调 state<input value={returnedState} disabled={busy} onChange={e => setReturnedState(e.target.value)} autoComplete="off" /></label>
        <button disabled={busy || !code || !returnedState} onClick={() => void submitCallback()}>提交微信回调</button>
      </details>
    </>}
    <h3>绑定管理</h3>
    <div className="actions">
      <button disabled={busy || !session} onClick={() => void loadBindings()}>查看微信绑定</button>
      <button disabled={busy || !session || !canUnbind} onClick={() => void unbind()}>解除微信绑定</button>
    </div>
    {bindings && <p>{bindings}</p>}
    {session && <dl><dt>用户 ID</dt><dd>{session.account.userId}</dd></dl>}
    {localBusy && <button onClick={abortWait}>取消等待</button>}
    <p role="status">{status}</p>
    {error && <div role="alert">{error}</div>}
  </section>;
}
