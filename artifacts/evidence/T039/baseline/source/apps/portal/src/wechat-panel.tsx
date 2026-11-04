import { useEffect, useRef, useState } from 'react';
import { platformErrorSchema, wechatBindingSchema, wechatCallbackSchema, wechatPendingSchema, wechatPendingStatusSchema, wechatResultSchema, type PlatformSession, type WechatPending } from '@everyonecode/contracts';
import './account-panel.css';

// WeChat website-application login only (qr_connect / embedded).
// Client never sees AppSecret / AppID exchange credentials: pending carries
// only the qrconnect authorizationUrl + embedded script parameters.
export function WechatPanel() {
  const [flow, setFlow] = useState<'qr_connect' | 'embedded'>('qr_connect');
  const [pending, setPending] = useState<WechatPending | undefined>();
  const [code, setCode] = useState('');
  const [session, setSession] = useState<PlatformSession | undefined>();
  const [status, setStatus] = useState('选择扫码或内嵌方式发起微信授权；客户端不持有 AppSecret');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [bindings, setBindings] = useState('');
  const controller = useRef<AbortController | null>(null);
  const sequence = useRef(0);
  const poller = useRef<ReturnType<typeof setInterval> | null>(null);
  const changesSession = useRef(false);
  useEffect(() => () => { sequence.current++; controller.current?.abort(); if (poller.current) clearInterval(poller.current); }, []);
  async function call(path: string, body: unknown, token?: string, method = 'POST') {
    const id = ++sequence.current; const abort = new AbortController(); controller.current = abort;
    setBusy(true); setError('');
    try {
      const response = await fetch('/api' + path, { method, signal: abort.signal,
        headers: { ...(method === 'POST' ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: 'Bearer ' + token } : {}) }, ...(method === 'POST' ? { body: JSON.stringify(body) } : {}) });
      const payload: unknown = await response.json(); if (id !== sequence.current) return undefined;
      if (!response.ok) {
        const failure = platformErrorSchema.parse(payload);
        throw new Error(`${failure.message} ${failure.recovery} 请求 ${failure.requestId}`);
      }
      return payload;
    } catch (cause) {
      if (id !== sequence.current) return undefined;
      setError(cause instanceof Error && cause.name !== 'TypeError' ? cause.message : '无法连接微信授权服务。网络失败时提交结果未知：不要重复提交回调，先查询状态或重新发起。');
      return undefined;
    } finally { if (id === sequence.current) { setBusy(false); controller.current = null; } }
  }
  async function start() {
    changesSession.current = false;
    stopPoll();
    setStatus('正在创建微信授权事务（10 分钟有效）');
    const payload = await call('/v1/auth/wechat/start', { schemaVersion: 1, flow, lang: 'cn',
      bindToSession: session ? { schemaVersion: 1, accessToken: session.accessToken } : undefined }, undefined);
    if (!payload) { setStatus('操作失败'); return; }
    const next = wechatPendingSchema.parse(payload);
    setPending(next); setCode('');
    setStatus(`已创建微信授权事务，有效期至 ${next.expiresAt}。请在浏览器打开下方授权 URL 扫码或使用内嵌组件完成授权；二维码不会在门户内渲染图片，仅展示链接占位。`);
    poller.current = setInterval(() => void refreshStatus(next.transactionId, true), Math.max(1, next.pollAfterSeconds) * 1000);
  }
  async function refreshStatus(transactionId: string, quiet = false) {
    const id = ++sequence.current; const abort = new AbortController(); controller.current = abort;
    if (!quiet) { setBusy(true); setError(''); }
    try {
      const response = await fetch(`/api/v1/auth/wechat/transactions/${transactionId}`, { signal: abort.signal });
      const payload: unknown = await response.json(); if (id !== sequence.current) return;
      const parsed = wechatPendingStatusSchema.parse(payload);
      setStatus(`微信事务 ${parsed.transactionId}：${parsed.status}，有效期至 ${parsed.expiresAt}`);
      if (parsed.status !== 'pending') stopPoll();
    } catch (cause) { if (id === sequence.current && !quiet) setError(cause instanceof Error ? cause.message : '状态查询失败'); }
    finally { if (id === sequence.current) { setBusy(false); controller.current = null; } }
  }
  function stopPoll() { if (poller.current) { clearInterval(poller.current); poller.current = null; } }
  async function submitCallback() {
    if (!pending) { setError('请先发起微信授权'); return; }
    changesSession.current = true;
    let body: unknown;
    try { body = wechatCallbackSchema.parse({ schemaVersion: 1, transactionId: pending.transactionId, code, state: pending.state }); }
    catch { setError('回调输入不合法：code 为微信 redirect 返回的 code'); setStatus('操作失败'); return; }
    setStatus('正在提交微信授权回调（code 10 分钟有效，只能使用一次）');
    const payload = await call('/v1/auth/wechat/callback', body, undefined);
    if (!payload) { setStatus('回调失败：code 只能使用一次，失败后请重新发起授权'); return; }
    const result = wechatResultSchema.parse(payload);
    setSession(result.session); setCode(''); stopPoll();
    setStatus(`微信${result.status === 'registered' ? '已注册并登录' : result.status === 'bound' ? '已绑定到当前账户' : '登录成功'}，可以正常使用`);
  }
  async function cancel() {
    if (!pending) return;
    stopPoll();
    setStatus('正在取消微信授权事务');
    const payload = await call(`/v1/auth/wechat/transactions/${pending.transactionId}/cancel`, { schemaVersion: 1 }, undefined);
    if (payload) { setPending(undefined); setCode(''); setStatus('微信授权事务已取消'); }
    else setStatus('操作失败');
  }
  async function loadBindings() {
    if (!session) { setError('查看绑定需要先完成一次登录'); return; }
    const payload = await call('/v1/account/wechat/bindings', undefined, session.accessToken, 'GET');
    if (!payload) return;
    const parsed = wechatBindingSchema.parse(payload);
    setBindings(`共 ${parsed.bindings.length} 个微信绑定${parsed.canUnbind ? '（可解绑）' : '（当前不可解绑）'}`);
    setStatus('微信绑定已读取');
  }
  async function unbind() {
    if (!session) { setError('解绑需要先完成一次登录'); return; }
    const payload = await call('/v1/account/wechat/unbind', { schemaVersion: 1, provider: 'wechat' }, session.accessToken);
    if (payload) { setBindings(''); setStatus('微信绑定已解除'); }
  }
  function abortWait() { sequence.current++; controller.current?.abort(); controller.current = null; stopPoll(); setBusy(false); if (changesSession.current) setSession(undefined); setCode(''); setStatus('已取消等待；微信 code 只能使用一次，服务端结果未知时先查状态或重新发起，不要重复提交旧回调。'); }
  return <section className="panel account-panel" aria-labelledby="wechat-title">
    <h2 id="wechat-title">微信登录与绑定</h2>
    <div className="actions" role="group" aria-label="选择微信接入方式">
      <button disabled={busy} aria-pressed={flow === 'qr_connect'} onClick={() => setFlow('qr_connect')}>扫码登录</button>
      <button disabled={busy} aria-pressed={flow === 'embedded'} onClick={() => setFlow('embedded')}>内嵌组件</button>
    </div>
    <p>网站应用扫码/内嵌登录；门户不渲染二维码图片，仅展示授权链接占位，请复制到浏览器打开完成授权。AppSecret 永不出现在客户端。</p>
    <div className="actions">
      <button disabled={busy} onClick={() => void start()}>{session ? '发起微信授权（绑定到当前账户）' : '发起微信授权（登录/注册）'}</button>
      <button disabled={busy || !pending} onClick={() => void cancel()}>取消微信事务</button>
      <button disabled={busy || !pending} onClick={() => pending && void refreshStatus(pending.transactionId)}>查询状态</button>
    </div>
    {pending && <>
      <p>授权 URL（二维码占位，请在浏览器打开）：<a href={pending.authorizationUrl} target="_blank" rel="noreferrer">{pending.authorizationUrl}</a></p>
      {flow === 'embedded' && <p>内嵌脚本：{pending.embeddedScriptUrl}，参数 appid 已由服务端填入，客户端不接触密钥。</p>}
      <label>微信回调 code<input value={code} disabled={busy} onChange={e => setCode(e.target.value)} placeholder="微信 redirect 返回的 code" /></label>
      <div className="actions"><button disabled={busy || !code} onClick={() => void submitCallback()}>提交微信回调</button></div>
    </>}
    <h3>绑定管理（需已登录 Bearer）</h3>
    <div className="actions">
      <button disabled={busy || !session} onClick={() => void loadBindings()}>查看微信绑定</button>
      <button disabled={busy || !session} onClick={() => void unbind()}>解除微信绑定</button>
    </div>
    {bindings && <p>{bindings}</p>}
    {session && <dl><dt>用户 ID</dt><dd>{session.account.userId}</dd></dl>}
    {busy && <button onClick={abortWait}>取消等待</button>}
    <p role="status">{status}</p>
    {error && <div role="alert">{error}</div>}
  </section>;
}
