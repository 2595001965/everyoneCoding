import { createHash } from 'node:crypto';
import { posix, resolve } from 'node:path';
import { parseDocument } from 'yaml';
import { fail, jsonValue, type JsonValue } from '@everyonecode/contracts';
import { sessionSchema, skillSchema, type ImportItem, type Diagnostic } from '@everyonecode/importers-core/protocol';
import type { ImportAdapter, SourceFile, SourceDirectoryReader, Candidate } from '@everyonecode/importers-core';

// Pinned to the installed CLI and reviewed tag 545f51d26cc39a907d2867492d498d9607ea5fa4.
export const openCodeVersion = '1.18.32';
type Row = Record<string, JsonValue>;
function row(v: unknown, path: string): Row { if (!v || typeof v !== 'object' || Array.isArray(v)) fail('INVALID_VALUE', path, 'OpenCode 对象缺失或格式错误'); return v as Row; }
function str(v: unknown, path: string): string { if (typeof v !== 'string' || !v.length) fail('INVALID_VALUE', path, 'OpenCode 字符串缺失或为空'); return v; }
function list(v: unknown, path: string): JsonValue[] { if (!Array.isArray(v)) fail('INVALID_VALUE', path, 'OpenCode 数组缺失'); return v; }
function stamp(v: unknown): string | undefined { if (v === undefined) return; if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0 || v > 8640000000000000) fail('INVALID_VALUE', '$.time', '时间必须为有效 Unix 毫秒数'); return new Date(v).toISOString(); }
const decode = (f: SourceFile) => new TextDecoder('utf-8', { fatal: true }).decode(f.bytes).replace(/^\uFEFF/, '');
const json = (f: SourceFile) => row(jsonValue.parse(JSON.parse(decode(f))), '$.export');
const isSkill = (f: SourceFile) => posix.basename(f.path) === 'SKILL.md';
const warning = (code: string, message: string): Diagnostic => ({ path: 'opencode', code, severity: 'warning', message });
const knownParts = new Set(['text', 'reasoning', 'tool', 'file', 'agent', 'compaction', 'subtask', 'retry', 'step-start', 'step-finish', 'snapshot', 'patch']);

async function descendants(reader: SourceDirectoryReader, folder: string, output: string[], skillsOnly: boolean): Promise<void> {
  for (const entry of (await reader.list(folder)).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)) {
    if (entry.file && (!skillsOnly || entry.path.endsWith('/SKILL.md'))) output.push(entry.path);
    else if (entry.directory) await descendants(reader, entry.path, output, skillsOnly);
  }
}
function parseSkill(f: SourceFile) {
  const original = decode(f), match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/.exec(original);
  if (!match) fail('INVALID_VALUE', '$.frontmatter', 'skill 需要完整 YAML frontmatter；请核对 SKILL.md/扁平 Markdown');
  const doc = parseDocument(match[1]!, { uniqueKeys: true, strict: true });
  if (doc.errors.length) fail('INVALID_VALUE', '$.frontmatter', 'YAML 损坏/重复字段；不猜测元数据');
  const frontmatter = row(jsonValue.parse(doc.toJS({ maxAliasCount: 0 })), '$.frontmatter');
  const fallback = posix.basename(f.path, '.md'), name = frontmatter.name ?? (posix.basename(f.path) === 'SKILL.md' ? undefined : fallback);
  if (typeof name !== 'string' || name.length > 64 || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name)) fail('INVALID_VALUE', '$.name', 'skill 名称必须是1～64位小写字母、数字和单连字符');
  if (frontmatter.description !== undefined && (typeof frontmatter.description !== 'string' || !frontmatter.description.length || frontmatter.description.length > 1024)) fail('INVALID_VALUE', '$.description', 'description 必须为1～1024字符');
  if (!match[2]!.trim()) fail('INVALID_VALUE', '$.body', 'skill 正文为空');
  return { original, frontmatter, name, body: match[2]! };
}

