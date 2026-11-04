import { useEffect, useState } from 'react';
import { commandResultSchema, type Command, type EntityRef } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { storageViewSchema } from '@everyonecode/storage/protocol';
import { authoringCommand, viewSchema, type AuthoringView } from '@everyonecode/api-authoring/protocol';
import { providerCommand, responseSchema, type ProviderView } from '@everyonecode/providers/protocol';
import { type ContextSnapshot } from '@everyonecode/context/protocol';
import { ContextPanel } from '../context/context-panel.js';
const stateLabel: Record<string, string> = { waiting_input: '待补充信息', prepared: '范围已冻结', running: '模型生成中', review: '待审阅', invalid: '输出校验未通过', drafting: '正在建立变更集', drafted: '变更集待应用', applying: '正在应用', applied: '已应用，运行验收另列', unknown: '结果待核对', failed: '失败或已恢复', cancelled: '已取消' };
export function AuthoringPanel({ storage, execute, context, providers, locked, onDirty }: {
    storage: () => Promise<unknown>;
    execute: (c: Command) => Promise<unknown>;
    context: (c: Command) => Promise<unknown>;
    providers: (c: Command) => Promise<unknown>;
    locked: boolean;
    onDirty: (v: boolean) => void;
}) {
    const [view, setView] = useState<AuthoringView>(), [models, setModels] = useState<ProviderView>(), [model, setModel] = useState(''), [anchorId, setAnchor] = useState(''), [featureId, setFeature] = useState(''), [operation, setOperation] = useState('add'), [location, setLocation] = useState('anchor'), [position, setPosition] = useState('after'), [prefix, setPrefix] = useState('/api'), [method, setMethod] = useState('GET'), [route, setRoute] = useState('/api/'), [files, setFiles] = useState(''), [rules, setRules] = useState(''), [auth, setAuth] = useState(''), [data, setData] = useState(''), [compatibility, setCompatibility] = useState(''), [targets, setTargets] = useState<string[]>([]), [materials, setMaterials] = useState<string[]>([]), [strategies, setStrategies] = useState<Record<string, {
        strategy: string;
        detail: string;
    }>>({}), [fixed, setFixed] = useState<ContextSnapshot>(), [raw, setRaw] = useState(''), [checks, setChecks] = useState('[]'), [busy, setBusy] = useState(false), [cancelling, setCancelling] = useState(false), [editing, setEditing] = useState(false), [error, setError] = useState('');
    const current = view?.current, anchor = view?.api.entries.find(e => e.ref.stableId === anchorId), feature = view?.features.find(f => f.ref.stableId === featureId), running = current?.state === 'running';
    useEffect(() => { onDirty(editing || busy || cancelling || !!running); }, [editing, busy, cancelling, running]);
    useEffect(() => () => onDirty(false), []);
    async function request(payload: unknown) { const scope = storageViewSchema.parse(await storage()).scope, c = authoringCommand(scope, payload); let timeout: ReturnType<typeof setTimeout> | undefined; const result = commandResultSchema.parse(await Promise.race([execute(c), new Promise<never>((_, reject) => { timeout = setTimeout(() => reject(Error('响应超时，先读取原记录/变更集核对，不能盲目重试')), 120000); })]).finally(() => clearTimeout(timeout))); if (result.commandId !== c.commandId || result.correlation.requestId !== c.correlation.requestId)
        throw Error('响应关联不匹配'); if (!result.ok)
        throw Error(result.error.issues?.map(i => i.message).join('；') || result.error.message); const v = viewSchema.parse(result.value); if (JSON.stringify(v.scope) !== JSON.stringify(scope) || JSON.stringify(storageViewSchema.parse(await storage()).scope) !== JSON.stringify(scope))
        throw Error('项目范围已变化，保留草稿返回原项目'); setView(v); if (v.current && !editing)
        setRaw(v.current.raw); return v; }
    async function act(f: () => Promise<unknown>) { setBusy(true); setError(''); try {
        await f();
    }
    catch (e) {
        setError(String(e));
    }
    finally {
        setBusy(false);
    } }
    async function read() { const v = await request({ action: 'read', ...(current ? { id: current.id } : {}) }); const c = providerCommand(v.scope, { action: 'list' }), r = commandResultSchema.parse(await providers(c)); if (!r.ok || r.commandId !== c.commandId)
        throw Error('无法读取模型配置'); setModels(responseSchema.parse(r.value).view); }
    async function cancel() { setCancelling(true); setError(''); try {
        const latest = await request({ action: 'read', id: current!.id });
        await request({ action: 'cancel', id: latest.current!.id, expectedVersion: latest.current!.version });
    } catch (e) { setError(String(e)); } finally { setCancelling(false); } }
    useEffect(() => { if (!running || busy)
        return; const timer = setInterval(() => void act(() => request({ action: 'read', id: current.id })), 2000); return () => clearInterval(timer); }, [running, busy, current?.id]);
    const control = (action: string, extra: object = {}) => request({ action, id: current!.id, expectedVersion: current!.version, ...extra });
    const instruction = [operation + ' ' + method + ' ' + route, rules, auth, data, compatibility].join('\n');
    const callDependencies = anchor ? view?.api.calls.filter(c => c.candidates.includes(anchor.ref.stableId) || c.state === 'dynamic' || c.state === 'unsupported').map(c => ({ key: 'call:' + c.call.key, description: c.call.platform + ' ' + c.call.source.path + ' ' + c.call.owner })) ?? [] : [];
    const dependencies = [...new Map([...(current?.intent.anchorId === anchorId ? current.dependencies : []), ...callDependencies].map(d => [d.key, d])).values()];
    const change = (f: () => void) => { f(); setEditing(true); setFixed(undefined); };
    return <section aria-label="接口增删与调用界面" className="panel api-authoring-panel"><h3>接口增删与调用界面</h3><p>选择真实模块/文件中的直接 Fastify 路由作为定位锚点。组前缀属于所选服务；插件路由暂需适配。清单排序仅影响显示。资料、鉴权和数据迁移方案随差异审阅，运行验收分别记录。</p>
 <button disabled={busy} onClick={() => void act(read)}>读取接口变更与模型</button><p role="status">{busy ? '正在核对来源与持久结果…' : view?.message}</p>{error && <p role="alert">{error}。草稿保留；先读取原请求和变更集，应用中断使用恢复入口。</p>}
 <label>历史接口变更<select aria-label="历史接口变更" value={current?.id ?? ''} disabled={busy} onChange={e => void act(() => request({ action: 'read', id: e.target.value }))}><option value="">选择历史记录</option>{view?.catalog.map(r => <option key={r.id} value={r.id}>{r.name} · {r.state}</option>)}</select></label>
 <details open={!current}><summary>新的指定位置变更</summary><fieldset disabled={locked || busy || running}>
 <label>操作<select aria-label="接口变更操作" value={operation} onChange={e => change(() => { setOperation(e.target.value); if (anchor && e.target.value !== 'add') {
        setRoute(anchor.definition.route);
        setMethod(anchor.definition.method);
    } })}><option value="add">新增接口</option><option value="extend">扩展所选接口</option><option value="delete">删除所选接口</option><option value="client">由接口生成调用界面</option></select></label>
 <label>定位方式<select aria-label="接口定位方式" value={location} onChange={e => change(() => setLocation(e.target.value))}>{[['module', '模块'], ['file', '文件'], ['group', '路由组'], ['anchor', '源码锚点'], ['list', '接口清单位置']].map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></label>
 <label>实际源码锚点<select aria-label="接口源码锚点" value={anchorId} onChange={e => change(() => { setAnchor(e.target.value); const a = view!.api.entries.find(a => a.ref.stableId === e.target.value)!; setFiles(a.definition.source.path); if (operation !== 'add') {
        setRoute(a.definition.route);
        setMethod(a.definition.method);
    } })}><option value="">选择模块 / 文件 / 服务 / 接口</option>{view?.api.entries.filter(e => e.state === 'current').map(e => <option key={e.ref.stableId} value={e.ref.stableId}>{e.definition.source.path} · {e.definition.server} · {e.definition.method} {e.definition.route}</option>)}</select></label>
 {anchor && <pre aria-label="接口锚点证据">{anchor.definition.source.path} · {anchor.definition.source.anchor} · SHA256 {anchor.definition.source.revision}</pre>}
 <label>源码位置<select aria-label="接口插入方向" value={position} onChange={e => change(() => setPosition(e.target.value))}><option value="before">锚点之前</option><option value="after">锚点之后</option></select></label>
 <label>组前缀<input aria-label="接口路由组" value={prefix} onChange={e => change(() => setPrefix(e.target.value))}/></label><label>HTTP 方法<select aria-label="新接口方法" value={method} onChange={e => change(() => setMethod(e.target.value))}>{['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].map(m => <option key={m}>{m}</option>)}</select></label><label>路由<input aria-label="新接口路径" value={route} onChange={e => change(() => setRoute(e.target.value))}/></label>
 <label>功能分类<select aria-label="接口变更功能分类" value={featureId} onChange={e => change(() => setFeature(e.target.value))}><option value="">选择已有功能</option>{view?.features.map(e => <option key={e.ref.stableId} value={e.ref.stableId}>{e.name}</option>)}</select></label>
 {[['业务规则', rules, setRules], ['鉴权规则', auth, setAuth], ['数据结构与迁移策略', data, setData], ['兼容与外部消费者', compatibility, setCompatibility], ['审核文件（每行一条）', files, setFiles]].map(([label, value, setter]) => <label key={label as string}>{label as string}<textarea aria-label={'接口' + label} value={value as string} onChange={e => change(() => (setter as (s: string) => void)(e.target.value))}/></label>)}
 <div>调用界面目标{['web', 'android', 'ios'].map(t => <label key={t}><input aria-label={'接口目标 ' + t} type="checkbox" checked={targets.includes(t)} onChange={e => change(() => setTargets(e.target.checked ? [...targets, t] : targets.filter(x => x !== t)))}/>{t}</label>)}</div>
 <label>同步资料<select multiple aria-label="接口同步资料" value={materials} onChange={e => change(() => setMaterials([...e.target.selectedOptions].map(o => o.value)))}>{view?.materials.map(e => <option key={e.ref.stableId} value={e.ref.stableId}>{e.name} · {e.ref.kind}</option>)}</select></label>
 {operation === 'delete' && <div aria-label="删除接口调用依赖">{dependencies.map(d => <div key={d.key}><p>{d.description}</p><select aria-label={'依赖方案 ' + d.key} value={strategies[d.key]?.strategy ?? ''} onChange={e => change(() => setStrategies({ ...strategies, [d.key]: { strategy: e.target.value, detail: strategies[d.key]?.detail ?? '' } }))}><option value="">尚未处理</option><option value="replace">替代接口</option><option value="migrate">迁移调用</option><option value="remove">同步删除调用</option></select><input aria-label={'依赖说明 ' + d.key} value={strategies[d.key]?.detail ?? ''} onChange={e => change(() => setStrategies({ ...strategies, [d.key]: { strategy: strategies[d.key]?.strategy ?? '', detail: e.target.value } }))}/></div>)}</div>}
 <label>生成模型<select aria-label="接口生成模型" value={model} onChange={e => change(() => setModel(e.target.value))}><option value="">选择渠道 / 模型</option>{models?.models.map(m => <option key={m.ref.stableId} value={m.ref.stableId}>{models.providers.find(p => p.ref.stableId === m.model.providerId)?.name} / {m.name}</option>)}</select></label></fieldset>
 <ContextPanel instruction={instruction} selectedObject={feature?.ref as EntityRef | undefined} storage={storage} execute={context} onReady={setFixed} locked={locked || busy || !!running}/>
 <button disabled={locked || busy || running || !fixed || !feature || !anchor || !model} onClick={() => void act(async () => { await request({ action: 'prepare', id: createStableId(), contextId: fixed!.id, model: models!.models.find(m => m.ref.stableId === model)!.model, intent: { operation, location, anchorId, position, prefix, method, route, feature: feature!.ref, targets, rules, auth, data, compatibility, files: files.split(/\r?\n/).filter(Boolean), materials: materials.map(id => view!.materials.find(m => m.ref.stableId === id)!.ref), resolutions: Object.entries(strategies).filter(([, v]) => v.strategy && v.detail).map(([dependency, v]) => ({ dependency, ...v })) } }); setEditing(false); })}>冻结接口变更范围</button></details>
 {current && <><p>记录 {current.id} · v{current.version} · {stateLabel[current.state]}</p><details><summary>已冻结位置、规则、调用方与资料</summary><pre>{JSON.stringify({ intent: current.intent, dependencies: current.dependencies, contextId: current.contextId, contextHash: current.contextHash }, null, 2)}</pre></details>
  <button disabled={locked || busy || current.state !== 'prepared'} onClick={() => void act(() => control('generate'))}>发送真实模型生成</button><button disabled={cancelling || !running && current.state !== 'prepared' && current.state !== 'applying' && !(busy && current.state === 'drafted')} onClick={() => void cancel()}>取消接口生成或应用</button>
 <label>实际模型输出 / 用户修订<textarea aria-label="接口变更输出" value={editing ? raw : current.raw} onChange={e => { setRaw(e.target.value); setEditing(true); }}/></label><button disabled={busy || !['review', 'invalid'].includes(current.state)} onClick={() => void act(async () => { await control('correct', { raw }); setEditing(false); })}>校验接口输出修订</button>
 <details><summary>受控验证命令（高级）</summary><label>检查列表<textarea aria-label="接口变更验证命令" value={checks} onChange={e => setChecks(e.target.value)}/></label></details><button disabled={locked || busy || current.state !== 'review'} onClick={() => void act(() => control('draft', { checks: JSON.parse(checks) }))}>建立接口变更集</button>
 {view?.changes && <><p aria-label="接口变更结果">{view.changes.phase} · {view.changes.message}</p>{view.changes.items.map(i => <details key={i.id}><summary>{i.label}</summary><pre>{i.before}</pre><pre>{i.after}</pre></details>)}<button disabled={locked || busy || current.state !== 'drafted'} onClick={() => void act(() => control('apply'))}>应用已审阅接口变更</button><button disabled={locked || busy || view.changes.phase !== 'applied'} onClick={() => void act(() => control('undo'))}>撤销接口变更</button><button disabled={locked || busy} onClick={() => void act(() => control('recover'))}>恢复中断接口变更</button></>}
 </>}
 </section>;
}
