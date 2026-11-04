import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { array, boolean, enumeration, fail, literal, object, optional, stableIdSchema, text, type Infer, type JsonValue } from '@everyonecode/contracts';
import { designSchema, type DesignDocument, type DesignNode } from '@everyonecode/design-schema';
import type { Diagnostic } from './protocol.js';
export { mergeNode, locateNode, hash } from './merge.js';
export const adapterVersion = 'react-web-1';
export const nodeFile = (id: string) => `src/generated/nodes/N_${id.replaceAll('-', '_')}.tsx`;
const symbol = (id: string) => 'N_' + id.replaceAll('-', '_');
const encode = (value: unknown) => JSON.stringify(value).replaceAll('<', '\\u003c').replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029');
const endpointSchema = object({ id: stableIdSchema, name: text(1, 200), method: enumeration(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']), path: text(1, 1000), resultStateId: optional(stableIdSchema), bodyStateId: optional(stableIdSchema), onLoad: optional(boolean) });
const apiSchema = object({ baseUrl: text(1, 2000), endpoints: array(endpointSchema, 200) });
const defaultApi = { baseUrl: 'http://127.0.0.1/', endpoints: [] };
export const baselineSchema = object({ format: literal('everyonecode.react-web'), schemaVersion: literal(1), adapterVersion: literal(adapterVersion), design: designSchema,
  files: array(object({ path: text(1, 2000), content: text(0, 1000000) }), 3000) });
export type Baseline = Infer<typeof baselineSchema>;
function diagnose(design: DesignDocument) {
  const diagnostics: Diagnostic[] = []; const states = new Map(design.states.map(state => [state.id as string, state]));
  const add = (code: string, path: string, message: string, nodeId?: DesignNode['id']) => diagnostics.push({ code, path, message, ...(nodeId ? { nodeId } : {}) });
  let api = defaultApi as Infer<typeof apiSchema>;
  if (design.target !== 'web') add('TARGET_MISMATCH', '$.target', 'React 生成器只接受 Web 设计；Android/iOS 由 T024 验收');
  if (!design.pages.length) add('EMPTY_DESIGN', '$.pages', '请先添加页面');
  const ext = design.platformExtensions.web ?? {};
  for (const key of Object.keys(ext)) if (key !== 'api') add('UNSUPPORTED_EXTENSION', '$.platformExtensions.web.' + key, '未声明支持的文档扩展；保留设计并阻止生成');
  if (ext.api !== undefined) try {
    api = apiSchema.parse(ext.api); const url = new URL(api.baseUrl);
    if (url.username || url.password || url.search || url.hash || !(url.protocol === 'https:' || url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) throw new Error('接口地址必须为 HTTPS 或本机 HTTP，且不含凭据/查询/片段');
    if (new Set(api.endpoints.map(endpoint => endpoint.id)).size !== api.endpoints.length) throw new Error('接口 ID 重复');
    for (const endpoint of api.endpoints) {
      if (!/^\/(?!\/)[^#\\]*$/.test(endpoint.path) || endpoint.path.split(/[/?]/).includes('..') || /%2e|%2f|%5c/i.test(endpoint.path)) throw new Error('接口路径必须为范围内的绝对路径，不含转义越界');
      if (endpoint.resultStateId && !states.has(endpoint.resultStateId) || endpoint.bodyStateId && !states.has(endpoint.bodyStateId)) throw new Error('接口引用的状态不存在');
      if (endpoint.onLoad && endpoint.method !== 'GET') throw new Error('自动加载只允许 GET，写操作必须由用户事件触发');
      if (endpoint.bodyStateId && endpoint.method === 'GET') throw new Error('GET 不支持请求正文');
    }
  } catch (error) { add('INVALID_API', '$.platformExtensions.web.api', String(error).slice(0, 900)); }
  for (const page of design.pages) if (!/^\/(?!\/)[^?#]*$/.test(page.route)) add('UNSUPPORTED_ROUTE', '$.pages.' + page.id + '.route', '支持精确 hash 路由（/路径），不支持参数表达式');
  const styleKeys = ['background', 'color', 'fontSize', 'padding', 'borderRadius', 'border', 'fontWeight', 'margin', 'opacity'];
  function inspect(node: DesignNode, props: DesignNode['props'], extensions: DesignNode['props'], path: string) {
    if (node.kind === 'custom' || node.layout.mode === 'custom') add('UNSUPPORTED_NODE', path, '自定义节点/布局没有受支持的源码转换，请改为语义组件或保留原代码', node.id);
    const shared = ['visible', 'style', 'annotation'];
    const allowed: Record<DesignNode['kind'], string[]> = { container: ['role', 'title', 'open'], text: ['text'], button: ['text', 'disabled', 'submit'], input: ['value', 'placeholder', 'disabled', 'type', 'required', 'minLength', 'field'], list: ['items'], instance: [], custom: [] };
    for (const [key, val] of Object.entries(props)) {
      if (![...shared, ...allowed[node.kind]].includes(key)) add('UNSUPPORTED_PROPERTY', path + '.props.' + key, '未声明的属性不能静默丢弃', node.id);
      else if (['visible', 'open', 'disabled', 'submit', 'required'].includes(key) && typeof val !== 'boolean' || ['text', 'value', 'placeholder', 'title', 'field', 'annotation'].includes(key) && typeof val !== 'string' || key === 'minLength' && (!Number.isInteger(val) || Number(val) < 0) || key === 'items' && !Array.isArray(val) || key === 'role' && !['form', 'dialog'].includes(String(val)) || key === 'type' && !['text', 'password', 'email', 'number'].includes(String(val))) add('INVALID_PROPERTY', path + '.props.' + key, '属性类型或枚举不支持', node.id);
      if (key === 'style') { if (!val || typeof val !== 'object' || Array.isArray(val) || Object.entries(val).some(([key, value]) => !styleKeys.includes(key) || !['string', 'number'].includes(typeof value))) add('UNSUPPORTED_STYLE', path + '.props.style', '只支持白名单声明式样式，不执行 CSS 表达式', node.id); }
    }
    if (node.layout.detail && Object.entries(node.layout.detail).some(([key, val]) => !['columns', 'left', 'top'].includes(key) || typeof val !== 'number' || !Number.isFinite(val))) add('UNSUPPORTED_LAYOUT', path + '.layout.detail', '只支持数值 columns/left/top', node.id);
    for (const [key, val] of Object.entries(extensions)) {
      if (['ariaLabel', 'testId'].includes(key) && typeof val === 'string') continue;
      if (key === 'itemPath' && Array.isArray(val) && val.length <= 10 && val.every(key => typeof key === 'string' && !['__proto__', 'constructor', 'prototype'].includes(key))) continue;
      if (key === 'responsive' && val && typeof val === 'object' && !Array.isArray(val) && Object.entries(val).every(([point, rule]) => ['phone', 'tablet', 'desktop'].includes(point) && rule && typeof rule === 'object' && !Array.isArray(rule) && Object.keys(rule).every(k => k === 'axis') && ['horizontal', 'vertical'].includes(String(rule.axis)))) continue;
      add('UNSUPPORTED_EXTENSION', path + '.platformExtensions.web.' + key, '此 Web 扩展不支持生成/回写', node.id);
    }
    if (node.kind !== 'text' && extensions.itemPath !== undefined) add('UNSUPPORTED_ITEM_PATH', path, 'itemPath 只用于列表模板文字节点', node.id);
    if (new Set(node.bindings.map(b => b.property)).size !== node.bindings.length) add('DUPLICATE_BINDING', path + '.bindings', '同一属性只能绑定一次', node.id);
    for (const binding of node.bindings) {
      const val = readPath(states.get(binding.stateId)?.initial, binding.path);
      if (!['text', 'value', 'disabled', 'visible', 'items', 'open'].includes(binding.property) || ![...shared, ...allowed[node.kind]].includes(binding.property) || val === undefined || (['disabled', 'visible', 'open'].includes(binding.property) ? typeof val !== 'boolean' : binding.property === 'items' ? !Array.isArray(val) : typeof val !== 'string')) add('UNSUPPORTED_BINDING', path + '.bindings.' + binding.property, '绑定必须指向存在且类型匹配的 JSON 字段', node.id);
      if (extensions.itemPath !== undefined && binding.property === 'text') add('AMBIGUOUS_BINDING', path, '列表 itemPath 与 text 状态绑定不能同时定义', node.id);
    }
    for (const [index, event] of node.events.entries()) {
      const where = path + `.events[${index}]`;
      if (!(event.trigger === 'activate' && node.kind === 'button' || event.trigger === 'change' && node.kind === 'input' || event.trigger === 'submit' && props.role === 'form') || !['navigate', 'set-state', 'submit'].includes(event.action)) add('UNSUPPORTED_EVENT', where, '只支持按钮 activate、输入 change、表单 submit 的声明式动作', node.id);
      if (event.action === 'submit' && (!event.targetId || !api.endpoints.some(endpoint => endpoint.id === event.targetId) || event.payload !== undefined)) add('INVALID_SUBMIT', where, 'submit 必须 targetId 引用已配置接口，不接受脚本或未定义 payload', node.id);
      if (event.action === 'set-state' && (event.payload === undefined || typeof event.payload !== typeof states.get(event.targetId!)?.initial || Array.isArray(event.payload) !== Array.isArray(states.get(event.targetId!)?.initial))) add('INVALID_STATE_ACTION', where, '状态赋值须为兼容 JSON 值', node.id);
      if (event.action === 'navigate' && event.payload !== undefined) add('INVALID_NAVIGATION', where, 'navigate 使用页面 ID，不接受动态表达式', node.id);
    }
  }
  for (const [index, node] of design.nodes.entries()) {
    inspect(node, node.props, node.platformExtensions.web ?? {}, `$.nodes[${index}]`);
    for (const [offset, override] of (node.instance?.overrides ?? []).entries()) {
      const target = design.nodes.find(n => n.id === override.nodeId)!;
      inspect(target, { ...target.props, ...override.props }, { ...target.platformExtensions.web, ...override.platformExtensions.web }, `$.nodes[${index}].instance.overrides[${offset}]`);
      if (override.platformExtensions.web && Object.keys(override.platformExtensions.web).length) add('UNSUPPORTED_OVERRIDE', `$.nodes[${index}].instance.overrides[${offset}]`, '实例 Web 扩展覆盖尚不支持回写；props 覆盖可用', node.id);
      if (Object.keys(override.props).some(key => !['text', 'value', 'placeholder', 'disabled', 'visible', 'open', 'items'].includes(key))) add('UNSUPPORTED_OVERRIDE', `$.nodes[${index}].instance.overrides[${offset}]`, '实例 props 覆盖只支持运行值，结构/样式在模板定义中编辑', node.id);
    }
  }
  return { diagnostics, api };
}
function readPath(initial: unknown, path: string[]): unknown { for (const key of path) { if (['__proto__', 'constructor', 'prototype'].includes(key) || !initial || typeof initial !== 'object' || !Object.hasOwn(initial, key)) return undefined; initial = (initial as Record<string, unknown>)[key]; } return initial; }
function renderNode(node: DesignNode) {
  const id = node.id; const ex = node.platformExtensions.web ?? {}; const binding = (key: string) => { const b = node.bindings.find(b => b.property === key); return b ? { stateId: b.stateId, path: b.path } : null; };
  const read = (key: string, fallback: JsonValue = '') => `value(ctx, ${encode(binding(key))}, overrides, ${encode(id)}, ${encode(key)}, ${encode(node.props[key] ?? fallback)}, item, ${encode(key === 'text' ? ex.itemPath ?? null : null)})`;
  const style = { display: node.layout.mode === 'grid' ? 'grid' : 'flex', flexDirection: node.layout.axis === 'horizontal' ? 'row' : 'column', gap: node.layout.gap,
    alignItems: { start: 'flex-start', end: 'flex-end', center: 'center', stretch: 'stretch' }[node.layout.align], ...(node.layout.width === undefined ? {} : { width: node.layout.width }), ...(node.layout.height === undefined ? {} : { height: node.layout.height }),
    ...(node.layout.mode === 'grid' ? { gridTemplateColumns: `repeat(${node.layout.detail?.columns ?? 2}, minmax(0, 1fr))` } : {}), ...(node.layout.mode === 'absolute' ? { position: 'absolute', left: node.layout.detail?.left ?? 0, top: node.layout.detail?.top ?? 0 } : {}), ...(node.props.style as object ?? {}) };
  const attrs = [`data-ec-node=${encode(id)}`, `data-ec-name={${encode(node.name)}}`, 'data-ec-instance={instancePath}', `aria-label={${encode(ex.ariaLabel ?? node.name)}}`, ...(ex.testId ? [`data-testid={${encode(ex.testId)}}`] : []), `style={${encode(style)}}`, `hidden={!Boolean(${read('visible', true)})${node.props.role === 'dialog' ? ` || !Boolean(${read('open', true)})` : ''}}`];
  const childIds = node.instance ? [node.instance.componentId] : node.children;
  const children = childIds.map(child => `<${symbol(child)} item={item} overrides={${node.instance ? `{...overrides, ...${encode(Object.fromEntries(node.instance.overrides.map(override => [override.nodeId, override.props])))}}` : 'overrides'}} instancePath={${node.instance ? `instancePath + "/" + ${encode(id)}` : 'instancePath'}} />`).join('\n');
  const trigger = (name: string) => encode(node.events.filter(event => event.trigger === name).map(({ trigger: _trigger, ...event }) => event));
  let tag = 'div'; let body = children;
  if (node.kind === 'text') { tag = 'span'; body = `{display(${read('text')})}`; }
  if (node.kind === 'button') { tag = 'button'; attrs.push(`type=${encode(node.props.submit ? 'submit' : 'button')}`, `disabled={Boolean(${read('disabled', false)})}`, `onClick={event => act(ctx, ${trigger('activate')}, event.currentTarget)}`); body = `{display(${read('text', node.name)})}`; }
  if (node.kind === 'input') {
    tag = 'input'; const b = binding('value'); attrs.push(`type=${encode(node.props.type ?? 'text')}`, `name={${encode(node.props.field ?? id)}}`, `placeholder={display(${read('placeholder')})}`, `disabled={Boolean(${read('disabled', false)})}`, `required={${encode(node.props.required ?? false)}}`, ...(node.props.minLength === undefined ? [] : [`minLength={${encode(node.props.minLength)}}`]),
      `${b ? 'value' : 'defaultValue'}={display(${read('value')})}`, `onChange={event => {${b ? `ctx.set(${encode(b.stateId)}, ${encode(b.path)}, event.currentTarget.value);` : ''} act(ctx, ${trigger('change')}, event.currentTarget); }}`);
  }
  if (node.kind === 'list') body = `{items(${read('items', [])}).map((item, index) => <div key={index} data-ec-row={index}>${children}</div>)}`;
  if (node.props.role === 'form') { tag = 'form'; attrs.push(`onSubmit={event => { event.preventDefault(); act(ctx, ${trigger('submit')}, event.currentTarget); }}`); }
  if (node.props.role === 'dialog') { attrs.push('role="dialog"'); body = `<strong>{${encode(node.props.title ?? node.name)}}</strong>\n${body}`; }
  return `import { useRuntime, value, display, items, act, type NodeProps } from '../../runtime';\n${childIds.map(child => `import ${symbol(child)} from './${symbol(child)}';`).join('\n')}\nexport default function ${symbol(id)}({ item, overrides = {}, instancePath = "" }: NodeProps) {\n  const ctx = useRuntime();\n  return (${tag === 'input' ? `<${tag} ${attrs.join('\n    ')} />` : `<${tag} ${attrs.join('\n    ')}>${body}</${tag}>`});\n}\n`;
}
export async function generateWeb(input: unknown) {
  const design = designSchema.parse(input); const { diagnostics, api } = diagnose(design); const files: Record<string, string> = {};
  if (diagnostics.length) return { design, diagnostics, files };
  for (const path of ['package.json', 'pnpm-lock.yaml', 'tsconfig.json', 'index.html', 'src/main.tsx', 'src/api.ts', 'src/runtime.tsx', 'src/vite-env.d.ts']) files[path] = await readFile(fileURLToPath(new URL('../../../templates/react-web/' + path, import.meta.url)), 'utf8');
  for (const node of design.nodes) files[nodeFile(node.id)] = renderNode(node);
  files['src/generated/model.ts'] = `export const model = ${encode({ initial: Object.fromEntries(design.states.map(state => [state.id, state.initial])), routes: Object.fromEntries(design.pages.map(page => [page.id, page.route])), api })};\n`;
  files['src/generated/App.tsx'] = `import { useEffect, useState } from 'react';\nimport { RuntimeProvider } from '../runtime';\nimport { model } from './model';\n${design.pages.map(page => `import ${symbol(page.rootNodeId)} from './nodes/${symbol(page.rootNodeId)}';`).join('\n')}\nexport function App() {\n  const readRoute = () => { try { return decodeURI(window.location.hash.slice(1)) || ${encode(design.pages[0]!.route)}; } catch { return "__invalid_route__"; } };\n  const [route, setRoute] = useState(readRoute);\n  useEffect(() => { const changed = () => setRoute(readRoute()); window.addEventListener('hashchange', changed); return () => window.removeEventListener('hashchange', changed); }, []);\n  return <RuntimeProvider initial={model.initial} routes={model.routes} api={model.api}><nav aria-label="页面导航">${design.pages.map(page => `<a href={${encode('#' + encodeURI(page.route))}}>${`{${encode(page.name)}}`}</a>`).join(' ')}</nav>\n${design.pages.map(page => `{route === ${encode(page.route)} && <${symbol(page.rootNodeId)} />}`).join('\n')}\n{!${encode(design.pages.map(page => page.route))}.includes(route) && <p role="alert">页面不存在，请通过导航返回</p>}\n</RuntimeProvider>;\n}\n`;
  let css = 'body { margin: 24px; font-family: system-ui, sans-serif; } [hidden] { display: none !important; } nav { display: flex; gap: 16px; margin-bottom: 24px; } button,input { font: inherit; } [role="alert"] { color: #b42318; }\n';
  for (const node of design.nodes) {
    const responsive = node.platformExtensions.web?.responsive;
    if (responsive && typeof responsive === 'object' && !Array.isArray(responsive)) for (const [point, rule] of Object.entries(responsive)) { const axis = (rule as Record<string, JsonValue>).axis; css += `@media ${point === 'phone' ? '(max-width: 767px)' : point === 'tablet' ? '(min-width: 768px) and (max-width: 1099px)' : '(min-width: 1100px)'} { [data-ec-node="${node.id}"] { flex-direction: ${axis === 'horizontal' ? 'row' : 'column'} !important; } }\n`; }
  }
  files['src/generated/styles.css'] = css;
  files['README.md'] = '# Generated React Web\n\n固定 React 19.3.0 / TS 6.0.3 / Vite 8.3.4。首次安装运行 pnpm install（无 lifecycle 安装脚本）；pnpm build 校验类型和生产构建，pnpm dev 启动本机。接口位于 src/generated/model.ts；API 使用真实 fetch，没有模拟服务。没有接口配置的设计仅运行本地状态。\n\n节点按稳定 ID 保存到 src/generated/nodes；可在生成 JSX 之外添加业务代码。再次应用须审核差异；同属性手改、复杂表达式或结构冲突阻止覆盖。请保留 .everyonecode/web-codegen.json 基线和生成日志，失败后在桌面设计模型入口读取/恢复。\n';
  if (Object.values(files).some(content => Buffer.byteLength(content) > 1000000)) fail('LIMIT_EXCEEDED', '$.files', '生成文件超过 1 MB，请拆分设计');
  return { design, diagnostics, files };
}
