import { useEffect, useRef, useState } from 'react';
import { commandSchema, commandResultSchema, runtimePathKeys, runtimePathValuesSchema, runtimePathsRequestSchema, runtimePathsViewSchema, type RuntimePathsRequest, type RuntimePathsView } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { storageViewSchema } from '@everyonecode/storage/protocol';
import { ErrorNotice } from '@everyonecode/ui';
const labels: Record<typeof runtimePathKeys[number], string> = { EVERYONECODE_FLUTTER_SDK: 'Flutter SDK目录', ANDROID_SDK_ROOT: 'Android SDK目录', ANDROID_HOME: 'Android SDK兼容目录', JAVA_HOME: 'JDK目录', ANDROID_USER_HOME: 'Android用户配置目录', ANDROID_EMULATOR_HOME: 'Android模拟器配置目录', ANDROID_AVD_HOME: 'Android AVD目录' };
export function RuntimePathsPanel({ storage, locked, onDirty }: { storage: () => Promise<unknown>; locked: boolean; onDirty: (value: boolean) => void }) {
  const [view, setView] = useState<RuntimePathsView>(), [values, setValues] = useState<Record<string, string>>({}), [dirty, setDirty] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(''); const active = useRef(false), mounted = useRef(true);
  useEffect(() => { onDirty(dirty); }, [dirty, onDirty]);
  useEffect(() => { void call({ action: 'read' }); return () => { mounted.current = false; onDirty(false); }; }, []);
  const input = () => runtimePathValuesSchema.parse(Object.fromEntries(runtimePathKeys.filter(key => values[key]?.trim()).map(key => [key, values[key]!.trim()])));
  async function call(request: RuntimePathsRequest) {
    if (active.current) return; active.current = true; setBusy(true); setError('');
    try { if (!window.everyonecode?.runtimePaths) throw Error('客户端SDK设置入口不可用，请更新客户端'); const scope = storageViewSchema.parse(await storage()).scope, id = createStableId(); const command = commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, commandId: id, correlation: { requestId: id }, issuedAt: new Date().toISOString(), ...scope, name: 'runtimepaths.execute', payload: runtimePathsRequestSchema.parse(request) }); const result = commandResultSchema.parse(await window.everyonecode.runtimePaths(command)); if (result.commandId !== id || result.correlation.requestId !== id) throw Error('SDK设置响应关联不符，请重新读取'); if (!result.ok) throw Error(result.error.issues?.map(issue => issue.message).join('；') || result.error.message); const next = runtimePathsViewSchema.parse(result.value); if (mounted.current) { setView(next); if (request.action !== 'probe') { setValues({ ...next.values }); setDirty(false); } } }
    catch (failure) { if (mounted.current) setError(failure instanceof Error ? failure.message : 'SDK设置操作失败，请读取已保存配置核对'); } finally { active.current = false; if (mounted.current) setBusy(false); }
  }
  function invoke(action: 'probe' | 'save' | 'clear') { try { if (action === 'clear') void call({ action, expectedHash: view!.hash }); else if (action === 'save') void call({ action, expectedHash: view!.hash, values: input() }); else void call({ action, values: input() }); } catch (failure) { setError(String(failure)); } }
  return <details aria-label="客户端SDK路径设置"><summary>客户端SDK路径设置</summary><p>配置仅保存在本客户端资料目录，不读取项目.env或修改系统环境。保存和清除在正常退出并重启后生效；当前任务继续运行。</p>
    {error && <ErrorNotice next="核对绝对目录与必要工具，保留草稿并重新读取已保存配置；不要覆盖其他窗口的修改。">{error}</ErrorNotice>}
    {view?.issue && <p role="alert">{view.issue}</p>}<p role="status" aria-label="SDK设置状态">{busy ? '正在核对SDK路径…' : view?.message ?? '尚未读取SDK设置'}</p>
    {view?.restartRequired && <p role="alert">SDK设置已改变，正常退出并重启客户端后生效。先保存资料并处理活动任务，不会自动停止或重载。</p>}
    {runtimePathKeys.map(key => <label key={key}>{labels[key]}<input aria-label={labels[key]} value={values[key] ?? ''} disabled={busy || locked} placeholder="留空使用已有系统环境" onChange={event => { setValues(previous => ({ ...previous, [key]: event.target.value })); setDirty(true); }} /></label>)}
    <button className="secondary" disabled={busy || locked || dirty} onClick={() => void call({ action: 'read' })}>读取SDK设置</button><button disabled={busy || locked} onClick={() => invoke('probe')}>探测SDK路径</button><button disabled={busy || locked || !dirty || !view} onClick={() => invoke('save')}>保存SDK路径（重启生效）</button><button className="secondary" disabled={busy || locked || dirty || !view} onClick={() => invoke('clear')}>清除已保存SDK路径</button>
    {view?.checks.length ? <ul aria-label="SDK路径探测结果">{view.checks.map(check => <li key={check.key}>{labels[check.key]} · {check.state === 'available' ? '可用' : '缺失或探测失败'} · {check.message}</li>)}</ul> : null}
    <details><summary>本次启动采用的SDK路径</summary><ul>{runtimePathKeys.filter(key => view?.active[key]).map(key => <li key={key}>{labels[key]}：{view!.active[key]}</li>)}</ul><p>工具存在或版本探测成功不代表设备、许可证、原生运行和构建验收通过。</p></details>
  </details>;
}