export const openCodeAdapter: ImportAdapter = {
  id: 'opencode', version: '1.0.0', name: 'OpenCode 1.18.32 · 官方 JSON / skill', sessions: true, skills: true,
  description: '已验证 1.18.32 官方 export JSON；info.version 是创建版本，不证明导出程序版本。其他版本拒绝。skill 无版本号，按已核对结构降级读取并保持禁用。数据库不读取；请使用 opencode export <sessionID> > session.opencode.json。',
  async discover(reader) {
    const top = await reader.list('.'), paths = top.filter(e => e.file && (e.path.endsWith('.opencode.json') || /^(?:session[^/]*|ses_[^/]*)\.json$/.test(e.path))).map(e => e.path);
    if (top.some(e => e.file && e.path === 'SKILL.md')) return [...paths, 'SKILL.md'];
    const roots = ['.opencode', '.claude', '.agents', '.config', 'skills', 'skill'];
    const scanRoots = async (base: string) => { for (const e of await reader.list(base)) if (e.directory && /(?:^|\/)(?:skill|skills)$/.test(e.path)) await descendants(reader, e.path, paths, true); };
    for (const e of top) {
      if (!e.directory) continue;
      if (e.path === 'skills' || e.path === 'skill') await descendants(reader, e.path, paths, true);
      else if (roots.includes(e.path) && e.path !== '.config') await scanRoots(e.path);
      else if (e.path === '.config') { const entries = await reader.list(e.path); if (entries.some(e => e.directory && e.path === '.config/opencode')) await scanRoots('.config/opencode'); }
      else if (!e.path.startsWith('.')) { // Explicitly selected custom skill root: only children actually containing SKILL.md.
        const children = await reader.list(e.path); if (children.some(c => c.file && c.path === e.path + '/SKILL.md')) paths.push(e.path + '/SKILL.md');
      }
    }
    return [...new Set(paths)];
  },
  probeVersion(f) {
    if (isSkill(f)) { parseSkill(f); return { supported: true, version: 'skill-unversioned', reason: 'skill 本身没有 OpenCode 版本字段；只按1.18.32已核对结构读取，待兼容检查' }; }
    if (f.path.endsWith('.md')) return { supported: false, version: 'unknown', reason: '1.18.32 CLI 仅验证目录型 SKILL.md；扁平 Markdown 未验证，请手动选择支持的 SKILL.md' };
    const v = json(f), info = row(v.info, '$.info');
    return { supported: info.version === openCodeVersion && Array.isArray(v.messages) && v.schemaVersion === undefined && v.formatVersion === undefined, version: String(info.version ?? 'unknown'), reason: '仅验证 OpenCode 1.18.32 官方 export JSON；缺失/未知/未来版本拒绝。使用该版本 opencode export <sessionID> > session.opencode.json，数据库不直接导入' };
  },
  async list(f, reader) {
    if (!isSkill(f)) { const raw = json(f), info = row(raw.info, '$.info'); return [{ namespace: 'opencode-project:' + str(info.projectID, '$.projectID'), raw, envelope: { exportShape: 'opencode-export', verifiedCLI: openCodeVersion }, path: f.path }]; }
    const parsed = parseSkill(f), base = posix.dirname(f.path), resources: string[] = [];
    // Only SKILL.md owns a resource directory. Flat Markdown has no unambiguous resource ownership.
    if (reader && posix.basename(f.path) === 'SKILL.md') { const files: string[] = []; await descendants(reader, base, files, false); for (const p of files) if (p !== f.path) resources.push(base === '.' ? p : p.slice(base.length + 1)); }
    // Referenced local files are retained even when absent, so the preview reports missing resources.
    for (const m of parsed.body.matchAll(/\[[^\]]*\]\(([^\s)]+)(?:\s+"[^"]*")?\)/g)) { const link = m[1]!; if (!/^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i.test(link)) resources.push(decodeURIComponent(link.split('#')[0]!)); }
    const source = resolve(f.root ?? '.', f.path).replaceAll('\\', '/'), scope = f.skillScope ?? 'project';
    const raw = jsonValue.parse({ ...parsed, resources: [...new Set(resources)], scope });
    const c: Candidate = { namespace: 'opencode-skills:' + scope, raw, envelope: { source: 'opencode-skill', originalId: createHash('sha256').update(process.platform === 'win32' ? source.toLowerCase() : source).digest('hex') }, path: f.path, ...(base === '.' ? {} : { resourceBase: base }) };
    return [c];
  },
  convert(c) {
    const raw = row(c.raw, '$.raw'), envelope = row(c.envelope, '$.envelope');
    if (envelope.source === 'opencode-skill') {
      const fm = row(raw.frontmatter, '$.frontmatter'), metadata = fm.metadata && typeof fm.metadata === 'object' && !Array.isArray(fm.metadata) ? fm.metadata : {};
      return skillSchema.parse({ kind: 'skill', originalId: envelope.originalId, name: raw.name, body: raw.body, scope: raw.scope, resources: raw.resources, tools: [], dependencies: typeof fm.compatibility === 'string' && fm.compatibility ? [fm.compatibility] : [], invocation: { user: true, model: fm['disable-model-invocation'] !== true && metadata['opencode/autoinvoke'] !== false && metadata['opencode/autoinvoke'] !== 'false' } });
    }
    const info = row(raw.info, '$.info'), id = str(info.id, '$.id'), messages: Extract<ImportItem, { kind: 'session' }>['messages'] = [], models = new Set<string>(), usage: JsonValue[] = [], messageIDs = new Set<string>(), partIDs = new Set<string>();
    const add = (v: Omit<typeof messages[number], 'sequence'>) => messages.push({ sequence: messages.length, ...v });
    let interrupted: boolean | undefined;
    for (const value of list(raw.messages, '$.messages')) {
      const msg = row(value, '$.message'), mi = row(msg.info, '$.message.info'), mid = str(mi.id, '$.message.id');
      if (mi.sessionID !== id || messageIDs.has(mid)) fail('CONFLICT', '$.message', '消息归属错误/重复ID；重新导出完整会话'); messageIDs.add(mid);
      if (mi.role !== 'user' && mi.role !== 'assistant') fail('UNSUPPORTED_FEATURE', '$.role', '未知 OpenCode 消息角色；原文件保留，不猜测当前角色');
      const time = row(mi.time, '$.time'), created = stamp(time.created), role = mi.role;
      const model = role === 'user' && mi.model ? row(mi.model, '$.model') : mi;
      if (typeof model.providerID === 'string' && typeof model.modelID === 'string') models.add(model.providerID + '/' + model.modelID);
      if (role === 'assistant') { if (mi.tokens !== undefined || mi.cost !== undefined) usage.push({ messageID: mid, ...(mi.tokens === undefined ? {} : { tokens: mi.tokens }), ...(mi.cost === undefined ? {} : { cost: mi.cost }) }); if (mi.error && row(mi.error, '$.error').name === 'MessageAbortedError') interrupted = true; }
      if (typeof mi.system === 'string') add({ role: 'system', text: mi.system, ...(created ? { timestamp: created } : {}) });
      const parts = list(msg.parts, '$.parts');
      if (!parts.length) add({ role, text: '', ...(created ? { timestamp: created } : {}) });
      for (const value of parts) {
        const p = row(value, '$.part'), pid = str(p.id, '$.part.id');
        if (p.sessionID !== id || p.messageID !== mid || partIDs.has(pid)) fail('CONFLICT', '$.part', '事件归属错误/重复ID；不能拼接其他会话'); partIDs.add(pid);
        const type = str(p.type, '$.part.type'), pt = p.time && typeof p.time === 'object' && !Array.isArray(p.time) ? p.time : {};
        const at = stamp(pt.start ?? pt.created) ?? created;
        if (type === 'text') add({ role, text: typeof p.text === 'string' ? p.text : str(p.text, '$.text'), ...(at ? { timestamp: at } : {}) });
        else if (type === 'tool') {
          const state = row(p.state, '$.tool.state'), status = str(state.status, '$.tool.status'), name = str(p.tool, '$.tool'), callId = str(p.callID, '$.callID'), tt = state.time ? row(state.time, '$.tool.time') : {};
          if (!['pending', 'running', 'completed', 'error'].includes(status)) fail('UNSUPPORTED_FEATURE', '$.tool.status', '未知工具状态；拒绝猜测成功结果');
          const start = stamp(tt.start) ?? created;
          add({ role: 'assistant', text: '', ...(start ? { timestamp: start } : {}), tool: { name, callId, phase: 'call', data: { input: state.input ?? null, status, partID: pid } } });
          if (status === 'running' || status === 'pending') interrupted = true;
          else { const end = stamp(tt.end); add({ role: 'tool', text: status === 'completed' ? (typeof state.output === 'string' ? state.output : str(state.output, '$.output')) : str(state.error, '$.error'), ...(end ? { timestamp: end } : {}), tool: { name, callId, phase: 'result', data: p } }); }
        } else add({ role: knownParts.has(type) ? 'event' : 'unknown', text: JSON.stringify(p), ...(at ? { timestamp: at } : {}) });
      }
      if (mi.error) add({ role: 'event', text: JSON.stringify({ messageID: mid, error: mi.error }), ...(created ? { timestamp: created } : {}) });
    }
    return sessionSchema.parse({ kind: 'session', originalId: id, name: info.title, project: info.directory, resources: [], messages, ...(info.time ? { createdAt: stamp(row(info.time, '$.time').created) } : {}), ...(info.parentID ? { parentId: info.parentID } : {}), ...(interrupted === undefined ? {} : { interrupted }), ...(models.size === 1 ? { model: [...models][0] } : {}), ...(usage.length ? { usage: { kind: 'historical-per-message', records: usage } } : {}) });
  },
  resourceResolve: item => item.resources,
  diagnostics(item) {
    if (item.kind === 'skill') return [warning('UNVERSIONED_SKILL', 'skill 没有工具版本；仅保留指令/元数据/资源，不证明原运行时兼容。作用域由导入选择指定，原配置权限/插件依赖待核对。'), warning('PENDING_COMPATIBILITY', 'skill 禁用；工具、环境依赖、名称冲突、调用策略和权限由后续兼容检查处理，不执行脚本。')];
    const out = [warning('EXPORT_VERSION_LIMIT', 'info.version 为会话创建版本；导出程序版本未单独提供。按1.18.32已验证结构读取，未知字段保留原始副本。')];
    if (item.messages.some(m => m.role === 'unknown')) out.push(warning('UNKNOWN_EVENT', '存在未知事件，已作为 unknown 数据保留；未转换为工具调用或推断成功。'));
    if (item.messages.some(m => m.role === 'event' && /"type":"file"|"attachments":/.test(m.text)) || item.messages.some(m => m.tool?.data && JSON.stringify(m.tool.data).includes('"attachments"'))) out.push(warning('ATTACHMENT_NOT_COPIED', '会话附件仅保留原URL/元数据，不读取原绝对路径或下载远程资源；附件尚未迁移。'));
    return out;
  }
};
