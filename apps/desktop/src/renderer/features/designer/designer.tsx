import { useEffect, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent, type PointerEvent } from 'react';
import { parseJson, type JsonValue } from '@everyonecode/contracts';
import { type DesignDocument, type DesignNode } from '@everyonecode/design-schema';
import { canContain, editDesign, parentOf, presets, type DesignEdit, type Preset } from '@everyonecode/design-engine/editor';
import { componentInstances, componentReferences } from '@everyonecode/design-engine/protocol';
import './designer.css';

type Mode = 'design' | 'select' | 'run';
const labels: Record<Preset, string> = { container: '容器', text: '文字', button: '按钮', input: '输入框', form: '表单', list: '列表', dialog: '弹窗' };
const sizes = { phone: 360, tablet: 768, desktop: 1100 };
function map(value: JsonValue | undefined): Record<string, JsonValue> { return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; }
function valueAt(value: JsonValue | undefined, path: string[]): JsonValue | undefined { for (const key of path) { const fields = map(value); if (!Object.hasOwn(fields, key)) return undefined; value = fields[key]; } return value; }
function display(value: JsonValue | undefined) { return typeof value === 'string' ? value : value === undefined ? '' : JSON.stringify(value); }
function color(value: JsonValue | undefined) { return typeof value === 'string' && /^(#[0-9a-f]{3,8}|[a-z]{1,20})$/i.test(value) ? value : undefined; }

export function Designer({ onInspect, onRename, design, disabled, change, persistedUndo, persistedRedo, canUndo, canRedo, dirty }: { onRename?: (id: DesignDocument['nodes'][number]['id'], name: string) => void; onInspect?: (id: DesignDocument['nodes'][number]['id']) => void; design: DesignDocument; disabled: boolean; change: (design: DesignDocument) => void;
  persistedUndo: () => void; persistedRedo: () => void; canUndo: boolean; canRedo: boolean; dirty: boolean }) {
  const [mode, setMode] = useState<Mode>('design'); const [scene, setScene] = useState(design.pages[0]?.id as string ?? '');
  const [selected, setSelected] = useState(design.pages[0]?.rootNodeId as string ?? '');
  const [undo, setUndo] = useState<DesignDocument[]>([]); const [redo, setRedo] = useState<DesignDocument[]>([]);
  const [error, setError] = useState(''); const [message, setMessage] = useState('从组件库拖入画布，或选择容器后点击添加。');
  const [viewport, setViewport] = useState<keyof typeof sizes>('phone');
  const [pageName, setPageName] = useState(design.pages[0]?.name ?? '新页面'); const [route, setRoute] = useState(design.pages[0]?.route ?? '/new');
  const [stateName, setStateName] = useState('表单状态'); const [initial, setInitial] = useState('""');
  const [eventTrigger, setEventTrigger] = useState<'activate' | 'change' | 'submit'>('activate'); const [eventAction, setEventAction] = useState<'navigate' | 'set-state' | 'submit'>('navigate');
  const [eventTarget, setEventTarget] = useState(''); const [payload, setPayload] = useState('""'); const [bindingState, setBindingState] = useState(''); const [bindingProperty, setBindingProperty] = useState('value'); const [bindingPath, setBindingPath] = useState('');
  const [moveParent, setMoveParent] = useState(''); const [componentName, setComponentName] = useState('共享组件');
  const [values, setValues] = useState<Record<string, JsonValue>>({}); const [logs, setLogs] = useState<string[]>([]); const [submitted, setSubmitted] = useState(0);
  const [dragLabel, setDragLabel] = useState('');
  const [syncName,setSyncName]=useState(true),[renameDraft,setRenameDraft]=useState<string>();
  useEffect(()=>setRenameDraft(undefined),[selected,design.ref.version]);
  const pointerDrag = useRef<{ preset?: Preset; id?: string; x: number; y: number; moved: boolean } | null>(null); const suppressClick = useRef(false);
  const currentPage = design.pages.find(p => p.id === scene); const currentTemplate = design.components.find(c => c.nodeId === scene);
  useEffect(() => { setPageName(currentPage?.name ?? '新页面'); setRoute(currentPage?.route ?? '/new'); }, [currentPage?.id, currentPage?.name, currentPage?.route]);
  const rootId = currentPage?.rootNodeId ?? currentTemplate?.nodeId ?? design.pages[0]?.rootNodeId;
  const node = design.nodes.find(n => n.id === selected); const editable = !disabled && mode === 'design';
  const target = node && canContain(node) ? node.id : node ? parentOf(design, node.id)?.id : rootId;
  const nodes = new Map(design.nodes.map(n => [n.id as string, n]));
  const readState = (id: string) => Object.hasOwn(values, id) ? values[id] : design.states.find(s => s.id === id)?.initial;
  function apply(edit: DesignEdit) {
    if (!editable) return;
    try {
      const next = editDesign(design, edit); setUndo(old => [...old, design].slice(-100)); setRedo([]); change(next.design);
      if (next.selectedId) setSelected(next.selectedId); if (next.pageId) setScene(next.pageId); setError(''); setMessage('画布草稿已更新；保存设计事务后写入持久历史。');
    } catch (error) { setError(String(error) + '；原结构保留，请调整目标或先解除引用。'); }
  }
  function update(next: DesignNode) { apply({ action: 'update', node: next }); }
  function startPointer(event: PointerEvent, value: { preset?: Preset; id?: string }) {
    if (!editable || event.button !== 0) return; event.stopPropagation(); pointerDrag.current = { ...value, x: event.clientX, y: event.clientY, moved: false };
  }
  // Pointer drag avoids the OS/native drag loop and works in isolated Electron renderers.
  useEffect(() => {
    function move(event: globalThis.PointerEvent) { const drag = pointerDrag.current; if (!drag || drag.moved || Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 5) return; drag.moved = true; setDragLabel(drag.preset ? labels[drag.preset] : '元素'); }
    function release(event: globalThis.PointerEvent) {
      const drag = pointerDrag.current; pointerDrag.current = null; setDragLabel(''); if (!drag?.moved || !editable) return;
      suppressClick.current = true; window.setTimeout(() => { suppressClick.current = false; }, 0);
      const at = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-node-id]');
      // A drop must belong to this canvas; another panel/window cannot supply a node ID.
      if (!at?.closest('[aria-label="设计画布"]') || at.closest('[data-occurrence]')?.getAttribute('data-occurrence') !== 'definition') { setMessage('拖放已取消；请放入当前画布的定义容器'); return; }
      const destination = design.nodes.find(n => n.id === at.dataset.nodeId); const parent = destination && (canContain(destination) ? destination : parentOf(design, destination.id));
      if (!parent) { setError('目标没有可嵌套的容器；设计未改变'); return; }
      if (drag.preset) apply({ action: 'insert', parentId: parent.id, preset: drag.preset });
      else if (drag.id) apply({ action: 'move', id: drag.id as DesignNode['id'], parentId: parent.id, index: parent.children.length - (parent.children.includes(drag.id as DesignNode['id']) ? 1 : 0) });
    }
    function cancel() { pointerDrag.current = null; setDragLabel(''); }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', release); window.addEventListener('pointercancel', cancel); window.addEventListener('blur', cancel);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', release); window.removeEventListener('pointercancel', cancel); window.removeEventListener('blur', cancel); };
  }, [design, editable]);
  function prop(key: string, value: JsonValue) { if (node) update({ ...node, props: { ...node.props, [key]: value } }); }
  function history(action: 'undo' | 'redo') {
    if (!editable) return; const from = action === 'undo' ? undo : redo; const previous = from.at(-1);
    if (!previous) { if (!dirty) (action === 'undo' ? persistedUndo : persistedRedo)(); return; }
    if (action === 'undo') { setUndo(from.slice(0, -1)); setRedo(old => [...old, design].slice(-100)); } else { setRedo(from.slice(0, -1)); setUndo(old => [...old, design].slice(-100)); }
    change(previous); if (!previous.nodes.some(n => n.id === selected)) setSelected(previous.pages[0]!.rootNodeId);
    if (!previous.pages.some(p => p.id === scene) && !previous.components.some(c => c.nodeId === scene)) setScene(previous.pages[0]!.id);
    setError(''); setMessage(action === 'undo' ? '已撤销画布草稿；保存后持久化' : '已重做画布草稿；保存后持久化');
  }
  function reorder(direction: number) {
    if (!node) return; const parent = parentOf(design, node.id); if (!parent) return; const index = parent.children.indexOf(node.id) + direction;
    if (index >= 0 && index < parent.children.length) apply({ action: 'move', id: node.id, parentId: parent.id, index });
  }
  function key(event: KeyboardEvent) {
    if ((event.target as HTMLElement).closest('input,textarea,select,button') || !editable) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') { event.preventDefault(); history(event.shiftKey ? 'redo' : 'undo'); }
    else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'd' && node) { event.preventDefault(); apply({ action: 'duplicate', id: node.id }); }
    else if (event.key === 'Delete' && node) { event.preventDefault(); apply({ action: 'remove', id: node.id }); }
    else if (event.altKey && ['ArrowUp', 'ArrowDown'].includes(event.key)) { event.preventDefault(); reorder(event.key === 'ArrowUp' ? -1 : 1); }
  }
  function drop(event: DragEvent, parentId: string) {
    event.preventDefault(); event.stopPropagation(); if (!editable) return;
    try {
      const input = JSON.parse(event.dataTransfer.getData('application/x-everyonecode-design'));
      if (input.owner !== design.ref.stableId) throw new Error('拖放来源不是当前设计');
      if (input.preset) apply({ action: 'insert', parentId: parentId as DesignNode['id'], preset: input.preset });
      else { const parent = nodes.get(parentId)!; apply({ action: 'move', id: input.id, parentId: parent.id, index: parent.children.length - (parent.children.includes(input.id) ? 1 : 0) }); }
    } catch (error) { setError(String(error) + '；拖放没有改变设计'); }
  }
  function simulate(n: DesignNode, trigger: 'activate' | 'change' | 'submit') {
    if (mode !== 'run') return;
    for (const event of n.events.filter(e => e.trigger === trigger)) {
      if (event.action === 'navigate') { setScene(event.targetId!); setLogs(old => [...old, '模拟跳转 → ' + design.pages.find(p => p.id === event.targetId)?.route].slice(-30)); }
      else if (event.action === 'set-state' && event.payload !== undefined) setValues(old => ({ ...old, [event.targetId!]: event.payload! }));
      else if (event.action === 'submit') { setSubmitted(old => old + 1); setLogs(old => [...old, '模拟提交；没有发送后端请求'].slice(-30)); }
      else setLogs(old => [...old, '此事件没有可用的模拟执行器'].slice(-30));
    }
  }
  function renderNode(id: string, occurrence = '', overrides: NonNullable<DesignNode['instance']>['overrides'] = [], insertion?: string): React.ReactNode {
    const n = nodes.get(id)!; const override = overrides.find(o => o.nodeId === id); const props = { ...n.props, ...override?.props };
    const unsupportedBindings = n.bindings.filter(binding => !['value', 'text', 'disabled', 'visible', 'items', 'open'].includes(binding.property));
    for (const binding of n.bindings.filter(binding => !unsupportedBindings.includes(binding))) { const value = valueAt(readState(binding.stateId), binding.path); if (value !== undefined) props[binding.property] = value; }
    const web = map(n.platformExtensions.web?.responsive); const responsive = design.target === 'web' ? map(web[viewport]) : {};
    const axis = responsive.axis ?? n.layout.axis; const gap = responsive.gap ?? n.layout.gap; const align = responsive.align ?? n.layout.align;
    const styleData = map(props.style); const detail = n.layout.detail ?? {};
    const css: CSSProperties = { display: n.layout.mode === 'grid' ? 'grid' : 'flex', flexDirection: axis === 'horizontal' ? 'row' : 'column', gap: typeof gap === 'number' ? gap : 12,
      alignItems: ({ start: 'flex-start', end: 'flex-end', center: 'center', stretch: 'stretch' })[String(align)] ?? 'stretch',
      width: typeof responsive.width === 'number' ? responsive.width : n.layout.width, height: typeof responsive.height === 'number' ? responsive.height : n.layout.height,
      gridTemplateColumns: n.layout.mode === 'grid' ? `repeat(${typeof detail.columns === 'number' ? Math.min(12, Math.max(1, detail.columns)) : 2}, minmax(0,1fr))` : undefined,
      position: 'relative', left: n.layout.mode === 'absolute' && typeof detail.x === 'number' ? detail.x : undefined, top: n.layout.mode === 'absolute' && typeof detail.y === 'number' ? detail.y : undefined,
      color: color(styleData.color), backgroundColor: color(styleData.background), padding: typeof styleData.padding === 'number' ? Math.min(200, Math.max(0, styleData.padding)) : undefined,
      fontSize: typeof styleData.fontSize === 'number' ? Math.min(200, Math.max(6, styleData.fontSize)) : undefined, borderRadius: typeof styleData.radius === 'number' ? Math.min(200, Math.max(0, styleData.radius)) : undefined };
    const selectedId = insertion ?? n.id; const running = mode === 'run';
    const children = n.children.map(child => renderNode(child, occurrence, overrides, insertion));
    let content: React.ReactNode;
    if (n.instance) content = <><small>共享实例：{n.name} · 模板 {n.instance.componentId}</small>{renderNode(n.instance.componentId, occurrence + '/' + n.id, n.instance.overrides, insertion ?? n.id)}</>;
    else if (n.kind === 'text') content = <span>{Object.hasOwn(props, 'text') ? display(props.text) : n.name}</span>;
    else if (n.kind === 'button') content = <button type={running && props.submitButton === true ? 'submit' : 'button'} disabled={props.disabled === true} onClick={e => { if (running) { e.stopPropagation(); simulate(n, 'activate'); } }}>{Object.hasOwn(props, 'text') ? display(props.text) : n.name}</button>;
    else if (n.kind === 'input') content = <label>{n.name}<input aria-label={'画布输入 ' + n.name} type={['text', 'email', 'password', 'number'].includes(String(props.inputType)) ? String(props.inputType) : 'text'}
      readOnly={!running} required={running && props.required === true} minLength={typeof props.minLength === 'number' ? props.minLength : undefined} disabled={props.disabled === true}
      placeholder={display(props.placeholder)} value={display(Object.hasOwn(values, occurrence + '/' + n.id) ? values[occurrence + '/' + n.id] : props.value)} onChange={e => {
        const value = e.target.value; setValues(old => ({ ...old, [occurrence + '/' + n.id]: value, ...Object.fromEntries(n.bindings.filter(b => b.property === 'value' && b.path.length === 0).map(b => [b.stateId, value])) })); simulate(n, 'change');
      }} /></label>;
    else if (n.kind === 'list') {
      const items = Array.isArray(props.items) ? props.items.slice(0, 100) : [];
      content = <><small>模拟列表 · 选择的是模板，行是模拟实例{Array.isArray(props.items) && props.items.length > 100 ? ` · 展示前100行，共${props.items.length}行` : ''}</small>{items.map((item, index) => <div className="designer-list-row" key={index} data-list-occurrence={n.id + ':' + index}>{display(item)}{n.children.map(child => renderNode(child, occurrence + '/row:' + index, overrides, insertion))}</div>)}{!items.length && <div>无模拟数据{children}</div>}</>;
    } else if (props.role === 'form') content = <form onSubmit={e => { e.preventDefault(); e.stopPropagation(); if (running) simulate(n, 'submit'); }}><small>表单 · {running ? '模拟校验/提交' : '选择不会提交'}</small>{children}</form>;
    else if (props.role === 'dialog') content = <div className="designer-dialog" role="group" aria-label={'设计弹窗 ' + n.name}><strong>{display(props.title) || n.name}</strong>{children}</div>;
    else if (n.kind === 'custom' || n.layout.mode === 'custom') content = <div>此自定义结构没有可视化渲染器；原语义保留{children}</div>;
    else content = children.length ? children : <span className="designer-empty">{n.name} · 拖入组件</span>;
    const hidden = props.visible === false || props.role === 'dialog' && props.open === false;
    if (hidden && running) return null;
    return <div key={occurrence + '/' + n.id} data-node-id={n.id} data-occurrence={occurrence || 'definition'} data-selected={selectedId === selected} data-hidden={hidden}
      className={'designer-node designer-' + n.kind} style={css} tabIndex={running ? -1 : 0} aria-label={'画布元素 ' + n.name}
      draggable={false} onPointerDown={e => { if (!insertion && parentOf(design, n.id) && !(e.target as HTMLElement).closest('input,button,textarea,select')) startPointer(e, { id: n.id }); }}
      onDragOver={e => { if (editable && canContain(n) && !insertion) { e.preventDefault(); e.stopPropagation(); } }} onDrop={e => drop(e, insertion ?? n.id)}
      onClick={e => { if (!running) { e.preventDefault(); e.stopPropagation(); setSelected(selectedId); setMessage(insertion ? '已选择共享插入实例；模板修改请进入模板页，实例覆盖在属性面板。' : '已选择设计定义；列表行是模拟运行实例。'); } }}
      onFocus={e => { if (!running && e.target === e.currentTarget) setSelected(selectedId); }}>{content}{unsupportedBindings.length > 0 && <small>未模拟的绑定属性：{unsupportedBindings.map(b => b.property).join('、')}；原定义保留</small>}</div>;
  }
  function tree(id: string, depth = 0): React.ReactNode { const n = nodes.get(id)!; return <li key={id}><button type="button" className="secondary" aria-label={'结构选择 ' + n.name} aria-pressed={selected === id} style={{ marginLeft: depth * 10 }} onClick={() => setSelected(id)}>{n.name} · {n.kind}</button>{n.children.length > 0 && <ul>{n.children.map(child => tree(child, depth + 1))}</ul>}</li>; }
  return <section className="designer" aria-label="Web / Android 拖拽设计器" onKeyDown={key} onClickCapture={e => { if (suppressClick.current) { e.preventDefault(); e.stopPropagation(); suppressClick.current = false; } }}>
    <button disabled={dirty || !node} onClick={() => { if (node) onInspect?.(node.id); }}>查看设计对象备注与关联</button><div className="designer-toolbar"><strong>{design.target === 'web' ? 'Web' : design.target === 'android' ? 'Android' : 'iOS'} 设计画布</strong>
      <label>设计器模式<select aria-label="设计器模式" value={mode} disabled={disabled} onChange={e => { setMode(e.target.value as Mode); setValues({}); setSubmitted(0); setLogs([]); }}><option value="design">设计</option><option value="select">选择</option><option value="run">运行模拟</option></select></label>
      <label>画布断点<select aria-label="画布断点" value={viewport} onChange={e => setViewport(e.target.value as keyof typeof sizes)}><option value="phone">手机 360</option><option value="tablet">平板 768</option><option value="desktop">桌面 1100</option></select></label>
      <button className="secondary" disabled={!editable || !undo.length && (dirty || !canUndo)} onClick={() => history('undo')}>撤销画布</button><button className="secondary" disabled={!editable || !redo.length && (dirty || !canRedo)} onClick={() => history('redo')}>重做画布</button>
    </div>
    <p className="designer-data-label">数据状态：模拟数据 · 这是可编辑设计树与本地交互模拟，未连接真实后端。{design.target !== 'web' && '移动画布采用语义组件示意；原生 Widget 运行与构建仍待对应任务验收。'}</p>
    <p role="status" aria-label="画布状态">{dragLabel ? '正在拖放 ' + dragLabel + '；放入目标容器' : message} · 模拟提交次数 {submitted}</p>{error && <div role="alert">{error}<button className="secondary" onClick={() => setError('')}>关闭画布错误</button></div>}
    <div className="designer-grid"><aside className="designer-library" aria-label="组件库与页面"><h3>组件库</h3>
      {presets.map(preset => <button key={preset} type="button" draggable={false} disabled={!editable || !target} aria-label={'添加' + labels[preset]}
        onPointerDown={e => startPointer(e, { preset })} onClick={() => target && apply({ action: 'insert', parentId: target, preset })}>{labels[preset]}</button>)}
      <h3>页面 / 模板</h3><select aria-label="画布页面" value={scene} disabled={disabled} onChange={e => { const id = e.target.value; setScene(id); setSelected(design.pages.find(p => p.id === id)?.rootNodeId ?? id); }}>{design.pages.map(p => <option key={p.id} value={p.id}>{p.name} · {p.route}</option>)}{design.components.map(c => <option key={c.nodeId} value={c.nodeId}>模板：{c.name}</option>)}</select>
      <label>页面名称<input aria-label="画布页面名称" value={pageName} disabled={!editable} onChange={e => setPageName(e.target.value)} /></label><label>页面路由<input aria-label="画布页面路由" value={route} disabled={!editable} onChange={e => setRoute(e.target.value)} /></label>
      <button disabled={!editable} onClick={() => apply({ action: 'add-page', name: pageName, route })}>添加画布页面</button><button disabled={!editable || !currentPage} onClick={() => currentPage && apply({ action: 'update-page', id: currentPage.id, name: pageName, route })}>更新当前页面</button><button disabled={!editable || !currentPage || design.pages.length <= 1} onClick={() => currentPage && apply({ action: 'remove-page', id: currentPage.id })}>删除当前页面</button>
      <h3>结构树</h3><ul className="designer-tree">{rootId && tree(rootId)}</ul>
      <h3>共享组件</h3>{design.components.map(c => <div key={c.nodeId}><strong>{c.name}</strong><button disabled={!editable || !target} onClick={() => target && apply({ action: 'instantiate', componentId: c.nodeId, parentId: target })}>插入 {c.name}</button><details><summary>影响预览：{componentInstances(design, c.nodeId).length} 个页面实例</summary><ul>{componentInstances(design, c.nodeId).map((i, index) => <li key={index}>{design.pages.find(p => p.id === i.pageId)?.name} · {i.instancePath.join(' → ')}</li>)}</ul><p>包含未使用模板的定义引用：{componentReferences(design, c.nodeId).map(r => r.instanceId).join('、') || '无'}</p></details></div>)}
    </aside><div className="designer-stage"><div className="designer-canvas" aria-label="设计画布" tabIndex={0} data-mode={mode} data-viewport={viewport} style={{ width: sizes[viewport] }}>{rootId && renderNode(rootId)}</div>
      <small>Ctrl+D 复制 · Delete 删除 · Alt+↑/↓ 排序 · Ctrl+Z / Ctrl+Shift+Z 撤销/重做（画布获得焦点时）</small>{mode === 'run' && <div aria-label="模拟运行日志">{logs.map((log, i) => <p key={i}>{log}</p>)}</div>}
    </div><aside className="designer-properties" aria-label="画布属性"><h3>属性 / 布局</h3>{node ? <>
      <p className="designer-id">定义 ID：{node.id}{node.instance && <><br />插入实例 · 模板 {node.instance.componentId}</>}</p>
      {onRename&&<label><input type="checkbox" aria-label="同步当前资料（默认）" checked={syncName} disabled={!editable} onChange={e=>{setSyncName(e.target.checked);setRenameDraft(undefined);}}/>元素名称通过全局统一改名同步当前资料（默认）</label>}
      <label>元素名称<input aria-label="画布元素名称" value={onRename&&syncName?renameDraft??node.name:node.name} disabled={!editable} onChange={e => onRename&&syncName?setRenameDraft(e.target.value):update({ ...node, name: e.target.value })} onKeyDown={e=>{if(e.key==='Enter'&&onRename&&syncName&&!dirty&&renameDraft){e.preventDefault();onRename(node.id,renameDraft);}}} /></label>
      {onRename&&syncName&&<><button disabled={!editable||dirty||!renameDraft||renameDraft===node.name} onClick={()=>onRename(node.id,renameDraft!)}>同步此元素名称</button><p>先保存其他设计草稿，再生成统一变更。取消勾选可明确选择仅编辑设计名称；显示文字仍由下方文字属性单独编辑。</p></>}
      {['text', 'button'].includes(node.kind) && <label>文字<input aria-label="画布文字" value={display(node.props.text)} disabled={!editable} onChange={e => prop('text', e.target.value)} /></label>}
      {node.kind === 'input' && <><label>占位文字<input aria-label="画布占位文字" value={display(node.props.placeholder)} disabled={!editable} onChange={e => prop('placeholder', e.target.value)} /></label><label>输入类型<select aria-label="画布输入类型" value={display(node.props.inputType) || 'text'} disabled={!editable} onChange={e => prop('inputType', e.target.value)}>{['text', 'email', 'password', 'number'].map(t => <option key={t}>{t}</option>)}</select></label><label><input type="checkbox" aria-label="画布必填" checked={node.props.required === true} disabled={!editable} onChange={e => prop('required', e.target.checked)} />必填校验</label><label>最短长度<input aria-label="画布最短长度" type="number" min={0} max={10000} value={typeof node.props.minLength === 'number' ? node.props.minLength : 0} disabled={!editable} onChange={e => prop('minLength', Math.max(0, Math.min(10000, Number(e.target.value))))} /></label></>}
      {node.kind === 'button' && <label><input type="checkbox" aria-label="画布提交按钮" checked={node.props.submitButton === true} disabled={!editable} onChange={e => prop('submitButton', e.target.checked)} />运行模拟中提交表单</label>}
      {node.props.role === 'dialog' && <><label>弹窗标题<input aria-label="画布弹窗标题" value={display(node.props.title)} disabled={!editable} onChange={e => prop('title', e.target.value)} /></label><label><input type="checkbox" aria-label="画布弹窗显示" checked={node.props.open !== false} disabled={!editable} onChange={e => prop('open', e.target.checked)} />显示弹窗</label></>}
      <label><input type="checkbox" aria-label="画布显示条件" checked={node.props.visible !== false} disabled={!editable} onChange={e => prop('visible', e.target.checked)} />显示元素（可绑定 visible 状态）</label>
      <label>元素备注<textarea aria-label="画布元素备注" value={display(node.props.note)} disabled={!editable} onChange={e => prop('note', e.target.value)} /></label>
      <label>布局<select aria-label="画布布局" value={node.layout.mode} disabled={!editable} onChange={e => update({ ...node, layout: { ...node.layout, mode: e.target.value as DesignNode['layout']['mode'] } })}><option value="flow">流式</option><option value="grid">网格</option><option value="absolute">偏移布局</option><option value="custom">自定义（保留）</option></select></label>
      <label>方向<select aria-label="画布方向" value={node.layout.axis} disabled={!editable} onChange={e => update({ ...node, layout: { ...node.layout, axis: e.target.value as 'horizontal' | 'vertical' } })}><option value="vertical">纵向</option><option value="horizontal">横向</option></select></label>
      <label>对齐<select aria-label="画布对齐" value={node.layout.align} disabled={!editable} onChange={e => update({ ...node, layout: { ...node.layout, align: e.target.value as DesignNode['layout']['align'] } })}>{['start', 'center', 'end', 'stretch'].map(t => <option key={t}>{t}</option>)}</select></label>
      {(['width', 'height', 'gap'] as const).map(field => <label key={field}>{({ width: '宽度', height: '高度', gap: '间距' })[field]}<input aria-label={'画布' + ({ width: '宽度', height: '高度', gap: '间距' })[field]} type="number" min={0} max={100000} value={node.layout[field] ?? ''} disabled={!editable} onChange={e => { const layout = { ...node.layout }; if (!e.target.value && field !== 'gap') delete layout[field]; else layout[field] = Number(e.target.value); update({ ...node, layout }); }} /></label>)}
      {node.layout.mode === 'absolute' && ['x', 'y'].map(field => <label key={field}>偏移 {field}<input aria-label={'画布偏移 ' + field} type="number" value={typeof node.layout.detail?.[field] === 'number' ? node.layout.detail[field] : 0} disabled={!editable} onChange={e => update({ ...node, layout: { ...node.layout, detail: { ...node.layout.detail, [field]: Number(e.target.value) } } })} /></label>)}
      {node.layout.mode === 'grid' && <label>网格列数<input aria-label="画布网格列数" type="number" min={1} max={12} value={typeof node.layout.detail?.columns === 'number' ? node.layout.detail.columns : 2} disabled={!editable} onChange={e => update({ ...node, layout: { ...node.layout, detail: { ...node.layout.detail, columns: Math.min(12, Math.max(1, Number(e.target.value))) } } })} /></label>}
      {['color', 'background', 'padding', 'fontSize', 'radius'].map(field => <label key={field}>样式 {field}<input aria-label={'画布样式 ' + field} type={['color', 'background'].includes(field) ? 'text' : 'number'} value={display(map(node.props.style)[field])} disabled={!editable} onChange={e => prop('style', { ...map(node.props.style), [field]: ['color', 'background'].includes(field) ? e.target.value : Number(e.target.value) })} /></label>)}
      {design.target === 'web' ? <fieldset disabled={!editable}><legend>Web 响应式覆盖 · {viewport}</legend><label>断点方向<select aria-label="断点方向" value={display(map(map(node.platformExtensions.web?.responsive)[viewport]).axis) || 'inherit'} onChange={e => { const responsive = map(node.platformExtensions.web?.responsive); const at = { ...map(responsive[viewport]) }; if (e.target.value === 'inherit') delete at.axis; else at.axis = e.target.value; update({ ...node, platformExtensions: { ...node.platformExtensions, web: { ...node.platformExtensions.web, responsive: { ...responsive, [viewport]: at } } } }); }}><option value="inherit">继承基础</option><option value="vertical">纵向</option><option value="horizontal">横向</option></select></label><label>可访问名称<input aria-label="Web 可访问名称" value={display(node.platformExtensions.web?.ariaLabel)} onChange={e => update({ ...node, platformExtensions: { ...node.platformExtensions, web: { ...node.platformExtensions.web, ariaLabel: e.target.value } } })} /></label></fieldset>
        : <fieldset disabled={!editable}><legend>{design.target === 'android' ? 'Android' : 'iOS'} 语义属性</legend><label>语义标签<input aria-label="移动语义标签" value={display(node.platformExtensions[design.target]?.semanticsLabel)} onChange={e => update({ ...node, platformExtensions: { ...node.platformExtensions, [design.target]: { ...node.platformExtensions[design.target], semanticsLabel: e.target.value } } })} /></label><p>使用所选平台的独立扩展；移动尺寸预览不表示原生运行通过。</p></fieldset>}
      <button disabled={!editable || !parentOf(design, node.id)} onClick={() => apply({ action: 'duplicate', id: node.id })}>复制画布元素</button><button disabled={!editable || !parentOf(design, node.id)} onClick={() => apply({ action: 'remove', id: node.id })}>删除画布元素</button><button disabled={!editable} onClick={() => reorder(-1)}>上移元素</button><button disabled={!editable} onClick={() => reorder(1)}>下移元素</button>
      <label>移动到容器<select aria-label="移动到容器" value={moveParent} disabled={!editable} onChange={e => setMoveParent(e.target.value)}><option value="">选择目标</option>{design.nodes.filter(canContain).map(n => <option key={n.id} value={n.id}>{n.name} · {n.id.slice(0, 8)}</option>)}</select></label><button disabled={!editable || !moveParent} onClick={() => { const parent = nodes.get(moveParent)!; apply({ action: 'move', id: node.id, parentId: parent.id, index: parent.children.length - (parent.children.includes(node.id) ? 1 : 0) }); }}>移动并嵌套</button>
      <label>共享组件名称<input aria-label="共享组件名称" value={componentName} disabled={!editable} onChange={e => setComponentName(e.target.value)} /></label><button disabled={!editable || !parentOf(design, node.id)} onClick={() => apply({ action: 'promote', id: node.id, name: componentName })}>设为共享组件</button>
      {currentTemplate && <p>正在编辑模板；保存前请核对组件库中的全部影响实例。</p>}
      {node.instance && <details><summary>实例覆盖 JSON</summary><p>在下方“设计 JSON”编辑此实例的 overrides，保存前会验证模板目标和类型；模板页编辑会显示全部影响实例。</p><pre>{JSON.stringify(node.instance.overrides, null, 2)}</pre></details>}
      <h3>事件</h3><ul>{node.events.map((event, index) => <li key={index}>{event.trigger} → {event.action} · {event.targetId}<button disabled={!editable} onClick={() => update({ ...node, events: node.events.filter((_e, i) => i !== index) })}>删除事件 {index + 1}</button></li>)}</ul>
      <label>触发<select aria-label="事件触发" value={eventTrigger} disabled={!editable} onChange={e => setEventTrigger(e.target.value as typeof eventTrigger)}><option value="activate">激活</option><option value="change">输入变化</option><option value="submit">表单提交</option></select></label><label>动作<select aria-label="事件动作" value={eventAction} disabled={!editable} onChange={e => { setEventAction(e.target.value as typeof eventAction); setEventTarget(''); }}><option value="navigate">页面跳转</option><option value="set-state">设置状态</option><option value="submit">提交（模拟）</option></select></label>
      {eventAction !== 'submit' && <label>事件目标<select aria-label="事件目标" value={eventTarget} disabled={!editable} onChange={e => setEventTarget(e.target.value)}><option value="">选择目标</option>{(eventAction === 'navigate' ? design.pages : design.states).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>}
      {eventAction === 'set-state' && <label>赋值 JSON<input aria-label="事件赋值 JSON" value={payload} disabled={!editable} onChange={e => setPayload(e.target.value)} /></label>}
      <button disabled={!editable || eventAction !== 'submit' && !eventTarget} onClick={() => { try { update({ ...node, events: [...node.events, { trigger: eventTrigger, action: eventAction, ...(eventAction !== 'submit' ? { targetId: eventTarget as DesignNode['id'] } : {}), ...(eventAction === 'set-state' ? { payload: parseJson(payload) } : {}) }] }); } catch (error) { setError(String(error)); } }}>添加元素事件</button>
      <h3>数据绑定</h3><ul>{node.bindings.map((binding, index) => <li key={index}>{binding.property} ← {design.states.find(s => s.id === binding.stateId)?.name} · {binding.path.join('.')}<button disabled={!editable} onClick={() => apply({ action: 'set-bindings', id: node.id, bindings: node.bindings.filter((_b, i) => i !== index) })}>删除绑定 {index + 1}</button></li>)}</ul>
      <label>绑定属性<select aria-label="绑定属性" value={bindingProperty} disabled={!editable} onChange={e => setBindingProperty(e.target.value)}>{['value', 'text', 'disabled', 'visible', 'items', 'open'].map(t => <option key={t}>{t}</option>)}</select></label><label>绑定状态<select aria-label="绑定状态" value={bindingState} disabled={!editable} onChange={e => setBindingState(e.target.value)}><option value="">选择状态</option>{design.states.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label><label>对象字段路径<input aria-label="绑定字段路径" placeholder="空表示整个值；如 user.name" value={bindingPath} disabled={!editable} onChange={e => setBindingPath(e.target.value)} /></label><button disabled={!editable || !bindingState} onClick={() => apply({ action: 'set-bindings', id: node.id, bindings: [...node.bindings, { property: bindingProperty, stateId: bindingState as DesignNode['id'], path: bindingPath ? bindingPath.split('.') : [] }] })}>添加数据绑定</button>
      {node.kind === 'list' && <><label>列表模拟数据（每行一项）<textarea aria-label="列表模拟数据" value={Array.isArray(node.props.items) ? node.props.items.map(display).join('\n') : ''} disabled={!editable} onChange={e => { const items = e.target.value.split('\n'); if (items.length > 100) setError('模拟列表最多100项；原数据保留'); else prop('items', items); }} /></label><p>嵌套对象数据可在“设计 JSON”配置，输入始终作为数据。</p></>}
    </> : <p>在画布或结构树选择一个元素。</p>}
      <h3>页面模拟状态</h3><label>状态名称<input aria-label="模拟状态名称" value={stateName} disabled={!editable} onChange={e => setStateName(e.target.value)} /></label><label>初始值 JSON<input aria-label="模拟状态初始值" value={initial} disabled={!editable} onChange={e => setInitial(e.target.value)} /></label><button disabled={!editable} onClick={() => { try { apply({ action: 'add-state', name: stateName, initial: parseJson(initial) }); } catch (error) { setError(String(error)); } }}>添加模拟状态</button>
      {design.states.map(state => <div key={state.id}>{state.name} · {display(state.initial)}<button disabled={!editable} onClick={() => { try { apply({ action: 'update-state', id: state.id, name: stateName, initial: parseJson(initial) }); } catch (error) { setError(String(error)); } }}>更新状态 {state.name}</button><button disabled={!editable} onClick={() => apply({ action: 'remove-state', id: state.id })}>删除状态 {state.name}</button></div>)}
    </aside></div>
  </section>;
}
