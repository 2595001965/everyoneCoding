import { fail, jsonValue, object, literal, text, type JsonValue } from '@everyonecode/contracts';
import { sessionSchema, skillSchema, type ImportItem, type Diagnostic } from './protocol.js';
export type SourceFile = { path: string; bytes: Buffer; root?: string; skillScope?: 'personal' | 'project' };
export type Candidate = { namespace: string; raw: JsonValue; envelope: JsonValue; path: string; resourceBase?: string };
export type SourceDirectoryReader = { list(path: string): Promise<{ path: string; file: boolean; directory: boolean }[]>; read?(path: string): Promise<SourceFile> };
export interface ImportAdapter {
  id: string; version: string; name: string; sessions: boolean; skills: boolean; description?: string;
  discover(reader: SourceDirectoryReader): Promise<string[]>;
  probeVersion(file: SourceFile): { supported: boolean; version: string; reason: string };
  list(file: SourceFile, reader?: SourceDirectoryReader): Candidate[] | Promise<Candidate[]>;
  convert(candidate: Candidate): ImportItem;
  resourceResolve(item: ImportItem): string[];
  diagnostics(item: ImportItem): Diagnostic[];
}
function decode(file: SourceFile): Record<string, JsonValue> {
  const raw = jsonValue.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(file.bytes)));
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('INVALID_VALUE', '$.file', '导入交换文件必须是 JSON 对象'); return raw;
}
// Explicit interchange adapter, never a guessed parser for the five external products.
export const exchangeAdapter: ImportAdapter = {
  id: 'exchange-v1', version: '1.0.0', name: 'EveryoneCode 交换格式 v1（手工整理）', sessions: true, skills: true,
  discover: async reader => (await reader.list('.')).filter(e => e.file && e.path.endsWith('.ecimport.json')).map(e => e.path),
  probeVersion(file) { const v = decode(file); return { supported: v.format === 'everyonecode.import' && v.schemaVersion === 1, version: String(v.schemaVersion), reason: '仅支持 format=everyonecode.import / schemaVersion=1；原工具资料请等待专用适配器或手工整理为公开交换格式' }; },
  list(file) {
    const raw = decode(file); object({ format: literal('everyonecode.import'), schemaVersion: literal(1), namespace: text(1, 300) }).parse({ format: raw.format, schemaVersion: raw.schemaVersion, namespace: raw.namespace });
    if (!Array.isArray(raw.items) || raw.items.length > 50) fail('LIMIT_EXCEEDED', '$.items', 'items 必须为最多50项的数组');
    const { items, ...envelope } = raw; return items.map(item => ({ namespace: raw.namespace as string, raw: item, envelope, path: file.path }));
  },
  convert(c) {
    const v = c.raw;
    if (!v || typeof v !== 'object' || Array.isArray(v)) fail('INVALID_VALUE', '$.item', '会话/skill 必须为对象');
    if (v.kind !== 'session' && v.kind !== 'skill') fail('UNSUPPORTED_FEATURE', '$.kind', '仅支持明确的 session 或 skill 条目');
    const keys = ['originalId', 'name', 'project', 'createdAt', 'resources', 'kind', ...(v.kind === 'session' ? ['messages', 'model', 'usage', 'parentId', 'interrupted'] : ['body', 'version', 'scope', 'tools', 'dependencies', 'invocation'])];
    // Unknown item/envelope fields remain in the immutable raw copy.
    const value = Object.fromEntries(keys.filter(k => k in v).map(k => [k, v[k]]));
    return v.kind === 'session' ? sessionSchema.parse(value) : skillSchema.parse(value);
  },
  resourceResolve: item => item.resources,
  diagnostics: item => item.kind === 'skill' ? [{ path: item.originalId, code: 'PENDING_COMPATIBILITY', severity: 'warning', message: '仅保存指令和资源；工具、依赖、调用策略及权限须完成兼容检查，当前禁用' }] : []
};
