import { usePortalSession } from './session.js';
import { useEffect, useRef, useState } from 'react';
import { oauthBindConflictSchema, oauthCallbackSchema, oauthStartResultSchema, oauthResultSchema, platformErrorSchema, type OAuthProvider } from '@everyonecode/contracts';
import './account-panel.css';

const providers: OAuthProvider[] = ['google', 'github'];
const names: Record<OAuthProvider, string> = { google: 'Google', github: 'GitHub' };

export function OAuthPanel() {
  const [provider, setProvider] = useState<OAuthProvider>('google');
  const { session, setSession, scopeGeneration, sessionBusy, beginSessionOperation } = usePortalSession();
  const [status, setStatus] = useState('选择 Google 或 GitHub 发起授权；未配置应用凭据时服务返回不可用');
  const [error, setError] = useState('');
  const [localBusy, setBusy] = useState(false);
  const [state, setState] = useState('');
  const [code, setCode] = useState('');
  const [callbackState, setCallbackState] = useState('');
  const [conflict, setConflict] = useState('');
  const busy = localBusy || sessionBusy;
  const controller = useRef<AbortController | null>(null);
  const sequence = useRef(0);
  const transactionScope = useRef<number | undefined>(undefined);
  const changesSession = useRef(false);
  useEffect(() => { return () => { sequence.current++; controller.current?.abort(); }; }, []);
  async function call(path: string, body: unknown, token?: string) {
    const releaseSession = beginSessionOperation(); if (!releaseSession) return;
    const id = ++sequence.current; const abort = new AbortController(); controller.current = abort;
    setBusy(true); setError('');
    try {
      const response = await fetch('/api' + path, { method: 'POST', signal: abort.signal,
        headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: 'Bearer ' + token } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
      const payload: unknown = await response.json(); if (id !== sequence.current) return undefined;
      if (!response.ok) {
        const failure = platformErrorSchema.parse(payload);
        throw new Error(`${failure.message} ${failure.recovery} 请求 ${failure.requestId}`);
      }
      return payload;
    } catch (cause) {
      if (id !== sequence.current) return undefined;
      setError(cause instanceof Error && cause.name !== 'TypeError' ? cause.message : '无法连接第三方授权服务。网络失败时提交结果未知：不要重复提交回调，先取消或重新发起授权。');
      return undefined;
    } finally { releaseSession(); if (id === sequence.current) { setBusy(false); controller.current = null; } }
  }
  async function start(purpose: 'login' | 'bind') {
    changesSession.current = false; setConflict('');
    const path = purpose === 'bind' ? `/v1/auth/${provider}/bind` : `/v1/auth/${provider}/start`;
    const body = purpose === 'bind' ? undefined : { schemaVersion: 1, purpose };
    setStatus(`正在为 ${names[provider]} 创建一次性授权事务`);
    const payload = await call(path, body,
      purpose === 'bind' ? session?.accessToken : undefined);
    if (!payload) { setStatus('操作失败'); return; }
    const result = oauthStartResultSchema.parse(payload);
    transactionScope.current = scopeGeneration;
    setState(result.state); setCallbackState(result.state);
    setStatus(`已创建授权事务，有效期至 ${result.expiresAt}。请在新窗口打开授权地址完成授权，再将回调 code/state 粘贴回来；取消不会创建账户。state 只能使用一次，超时后请重新发起。`);
    window.open(result.authorizationUrl, '_blank', 'noopener');
  }
  async function callback() {
    if (transactionScope.current !== scopeGeneration) { setError('账户范围已变化，请重新发起授权'); return; }
    changesSession.current = true; setConflict('');
    let body: unknown;
    try { body = oauthCallbackSchema.parse({ schemaVersion: 1, state: callbackState || state, code }); }
    catch { setError('回调输入不合法：state 为 43 位一次性凭据，code 为供应商返回的授权码'); setStatus('操作失败'); return; }
    setStatus(`正在提交 ${names[provider]} 授权回调`);
    const request = call(`/v1/auth/${provider}/callback`, body, session?.accessToken);
    const id = sequence.current; const payload = await request;
    if (id !== sequence.current) return;
    if (!payload) { setStatus('回调失败：授权码只能使用一次，失败后请重新发起授权，不要重复提交旧回调'); return; }
    try { const result = oauthResultSchema.parse(payload); if (result.kind === 'session') setSession(result.session); setCode(''); setStatus(`${names[provider]} 授权成功，可以正常使用`); }
    catch {
      try { const c = oauthBindConflictSchema.parse(payload); setConflict(`${c.message} ${c.recovery}${c.ownerUserId ? ' 归属用户 ' + c.ownerUserId : ''}`); setStatus('绑定冲突：未夺取另一账户身份，请按指引处理'); }
      catch { setError('回调返回格式未知'); setStatus('操作失败'); }
    }
  }
  async function cancel() {
    setStatus('正在取消授权事务');
    const payload = await call(`/v1/auth/${provider}/cancel`, { schemaVersion: 1, state }, undefined);
    if (payload) { setState(''); setCallbackState(''); setCode(''); setStatus('授权事务已取消，未创建或合并任何账户'); }
    else setStatus('操作失败');
  }
  async function bind() {
    if (transactionScope.current !== scopeGeneration) { setError('账户范围已变化，请重新发起绑定授权'); return; }
    if (!session) { setError('绑定需要先完成一次登录（内存 Bearer）'); return; }
    changesSession.current = false; setConflict('');
    setStatus(`正在绑定 ${names[provider]} 到当前账户`);
    // Bind and login share the same callback endpoint: the pending transaction
    // created by /bind carries purpose='bind', so callback completes the bind.
    const payload = await call(`/v1/auth/${provider}/callback`, { schemaVersion: 1, state: callbackState || state, code }, session.accessToken);
    if (!payload) { setStatus('绑定失败'); return; }
    try { oauthBindConflictSchema.parse(payload); const c = oauthBindConflictSchema.parse(payload); setConflict(`${c.message} ${c.recovery}`); setStatus('绑定冲突：未合并账户'); }
    catch { try { const result = oauthResultSchema.parse(payload); if (result.kind !== 'bind') throw new Error('result mismatch'); setStatus(`${names[provider]} 已绑定到当前账户`); setCode(''); } catch { setError('绑定返回格式不匹配，请重新读取实际账户登录方式'); } }
  }
  function abortWait() { sequence.current++; controller.current?.abort(); controller.current = null; setBusy(false); if (changesSession.current) setSession(undefined); setCode(''); setStatus('已取消等待；授权码只能使用一次，服务端结果未知时重新发起授权，不要重复提交旧回调。'); }
  return <section className="panel account-panel" aria-labelledby="oauth-title">
    <h2 id="oauth-title">Google / GitHub 登录与绑定</h2>
    <div className="actions" role="group" aria-label="选择供应商">
      {providers.map(value => <button key={value} disabled={busy} aria-pressed={provider === value} onClick={() => setProvider(value)}>{names[value]}</button>)}
    </div>
    <p>首次授权自动注册并立即使用；已登录用户可绑定，相同邮箱不会自动合并账户。绑定冲突会返回可处理结果，不会夺取另一账户身份。</p>
    <div className="actions">
      <button disabled={busy} onClick={() => void start('login')}>发起 {names[provider]} 登录</button>
      <button disabled={busy || !session} title={session ? '' : '先完成一次登录'} onClick={() => void start('bind')}>绑定到当前账户</button>
      <button disabled={busy || !state} onClick={() => void cancel()}>取消授权事务</button>
    </div>
    <h3>授权回调</h3>
    <label>回调 code<input value={code} disabled={busy} onChange={e => setCode(e.target.value)} placeholder="供应商回调 code" /></label>
    <label>回调 state<input value={callbackState} disabled={busy} onChange={e => setCallbackState(e.target.value)} placeholder="一次性 state" /></label>
    <div className="actions">
      <button disabled={busy || !code} onClick={() => void callback()}>提交回调登录</button>
      <button disabled={busy || !code || !session} onClick={() => void bind()}>提交回调绑定（需已登录）</button>
    </div>
    {session && <dl><dt>用户 ID</dt><dd>{session.account.userId}</dd></dl>}
    {localBusy && <button onClick={abortWait}>取消等待</button>}
    {state && <p>当前一次性 state 已创建；授权回调只能使用一次，取消后旧 state 失效。</p>}
    <p role="status">{status}</p>
    {conflict && <div role="alert">IDENTITY_CONFLICT：{conflict}</div>}
    {error && <div role="alert">{error}</div>}
  </section>;
}
