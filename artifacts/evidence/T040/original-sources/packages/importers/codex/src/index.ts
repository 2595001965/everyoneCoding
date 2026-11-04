import { createHash } from 'node:crypto';
import { posix, resolve } from 'node:path';
import { parseDocument } from 'yaml';
import { fail, jsonValue, timestampSchema, type JsonValue } from '@everyonecode/contracts';
import { sessionSchema, skillSchema, type ImportItem, type Diagnostic } from '@everyonecode/importers-core/protocol';
import type { ImportAdapter, SourceFile, SourceDirectoryReader } from '@everyonecode/importers-core';

// Exact installed writers with real, redacted rollout fixtures. This is not a semver range.
export const codexVersions = ['0.156.1', '0.163.0-alpha.10.2'] as const;
type Row = Record<string, JsonValue>;
function row(v: unknown, p: string): Row { if (!v || typeof v !== 'object' || Array.isArray(v)) fail('INVALID_VALUE', p, 'Codex 对象缺失/格式错误'); return v as Row; }
function str(v: unknown, p: string): string { if (typeof v !== 'string' || !v.length) fail('INVALID_VALUE', p, 'Codex 字符串缺失/为空'); return v; }
function array(v: unknown, p: string): JsonValue[] { if (!Array.isArray(v)) fail('INVALID_VALUE', p, 'Codex 数组缺失'); return v; }
const decode = (f: SourceFile) => new TextDecoder('utf-8', { fatal: true }).decode(f.bytes).replace(/^\uFEFF/, '');
const warning = (code: string, message: string): Diagnostic => ({ path: 'codex', code, severity: 'warning', message });
const isSkill = (f: SourceFile) => posix.basename(f.path) === 'SKILL.md';
function rollout(f: SourceFile): Row[] {
  const lines = decode(f).split(/\r?\n/); if (lines.at(-1) === '') lines.pop();
  if (!lines.length || lines.length > 1000) fail('LIMIT_EXCEEDED', '$.lines', '会话为空或超过1000条记录；选择较小完整来源，不截断');
  return lines.map((line, i) => {
    try { return row(jsonValue.parse(JSON.parse(line)), '$.lines[' + i + ']'); }
    catch { fail('INVALID_VALUE', '$.lines[' + i + ']', 'Codex JSONL 损坏、空行、截断或超出JSON限制；复制完整已停止写入的来源后重选'); }
  });
}
function yaml(text: string): Row {
  const doc = parseDocument(text, { uniqueKeys: true, strict: true });
  if (doc.errors.length) fail('INVALID_VALUE', '$.yaml', 'Codex YAML 损坏/重复字段；先修复副本');
  return row(jsonValue.parse(doc.toJS({ maxAliasCount: 0 })), '$.yaml');
}
function skill(f: SourceFile) {
  const original = decode(f), m = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/.exec(original);
  if (!m) fail('INVALID_VALUE', '$.frontmatter', '需要完整 SKILL.md YAML frontmatter');
  const frontmatter = yaml(m[1]!), name = str(frontmatter.name, '$.name'), description = str(frontmatter.description, '$.description');
  if (name.length > 64 || description.length > 1024 || !m[2]!.trim()) fail('INVALID_VALUE', '$.skill', '名称/描述超限或正文为空');
  return { original, frontmatter, name, body: m[2]! };
}
async function descendants(reader: SourceDirectoryReader, base: string, kind: 'rollout' | 'skill' | 'resource', out: string[]): Promise<void> {
  for (const e of (await reader.list(base)).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)) {
    if (kind === 'resource' && !e.directory || e.file && (kind === 'skill' && posix.basename(e.path) === 'SKILL.md' || kind === 'rollout' && /^rollout-.*\.jsonl$/.test(posix.basename(e.path)))) out.push(e.path);
    else if (e.directory && (kind === 'resource' || !posix.basename(e.path).startsWith('.') || posix.basename(e.path) === '.system')) await descendants(reader, e.path, kind, out);
  }
}
const knownTop = new Set(['session_meta', 'response_item', 'event_msg', 'turn_context', 'compacted', 'world_state', 'token_usage_record']);
const knownEvents = new Set(['task_started', 'task_complete', 'turn_aborted', 'token_count', 'user_message', 'agent_message', 'agent_reasoning', 'agent_reasoning_raw_content', 'item_started', 'item_completed', 'thread_settings_applied', 'thread_goal_updated', 'exec_command_begin', 'exec_command_end', 'mcp_tool_call_begin', 'mcp_tool_call_end', 'error', 'warning', 'session_configured', 'context_compacted']);

