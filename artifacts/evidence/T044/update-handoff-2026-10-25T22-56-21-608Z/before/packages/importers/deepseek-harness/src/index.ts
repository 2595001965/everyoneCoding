import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { posix, resolve } from 'node:path';
import { parseDocument } from 'yaml';
import { fail, jsonValue, timestampSchema, type JsonValue } from '@everyonecode/contracts';
import { sessionSchema, skillSchema, resourcePathSchema, type Diagnostic } from '@everyonecode/importers-core/protocol';
import type { ImportAdapter, SourceFile, SourceDirectoryReader } from '@everyonecode/importers-core';
import { unpackHarness } from './codec.js';
export { unpackHarness } from './codec.js';

type Row = Record<string, JsonValue>;
const row = (v: unknown): Row => { if (!v || typeof v !== 'object' || Array.isArray(v)) fail('INVALID_VALUE', '$.record', 'Harness记录必须是对象'); return v as Row; };
const str = (v: unknown): string => { if (typeof v !== 'string' || !v.length) fail('INVALID_VALUE', '$.string', 'Harness必需文本缺失'); return v; };
const warn = (code: string, message: string): Diagnostic => ({ path: 'deepseek-harness', code, message, severity: 'warning' });
function at(v: unknown): string { if (!Number.isSafeInteger(v) || (v as number) < 0 || (v as number) > 8640000000000000) fail('INVALID_VALUE', '$.time', 'Harness时间必须是有效毫秒整数'); return timestampSchema.parse(new Date(v as number).toISOString()); }
const logVersion = (p: string) => /^session(?:\.v([1-9]\d*))?\.jsonl(?:\.zstd)?$/.exec(posix.basename(p));
const isLog = (p: string) => !!logVersion(p);
const decode = (bytes: Buffer) => { try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, ''); } catch { return fail('INVALID_VALUE', '$.encoding', 'Harness来源不是有效UTF-8；选择可读完整副本'); } };
function transcript(f: SourceFile): Row[] {
  if (!isLog(f.path)) fail('UNSUPPORTED_FEATURE', '$.file', '选择规范 session.v4.jsonl 或 session.v4.jsonl.zstd；旧版先在原工具副本升级，不能猜测其他格式');
  const bytes = f.path.endsWith('.zstd') ? unpackHarness(f.bytes) : f.bytes;
  if (bytes.length > 2 * 1024 * 1024) fail('LIMIT_EXCEEDED', '$.file', '日志展开超过2 MiB');
  const body = decode(bytes); if (!body.endsWith('\n')) fail('INVALID_VALUE', '$.jsonl', '日志末行未完整提交；停止原工具写入并取得完整副本，不截断修复原件');
  const lines = body.trimEnd().split(/\r?\n/); if (lines.length < 2 || lines.length > 1001) fail('LIMIT_EXCEEDED', '$.records', '会话须有1～1000条完整事件；选择较小完整日志');
  try { return lines.map(l => row(jsonValue.parse(JSON.parse(l)))); } catch { return fail('INVALID_VALUE', '$.jsonl', 'Harness JSONL损坏/截断或记录超限；重新取得完整副本'); }
}

/** Pure path resolution only. No root is read until selected in the native picker. */
export function resolveHarnessRoots(config: { dshHome?: string; agentsHome?: string; sessionRoot?: string; customSkillDirs?: string[] } = {}, env: Record<string, string | undefined> = process.env) {
  const expand = (p: string) => p === '~' ? homedir() : /^~[/\\]/.test(p) ? resolve(homedir(), p.slice(2)) : resolve(p);
  const choose = (v: string | undefined, e: string | undefined, fallback: string) => expand(v ?? (e?.trim() ? e : fallback));
  const home = choose(config.dshHome, env.DSH_HOME, resolve(homedir(), '.dsh')), agents = choose(config.agentsHome, env.DSH_AGENTS_HOME, resolve(homedir(), '.agents'));
  return { home, agents, sessions: config.sessionRoot ? expand(config.sessionRoot) : resolve(home, 'sessions'), skills: [resolve(home, 'skills'), resolve(agents, 'skills'), ...(config.customSkillDirs ?? []).map(expand)] };
}

