import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { array, boolean, enumeration, object, optional, stableIdSchema, text, literal, fail } from '@everyonecode/contracts';
import { designSchema, type DesignDocument, type DesignNode } from '@everyonecode/design-schema';
import type { Diagnostic } from './protocol.js';
import { format } from './bridge.js';
export { locate, bridge, sdk } from './bridge.js';
export const adapterVersion = 'flutter-mobile-1';
export const nodeSymbol = (id: string) => 'node' + id.replaceAll('-', '');
export const nodeFile = (id: string) => 'lib/generated/nodes/node_' + id.replaceAll('-', '_') + '.dart';
const nodeFilename = (id: string) => nodeFile(id).split('/').at(-1)!;
export const encoding = (path: string): 'base64' | 'utf8' => /\.(png|jar)$/.test(path) ? 'base64' : 'utf8';
const dartString = (value: string) => JSON.stringify(value).replaceAll('$', '\\$');
const jsonDart = (value: unknown) => `jsonDecode(${dartString(JSON.stringify(value))})`;
export const baselineSchema = object({ format: literal('everyonecode.flutter-mobile'), schemaVersion: literal(1), adapterVersion: literal(adapterVersion), design: designSchema, files: array(object({ path: text(1, 2000), content: text(0, 1000000) }), 3000) });
const endpointSchema = object({ id: stableIdSchema, name: text(1, 200), method: enumeration(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']), path: text(1, 1000), resultStateId: optional(stableIdSchema), bodyStateId: optional(stableIdSchema), onLoad: optional(boolean) });
const apiSchema = object({ baseUrl: text(1, 2000), endpoints: array(endpointSchema, 200) });
function diagnostics(design: DesignDocument) {
  const issues: Diagnostic[] = []; const add = (path: string, message: string, id?: DesignNode['id']) => issues.push({ code: 'UNSUPPORTED_DESIGN', path, message, ...(id ? { nodeId: id } : {}) });
  if (design.target === 'web') add('$.target', 'Flutter 生成要求 Android 或 iOS 设计；工程仍同时包含两个移动目标');
  if (!design.pages.length) add('$.pages', '请添加页面');
  const apis: Record<string, ReturnType<typeof apiSchema.parse>> = {};
  for (const platform of ['android', 'ios'] as const) {
    const extensions = design.platformExtensions[platform] ?? {};
    for (const key of Object.keys(extensions)) if (key !== 'api') add('$.platformExtensions.' + platform + '.' + key, '此文档扩展未声明支持，不能静默忽略');
    try {
      const api = apiSchema.parse(extensions.api ?? { baseUrl: 'https://localhost/', endpoints: [] }); const url = new URL(api.baseUrl);
      if (url.username || url.password || url.search || url.hash || !['https:', 'http:'].includes(url.protocol) || url.protocol === 'http:' && !['127.0.0.1', 'localhost', '10.0.2.2', '[::1]'].includes(url.hostname)) throw new Error('接口要求 HTTPS 或明确本机/Android 模拟器 HTTP，不含凭据/查询/片段');
      if (new Set(api.endpoints.map(x => x.id)).size !== api.endpoints.length) throw new Error('接口 ID 重复');
      for (const endpoint of api.endpoints) {
        if (!/^\/(?!\/)[^#\\]*$/.test(endpoint.path) || endpoint.path.split(/[/?]/).includes('..') || /%2e|%2f|%5c/i.test(endpoint.path)) throw new Error('接口路径越界');
        if (endpoint.onLoad && endpoint.method !== 'GET' || endpoint.bodyStateId && endpoint.method === 'GET') throw new Error('自动加载仅允许 GET；GET 不能有正文');
        for (const stateId of [endpoint.bodyStateId, endpoint.resultStateId].filter(Boolean)) if (!design.states.some(x => x.id === stateId)) throw new Error('接口状态不存在');
      }
      apis[platform] = api;
    } catch (error) { add('$.platformExtensions.' + platform + '.api', String(error).slice(0, 900)); }
  }
  const allowed: Record<DesignNode['kind'], string[]> = { container: ['role', 'title'], text: ['text'], button: ['text', 'disabled', 'submit'], input: ['value', 'placeholder', 'disabled', 'type', 'required', 'minLength', 'field'], list: ['items'], instance: [], custom: [] };
  function inspect(node: DesignNode, props: DesignNode['props'], extension: DesignNode['props'], platform: string) {
    const path = '$.nodes.' + node.id;
    if (node.kind === 'custom' || !['flow', 'grid'].includes(node.layout.mode) || node.layout.detail && Object.keys(node.layout.detail).some(key => key !== 'columns')) add(path, '支持 flow/grid 语义布局；自定义/绝对布局须显式转换', node.id);
    if (node.layout.mode === 'grid' && node.layout.detail?.columns !== undefined && (!Number.isSafeInteger(node.layout.detail.columns) || Number(node.layout.detail.columns) < 1 || Number(node.layout.detail.columns) > 20)) add(path + '.layout', 'grid columns 必须为 1～20 的整数', node.id);
    for (const [key, value] of Object.entries(props)) {
      if (![...allowed[node.kind], 'visible', 'annotation'].includes(key)) add(path + '.props.' + key, '属性未声明支持', node.id);
      else if (['visible', 'disabled', 'submit', 'required'].includes(key) ? typeof value !== 'boolean' : key === 'items' ? !Array.isArray(value) : key === 'minLength' ? !Number.isSafeInteger(value) || Number(value) < 0 : typeof value !== 'string') add(path + '.props.' + key, '属性类型无效', node.id);
      if (key === 'role' && value !== 'form') add(path, '容器角色仅支持 form', node.id);
      if (key === 'type' && !['text', 'password', 'email', 'number'].includes(String(value))) add(path, '输入类型不支持', node.id);
    }
    for (const [key, value] of Object.entries(extension)) if (!(key === 'itemPath' && node.kind === 'text' && Array.isArray(value) && value.every(x => typeof x === 'string') || key === 'padding' && typeof value === 'number' && value >= 0 && value < 10000 || key === 'textScale' && typeof value === 'number' && value > 0 && value < 10)) add(path + '.platformExtensions.' + platform + '.' + key, '只支持 itemPath/padding/textScale，其他扩展保留并阻止生成', node.id);
    for (const binding of node.bindings) {
      let value: unknown = design.states.find(x => x.id === binding.stateId)?.initial;
      for (const key of binding.path) value = value && typeof value === 'object' && Object.hasOwn(value, key) ? (value as Record<string, unknown>)[key] : undefined;
      if (![...allowed[node.kind], 'visible'].includes(binding.property) || !['text', 'value', 'disabled', 'visible', 'items'].includes(binding.property) || (binding.property === 'items' ? !Array.isArray(value) : ['visible', 'disabled'].includes(binding.property) ? typeof value !== 'boolean' : typeof value !== 'string')) add(path + '.bindings', '绑定类型或路径不支持', node.id);
    }
    if (new Set(node.bindings.map(x => x.property)).size !== node.bindings.length) add(path, '同一属性存在多个绑定', node.id);
    for (const event of node.events) {
      if (!(event.trigger === 'activate' && node.kind === 'button' || event.trigger === 'change' && node.kind === 'input' || event.trigger === 'submit' && props.role === 'form') || !['navigate', 'set-state', 'submit'].includes(event.action)) add(path + '.events', '事件触发/动作不支持', node.id);
      if (event.action === 'submit' && (!apis[platform]?.endpoints.some(x => x.id === event.targetId) || event.payload !== undefined)) add(path + '.events', '提交必须引用两个平台的已配置接口，不接受脚本', node.id);
      if (event.action === 'set-state' && (event.payload === undefined || typeof event.payload !== typeof design.states.find(x => x.id === event.targetId)?.initial || Array.isArray(event.payload) !== Array.isArray(design.states.find(x => x.id === event.targetId)?.initial))) add(path + '.events', '状态赋值类型不匹配', node.id);
      if (event.action === 'navigate' && event.payload !== undefined) add(path + '.events', '导航不支持动态表达式', node.id);
    }
  }
  if (design.nodes.some(node => node.props.submit === true && node.events.some(event => event.trigger === 'activate'))) add('$.nodes', 'submit 按钮使用所属表单提交事件，不能同时声明 activate 动作');
  for (const node of design.nodes) for (const platform of ['android', 'ios'] as const) {
    inspect(node, node.props, node.platformExtensions[platform] ?? {}, platform);
    for (const override of node.instance?.overrides ?? []) { const original = design.nodes.find(x => x.id === override.nodeId)!; inspect(original, { ...original.props, ...override.props }, { ...original.platformExtensions[platform], ...override.platformExtensions[platform] }, platform); }
  }
  for (const page of design.pages) if (!/^\/(?!\/)[^?#]*$/.test(page.route)) add('$.pages.' + page.id, '路由需要精确绝对路径');
  return { issues, apis };
}
export async function generateFlutter(input: unknown) {
  const design = designSchema.parse(input); const { issues, apis } = diagnostics(design); const files: Record<string, string> = {};
  if (issues.length) return { design, diagnostics: issues, files };
  const template = fileURLToPath(new URL('../../../templates/flutter-app/', import.meta.url));
  async function readTree(folder: string, prefix = '') { for (const entry of await readdir(folder, { withFileTypes: true })) { if (['.dart_tool', 'build', '.gradle', '.idea'].includes(entry.name)) continue; const path = prefix + entry.name; if (entry.isDirectory()) await readTree(folder + '/' + entry.name, path + '/'); else if (!['.DS_Store', 'local.properties', 'Generated.xcconfig', 'flutter_export_environment.sh'].includes(entry.name) && !entry.name.endsWith('.iml')) files[path] = (await readFile(folder + '/' + entry.name)).toString(encoding(path)); } }
  await readTree(template);
  for (const node of design.nodes) {
    const childIds = node.instance ? [node.instance.componentId] : node.children;
    const spec = { kind: node.kind, name: node.name, props: node.props, layout: node.layout, bindings: node.bindings, events: node.events, extensions: node.platformExtensions, instance: node.instance ?? null };
    files[nodeFile(node.id)] = await format(`import 'dart:convert';\nimport 'package:flutter/material.dart';\nimport '../../runtime.dart';\n${childIds.map(child => `import '${nodeFilename(child)}';`).join('\n')}\nWidget ${nodeSymbol(node.id)}(EcContext context) => EcNode(id: ${dartString(node.id)}, context: context, spec: ${jsonDart(spec)} as Map<String, dynamic>, children: [${childIds.map(child => nodeSymbol(child)).join(',')}]);\n`);
  }
  files['lib/generated/model.dart'] = await format(`import 'dart:convert';\nfinal Map<String, dynamic> model = ${jsonDart({ initial: Object.fromEntries(design.states.map(x => [x.id, x.initial])), pages: design.pages, api: apis })} as Map<String, dynamic>;\n`);
  files['lib/generated/app.dart'] = await format(`import 'package:flutter/material.dart';\nimport '../runtime.dart';\nimport 'model.dart';\n${design.pages.map(x => `import 'nodes/${nodeFilename(x.rootNodeId)}';`).join('\n')}\nclass GeneratedApp extends StatelessWidget { const GeneratedApp({super.key}); @override Widget build(BuildContext context) => EcApp(model: model, builders: {${design.pages.map(x => `${dartString(x.route)}: ${nodeSymbol(x.rootNodeId)}`).join(',')}}); }\n`);
  if (Object.values(files).some(x => Buffer.byteLength(x) > 1000000)) fail('LIMIT_EXCEEDED', '$.files', '生成文件超过 1 MB');
  return { design, diagnostics: issues, files };
}
