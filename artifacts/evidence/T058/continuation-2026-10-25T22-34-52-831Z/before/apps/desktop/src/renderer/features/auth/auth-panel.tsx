import { useEffect, useRef, useState } from 'react';
import { viewSchema, type AuthView, type AuthRequest } from '@everyonecode/identity/protocol';
import './auth.css';
export function AuthPanel({ execute, locked }: { execute: (request: AuthRequest) => Promise<unknown>; locked: boolean }) {
  const [view, setView] = useState<AuthView>(); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState(''), [password, setPassword] = useState(''), [name, setName] = useState(''), [proof, setProof] = useState('');
  const inFlight = useRef(false), mounted = useRef(true);
  async function call(request: AuthRequest) {
    if (inFlight.current && request.action !== 'cancel') return; inFlight.current = true; setBusy(true); setError('');
    try { const next = viewSchema.parse(await execute(request)); if (mounted.current) setView(next); }
    catch { if (mounted.current) setError('账户操作失败；重新读取账户状态，检查网络、凭据存储或本地库。不要重复旧授权'); }
    finally { inFlight.current = false; if (mounted.current) { setBusy(false); setPassword(''); setProof(''); } }
  }
  useEffect(() => {
    mounted.current = true; void call({ action: 'read' });
    const timer = setInterval(() => { if (!inFlight.current) void execute({ action: 'read' }).then(viewSchema.parse).then(v => { if (mounted.current) setView(previous => previous?.bindings && !v.bindings && v.state === 'authenticated' ? { ...v, bindings: previous.bindings } : v); }).catch(() => {}); }, 1500);
    return () => { mounted.current = false; clearInterval(timer); };
  }, []);
  const disabled = busy || locked;
  const input = { schemaVersion: 1 as const, email, password }, verification = { schemaVersion: 1 as const, token: proof, password };
  const stateLabels = { local: '本地身份', pending: '等待授权', authenticated: '已登录', candidate: '待选择资料', expired: '登录已失效' };
  return <section className="panel auth-panel" aria-label="账户与本地身份">
    <h2>账户与本地身份</h2><p>本地项目与自定义渠道可独立使用。平台账户与网站共用同一账户，资料和密钥按身份隔离。</p>
    <p role="status">{view?.message ?? '正在读取账户…'}</p>
    {(error || view?.error) && <p role="alert">{error || view?.error}</p>}
    <p>状态：{view ? stateLabels[view.state] : '读取中'} · 系统凭据存储：{view?.vaultAvailable ? '可用' : '不可用'} · 本地免登录：{view?.localEnabled ? '启用' : '禁用'}</p>
    {view?.account && <p>账户：{view.account.displayName} · {view.account.userId}{view.expiresAt && ` · 登录有效期 ${view.expiresAt}`}</p>}
    <div className="auth-fields"><label>邮箱<input type="email" value={email} onChange={e => setEmail(e.target.value)} disabled={disabled} autoComplete="username" /></label>
    <label>密码<input type="password" value={password} onChange={e => setPassword(e.target.value)} disabled={disabled} autoComplete="current-password" /></label>
    <label>注册昵称<input value={name} onChange={e => setName(e.target.value)} disabled={disabled} /></label></div>
    <div className="actions">
      <button disabled={disabled || !email || !password} onClick={() => void call({ action: 'email-login', input })}>邮箱登录</button>
      <button disabled={disabled || !email || !name} onClick={() => void call({ action: 'email-register', input: { schemaVersion: 1, email, displayName: name } })}>发送注册验证邮件</button>
      <button disabled={disabled || !email} onClick={() => void call({ action: 'email-resend', input: { schemaVersion: 1, email } })}>重发验证邮件</button>
      <button disabled={disabled || !email} onClick={() => void call({ action: 'email-recover', input: { schemaVersion: 1, email } })}>找回密码</button>
    </div>
    <details><summary>邮件验证与恢复</summary><p>邮件链接可在网站完成验证后回客户端登录；也可填入本人邮件中的验证凭据。</p>
      <label>邮件验证凭据<input type="password" value={proof} onChange={e => setProof(e.target.value)} disabled={disabled} autoComplete="off" /></label>
      <button disabled={disabled || !proof || !password} onClick={() => void call({ action: 'email-verify', input: verification })}>验证并登录</button>
      <button disabled={disabled || !proof || !password} onClick={() => void call({ action: 'email-reset', input: verification })}>重置密码</button>
      <button disabled={disabled || view?.state !== 'authenticated' || !proof || !password} onClick={() => void call({ action: 'email-bind', input: verification })}>验证并绑定邮箱</button>
    </details>
    <div className="actions">{(['google', 'github', 'wechat'] as const).map(provider => <span key={provider}>
      <button disabled={disabled || view?.state === 'pending'} onClick={() => void call({ action: 'start', provider, bind: false })}>{provider === 'wechat' ? '微信' : provider === 'google' ? 'Google' : 'GitHub'} 登录</button>
      <button disabled={disabled || view?.state !== 'authenticated'} onClick={() => void call({ action: 'start', provider, bind: true })}>绑定 {provider}</button>
    </span>)}</div>
    {(busy || view?.state === 'pending') && <button onClick={() => void call({ action: 'cancel' })}>取消授权或等待</button>}
    {view?.state === 'candidate' && <section className="migration" aria-label="迁移清单"><h3>登录成功，选择资料归属</h3><p>迁移会把当前本地身份及其项目、历史资料、密钥引用归属此账户；之后需要登录此账户访问。源码留在原目录，资料保存在本机。</p>
      <button disabled={disabled} onClick={() => void call({ action: 'activate', migrate: false })}>使用独立账户资料</button>
      {view.inventory && <><p>本地身份级资料：{view.inventory.identityRecords} 项</p><ul>{view.inventory.projects.map(p => <li key={p.id}>{p.name} · {p.records} 项资料 · {p.id}</li>)}</ul>
        <details><summary>查看完整资料清单</summary><ul>{view.inventory.records.map(r => <li key={r.id}>{r.name} · {r.kind} · {r.archived ? '归档' : '活动'} · {r.projectId ?? '身份级'}</li>)}</ul></details>
        <button disabled={disabled} onClick={() => void call({ action: 'activate', migrate: true, fingerprint: view.inventory!.fingerprint })}>确认清单并迁移本地身份</button></>}
    </section>}
    <div className="actions"><button disabled={disabled} onClick={() => void call({ action: 'read' })}>重新读取账户</button>
      <button disabled={disabled} onClick={() => void call({ action: 'refresh' })}>刷新或恢复已保存登录</button>
      <button disabled={disabled} onClick={() => void call({ action: 'logout' })}>退出并返回本地身份</button>
      <button disabled={disabled || view?.state !== 'authenticated'} onClick={() => void call({ action: 'bindings' })}>读取登录方式</button>
    </div>
    {view?.bindings && <ul>{view.bindings.bindings.map(binding => <li key={binding.id}>{binding.label} · {binding.usable ? '有效' : '不可用'} <button disabled={disabled || !view.bindings!.canUnbind} onClick={() => void call({ action: 'unbind', id: binding.id })}>解绑 {binding.provider}</button></li>)}</ul>}
    {locked && <p>请先保存其他面板草稿，再切换账户。</p>}
  </section>;
}