export const codexAdapter: ImportAdapter = {
  id: 'codex', version: '1.0.0', name: 'Codex · 已验证 CLI/桌面 JSONL / skill', sessions: true, skills: true,
  description: '仅验证 cli_version=0.156.1 / 0.163.0-alpha.10.2 的完整 rollout JSONL。只读所选根内 sessions/archived_sessions、.codex/.agents/skills 或单选文件；CODEX_HOME 覆盖根须手动选择。不读账户/配置/数据库，不恢复原进程。未知版本拒绝；skill 无版本、禁用待检查。',
  async discover(reader) {
    const top = await reader.list('.'), paths = top.filter(e => e.file && /^rollout-.*\.jsonl$/.test(e.path)).map(e => e.path);
    if (top.some(e => e.file && e.path === 'SKILL.md')) return [...paths, 'SKILL.md'];
    for (const e of top) {
      if (!e.directory) continue;
      if (['sessions', 'archived_sessions'].includes(e.path)) await descendants(reader, e.path, 'rollout', paths);
      else if (['skills', '.system'].includes(e.path)) await descendants(reader, e.path, 'skill', paths);
      else if (['.codex', '.agents'].includes(e.path)) {
        for (const child of await reader.list(e.path)) if (child.directory && ['skills', ...(e.path === '.codex' ? ['sessions', 'archived_sessions'] : [])].includes(posix.basename(child.path))) await descendants(reader, child.path, posix.basename(child.path) === 'skills' ? 'skill' : 'rollout', paths);
      } else if (!e.path.startsWith('.')) {
        // Date-directory selection inside sessions, or an explicitly selected custom skill root.
        if (/^\d{2,4}$/.test(e.path)) await descendants(reader, e.path, 'rollout', paths);
        else if ((await reader.list(e.path)).some(c => c.file && c.path === e.path + '/SKILL.md')) paths.push(e.path + '/SKILL.md');
      }
    }
    return [...new Set(paths)];
  },
  probeVersion(f) {
    if (isSkill(f)) { skill(f); return { supported: true, version: 'skill-unversioned', reason: '仅核对目录型 SKILL.md / agents/openai.yaml；无写入器版本，保存为禁用资料' }; }
    const rows = rollout(f), meta = rows[0]!.type === 'session_meta' ? row(rows[0]!.payload, '$.session_meta') : {};
    const v = meta.cli_version;
    return { supported: typeof v === 'string' && (codexVersions as readonly string[]).includes(v) && rows[0]!.schemaVersion === undefined && rows[0]!.formatVersion === undefined, version: typeof v === 'string' ? v : 'unknown', reason: '仅支持 Codex 0.156.1 / 0.163.0-alpha.10.2 的 session_meta 开头完整 rollout JSONL；未知/缺失版本拒绝。手动选择对应 CODEX_HOME/sessions 或 archived_sessions 的完整副本，不使用 history.jsonl/exec --json/账户数据库' };
  },
  async list(f, reader) {
    if (!isSkill(f)) return [{ namespace: 'codex-thread', raw: rollout(f), envelope: { source: 'codex-rollout-jsonl' }, path: f.path }];
    const parsed = skill(f), base = posix.dirname(f.path), all: string[] = [];
    if (reader) await descendants(reader, base, 'resource', all);
    const relative = (p: string) => base === '.' ? p : p.slice(base.length + 1), resources = all.filter(p => p !== f.path).map(relative), metadataPath = posix.join(base, 'agents/openai.yaml');
    let metadata: Row = {};
    if (all.includes(metadataPath)) {
      if (!reader?.read) fail('UNSUPPORTED_FEATURE', '$.metadata', '当前来源读取器不能读取调用策略，拒绝猜测；使用桌面受控导入');
      metadata = yaml(decode(await reader.read(metadataPath)));
    }
    for (const m of parsed.body.matchAll(/\[[^\]]*\]\(([^\s)]+)(?:\s+"[^"]*")?\)/g)) {
      const link = m[1]!; if (!/^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i.test(link)) resources.push(decodeURIComponent(link.split('#')[0]!));
    }
    const source = resolve(f.root ?? '.', f.path).replaceAll('\\', '/'), scope = f.skillScope ?? 'project';
    return [{ namespace: 'codex-skills:' + scope, raw: jsonValue.parse({ ...parsed, metadata, scope, resources: [...new Set(resources)] }), envelope: { source: 'codex-skill', originalId: createHash('sha256').update(process.platform === 'win32' ? source.toLowerCase() : source).digest('hex') }, path: f.path, ...(base === '.' ? {} : { resourceBase: base }) }];
  },
  convert(c) {
    if (row(c.envelope, '$.envelope').source === 'codex-skill') {
      const raw = row(c.raw, '$.skill'), metadata = row(raw.metadata, '$.metadata'), policy = metadata.policy === undefined ? {} : row(metadata.policy, '$.policy');
      if (policy.allow_implicit_invocation !== undefined && typeof policy.allow_implicit_invocation !== 'boolean') fail('INVALID_VALUE', '$.policy', 'allow_implicit_invocation 必须是布尔值');
      const dependency = metadata.dependencies === undefined ? {} : row(metadata.dependencies, '$.dependencies');
      const tools = dependency.tools === undefined ? [] : array(dependency.tools, '$.dependencies.tools').map(d => JSON.stringify(d));
      return skillSchema.parse({ kind: 'skill', originalId: row(c.envelope, '$.envelope').originalId, name: raw.name, body: raw.body, scope: raw.scope, resources: raw.resources, tools: [], dependencies: tools, invocation: { user: true, model: policy.allow_implicit_invocation !== false } });
    }
    const rows = array(c.raw, '$.rollout').map(v => row(v, '$.line')), meta = row(rows[0]!.payload, '$.meta'), id = str(meta.id, '$.id');
    if (meta.history_base !== undefined && meta.history_base !== null) fail('UNSUPPORTED_FEATURE', '$.history_base', '该会话依赖分页/继承前缀，本适配器不读取外部路径；请选择完整独立副本或手工交换格式，不能伪称完整历史');
    const messages: Extract<ImportItem, { kind: 'session' }>['messages'] = [], models = new Set<string>(), usage: JsonValue[] = [], calls = new Map<string, string>(), results = new Set<string>(), responseIds = new Set<string>();
    let ordinal = -1, hasOrdinal: boolean | undefined, interrupted: boolean | undefined, activeTurn = false;
    for (const [i, r] of rows.entries()) {
      const type = str(r.type, '$.type'), p = row(r.payload, '$.payload'), at = r.timestamp === undefined ? undefined : timestampSchema.parse(r.timestamp);
      hasOrdinal ??= r.ordinal !== undefined;
      if (hasOrdinal !== (r.ordinal !== undefined) || r.ordinal !== undefined && (typeof r.ordinal !== 'number' || !Number.isSafeInteger(r.ordinal) || r.ordinal <= ordinal)) fail('CONFLICT', '$.ordinal', 'Codex ordinal 缺失/重复/乱序；不能拼接或重排历史');
      if (typeof r.ordinal === 'number') ordinal = r.ordinal;
      if (type === 'session_meta') { if (i !== 0) fail('CONFLICT', '$.meta', '一个文件包含多个会话头，拒绝拼接'); continue; }
      if (p.thread_id !== undefined && p.thread_id !== id || p.session_id !== undefined && p.session_id !== (meta.session_id ?? id)) fail('CONFLICT', '$.thread', '事件属于另一会话，拒绝拼接');
      const add = (v: Omit<typeof messages[number], 'sequence' | 'timestamp'>) => messages.push({ sequence: i, ...(at ? { timestamp: at } : {}), ...v });
      if (type === 'response_item') {
        const pt = str(p.type, '$.response_item.type');
        if (pt === 'message') {
          const role = str(p.role, '$.role'), parts = array(p.content, '$.content');
          if (!['system', 'developer', 'user', 'assistant'].includes(role)) fail('UNSUPPORTED_FEATURE', '$.role', '未知 Codex 消息角色，拒绝冒充普通文本');
          const text = parts.map(v => { const part = row(v, '$.content'); return ['input_text', 'output_text'].includes(String(part.type)) ? (typeof part.text === 'string' ? part.text : str(part.text, '$.text')) : JSON.stringify(part); }).join('\n');
          // Developer messages have no equivalent current role: retain explicitly as historical event data.
          add({ role: role === 'developer' ? 'event' : role as 'system' | 'user' | 'assistant', text: role === 'developer' ? JSON.stringify(p) : text });
        } else if (pt === 'function_call' || pt === 'custom_tool_call') {
          const cid = str(p.call_id, '$.call_id'), name = str(p.name, '$.name'); if (calls.has(cid)) fail('CONFLICT', '$.call_id', '重复工具调用 ID，拒绝重放/猜测'); calls.set(cid, name);
          if (typeof (pt === 'function_call' ? p.arguments : p.input) !== 'string') fail('INVALID_VALUE', '$.input', '工具输入必须保留原字符串');
          add({ role: 'assistant', text: '', tool: { name, callId: cid, phase: 'call', data: p } });
        } else if (pt === 'function_call_output' || pt === 'custom_tool_call_output') {
          const cid = str(p.call_id, '$.call_id'); if (results.has(cid)) fail('CONFLICT', '$.call_id', '重复工具结果 ID'); results.add(cid);
          if (p.output === undefined) fail('INVALID_VALUE', '$.output', '工具结果缺失，不能推断成功');
          add({ role: 'tool', text: typeof p.output === 'string' ? p.output : JSON.stringify(p.output), tool: { name: calls.get(cid) ?? (typeof p.name === 'string' ? p.name : 'unknown-codex-tool'), callId: cid, phase: 'result', data: p } });
        } else add({ role: ['reasoning', 'additional_tools'].includes(pt) ? 'event' : 'unknown', text: JSON.stringify(p) });
      } else {
        if (type === 'turn_context' && typeof p.model === 'string') models.add(p.model);
        if (type === 'token_usage_record') {
          const rid = str(p.response_id, '$.response_id'); if (responseIds.has(rid)) fail('CONFLICT', '$.response_id', '重复原用量请求 ID，拒绝重复计数'); responseIds.add(rid); usage.push(p);
        }
        if (type === 'event_msg') {
          if (p.type === 'task_started') activeTurn = true;
          if (p.type === 'task_complete') { activeTurn = false; interrupted = false; }
          if (p.type === 'turn_aborted') { activeTurn = false; interrupted = true; }
        }
        add({ role: knownTop.has(type) && (type !== 'event_msg' || knownEvents.has(String(p.type))) ? 'event' : 'unknown', text: JSON.stringify({ type, payload: p }) });
      }
    }
    if (activeTurn || [...calls.keys()].some(k => !results.has(k))) interrupted = true;
    const parent = meta.parent_thread_id ?? meta.forked_from_id;
    return sessionSchema.parse({ kind: 'session', originalId: id, name: typeof meta.title === 'string' && meta.title ? meta.title : 'Codex ' + id, resources: [], messages,
      ...(typeof meta.cwd === 'string' && meta.cwd ? { project: meta.cwd } : {}), ...(meta.timestamp === undefined ? {} : { createdAt: timestampSchema.parse(meta.timestamp) }), ...(parent === undefined ? {} : { parentId: str(parent, '$.parent') }), ...(interrupted === undefined ? {} : { interrupted }), ...(models.size === 1 ? { model: [...models][0] } : {}),
      ...(usage.length ? { usage: { kind: 'historical-codex-response-records', records: usage } } : {}) });
  },
  resourceResolve: item => item.resources,
  diagnostics(item) {
    if (item.kind === 'skill') return [warning('UNVERSIONED_SKILL', 'SKILL.md 无写入器版本；保留 frontmatter、agents/openai.yaml、作用域及资源。CODEX_HOME/config启用列表和原插件权限不继承，保持禁用待T064。'), warning('PENDING_COMPATIBILITY', '原工具名称、环境/MCP依赖、名称冲突和调用权限需兼容检查；扫描不执行脚本。')];
    const out = [warning('HISTORY_ONLY', '只读取本文件；不跟随 history_base/附件/原路径，不恢复原进程或解密推理。developer与运行事件保留为历史数据，事件镜像不重复算普通消息。'), warning('USAGE_NOT_ADDED', '逐请求原用量独立保存；token_count/累计用量仅在原事件中保留，不与逐请求相加；缺失用量保持未知。')];
    if (item.messages.some(m => m.role === 'unknown')) out.push(warning('UNKNOWN_EVENT', '存在未支持的事件，按 unknown 原样保留，没有推断工具或成功结果。'));
    const calls = new Set(item.messages.filter(m => m.tool?.phase === 'call').map(m => m.tool!.callId));
    if (item.messages.some(m => m.tool?.phase === 'result' && !calls.has(m.tool.callId))) out.push(warning('ORPHAN_TOOL_RESULT', '工具结果缺前置调用；保留 call_id 和原数据，不补造调用。'));
    return out;
  }
};
