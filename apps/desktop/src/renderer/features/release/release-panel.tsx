import { useState } from 'react';
import { releaseViewSchema, type ReleaseView } from '../../../node/release-protocol.js';
function migrationSummary(raw?: string) {
  if (!raw) return '迁移状态尚未取得；保留现有资料';
  try {
    const value = JSON.parse(raw);
    const states: Record<string, string> = { ready: '资料已就绪', migrating: '正在迁移，请等待完成', recovered: '中断迁移已恢复', failed: '迁移失败，请保留原库与恢复副本' };
    return `${states[value.state] ?? '迁移状态待核对'} · 资料格式 v${value.to} · 最近迁移 v${value.from} → v${value.to}${value.backup ? ' · 恢复副本：' + value.backup : ''}`;
  } catch { return '迁移摘要不可解析；保留副本并重新读取'; }
}

export function ReleasePanel() {
  const [view, setView] = useState<ReleaseView>(); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  async function run(action: 'status' | 'select-update' | 'install-update' | 'export-diagnostics') {
    setBusy(true); setError('');
    try { if (!window.everyonecode) throw Error('桌面服务不可用'); setView(releaseViewSchema.parse(await window.everyonecode.release({ action }))); }
    catch (e) { setError(e instanceof Error ? e.message : '操作失败；保留当前版本和资料，重新读取状态'); }
    finally { setBusy(false); }
  }
  return <section aria-label="客户端更新与恢复" className="panel">
    <h2>客户端更新与恢复</h2>
    <p>Windows 11 x64 · 更新和卸载保留本地资料与项目源码。内部包须核对来源后安装。</p>
    <div className="storage-actions"><button disabled={busy} onClick={() => void run('status')}>读取更新与恢复状态</button><button disabled={busy} onClick={() => void run('select-update')}>选择本地更新清单</button><button disabled={busy || !view?.update} onClick={() => void run('install-update')}>备份并退出安装更新</button><button disabled={busy} onClick={() => void run('export-diagnostics')}>导出脱敏诊断</button></div>
    <p role="status">{busy ? '正在核对版本、已保存资料和任务状态…' : view?.message ?? '读取当前版本、迁移副本和中断任务；不自动重放远程请求。'}</p>
    {error && <p role="alert">{error}</p>}
    {view && <><dl style={{ overflowWrap: 'anywhere' }}><dt>当前版本</dt><dd>{view.version} · {view.packaged ? '安装版本' : '开发版本'}</dd><dt>资料目录</dt><dd>{view.userData}</dd><dt>上次退出</dt><dd>{view.interrupted ? '检测到中断；已读取最后提交状态，请核对未完成任务' : '未检测到未完成退出'}</dd><dt>迁移与备份</dt><dd>{migrationSummary(view.migration)}</dd><dt>资料修订</dt><dd>{view.revision ?? '未知'}</dd></dl>
    {view.update && <p>待安装 {view.update.version} · {view.update.bytes} 字节 · {view.update.signing}<br />SHA256 {view.update.sha256}</p>}
    {view.installation && <div role={view.installation.state === 'failed' || view.installation.state === 'unknown' ? 'alert' : 'status'}><h3>上次更新 · {view.installation.version}</h3><p>{view.installation.message}</p></div>}
    {view.diagnosticPath && <p>诊断已保存：{view.diagnosticPath}</p>}
    <h3>需要核对的后台任务</h3>{view.recoveryJobs.length ? <ul>{view.recoveryJobs.map(j => <li key={j.id}>{j.id} · {j.state} · {j.recovery}</li>)}</ul> : <p>当前项目没有待核对任务；未知远程结果不会自动重试。</p>}
    <p>代码或资料中断变更请进入“变更集”核对完整快照；更新失败保留旧安装包、资料目录及迁移副本。</p></>}
  </section>;
}
