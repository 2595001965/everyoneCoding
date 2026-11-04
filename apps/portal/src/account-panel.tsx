import { usePortalSession } from './session.js';
import { useEffect, useRef, useState } from 'react';
import { platformAccountSchema, platformAuditSchema, platformErrorSchema, platformSessionSchema, type PlatformAccount } from '@everyonecode/contracts';
import './account-panel.css';

export function AccountPanel() {
  const { session, setSession, sessionBusy, beginSessionOperation } = usePortalSession();
  const [diagnosticAccess, setAccess] = useState(''); const [diagnosticRefresh, setRefresh] = useState('');
  const access = session?.accessToken ?? diagnosticAccess, refresh = session?.refreshToken ?? diagnosticRefresh;
  const [account, setAccount] = useState<PlatformAccount>(); const [events, setEvents] = useState<string[]>();
  const [status, setStatus] = useState('尚未读取账户'); const [error, setError] = useState(''); const [localBusy, setBusy] = useState(false);
  const busy = localBusy || sessionBusy;
  const controller = useRef<AbortController | null>(null); const sequence = useRef(0);
  const activeOperation = useRef('read');
  useEffect(() => () => { sequence.current++; controller.current?.abort(); }, []);
  async function run(operation: 'read' | 'refresh' | 'logout' | 'audit') {
    activeOperation.current = operation;
    const releaseSession = beginSessionOperation(); if (!releaseSession) return;
    const id = ++sequence.current; const abort = new AbortController(); controller.current = abort;
    setBusy(true); setError(''); setStatus('正在' + { read: '读取账户', refresh: '刷新登录态', logout: '退出登录', audit: '读取审计' }[operation]);
    try {
      const path = { read: '/v1/account/me', refresh: '/v1/session/refresh', logout: '/v1/session/logout', audit: '/v1/admin/audit' }[operation];
      const response = await fetch('/api' + path, { signal: abort.signal, method: operation === 'logout' || operation === 'refresh' ? 'POST' : 'GET',
        headers: { ...(operation !== 'refresh' ? { authorization: 'Bearer ' + access } : { 'content-type': 'application/json' }) },
        ...(operation === 'refresh' ? { body: JSON.stringify({ schemaVersion: 1, refreshToken: refresh }) } : {}) });
      let payload: unknown;
      if (response.status !== 204) {
        try { payload = await response.json(); }
        catch { throw new Error('服务没有返回有效账户响应。请检查平台 API 连接后重试读取。'); }
      }
      if (id !== sequence.current) return;
      if (!response.ok) {
        const failure = platformErrorSchema.parse(payload);
        if (failure.code === 'UNAUTHORIZED') { setAccount(undefined); setEvents(undefined); if (session) setSession(undefined); }
        throw new Error(`${failure.message} ${failure.recovery} 请求 ${failure.requestId}`);
      }
      if (operation === 'logout') { setAccess(''); setRefresh(''); setAccount(undefined); setEvents(undefined); if (session) setSession(undefined); setStatus('已退出，服务端会话已撤销'); }
      else if (operation === 'refresh') { const next = platformSessionSchema.parse(payload); if (session) setSession(next); else { setAccess(next.accessToken); setRefresh(next.refreshToken); } setAccount(next.account); setStatus('登录态已刷新，旧刷新凭据已失效'); }
      else if (operation === 'audit') { const audit = platformAuditSchema.parse(payload); setEvents(audit.events.map(e => `${e.createdAt} · ${e.action} · ${e.outcome} · ${e.code}`)); setStatus('已读取运营审计'); }
      else { setAccount(platformAccountSchema.parse(payload)); setStatus('账户已读取'); }
    } catch (cause) {
      if (id !== sequence.current) return;
      setError(cause instanceof Error ? cause.message : '服务不可用，请重试。');
      if (session && operation === 'refresh') setSession(undefined);
      setStatus('操作失败，保留输入以便核对；刷新结果未知时重新登录');
    } finally { releaseSession(); if (id === sequence.current) { setBusy(false); controller.current = null; } }
  }
  function cancel() {
    sequence.current++; controller.current?.abort(); controller.current = null; setBusy(false);
    if (session && ['refresh','logout'].includes(activeOperation.current)) setSession(undefined);
    setStatus('已取消等待；服务端可能已处理。先核对会话，刷新结果未知时重新登录。');
  }
  return <section aria-labelledby="platform-account-title" className="panel account-panel">
    <h2 id="platform-account-title">平台账户与权限</h2>
    <p>读取当前账户、刷新登录态及退出。邮箱入口位于上方；四种登录入口使用同一账户服务。</p>
    {!session && <details><summary>会话诊断入口</summary><p>使用已验证登录适配器返回的会话，或本地测试库生成的诊断会话；凭据仅保留在本页内存。</p>
      <div className="account-credentials"><label>访问凭据<input aria-label="访问凭据" type="password" autoComplete="off" value={access} disabled={busy} onChange={e => { setAccess(e.target.value); setAccount(undefined); setEvents(undefined); if (session) setSession(undefined); }} /></label>
      <label>刷新凭据<input aria-label="刷新凭据" type="password" autoComplete="off" value={refresh} disabled={busy} onChange={e => setRefresh(e.target.value)} /></label>
      </div>
    </details>}
    <div className="actions">
      <button disabled={busy || !access} onClick={() => void run('read')}>读取当前账户</button>
      <button disabled={busy || !refresh} onClick={() => void run('refresh')}>刷新登录态</button>
      <button disabled={busy || !access} onClick={() => void run('logout')}>退出平台账户</button>
      <button disabled={busy || !access} onClick={() => void run('audit')}>读取运营审计</button>
      {localBusy && <button onClick={cancel}>取消等待</button>}
    </div>
    <p role="status">{status}</p>
    {error && <div role="alert">{error}<button disabled={busy || !access} onClick={() => void run('read')}>重试读取账户</button></div>}
    {account && <dl aria-label="最后成功读取的账户"><dt>账户</dt><dd>{account.displayName}</dd><dt>用户 ID</dt><dd>{account.userId}</dd><dt>服务端数据范围</dt><dd>{account.tenantId}</dd><dt>状态 / 权限</dt><dd>{account.status === 'active' ? '已启用' : '已停用'} / {account.role === 'user' ? '普通用户' : '运营管理员'}</dd></dl>}
    {events && <ul aria-label="运营审计记录">{events.map((event, i) => <li key={i}>{event}</li>)}</ul>}
  </section>;
}
