import { fileURLToPath } from 'node:url';
import { relative } from 'node:path';
import { bridge, locate } from '@everyonecode/codegen-flutter';
import { checkedFile, boundedRead, hash, inside } from '@everyonecode/project-adapters/react';
import { sourceLocationSchema, stableIdSchema, type SourceLocation, type StableId, type JobEvent } from '@everyonecode/contracts';
import { redactLog } from '@everyonecode/runtime/redact';
import { widgetSchema, type WidgetNode, type Trace } from '../protocol.js';
export function record(input: unknown): Record<string, unknown> { return input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {}; }
export function widgetTree(input: unknown) {
  const nodes: WidgetNode[] = []; let truncated = false; let visited = 0;
  function visit(input: unknown, parent?: string, depth = 0) {
    if (++visited > 2000 || depth > 80 || nodes.length >= 300) { truncated = true; return; }
    const raw = record(input); const id = typeof raw.valueId === 'string' ? raw.valueId : undefined; const location = record(raw.creationLocation);
    let current = parent;
    if (id && id.length <= 200 && !nodes.some(node => node.runtimeId === id)) {
      const node = widgetSchema.parse({ runtimeId: id, label: String(raw.description ?? raw.name ?? 'Widget').slice(0, 500), ...(parent ? { parent } : {}),
        ...(typeof location.file === 'string' && Number.isSafeInteger(location.line) && Number(location.line) > 0 && Number.isSafeInteger(location.column) && Number(location.column) > 0 ? { location: { file: location.file, line: location.line, column: location.column } } : {}) }); nodes.push(node); current = id;
    }
    if (raw.hasChildren === true && !Array.isArray(raw.children)) truncated = true;
    if (Array.isArray(raw.children)) for (const child of raw.children) visit(child, current, depth + 1);
  }
  visit(input); return { nodes, truncated };
}
export async function locateWidget(root: string, node: WidgetNode, sources: { path: string; hash: string }[]): Promise<{ excerpt: string; reason: string; source?: SourceLocation; stableId?: StableId }> {
  if (!node.location) return { excerpt: '', reason: 'Widget 没有创建位置；仅保留运行时实例' };
  let absolute: string;
  try { absolute = fileURLToPath(node.location.file); } catch { return { excerpt: '', reason: 'Widget 创建位置不是可验证的本地文件 URI' }; }
  if (!inside(root, absolute)) return { excerpt: '', reason: 'Widget 属于框架/依赖或项目外源码；不读取项目外文件' };
  const path = relative(root, absolute).replaceAll('\\', '/'); const expected = sources.find(file => file.path === path); if (!expected) return { excerpt: '', reason: 'Widget 不在本次运行的源码清单中' };
  const raw = await boundedRead(await checkedFile(root, path)); const content = raw.toString('utf8');
  if (hash(raw) !== expected.hash) return { excerpt: '', source: sourceLocationSchema.parse({ adapter: 'flutter-inspector', adapterVersion: '1', path, revision: expected.hash, confidence: 'stale', reason: '运行后源码已变化；重新运行后定位', displayLine: node.location.line }), reason: '运行后源码已变化；重新运行后定位' };
  const parsed = await bridge({ action: 'creation', content, line: node.location.line, column: node.location.column });
  const candidate = /(?:^|\/)node_([0-9a-f_]{36})\.dart$/.exec(path)?.[1]?.replaceAll('_', '-'); let stableId;
  if (candidate) { try { stableId = stableIdSchema.parse(candidate); await locate(content, path, stableId); } catch { stableId = undefined; } }
  const source = sourceLocationSchema.parse({ adapter: 'flutter-inspector', adapterVersion: '1', path, revision: expected.hash, anchor: `${String(parsed.symbol)}@${String(parsed.start)}:${String(parsed.end)}`, ...(stableId ? { symbolId: stableId } : {}), confidence: 'exact', displayLine: node.location.line });
  // The file must remain unchanged through the AST call too.
  if (hash(await boundedRead(await checkedFile(root, path))) !== expected.hash) throw new Error('源码在定位期间变化；重新运行后定位');
  return { source, excerpt: content.slice(Math.max(0, Number(parsed.start) - 200), Math.min(content.length, Number(parsed.end) + 200)).slice(0, 6000), ...(stableId ? { stableId } : {}), reason: stableId ? '' : '已验证 Dart 创建表达式；导入对象尚无稳定身份，实例保持临时关联' };
}
export function httpTraces(input: unknown, context: { pageId?: StableId; runtimeId?: string; elementId?: StableId }): Trace[] {
  const requests = record(input).requests;
  if (!Array.isArray(requests)) return [];
  return requests.slice(-200).map(input => {
    const request = record(input); const response = record(request.response); let target = '地址不可读取';
    try { const url = new URL(String(request.uri)); if (['https:', 'http:'].includes(url.protocol)) target = url.origin + url.pathname; } catch { /* no credentials/body/query persisted */ }
    const error = response.error ?? record(request.request).error;
    return { id: String(request.id ?? '').slice(0, 200) || 'unknown', timestamp: new Date().toISOString(), kind: error ? 'error' : 'request', message: redactLog(`${String(request.method ?? 'UNKNOWN')} ${target} · HTTP ${response.statusCode ?? '未知/进行中'}${error ? ' · 请求失败（检查服务端与设备日志）' : ''}`).slice(0, 2000), transport: 'dart-io', dataSource: 'unknown', ...context };
  });
}
export function processTraces(events: JobEvent[], context: { pageId?: StableId; runtimeId?: string; elementId?: StableId }): Trace[] {
  const traces: Trace[] = [];
  for (const event of events) {
    const text = record(event.payload).text; if (event.kind !== 'log' || typeof text !== 'string') continue;
    for (const line of text.split(/\r?\n/)) {
      if (!line.startsWith('[') || line.length > 20000) continue;
      try { const messages = JSON.parse(line); if (!Array.isArray(messages)) continue;
        for (const [index, input] of messages.entries()) { const message = record(input); const params = record(message.params); if (message.event !== 'app.log' || typeof params.log !== 'string') continue;
          traces.push({ id: `${event.jobId}:${event.sequence}:${index}`, timestamp: event.timestamp, kind: params.error === true ? 'error' : 'console', message: redactLog(params.log).slice(0, 2000) || '(空日志)', transport: 'device-process', dataSource: 'unknown', ...context });
        }
      } catch { /* Partial/non-machine process output remains in original durable logs. */ }
    }
  }
  return traces.slice(-200);
}