function invocation(v: JsonValue | undefined, fallback: boolean): boolean {
  if (v === undefined) return fallback;
  if (typeof v === 'boolean') return v;
  if (v === 1 || v === '1' || typeof v === 'string' && ['true','yes','on'].includes(v.toLowerCase())) return true;
  if (v === 0 || v === '0' || typeof v === 'string' && ['false','no','off'].includes(v.toLowerCase())) return false;
  return fail('INVALID_VALUE', '$.invocation', 'Harness调用策略必须是布尔值或官方支持的true/false、yes/no、on/off、1/0');
}
function skill(f: SourceFile) {
  if (!f.path.endsWith('.md')) fail('UNSUPPORTED_FEATURE', '$.file', 'skill须为目录型SKILL.md或扁平.md，不读取数据库/配置/备份');
  const original = decode(f.bytes), m = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/.exec(original);
  if (!m) fail('INVALID_VALUE', '$.frontmatter', 'Harness skill需要完整YAML frontmatter');
  const yaml = parseDocument(m[1]!, { uniqueKeys: true, strict: true }); if (yaml.errors.length) fail('INVALID_VALUE', '$.frontmatter', 'YAML损坏/重复字段');
  const fm = row(jsonValue.parse(yaml.toJS({ maxAliasCount: 0 }))), name = str(fm.name); str(fm.description);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) fail('INVALID_VALUE', '$.name', 'Harness skill名称须为小写字母/数字分段、单个连字符分隔，不能以连字符结尾');
  for (const k of ['disableModelInvocation','modelInvocable','userInvocable']) if (k in fm) fail('UNSUPPORTED_FEATURE', '$.invocation', '拒绝旧调用策略字段，请在副本转换为disable-model-invocation/user-invocable');
  if (!m[2]!.trim()) fail('INVALID_VALUE', '$.body', 'skill正文为空');
  const version = fm.version ?? (fm.metadata && typeof fm.metadata === 'object' && !Array.isArray(fm.metadata) ? fm.metadata.version : undefined);
  if (version !== undefined) str(version);
  return { original, frontmatter: fm, name, body: m[2]!, invocation: { user: invocation(fm['user-invocable'], true), model: !invocation(fm['disable-model-invocation'], false) }, ...(version !== undefined ? { version } : {}) };
}
async function skillRoot(reader: SourceDirectoryReader, base: string, out: string[]) {
  const entries = await reader.list(base);
  if (entries.some(e => e.file && posix.basename(e.path) === 'SKILL.md')) { out.push((base === '.' ? '' : base + '/') + 'SKILL.md'); return; }
  for (const e of entries) {
    if (posix.basename(e.path).startsWith('.')) continue;
    if (e.file && e.path.endsWith('.md')) out.push(e.path);
    if (e.directory && (await reader.list(e.path)).some(c => c.file && posix.basename(c.path) === 'SKILL.md')) out.push(e.path + '/SKILL.md');
  }
}
async function sessionRoot(reader: SourceDirectoryReader, base: string, out: string[]) {
  const entries = await reader.list(base), logs = entries.filter(e => e.file && isLog(e.path));
  // A future generation must block fallback to an obsolete readable generation.
  if (logs.length) { const max = Math.max(...logs.map(e => Number(logVersion(e.path)![1] ?? 0))); out.push(...logs.filter(e => Number(logVersion(e.path)![1] ?? 0) === max).map(e => e.path)); return; }
  for (const e of entries) if (e.directory && !posix.basename(e.path).startsWith('.') && !['spill','attachments','profiles','storages','skills','skills-disabled'].includes(posix.basename(e.path))) await sessionRoot(reader, e.path, out);
}
const knownEvents = new Set(['permission/preset','sandbox/mode','approval/policy','subagent/model-selection-policy','agent/inbox/spliced','turn/start','step/start','system/message','user/message','request/header','request/context','session/title','session/title-llm-request','assistant/message','tool/call','tool/result','step/end','assistant/attempt','turn/end','workspace/changes','llm/retry','llm/retry-started','subagent/descriptor','subagent/catalog','todo/write','session/end-seed','model/selection','command/run','command/done','session-log-deepseek/delivery-accepted']);
export const deepSeekHarnessAdapter: ImportAdapter = {
  id: 'deepseek-harness', version: '1.0.0', name: 'DeepSeek Harness · Session v4 / Zstandard / skill', sessions: true, skills: true,
  description: '固定官方22ddee3（0.2.1-rc.3源码）与本机真实Session v4；普通/多帧Zstandard、父子及中断归档。仅选定根读取，未来/旧版本拒绝，不运行迁移或历史命令；skill全部禁用待检查。',
  async discover(reader) {
    const out: string[] = [], entries = await reader.list('.');
    if (entries.some(e => e.file && isLog(e.path)) || entries.some(e => e.directory && ['_no-cwd'].includes(e.path))) await sessionRoot(reader, '.', out);
    else {
      for (const e of entries) if (e.directory) {
        if (e.path === 'sessions') await sessionRoot(reader, e.path, out);
        else if (e.path === 'skills') await skillRoot(reader, e.path, out);
        else if (['.dsh','.agents'].includes(e.path)) for (const c of await reader.list(e.path)) { if (c.directory && posix.basename(c.path) === 'skills') await skillRoot(reader, c.path, out); if (c.directory && e.path === '.dsh' && posix.basename(c.path) === 'sessions') await sessionRoot(reader, c.path, out); }
        else if (e.path.startsWith('--') || e.path.startsWith('session-') || /^[0-9a-f-]{36}$/.test(e.path)) await sessionRoot(reader, e.path, out);
      }
      // Explicit custom/project/user skill root: flat files and immediate bundles only.
      if (!entries.some(e => e.directory && ['sessions','skills','.dsh','.agents'].includes(e.path))) await skillRoot(reader, '.', out);
    }
    return [...new Set(out)].sort();
  },
  probeVersion(f) {
    if (!isLog(f.path)) { skill(f); return { supported: true, version: 'skill-frontmatter-v1', reason: '独立skill资料，包版本不等于会话/应用版本，禁用待检查' }; }
    const h = transcript(f)[0]!; return { supported: h.type === 'session' && h.version === 4 && Number(logVersion(f.path)![1] ?? 0) === 4, version: String(h.version), reason: '仅支持官方Session v4及对应规范文件名；未来版本禁止旧解析器读取，旧版请在独立副本用对应原工具升级后重选' };
  },
  async list(f, reader) {
    if (isLog(f.path)) return [{ namespace: 'deepseek-harness-session', raw: transcript(f), envelope: { source: 'harness-session-v4', order: 'event-seq', semantics: 'archive-only-no-replay' }, path: f.path }];
    const parsed = skill(f), base = posix.dirname(f.path), paths: string[] = [];
    const bundled = posix.basename(f.path) === 'SKILL.md';
    if (reader && bundled) {
      const walk = async (dir: string) => { for (const e of await reader.list(dir)) { if (e.file && e.path !== f.path) paths.push(base === '.' ? e.path : e.path.slice(base.length + 1)); else if (e.directory && !posix.basename(e.path).startsWith('.')) await walk(e.path); } }; await walk(base);
    }
    // Flat Markdown shares its root: copy referenced resources only, never sibling skill bodies/config.
    for (const m of parsed.body.matchAll(/\[[^\]]*\]\(([^\s)]+)(?:\s+"[^"]*")?\)|@((?:references|scripts|templates)\/[^\s`'"<>]+)/g)) { const p = m[1] ?? m[2]!; if (!/^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i.test(p)) paths.push(decodeURIComponent(p.split('#')[0]!)); }
    const safe: string[] = [], refused: string[] = [];
    for (const p of new Set(paths)) { try { resourcePathSchema.parse(p); if (/(?:^|\/)(?:\..*|settings.*|config\.(?:json|ya?ml|toml)|credentials?(?:\..*)?|keyblob|auth\.json|.*\.db(?:-shm|-wal)?)$/i.test(p)) fail('INVALID_VALUE', '$.resource', '拒绝隐藏文件/配置/密钥/数据库资源'); safe.push(p); } catch { refused.push(p); } }
    const scope = f.skillScope ?? 'project', path = resolve(f.root ?? '.', f.path).replaceAll('\\','/');
    return [{ namespace: 'deepseek-harness-skills:' + scope, raw: jsonValue.parse({ ...parsed, scope, resources: safe.sort(), refused }), envelope: { source: 'harness-skill', originalId: createHash('sha256').update(process.platform === 'win32' ? path.toLowerCase() : path).digest('hex') }, path: f.path, ...(base === '.' ? {} : { resourceBase: base }) }];
  },
  convert(c) {
    if (row(c.envelope).source === 'harness-skill') {
      const raw = row(c.raw), fm = row(raw.frontmatter), dependencies: string[] = [], body = str(raw.body);
      const allowed = fm['allowed-tools']; if (allowed !== undefined && typeof allowed !== 'string' && !(Array.isArray(allowed) && allowed.every(t => typeof t === 'string'))) fail('INVALID_VALUE', '$.allowed-tools', '工具声明须为文本或数组');
      const tools = typeof allowed === 'string' ? allowed.split(/[ ,]+/).filter(Boolean) : allowed ?? [];
      for (const k of ['context','agent','hooks','model','dependencies','mcp','compatibility','metadata']) if (fm[k] !== undefined) dependencies.push(('Harness ' + k + '需检查：' + JSON.stringify(fm[k])).slice(0,300));
      if (tools.length || /\b(?:mcp__|MCP|plugins?)\b/i.test(body)) dependencies.push('Harness原工具/插件/MCP依赖待映射，不继承执行权限');
      if (/!`|\$(?:ARGUMENTS|\{|\d)/.test(body)) dependencies.push('动态命令/变量只作文本保存，待转换');
      for (const p of raw.refused as string[]) dependencies.push(('资源路径拒绝：' + p).slice(0,300));
      return skillSchema.parse({ kind: 'skill', originalId: row(c.envelope).originalId, name: raw.name, body, scope: raw.scope, resources: raw.resources, tools, dependencies, invocation: raw.invocation, ...(raw.version !== undefined ? { version: raw.version } : {}) });
    }
    const rows = c.raw as Row[], h = row(rows[0]);
    if (h.type !== 'session' || h.version !== 4) fail('UNSUPPORTED_VERSION', '$.header', '仅支持Session v4');
    const id = str(h.id), createdAt = at(h.createdAt); if (typeof h.isSeeded !== 'boolean' || !Number.isSafeInteger(h.delegationDepth) || (h.delegationDepth as number) < 0) fail('INVALID_VALUE', '$.header', '缺少isSeeded/delegationDepth');
    if (h.cwd !== undefined) str(h.cwd); if (h.parentSession !== undefined) str(h.parentSession);
    const messages: ReturnType<typeof sessionSchema.parse>['messages'] = [], calls = new Map<string,string>(), results = new Set<string>(), models = new Set<string>(), usage: JsonValue[] = [];
    let title: string | undefined, turnOpen = false, interrupted: boolean | undefined, seed = false;
    const text = (v: JsonValue) => { const r = row(v); if (!Array.isArray(r.content)) fail('INVALID_VALUE', '$.message', '消息content缺失'); return r.content.map(x => { const b = row(x); return b.type === 'text' ? str(b.text) : JSON.stringify(b); }).join('\n'); };
    for (const [i,r] of rows.slice(1).entries()) {
      if (r.seq !== i) fail('CONFLICT', '$.seq', 'Harness seq必须从0连续递增，拒绝缺失/重复/乱序');
      const type = str(r.type), timestamp = at(r.time), d = r.data === null ? {} : row(r.data);
      let role: 'event' | 'unknown' | 'user' | 'assistant' | 'system' | 'tool' = knownEvents.has(type) ? 'event' : 'unknown', body = JSON.stringify(r), tool;
      if (type === 'session/title') title = str(d.title);
      if (type === 'session/end-seed') seed = true;
      if (type === 'turn/start') { turnOpen = true; interrupted = undefined; }
      if (type === 'turn/end') { turnOpen = false; const reason = str(row(d.reason).kind); interrupted = reason !== 'completed'; }
      if (type === 'request/header') { const config = row(row(d.header).config); if (config.model !== undefined) models.add(str(config.model)); }
      if (type === 'model/selection' && d.model !== undefined) models.add(str(d.model));
      if (type === 'user/message' || type === 'system/message') { role = type === 'user/message' ? 'user' : 'system'; const m = type === 'system/message' ? row(d.message) : d; if (m.role !== role) fail('INVALID_VALUE', '$.role', 'Harness消息角色与事件类型不一致'); body = text(m); }
      if (type === 'assistant/message') {
        const m = row(d.message); if (m.role !== 'assistant') fail('INVALID_VALUE', '$.role', 'assistant事件消息角色无效'); role = 'assistant'; body = text(m); const source = row(m.source);
        if (source.model !== undefined) models.add(str(source.model));
        if (d.usage !== undefined) usage.push({ seq: r.seq!, usage: d.usage });
        if (d.interrupted !== undefined) { if (typeof d.interrupted !== 'boolean') fail('INVALID_VALUE', '$.interrupted', '中断标记必须为布尔值'); if (d.interrupted) interrupted = true; }
      }
      if (type === 'tool/call') { const callId = str(d.callId), name = str(d.name); if (calls.has(callId)) fail('CONFLICT', '$.callId', '重复工具调用ID'); calls.set(callId,name); if (d.arguments === undefined) fail('MISSING_FIELD', '$.arguments', '工具参数缺失'); role = 'tool'; body = typeof d.arguments === 'string' ? d.arguments : JSON.stringify(d.arguments); tool = { name, callId, phase: 'call' as const, data: d }; }
      if (type === 'tool/result') { const m = row(d.message), callId = str(m.toolCallId); if (m.role !== 'tool' || results.has(callId)) fail('CONFLICT', '$.tool', '工具结果角色无效/重复'); results.add(callId); role = 'tool'; body = text(m); tool = { name: calls.get(callId) ?? 'unknown-original-tool', callId, phase: 'result' as const, data: d }; }
      messages.push({ sequence: i, role, text: body, timestamp, ...(tool ? { tool } : {}) });
    }
    if (h.isSeeded && !seed) fail('CONFLICT', '$.seed', '继承会话缺少session/end-seed边界');
    if (turnOpen || [...calls.keys()].some(k => !results.has(k))) interrupted = true;
    return sessionSchema.parse({ kind: 'session', originalId: id, name: title ?? 'Harness ' + id, createdAt, resources: [], messages, ...(h.cwd !== undefined ? { project: h.cwd } : {}), ...(h.parentSession !== undefined ? { parentId: h.parentSession } : {}), ...(models.size === 1 ? { model: [...models][0] } : {}), ...(usage.length ? { usage: { origin: 'raw-event-snapshots-not-additive', records: usage } } : {}), ...(interrupted !== undefined ? { interrupted } : {}) });
  },
  resourceResolve: item => item.resources,
  diagnostics(item) {
    if (item.kind === 'skill') return [warn('PENDING_COMPATIBILITY','目录/扁平skill均禁用待检查；原调用策略和资源不构成执行授权'), ...item.dependencies.map(d => warn('REQUIRES_CONVERSION',d))];
    return [warn('ARCHIVE_ONLY','按原始seq保存事件和压缩stream，不重建原运行态、恢复原插件、读取附件/Spill或重放历史命令；历史用量不相加、不计费'), ...(item.interrupted ? [warn('INTERRUPTED','来源中断/失败或有未完成工具，保留状态，不重试')] : []), ...(item.messages.some(m => m.role === 'unknown') ? [warn('UNKNOWN_EVENT','未知v4事件保留为unknown，未用旧逻辑解释')] : []), ...(item.messages.some(m => m.tool?.name === 'unknown-original-tool') ? [warn('ORPHAN_TOOL_RESULT','原工具结果没有对应调用，保留callId，不猜测名称')] : [])];
  }
};
