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
createRoot(document.getElementById('root')!).render(window.location.pathname === '/auth/desktop' ? <DesktopAuthLanding /> : window.location.pathname === '/auth/wechat/callback' ? <WechatCallbackLanding /> : <Shell subtitle="平台服务"><EmailAuthPanel /><OAuthPanel /><WechatPanel /><AccountPanel /><CatalogPanel /><PricingAdminPanel /><LedgerPanel /><GatewayPanel /><HealthPanel title="平台 API 与数据库" load={load} /><ContractInspector load={inspect} /></Shell>);
