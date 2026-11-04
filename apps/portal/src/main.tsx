import {PortalUsagePanel} from './usage-panel.js';
import { ChannelSecretPanel } from './admin/channel-secret-panel.js';
import { PortalOverview } from './portal-overview.js';
import { OperationsPanel } from './admin/operations-panel.js';
import { usePortalSession } from './session.js';
import { createRoot } from 'react-dom/client';
import { ContractInspector, HealthPanel, Shell, GatewayPanel } from '@everyonecode/ui';
import type { Command } from '@everyonecode/contracts';
import '@everyonecode/ui/style.css';
import { AccountPanel } from './account-panel.js';
import { EmailAuthPanel } from './email-auth-panel.js';
import { OAuthPanel } from './oauth-panel.js';
import { WechatPanel, WechatCallbackLanding } from './wechat-panel.js';
import { CatalogPanel } from './admin/catalog-panel.js';
import { PricingAdminPanel } from './admin/pricing-panel.js';
import { LedgerPanel } from './ledger-panel.js';
import { DesktopAuthLanding } from './desktop-auth-landing.js';
async function load(signal: AbortSignal) {
  const response = await fetch('/api/health/ready', { signal });
  if (response.status !== 200 && response.status !== 503) throw new Error('Platform unavailable');
  return response.json();
}
async function inspect(command: Command, signal: AbortSignal) {
  const response = await fetch('/api/contracts/inspect', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(command), signal });
  if (!response.ok) throw new Error('Contract service unavailable');
  return response.json();
}
function PortalApp() {
  const { session, scopeGeneration } = usePortalSession();
  return <Shell subtitle="用户门户与运营后台">
    <nav className="actions" aria-label="门户导航"><a href="#portal-home">用户门户</a><a href="#portal-account">账户管理</a><a href="#portal-billing">余额与账单</a><a href="#portal-models">模型调用</a><a href="#portal-usage">统计与预算</a>{session?.account.role === 'operator' && <a href="#portal-admin">运营后台</a>}</nav>
    <div key={scopeGeneration} id="portal-home"><PortalOverview /></div>
    <div id="portal-account"><EmailAuthPanel /><OAuthPanel /><WechatPanel /></div>
    <div key={'data-'+scopeGeneration}>
      <div id="portal-usage"><PortalUsagePanel /></div><AccountPanel /><div id="portal-billing"><LedgerPanel /></div>
      <div id="portal-models"><GatewayPanel sessionToken={session?.accessToken} /></div>
      {session?.account.role === 'operator' ? <div id="portal-admin"><CatalogPanel /><PricingAdminPanel /><ChannelSecretPanel /><OperationsPanel /></div> : !session && <div><p>运营诊断入口需要管理员会话。</p><CatalogPanel /><PricingAdminPanel /></div>}
    </div>
    <HealthPanel title="平台 API 与数据库" load={load} /><ContractInspector load={inspect} />
  </Shell>;
}
createRoot(document.getElementById('root')!).render(window.location.pathname === '/auth/desktop' ? <DesktopAuthLanding /> : window.location.pathname === '/auth/wechat/callback' ? <WechatCallbackLanding /> : <PortalApp />);
