import { useEffect, useRef, useState } from 'react';
import { parseHealth, type HealthReport } from '@everyonecode/engineering';
import { ErrorNotice } from './error-notice.js';
export { ContractInspector } from './contract-inspector.js';
export { StoragePanel } from './storage-panel.js';
export { RuntimePanel } from './runtime-panel.js';
export { Workbench } from './workbench.js';

const labels = { ready: '运行正常', unavailable: '环境未就绪', failed: '检查失败', passed: '已通过' };
export function HealthPanel({ title, load }: { title: string; load: (signal: AbortSignal) => Promise<unknown> }) {
  const [report, setReport] = useState<HealthReport>();
  const [state, setState] = useState<'idle' | 'running' | 'error' | 'cancelled'>('idle');
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);
  async function refresh() {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setState('running'); setError(''); setReport(undefined);
    try {
      const result = await load(AbortSignal.any([controller.signal, AbortSignal.timeout(7000)]));
      if (controller.signal.aborted || active.current !== controller) return;
      setReport(parseHealth(result)); setState('idle');
    } catch {
      if (controller.signal.aborted || active.current !== controller) return;
      setError('无法完成检查。请确认服务正在运行，然后重试。'); setState('error');
    } finally { if (active.current === controller) active.current = null; }
  }
  useEffect(() => () => active.current?.abort(), []);
  return <section className="panel" aria-label={title}>
    <div className="panel-top"><div><p className="eyebrow">运行诊断</p><h2>{title}</h2></div>
      <button onClick={() => void refresh()} disabled={state === 'running'}>{state === 'running' ? '正在检查…' : state === 'error' ? '重试检查' : '检查运行状态'}</button></div>
    {state === 'running' && <div role="status">正在读取实际运行环境… <button className="secondary" onClick={() => { active.current?.abort(); active.current = null; setState('cancelled'); }}>取消检查</button></div>}
    {state === 'cancelled' && <p role="status">检查已取消，可以重新检查。</p>}
    {error && <ErrorNotice next="确认后台服务正在运行，然后点击重试检查。">{error}</ErrorNotice>}
    {report ? <><p role="status" className={'status ' + report.readiness}>{labels[report.readiness]}</p>
      <ul className="checks">{report.checks.map((c, i) => <li key={i}><strong>{c.name}</strong><span className={c.status}>{labels[c.status]}</span><p>{c.detail}</p></li>)}</ul>
      <p className="muted">检查时间：{new Date(report.checkedAt).toLocaleString('zh-CN')}</p></> : state === 'idle' && <p className="muted">点击检查，读取当前进程的真实状态。</p>}
  </section>;
}

export function Shell({ subtitle, children }: { subtitle: string; children: React.ReactNode }) {
  return <main><header><div className="mark">E</div><div><p className="eyebrow">EveryoneCode</p><h1>{subtitle}</h1></div><span className="version">工程初始化 · 0.1.0</span></header>
    {children}<section className="panel scope"><h2>当前发布范围</h2><p>本次范围为 Windows 客户端、Web、Android 及平台服务；iOS／Apple 功能暂停，历史资料可读取和导出。</p>
      <div className="targets"><span>Web <small>React 项目开发</small></span><span>Android <small>原生环境待验证</small></span><span>iOS <small>本次暂停</small></span></div></section>
    <footer>功能验收和正式发布状态以本版本验收记录为准。</footer></main>;
}
export { ErrorNotice } from './error-notice.js';
export { GatewayPanel } from './gateway-panel.js';

export {StatisticsPanel} from './statistics-panel.js';
