import { createHash } from 'node:crypto';
import { posix, resolve } from 'node:path';
import { parseDocument } from 'yaml';
import { fail, jsonValue, timestampSchema, type JsonValue } from '@everyonecode/contracts';
import { sessionSchema, skillSchema, resourcePathSchema, type ImportItem, type Diagnostic } from '@everyonecode/importers-core/protocol';
import type { ImportAdapter, SourceFile, SourceDirectoryReader } from '@everyonecode/importers-core';

// Stored writer versions verified against actual local transcripts, not the current CLI version.
export const claudeCodeVersions = ['2.1.280', '2.1.299'] as const;
type Row = Record<string, JsonValue>;
function row(v: unknown, p: string): Row { if (!v || typeof v !== 'object' || Array.isArray(v)) fail('INVALID_VALUE', p, 'Claude Code 对象缺失/格式错误'); return v as Row; }
function str(v: unknown, p: string): string { if (typeof v !== 'string' || !v.length) fail('INVALID_VALUE', p, 'Claude Code 字符串缺失/为空'); return v; }
const decode = (f: SourceFile) => new TextDecoder('utf-8', { fatal: true }).decode(f.bytes).replace(/^\uFEFF/, '');
const markdown = (f: SourceFile) => f.path.endsWith('.md');
const warn = (code: string, message: string): Diagnostic => ({ path: 'claude-code', code, severity: 'warning', message });
function transcript(f: SourceFile): Row[] {
  const lines = decode(f).split(/\r?\n/); if (lines.at(-1) === '') lines.pop();
  if (!lines.length || lines.length > 1000) fail('LIMIT_EXCEEDED', '$.lines', '空会话或超过1000条记录；选择完整较小副本，不能截断');
  return lines.map((line, i) => { try { return row(jsonValue.parse(JSON.parse(line)), '$.lines[' + i + ']'); } catch { fail('INVALID_VALUE', '$.lines[' + i + ']', 'JSONL 损坏、空行、截断或超出JSON限制；复制已停止写入的完整来源'); } });
}
function parseSkill(f: SourceFile) {
  const original = decode(f), m = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/.exec(original);
  if (!m && original.startsWith('---')) fail('INVALID_VALUE', '$.frontmatter', 'YAML frontmatter 未闭合');
  let frontmatter: Row = {};
  if (m) { const d = parseDocument(m[1]!, { uniqueKeys: true, strict: true }); if (d.errors.length) fail('INVALID_VALUE', '$.frontmatter', 'YAML 损坏/重复字段'); frontmatter = d.toJS({ maxAliasCount: 0 }) === null ? {} : row(jsonValue.parse(d.toJS({ maxAliasCount: 0 })), '$.frontmatter'); }
  const command = posix.basename(f.path) !== 'SKILL.md', directory = posix.dirname(f.path), name = command ? posix.basename(f.path, '.md') : frontmatter.name ?? posix.basename(directory === '.' ? (f.root ?? '.').replaceAll('\\', '/') : directory);
  if (typeof name !== 'string' || !/^[a-z0-9_-]{1,64}$/.test(name)) fail('INVALID_VALUE', '$.name', '名称须为1～64位小写字母、数字、下划线或连字符；单文件无名称时请显式提供');
  const body = m ? m[2]! : original; if (!body.trim()) fail('INVALID_VALUE', '$.body', 'skill/命令正文为空');
  for (const key of ['disable-model-invocation', 'user-invocable']) if (frontmatter[key] !== undefined && typeof frontmatter[key] !== 'boolean') fail('INVALID_VALUE', '$.' + key, '调用策略必须是布尔值');
  if (frontmatter.description !== undefined && (typeof frontmatter.description !== 'string' || frontmatter.description.length > 1024)) fail('INVALID_VALUE', '$.description', 'description 必须为不超过1024字符的文本');
  return { original, frontmatter, name, body, command };
}
async function walk(reader: SourceDirectoryReader, base: string, kind: 'sessions' | 'skills' | 'commands' | 'resources', out: string[]): Promise<void> {
  for (const e of (await reader.list(base)).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)) {
    if (e.file && (kind === 'resources' || kind === 'sessions' && /^[a-f0-9-]{36}\.jsonl$/.test(posix.basename(e.path)) || kind === 'skills' && posix.basename(e.path) === 'SKILL.md' || kind === 'commands' && e.path.endsWith('.md'))) out.push(e.path);
    else if (e.directory && !posix.basename(e.path).startsWith('.') && (kind !== 'sessions' || !['subagents', 'tool-results'].includes(posix.basename(e.path)))) await walk(reader, e.path, kind, out);
  }
}
function toolNames(v: JsonValue | undefined): string[] {
  if (v === undefined) return [];
  if (Array.isArray(v) && v.every(x => typeof x === 'string')) return v as string[];
  if (typeof v !== 'string') fail('INVALID_VALUE', '$.tools', 'allowed-tools/disallowed-tools 必须是文本或文本数组');
  // Keep permission expressions intact, including whitespace inside Bash(...).
  return v.match(/[^\s,()]+(?:\([^)]*\))?/g) ?? [];
}
const eventTypes = new Set(['mode', 'permission-mode', 'atis-latch', 'file-history-snapshot', 'file-history-delta', 'attachment', 'ai-title', 'custom-title', 'agent-name', 'last-prompt', 'system', 'cost-state', 'queue-operation', 'progress', 'summary']);
export const claudeCodeAdapter: ImportAdapter = {
  id: 'claude-code', version: '1.0.0', name: 'Claude Code · 已核对 JSONL / skill / commands', sessions: true, skills: true,
  description: '仅验证写入器2.1.280/2.1.299完整JSONL，按文件/内容块顺序归档，非活动分支恢复。手选CLAUDE_CONFIG_DIR、projects或项目目录副本；.claude/skills及commands保留调用限制和资源，禁用待转换。不读取账户、settings、history.jsonl或原附件路径。',
  async discover(reader) {
    const out: string[] = [], top = await reader.list('.');
    for (const e of top) {
      if (e.file && (e.path === 'SKILL.md' || /^[a-f0-9-]{36}\.jsonl$/.test(e.path))) out.push(e.path);
      else if (e.directory && ['projects', 'skills', 'commands'].includes(e.path)) await walk(reader, e.path, e.path === 'projects' ? 'sessions' : e.path as 'skills' | 'commands', out);
      else if (e.directory && e.path === '.claude') for (const child of await reader.list(e.path)) { const kind = posix.basename(child.path); if (child.directory && ['projects', 'skills', 'commands'].includes(kind)) await walk(reader, child.path, kind === 'projects' ? 'sessions' : kind as 'skills' | 'commands', out); }
      else if (e.directory && !e.path.startsWith('.')) {
        // A selected encoded-project or custom skill/commands root. No parent/config traversal.
        const children = await reader.list(e.path);
        if (children.some(c => c.file && posix.basename(c.path) === 'SKILL.md')) out.push(e.path + '/SKILL.md');
        else for (const c of children) if (c.file && /^[a-f0-9-]{36}\.jsonl$/.test(posix.basename(c.path))) out.push(c.path);
      }
    }
    return [...new Set(out)];
  },
  probeVersion(f) {
    if (markdown(f)) { parseSkill(f); return { supported: true, version: 'skill-unversioned', reason: '无版本skill/legacy命令按核对结构读取，禁用待检查' }; }
    const rows = transcript(f), writers = [...new Set(rows.map(r => r.version).filter(v => v !== undefined))];
    return { supported: writers.length > 0 && writers.every(v => typeof v === 'string' && (claudeCodeVersions as readonly string[]).includes(v)) && rows.every(r => r.schemaVersion === undefined && r.formatVersion === undefined), version: writers.join(',') || 'unknown', reason: '仅支持已核对 Claude Code 写入器2.1.280/2.1.299完整JSONL；未知/缺失版本拒绝。请选择projects内完整会话副本，不使用history.jsonl/--output-format stream-json' };
  },
  async list(f, reader) {
    if (!markdown(f)) return [{ namespace: 'claude-code-session', raw: transcript(f), envelope: { source: 'claude-code-jsonl', order: 'file-then-content-block' }, path: f.path }];
    const parsed = parseSkill(f), base = posix.dirname(f.path), all: string[] = [];
    // Legacy commands share their parent directory: copy only explicitly linked resources.
    if (!parsed.command && reader) await walk(reader, base, 'resources', all);
    const resources = all.filter(p => p !== f.path).map(p => base === '.' ? p : p.slice(base.length + 1));
    for (const m of parsed.body.matchAll(/\[[^\]]*\]\(([^\s)]+)(?:\s+"[^"]*")?\)/g)) { const link = m[1]!; if (!/^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i.test(link)) resources.push(decodeURIComponent(link.split('#')[0]!)); }
    const scope = f.skillScope ?? 'project', source = resolve(f.root ?? '.', f.path).replaceAll('\\', '/'), safe: string[] = [], refused: string[] = [];
    for (const p of new Set(resources)) { try { resourcePathSchema.parse(p); safe.push(p); } catch { refused.push(p); } }
    return [{ namespace: 'claude-code-skills:' + scope, raw: jsonValue.parse({ ...parsed, scope, resources: safe, refused }), envelope: { source: 'claude-code-skill', originalId: createHash('sha256').update(process.platform === 'win32' ? source.toLowerCase() : source).digest('hex') }, path: f.path, ...(base === '.' ? {} : { resourceBase: base }) }];
  },
  convert(c) {
    if (row(c.envelope, '$.envelope').source === 'claude-code-skill') {
      const raw = row(c.raw, '$.skill'), fm = row(raw.frontmatter, '$.frontmatter'), body = str(raw.body, '$.body'), tools = toolNames(fm['allowed-tools']), denied = toolNames(fm['disallowed-tools']), dependencies: string[] = [];
      for (const k of ['context', 'agent', 'hooks', 'model', 'effort', 'paths']) if (fm[k] !== undefined) dependencies.push('Claude Code 专有 ' + k + '：' + JSON.stringify(fm[k]));
      if (denied.length) dependencies.push('Claude Code disallowed-tools：' + denied.join(', '));
      if (/!`/.test(body)) dependencies.push('Claude Code 动态命令注入：只保存文本，待转换');
      if (/\$(?:ARGUMENTS|\d+|\{CLAUDE_[A-Z_]+\})/.test(body)) dependencies.push('Claude Code 参数/目录替换：待转换');
      if (tools.length || /\b(?:mcp__|Task\(|Agent\(|Skill\()/i.test(body)) dependencies.push('原工具名称/权限/MCP或插件依赖：待映射；allowed-tools不构成当前授权');
      if (Array.isArray(raw.refused)) for (const p of raw.refused) dependencies.push('资源路径拒绝（越界/敏感/无效）：' + String(p));
      return skillSchema.parse({ kind: 'skill', originalId: row(c.envelope, '$.envelope').originalId, name: raw.name, body, scope: raw.scope, resources: raw.resources, tools, dependencies, invocation: { user: fm['user-invocable'] !== false, model: fm['disable-model-invocation'] !== true } });
    }
    const rows = c.raw as Row[], ids = [...new Set(rows.map(r => r.sessionId).filter(v => v !== undefined))];
    if (ids.length !== 1) fail('CONFLICT', '$.sessionId', '缺失会话ID或混合多个会话，拒绝拼接'); const id = str(ids[0], '$.sessionId');
    const messages: Extract<ImportItem, { kind: 'session' }>['messages'] = [], calls = new Map<string, string>(), results = new Set<string>(), uuids = new Set<string>(), models = new Set<string>(), usage: Row[] = [];
    let lastAssistantStop: JsonValue | undefined;
    for (const r of rows) {
      const type = str(r.type, '$.type');
      if (r.uuid !== undefined) { const uuid = str(r.uuid, '$.uuid'); if (uuids.has(uuid)) fail('CONFLICT', '$.uuid', '重复消息UUID；不能悄悄覆盖历史'); if (r.parentUuid !== undefined && r.parentUuid !== null && !uuids.has(str(r.parentUuid, '$.parentUuid'))) fail('CONFLICT', '$.parentUuid', '父消息缺失/乱序；请选择完整会话副本，不读取外部路径补段'); uuids.add(uuid); }
      if ((type === 'user' || type === 'assistant') && r.version === undefined) fail('INVALID_VALUE', '$.version', '消息缺失写入版本');
      const at = r.timestamp === undefined ? undefined : timestampSchema.parse(r.timestamp), add = (v: Omit<typeof messages[number], 'sequence' | 'timestamp'>) => messages.push({ sequence: messages.length, ...(at ? { timestamp: at } : {}), ...v });
      if (type !== 'user' && type !== 'assistant') { add({ role: eventTypes.has(type) ? 'event' : 'unknown', text: JSON.stringify(r) }); continue; }
      const message = row(r.message, '$.message'); if (message.role !== type) fail('CONFLICT', '$.role', '封套角色与消息角色不一致');
      if (r.sessionId !== id || typeof r.uuid !== 'string') fail('INVALID_VALUE', '$.message', '会话消息须有当前sessionId及独立UUID');
      if (type === 'assistant') { if (typeof message.model === 'string') models.add(message.model); if (message.usage !== undefined) usage.push({ uuid: r.uuid!, messageId: message.id ?? null, usage: message.usage }); lastAssistantStop = message.stop_reason; }
      const role = r.isMeta === true || r.isSidechain === true || r.isCompactSummary === true ? 'event' as const : type;
      if (typeof message.content === 'string') add({ role, text: message.content });
      else if (Array.isArray(message.content) && message.content.length) for (const block of message.content) {
        const b = row(block, '$.content');
        if (b.type === 'text') add({ role, text: str(b.text, '$.text') });
        else if (b.type === 'tool_use') { if (type !== 'assistant') fail('CONFLICT', '$.tool_use', 'tool_use必须属于assistant'); const callId = str(b.id, '$.tool_use.id'), name = str(b.name, '$.tool_use.name'); if (calls.has(callId)) fail('CONFLICT', '$.tool_use.id', '重复工具调用ID'); calls.set(callId, name); add({ role: 'tool', text: JSON.stringify(b.input ?? null), tool: { name, callId, phase: 'call', data: b } }); }
        else if (b.type === 'tool_result') { if (type !== 'user') fail('CONFLICT', '$.tool_result', 'tool_result必须属于user封套'); const callId = str(b.tool_use_id, '$.tool_use_id'); if (results.has(callId)) fail('CONFLICT', '$.tool_use_id', '重复工具结果ID'); results.add(callId); add({ role: 'tool', text: typeof b.content === 'string' ? b.content : JSON.stringify(b.content ?? null), tool: { name: calls.get(callId) ?? 'unknown', callId, phase: 'result', data: b } }); }
        else add({ role: ['thinking', 'redacted_thinking', 'image', 'document'].includes(String(b.type)) ? 'event' : 'unknown', text: JSON.stringify(b) });
      } else fail('INVALID_VALUE', '$.content', '消息content须为文本或非空内容块数组');
    }
    const first = rows.find(r => r.type === 'user' || r.type === 'assistant'), title = [...rows].reverse().find(r => typeof r.customTitle === 'string' || typeof r.aiTitle === 'string');
    if (!first) fail('INVALID_VALUE', '$.messages', '来源没有用户/assistant消息，不是可导入会话');
    return sessionSchema.parse({ kind: 'session', originalId: id, name: title?.customTitle ?? title?.aiTitle ?? 'Claude Code ' + id, ...(typeof first.cwd === 'string' ? { project: first.cwd } : {}), ...(typeof first.timestamp === 'string' ? { createdAt: first.timestamp } : {}), resources: [], messages, ...(models.size === 1 ? { model: [...models][0] } : {}), ...(usage.length ? { usage: { origin: 'raw-assistant-block-snapshots-not-additive', records: usage } } : {}), ...(calls.size && [...calls.keys()].some(k => !results.has(k)) ? { interrupted: true } : lastAssistantStop === 'end_turn' ? { interrupted: false } : {}) });
  },
  resourceResolve: item => item.resources,
  diagnostics(item) {
    if (item.kind === 'skill') return [warn('PENDING_COMPATIBILITY', '无写入版本skill/命令仅保存为禁用资料；作用域/调用限制保留，不继承原权限'), ...item.dependencies.map(d => warn('REQUIRES_CONVERSION', d))];
    const out = [warn('ARCHIVE_ORDER', '按原文件及内容块顺序归档，保留UUID/parentUuid原始图；含旧分支/元数据，不等于恢复活动会话。原用量为分片快照，禁止相加或记当前账单')];
    if (item.messages.some(m => m.role === 'unknown')) out.push(warn('UNKNOWN_EVENT', '未知事件/内容块保留原始数据，未猜测为普通消息'));
    if (item.messages.some(m => m.tool?.phase === 'result' && m.tool.name === 'unknown')) out.push(warn('ORPHAN_TOOL_RESULT', '工具结果没有对应调用，名称未知，不能重放'));
    if (item.interrupted) out.push(warn('INTERRUPTED', '存在无结果工具调用，仅保留中断状态，不重试'));
    return out;
  }
};
