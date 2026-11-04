import { usePortalSession } from './session.js';
import { useEffect, useRef, useState } from 'react';
import { emailAcceptedSchema, emailResetResultSchema, platformSessionSchema, platformAccountSchema, platformErrorSchema } from '@everyonecode/contracts';
import './account-panel.css';

type Mode = 'register' | 'login' | 'verify' | 'recover' | 'reset';
const titles = { register: '邮箱注册', login: '邮箱登录', verify: '验证邮箱', recover: '恢复密码', reset: '设置新密码' };
function readLink(): { mode: Mode; token: string } {
  const match = location.hash.match(/^#email-(verify|reset)=([A-Za-z0-9_-]{43})$/);
  if (location.hash.startsWith('#email-')) history.replaceState(null, '', location.pathname + location.search);
  return match ? { mode: match[1] as Mode, token: match[2]! } : { mode: 'login', token: '' };
}
export function EmailAuthPanel() {
  const [link] = useState(readLink); const [mode, setMode] = useState<Mode>(link.mode);
  const [token, setToken] = useState(link.token); const [email, setEmail] = useState(''); const [name, setName] = useState(''); const [password, setPassword] = useState('');
  const { session, setSession, sessionBusy, beginSessionOperation } = usePortalSession(); const [status, setStatus] = useState('选择邮箱登录或注册'); const [error, setError] = useState('');
  const [localBusy, setBusy] = useState(false); const [cooldown, setCooldown] = useState(0);
  const busy = localBusy || sessionBusy;
  const controller = useRef<AbortController | null>(null); const sequence = useRef(0);
  const changesSession = useRef(false);
  useEffect(() => { const timer = setInterval(() => setCooldown(value => Math.max(0, value - 1)), 1000); return () => { clearInterval(timer); sequence.current++; controller.current?.abort(); }; }, []);
  useEffect(() => {
    function receive() { const next = readLink(); if (next.token) { setToken(next.token); setMode(next.mode); setPassword(''); setError(''); } }
    window.addEventListener('hashchange', receive); return () => window.removeEventListener('hashchange', receive);
  }, []);
  async function run(operation: Mode | 'resend' | 'logout' | 'read' | 'refresh') {
    const releaseSession = beginSessionOperation(); if (!releaseSession) return;
    changesSession.current = ['verify','login','reset','refresh','logout'].includes(operation);
    const id = ++sequence.current; const abort = new AbortController(); controller.current = abort; setBusy(true); setError('');
    setStatus('正在' + (operation in titles ? titles[operation as Mode] : { resend: '重新发送验证邮件', logout: '退出', read: '读取账户', refresh: '刷新登录态' }[operation as 'resend' | 'logout' | 'read' | 'refresh']));
    const path = operation === 'read' ? '/v1/account/me' : operation === 'logout' || operation === 'refresh' ? '/v1/session/' + operation : '/v1/auth/email/' + operation;
    const body = operation === 'register' ? { schemaVersion: 1, email, displayName: name } : operation === 'login' ? { schemaVersion: 1, email, password } : operation === 'verify' || operation === 'reset' ? { schemaVersion: 1, token, password } : operation === 'resend' || operation === 'recover' ? { schemaVersion: 1, email } : operation === 'refresh' ? { schemaVersion: 1, refreshToken: session?.refreshToken } : undefined;
    try {
      const response = await fetch('/api' + path, { method: operation === 'read' ? 'GET' : 'POST', signal: abort.signal,
        headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(operation === 'read' || operation === 'logout' ? { authorization: 'Bearer ' + session?.accessToken } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      const payload: unknown = response.status === 204 ? null : await response.json(); if (id !== sequence.current) return;
      if (!response.ok) {
        const failure = platformErrorSchema.parse(payload);
        if (failure.code === 'RATE_LIMITED') setCooldown(60);
        if (failure.code === 'UNAUTHORIZED' && ['read','refresh','logout'].includes(operation)) setSession(undefined);
        throw new Error(`${failure.message} ${failure.recovery} 请求 ${failure.requestId}`);
      }
      if (operation === 'register' || operation === 'resend' || operation === 'recover') { setStatus(emailAcceptedSchema.parse(payload).message); setCooldown(60); }
      else if (operation === 'reset') { emailResetResultSchema.parse(payload); setSession(undefined); setToken(''); setPassword(''); setMode('login'); setStatus('密码已更新，旧登录态已撤销。请使用新密码登录。'); }
      else if (operation === 'logout') { setSession(undefined); setStatus('已退出邮箱账户'); }
      else if (operation === 'read') { const account = platformAccountSchema.parse(payload); setSession(value => value ? { ...value, account } : undefined); setStatus('账户已读取，可以正常使用'); }
      else { setSession(platformSessionSchema.parse(payload)); setPassword(''); setToken(''); setStatus(operation === 'verify' ? '邮箱已验证，账户已启用，可以正常使用' : operation === 'refresh' ? '登录态已刷新' : '邮箱登录成功，可以正常使用'); }
    } catch (cause) { if (id === sequence.current) { if (operation === 'refresh') setSession(undefined); setError(cause instanceof Error && cause.name !== 'TypeError' ? cause.message : '无法连接邮箱服务。请检查连接后重试；提交结果未知时先登录或重新申请链接。'); setStatus('操作失败'); } }
    finally { releaseSession(); if (id === sequence.current) { setBusy(false); controller.current = null; } }
  }
  function cancel() { sequence.current++; controller.current?.abort(); controller.current = null; setBusy(false); setPassword(''); if (changesSession.current) setSession(undefined); setStatus('已取消等待；服务端可能已处理。请先登录或重新申请邮件，刷新结果未知时重新登录。'); }
  function change(next: Mode) { setMode(next); setPassword(''); setError(''); setStatus(titles[next]); }
  return <section className="panel account-panel" aria-labelledby="email-auth-title">
    <h2 id="email-auth-title">邮箱账户</h2>
    {!session && <>
      <nav className="actions" aria-label="邮箱账户操作">{(['login', 'register', 'recover', 'verify', 'reset'] as Mode[]).map(value => <button key={value} disabled={busy} aria-pressed={mode === value} onClick={() => change(value)}>{titles[value]}</button>)}</nav>
      <form onSubmit={event => { event.preventDefault(); void run(mode); }}>
        <h3>{titles[mode]}</h3>
        {['register','login','recover'].includes(mode) && <label>邮箱地址<input type="email" required autoComplete="email" value={email} disabled={busy} onChange={event => setEmail(event.target.value)} /></label>}
        {mode === 'register' && <><label>显示名称<input required maxLength={100} autoComplete="nickname" value={name} disabled={busy} onChange={event => setName(event.target.value)} /></label><p>收件人验证邮箱并设置密码后即可使用，无需管理员审批。</p></>}
        {['verify','reset'].includes(mode) && <label>邮件中的一次性凭据<input type="password" required minLength={43} maxLength={43} autoComplete="off" value={token} disabled={busy} onChange={event => setToken(event.target.value)} /></label>}
        {['verify','reset','login'].includes(mode) && <><label>{mode === 'login' ? '密码' : '新密码'}<input type="password" required minLength={15} maxLength={128} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={password} disabled={busy} onChange={event => setPassword(event.target.value)} /></label><p>密码需要 15～128 个字符；空格按原样保留。</p></>}
        <div className="actions"><button type="submit" disabled={busy || cooldown > 0 && ['register','recover'].includes(mode)}>{mode === 'register' ? '发送注册邮件' : mode === 'recover' ? '发送恢复邮件' : mode === 'verify' ? '验证并启用账户' : mode === 'reset' ? '更新密码' : '登录'}</button></div>
      </form>
      <details><summary>没有收到验证邮件</summary><label>重发邮箱<input type="email" autoComplete="email" value={email} disabled={busy} onChange={event => setEmail(event.target.value)} /></label><button disabled={busy || cooldown > 0 || !email} onClick={() => void run('resend')}>重发验证邮件</button><p>验证链接 30 分钟、恢复链接 15 分钟内有效，且只能使用一次；重新申请会使旧链接失效。</p></details>
    </>}
    {session && <><dl aria-label="邮箱账户信息"><dt>账户</dt><dd>{session.account.displayName}</dd><dt>状态</dt><dd>{session.account.status === 'active' ? '已启用' : '已停用'}</dd><dt>用户 ID</dt><dd>{session.account.userId}</dd></dl><div className="actions"><button disabled={busy} onClick={() => void run('read')}>查看邮箱账户</button><button disabled={busy} onClick={() => void run('refresh')}>刷新邮箱登录态</button><button disabled={busy} onClick={() => void run('logout')}>退出邮箱账户</button></div></>}
    {localBusy && <button onClick={cancel}>取消邮箱等待</button>}
    <p role="status">{status}</p>{cooldown > 0 && <p>再次申请邮件还需等待 {cooldown} 秒</p>}
    {error && <div role="alert">{error}</div>}
  </section>;
}
