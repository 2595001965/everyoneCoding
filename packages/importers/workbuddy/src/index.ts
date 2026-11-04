import { createHash } from 'node:crypto';
import { posix, resolve } from 'node:path';
import { parseDocument } from 'yaml';
import { fail, jsonValue, timestampSchema, type JsonValue } from '@everyonecode/contracts';
import { sessionSchema, skillSchema, resourcePathSchema, type Diagnostic } from '@everyonecode/importers-core/protocol';
import type { ImportAdapter, SourceFile, SourceDirectoryReader } from '@everyonecode/importers-core';

type Row = Record<string, JsonValue>;
function row(v: unknown, p: string): Row { if (!v || typeof v !== 'object' || Array.isArray(v)) fail('INVALID_VALUE', p, 'WorkBuddy 对象缺失/格式错误'); return v as Row; }
function str(v: unknown, p: string): string { if (typeof v !== 'string' || !v.length) fail('INVALID_VALUE', p, 'WorkBuddy 字符串缺失/为空'); return v; }
const decode = (f: SourceFile) => { try { return new TextDecoder('utf-8', { fatal: true }).decode(f.bytes).replace(/^\uFEFF/, ''); } catch { return fail('INVALID_VALUE', '$.encoding', '不是可读 UTF-8（可能加密/压缩）；在 WorkBuddy 解锁后复制可读 JSONL，不读取密钥或尝试解密'); } };
const isSkill = (f: SourceFile) => posix.basename(f.path) === 'SKILL.md';
const warn = (code: string, message: string): Diagnostic => ({ path: 'workbuddy', code, severity: 'warning', message });
function transcript(f: SourceFile): Row[] {
  if (!f.path.endsWith('.jsonl')) fail('UNSUPPORTED_FEATURE', '$.file', 'WorkBuddy 会话只读完整 .jsonl 副本；不支持数据库、加密备份或 Markdown 摘要。请在原应用中打开并取得可读副本');
  const lines = decode(f).split(/\r?\n/); if (lines.at(-1) === '') lines.pop();
  if (!lines.length || lines.length > 1000) fail('LIMIT_EXCEEDED', '$.lines', '会话为空或超过1000条记录；选择完整较小会话，不能截断');
  return lines.map((line, i) => { try { return row(jsonValue.parse(JSON.parse(line)), '$.lines[' + i + ']'); } catch { return fail('INVALID_VALUE', '$.lines[' + i + ']', 'JSONL 损坏/截断或不是可读资料（可能加密）；在原应用核对后复制完整会话，不修改原文件或读取密钥'); } });
}
function skill(f: SourceFile) {
  const original = decode(f), m = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/.exec(original);
  if (!m && original.startsWith('---')) fail('INVALID_VALUE', '$.frontmatter', 'YAML frontmatter 未闭合');
  let frontmatter: Row = {};
  if (m) { const d = parseDocument(m[1]!, { uniqueKeys: true, strict: true }); if (d.errors.length) fail('INVALID_VALUE', '$.frontmatter', 'YAML 损坏/重复字段'); const v = d.toJS({ maxAliasCount: 0 }); if (v !== null) frontmatter = row(jsonValue.parse(v), '$.frontmatter'); }
  const dir = posix.dirname(f.path), name = frontmatter.name ?? posix.basename(dir === '.' ? (f.root ?? '.').replaceAll('\\', '/') : dir), body = m ? m[2]! : original;
  if (typeof name !== 'string' || !/^[a-z0-9_-]{1,64}$/.test(name)) fail('INVALID_VALUE', '$.name', 'skill名称须为1～64位小写字母、数字、下划线或连字符');
  if (!body.trim()) fail('INVALID_VALUE', '$.body', 'skill正文为空');
  for (const k of ['disable-model-invocation', 'user-invocable']) if (frontmatter[k] !== undefined && typeof frontmatter[k] !== 'boolean') fail('INVALID_VALUE', '$.' + k, '调用策略必须是布尔值');
  if (frontmatter.version !== undefined) str(frontmatter.version, '$.version');
  if (frontmatter.description !== undefined) str(frontmatter.description, '$.description');
  return { original, frontmatter, name, body };
}
async function walk(reader: SourceDirectoryReader, base: string, kind: 'sessions' | 'skills' | 'resources', out: string[]): Promise<void> {
  for (const e of (await reader.list(base)).sort((a,b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)) {
    const name = posix.basename(e.path);
    if (e.file && (kind === 'resources' || kind === 'sessions' && /^[a-f0-9-]{36}\.jsonl$/.test(name) || kind === 'skills' && name === 'SKILL.md')) out.push(e.path);
    else if (e.directory && !name.startsWith('.') && (kind !== 'sessions' || !['tool-results','subagents'].includes(name))) await walk(reader, e.path, kind, out);
  }
}
function tools(v: JsonValue | undefined): string[] {
  if (v === undefined) return [];
  if (Array.isArray(v) && v.every(x => typeof x === 'string')) return v as string[];
  if (typeof v !== 'string') fail('INVALID_VALUE', '$.allowed-tools', 'allowed-tools须为文本或文本数组');
  return v.match(/[^\s,()]+(?:\([^)]*\))?/g) ?? [];
}
function at(v: JsonValue | undefined): string | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0 || v > 8640000000000000) fail('INVALID_VALUE', '$.timestamp', '已核对的WorkBuddy时间须为毫秒整数，不猜测秒数或文本编码');
  return timestampSchema.parse(new Date(v).toISOString());
}
const eventTypes = new Set(['session-meta','file-history-snapshot','ai-title','reasoning','resend-fork-notice','credit-usage']);
export const workBuddyAdapter: ImportAdapter = {
  id: 'workbuddy', version: '1.0.0', name: 'WorkBuddy · 5.9.0环境核对的只读JSONL / skill', sessions: true, skills: true,
  description: '本机WorkBuddy5.9.0及真实会话结构核对；JSONL本身无写入器版本，明确降级归档，不推断所有版本兼容。有版本标记的未知格式拒绝；只读手选projects/skills副本，不读取账户/数据库/密钥，不运行历史工具，skill禁用待检查。',
  async discover(reader) {
    const out: string[] = [];
    for (const e of await reader.list('.')) {
      if (e.file && (e.path === 'SKILL.md' || /^[a-f0-9-]{36}\.jsonl$/.test(e.path))) out.push(e.path);
      else if (e.directory && ['projects','skills'].includes(e.path)) await walk(reader, e.path, e.path === 'projects' ? 'sessions' : 'skills', out);
      else if (e.directory && ['.workbuddy','.agents'].includes(e.path)) for (const c of await reader.list(e.path)) { const k = posix.basename(c.path); if (c.directory && (k === 'skills' || e.path === '.workbuddy' && k === 'projects')) await walk(reader, c.path, k === 'skills' ? 'skills' : 'sessions', out); }
      else if (e.directory && !e.path.startsWith('.')) {
        // Selected encoded project or explicit custom skill root, never parent/config discovery.
        const children = await reader.list(e.path);
        if (children.some(c => c.file && posix.basename(c.path) === 'SKILL.md')) out.push(e.path + '/SKILL.md');
        else for (const c of children) if (c.file && /^[a-f0-9-]{36}\.jsonl$/.test(posix.basename(c.path))) out.push(c.path);
      }
    }
    return [...new Set(out)];
  },
  probeVersion(f) {
    if (isSkill(f)) { const v = skill(f); return { supported: true, version: typeof v.frontmatter.version === 'string' ? 'skill-' + v.frontmatter.version : 'skill-unversioned', reason: 'skill正文与资源独立归档，包版本不等于应用版本，禁用待兼容检查' }; }
    const rows = transcript(f), first = rows[0]!, meta = first.meta;
    return { supported: first.type === 'session-meta' && !!meta && typeof meta === 'object' && !Array.isArray(meta) && meta['codebuddy.ai/hostKind'] === 'unopted' && rows.every(r => r.version === undefined && r.schemaVersion === undefined && r.formatVersion === undefined), version: 'jsonl-unversioned', reason: '仅核对WorkBuddy5.9.0环境中session-meta/hostKind=unopted的无版本JSONL；显式版本/未知结构未验证，拒绝。选择projects内完整只读会话副本，不把CodeBuddy/Claude导出或加密备份当作此格式' };
  },
  async list(f, reader) {
    if (!isSkill(f)) return [{ namespace: 'workbuddy-session', raw: transcript(f), envelope: { source: 'workbuddy-jsonl', order: 'file-then-content-block', writerVersion: 'unknown', inspectedApplication: '5.9.0' }, path: f.path }];
    const parsed = skill(f), base = posix.dirname(f.path), all: string[] = [];
    if (reader) await walk(reader, base, 'resources', all);
    const paths = all.filter(p => p !== f.path).map(p => base === '.' ? p : p.slice(base.length + 1));
    for (const m of parsed.body.matchAll(/\[[^\]]*\]\(([^\s)]+)(?:\s+"[^"]*")?\)|@((?:references|scripts|templates)\/[^\s`'"<>]+)/g)) { const p = m[1] ?? m[2]!; if (!/^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i.test(p)) paths.push(decodeURIComponent(p.split('#')[0]!)); }
    const safe: string[] = [], refused: string[] = [];
    for (const p of new Set(paths)) { try { resourcePathSchema.parse(p); if (/(?:^|\/)(?:keyblob|settings(?:\.local)?\.json|auth\.json|.*\.db(?:-shm|-wal)?)$/i.test(p)) fail('INVALID_VALUE', '$.resource', '不读取账户配置/密钥/数据库资源'); safe.push(p); } catch { refused.push(p); } }
    const scope = f.skillScope ?? 'project', source = resolve(f.root ?? '.', f.path).replaceAll('\\','/');
    return [{ namespace: 'workbuddy-skills:' + scope, raw: jsonValue.parse({ ...parsed, scope, resources: safe, refused }), envelope: { source: 'workbuddy-skill', originalId: createHash('sha256').update(process.platform === 'win32' ? source.toLowerCase() : source).digest('hex') }, path: f.path, ...(base === '.' ? {} : { resourceBase: base }) }];
  },
  convert(c) {
    if (row(c.envelope, '$.envelope').source === 'workbuddy-skill') {
      const raw = row(c.raw, '$.skill'), fm = row(raw.frontmatter, '$.frontmatter'), body = str(raw.body, '$.body'), allowed = tools(fm['allowed-tools']), dependencies: string[] = [];
      for (const k of ['context','agent','hooks','model','dependencies','mcp','compatibility']) if (fm[k] !== undefined) dependencies.push(('WorkBuddy 专有 ' + k + '：' + JSON.stringify(fm[k])).slice(0,300));
      if (allowed.length || /\b(?:mcp__|MCP|plugins?)\b/i.test(body)) dependencies.push('工具/插件/MCP权限待映射；原allowed-tools不是当前执行授权');
      if (/!`|\$(?:ARGUMENTS|\{|\d)/.test(body)) dependencies.push('动态命令/参数/环境变量仅保存文本，待转换');
      for (const p of raw.refused as string[]) dependencies.push(('资源路径拒绝（越界/敏感/无效）：' + p).slice(0,300));
      return skillSchema.parse({ kind: 'skill', originalId: row(c.envelope, '$.envelope').originalId, name: raw.name, body, scope: raw.scope, resources: raw.resources, tools: allowed, dependencies, ...(fm.version !== undefined ? { version: fm.version } : {}), invocation: { user: fm['user-invocable'] !== false, model: fm['disable-model-invocation'] !== true } });
    }
    const rows = c.raw as Row[], ids = [...new Set(rows.map(r => r.sessionId).filter(v => v !== undefined))];
    if (ids.length !== 1) fail('CONFLICT', '$.sessionId', '会话ID缺失/混合，不能拼接多个会话');
    const id = str(ids[0], '$.sessionId'), messages: ReturnType<typeof sessionSchema.parse>['messages'] = [], calls = new Map<string,string>(), results = new Set<string>(), seen = new Set<string>(), models = new Set<string>(), usage: Row[] = [];
    let lastAssistantStatus: JsonValue | undefined;
    for (const r of rows) {
      const type = str(r.type, '$.type'), timestamp = at(r.timestamp), add = (v: Omit<typeof messages[number], 'sequence' | 'timestamp'>) => messages.push({ sequence: messages.length, ...(timestamp ? { timestamp } : {}), ...v });
      if (r.id !== undefined) { const rid = str(r.id, '$.id'); if (seen.has(rid)) fail('CONFLICT', '$.id', '重复记录ID；不能覆盖或丢弃原历史'); seen.add(rid); }
      const pd = r.providerData === undefined ? {} : row(r.providerData, '$.providerData');
      if (typeof pd.model === 'string') models.add(pd.model);
      const mu = r.message === undefined ? {} : row(r.message, '$.message');
      if (pd.rawUsage !== undefined || pd.usage !== undefined || mu.usage !== undefined) usage.push({ id: r.id ?? null, rawUsage: pd.rawUsage ?? null, providerUsage: pd.usage ?? null, messageUsage: mu.usage ?? null });
      if (type === 'message') {
        const role = str(r.role, '$.role'); if (!['system','user','assistant'].includes(role)) fail('UNSUPPORTED_FEATURE', '$.role', '未知消息角色，不能猜测为user');
        str(r.id, '$.id'); if (r.sessionId !== id) fail('CONFLICT', '$.sessionId', '普通消息缺失当前会话ID');
        if (role === 'assistant') { if (r.status !== undefined && !['completed','incomplete','in_progress'].includes(String(r.status))) fail('UNSUPPORTED_FEATURE', '$.status', '未知assistant状态'); lastAssistantStatus = r.status; }
        if (!Array.isArray(r.content) || !r.content.length) fail('INVALID_VALUE', '$.content', '消息须为非空内容块数组');
        for (const v of r.content) { const b = row(v, '$.content'); if (b.type === 'input_text' || b.type === 'output_text') { if (typeof b.text !== 'string') fail('INVALID_VALUE', '$.text', '消息正文必须是文本'); add({ role: role as 'user' | 'assistant' | 'system', text: b.text }); } else add({ role: 'unknown', text: JSON.stringify(b) }); }
      } else if (type === 'function_call' || type === 'function_call_result') {
        str(r.id, '$.id'); if (r.sessionId !== id) fail('CONFLICT', '$.sessionId', '工具记录缺失当前会话ID');
        const callId = str(r.callId, '$.callId'), name = str(r.name, '$.name');
        if (type === 'function_call') { if (calls.has(callId)) fail('CONFLICT', '$.callId', '重复工具调用ID'); calls.set(callId, name); if (typeof r.arguments !== 'string') fail('INVALID_VALUE', '$.arguments', '已核对工具arguments须为原始字符串'); add({ role: 'tool', text: r.arguments, tool: { name, callId, phase: 'call', data: r } }); }
        else { if (results.has(callId) || calls.has(callId) && calls.get(callId) !== name) fail('CONFLICT', '$.callId', '工具结果重复或名称不匹配'); if (!['completed','incomplete','in_progress'].includes(String(r.status))) fail('UNSUPPORTED_FEATURE', '$.status', '未知工具结果状态'); if (r.output === undefined) fail('INVALID_VALUE', '$.output', '工具结果缺少output，不伪造空结果'); if (r.status === 'completed') results.add(callId); add({ role: 'tool', text: JSON.stringify(r.output), tool: { name, callId, phase: 'result', data: r } }); }
      } else add({ role: eventTypes.has(type) ? 'event' : 'unknown', text: JSON.stringify(r) });
    }
    const first = rows.find(r => r.type === 'message'), title = [...rows].reverse().find(r => r.type === 'ai-title' && typeof r.aiTitle === 'string');
    if (!first) fail('INVALID_VALUE', '$.messages', '只有元数据，没有可导入消息');
    const interrupted = [...calls.keys()].some(k => !results.has(k)) || lastAssistantStatus === 'incomplete' || lastAssistantStatus === 'in_progress';
    return sessionSchema.parse({ kind: 'session', originalId: id, name: title?.aiTitle ?? 'WorkBuddy ' + id, ...(typeof first.cwd === 'string' ? { project: first.cwd } : {}), ...(at(rows[0]!.timestamp) ? { createdAt: at(rows[0]!.timestamp) } : {}), resources: [], messages, ...(models.size === 1 ? { model: [...models][0] } : {}), ...(usage.length ? { usage: { origin: 'raw-record-snapshots-not-additive', records: usage } } : {}), ...(interrupted ? { interrupted: true } : lastAssistantStatus === 'completed' ? { interrupted: false } : {}) });
  },
  resourceResolve: item => item.resources,
  diagnostics(item) {
    if (item.kind === 'skill') return [warn('PENDING_COMPATIBILITY','技能包/无版本skill仅归档为禁用资料；不读取用户全局开关或继承原权限，兼容检查通过并启用后才可调用'), ...item.dependencies.map(d => warn('REQUIRES_CONVERSION',d))];
    const out = [warn('UNVERSIONED_SOURCE','真实JSONL无写入器版本；仅按5.9.0环境核对结构降级归档，未知未来无版本变更无法可靠识别，不宣称全部版本兼容'), warn('ARCHIVE_ONLY','按文件/内容块顺序保存元数据、旧分支及工具事件，不恢复活动分支/进程。附件仅保留原始元数据，不访问原路径；历史用量快照不相加、不计当前账单')];
    if (item.interrupted) out.push(warn('INTERRUPTED','来源未完成/工具无完成结果，保持中断，不重试历史调用'));
    if (item.messages.some(m => m.role === 'unknown')) out.push(warn('UNKNOWN_EVENT','未知记录/内容块保留为unknown，未猜测字段'));
    const calls = new Set(item.messages.filter(m => m.tool?.phase === 'call').map(m => m.tool!.callId));
    if (item.messages.some(m => m.tool?.phase === 'result' && !calls.has(m.tool.callId))) out.push(warn('ORPHAN_TOOL_RESULT','工具结果未找到调用；保留原名和callId，不重放'));
    return out;
  }
};
