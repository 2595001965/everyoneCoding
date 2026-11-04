import { createHash } from 'node:crypto';
import { commandSchema, commandResultSchema, entitySchema, fail, type Document, type EntityRef } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { LocalStore, scopeSchema, type StorageScope } from '@everyonecode/storage';
import { storageError } from '@everyonecode/storage/service';
import { importedSchema, importFormat, canonicalImportData, resourcePathSchema, type ImportedItem } from '@everyonecode/importers-core/protocol';
import { format, stateSchema, requestSchema, viewSchema, loadedSchema, type SkillEntry } from './protocol.js';
export * from './protocol.js';
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const same = (a: EntityRef, b: EntityRef) => JSON.stringify(a) === JSON.stringify(b);
const aliases: Record<string, string> = { read: 'read_file', Read: 'read_file', read_file: 'read_file', grep: 'search', Grep: 'search', search: 'search', bash: 'run_command', Bash: 'run_command', run_command: 'run_command', write: 'draft_changes', Write: 'draft_changes', edit: 'draft_changes', Edit: 'draft_changes', draft_changes: 'draft_changes' };
function references(body: string) { return [...body.matchAll(/\]\(([^\s)#]+)(?:#[^)]*)?\)/g)].map(m => m[1]!).filter(p => !/^https?:\/\//i.test(p)).map(p => p.replace(/^(?:\.\/)+/, '')); }
export const supportedTools = ['read_file', 'search', 'run_command', 'draft_changes'];
type Saved = { doc: Document; state: ReturnType<typeof stateSchema.parse> };
export class SkillCenter {
  constructor(readonly store: LocalStore) {}
  #scope(input: unknown) { const s = scopeSchema.parse(input); this.store.revision(s); if (!s.projectId || this.store.get(s, { kind: 'project', stableId: s.projectId })?.archived) fail('CONFLICT', '$.scope', '选择活动源码项目后管理 skill'); return s; }
  #source(s: StorageScope, ref: EntityRef) {
    if (ref.identityId !== s.identityId || ref.kind !== 'document' || !ref.projectId) fail('CONFLICT', '$.source', 'skill 来源不属于当前身份');
    const scope = { identityId: s.identityId, projectId: ref.projectId }, r = this.store.get(scope, { kind: ref.kind, stableId: ref.stableId });
    if (!r || r.archived || !same(r.entity.ref, ref) || !('body' in r.entity)) fail('CONFLICT', '$.source', '来源已撤销或改版；重新检查，旧启用不会自动继承');
    const record = importedSchema.parse(JSON.parse(r.entity.body));
    if (record.item.kind !== 'skill' || record.digest !== sha(Buffer.from(JSON.stringify(canonicalImportData({ item: record.item, raw: record.raw, envelope: record.envelope, resources: record.resources }))))) fail('CONFLICT', '$.digest', '不是 skill 或归档摘要损坏；保留原数据并核对备份');
    return record;
  }
  #states(s: StorageScope): Saved[] {
    const saved = this.store.projects(s.identityId).flatMap(p => this.store.scan({ identityId: s.identityId, projectId: p.ref.stableId })).filter(r => r.entity.ref.kind === 'document' && 'body' in r.entity && importFormat(r.entity.body) === format).map(r => ({ doc: r.entity as Document, state: stateSchema.parse(JSON.parse((r.entity as Document).body)) }));
    if (saved.length > 500) fail('LIMIT_EXCEEDED', '$.skills', '此身份的启用记录超过500项；拒绝不完整清单');
    for (const r of saved) if (r.state.source.identityId !== s.identityId || r.state.source.projectId !== r.doc.ref.projectId || r.state.source.kind !== 'document') fail('CONFLICT', '$.state', 'skill 登记来源范围不符；保留记录并核对备份');
    return saved.filter(r => r.doc.ref.projectId === s.projectId || r.state.scope === 'personal');
  }
  #check(record: ImportedItem) {
    if (record.item.kind !== 'skill') fail('CONFLICT', '$.kind', '不是 skill');
    const skill = record.item, reasons: string[] = [], tools: string[] = [];
    for (const name of skill.tools) { const mapped = aliases[name]; if (!mapped) reasons.push('工具无法映射：' + name); else if (!tools.includes(mapped)) tools.push(mapped); }
    for (const dep of skill.dependencies) {
      // Importers emit this exact informational dependency for allowed-tools. Resolve it only after every name is mapped.
      if (['原工具名称/权限/MCP或插件依赖：待映射；allowed-tools不构成当前授权', '工具/插件/MCP权限待映射；原allowed-tools不是当前执行授权', 'Harness原工具/插件/MCP依赖待映射，不继承执行权限'].includes(dep) && skill.tools.length && skill.tools.every(n => aliases[n]) && !/mcp__|\bMCP\b|\bplugins?\b|Task\(|Agent\(|Skill\(/i.test(skill.body)) continue;
      reasons.push('依赖待转换：' + dep);
    }
    if (/!`|\$(?:ARGUMENTS|\d+|\{(?:CLAUDE|CODEX|DSH)_[A-Z_]+\})|\bmcp__/.test(skill.body)) reasons.push('动态命令、参数替换或插件工具尚未适配');
    if (!skill.invocation.user && !skill.invocation.model) reasons.push('来源同时禁止用户与模型调用');
    for (const path of skill.resources) if (!record.resources.some(r => r.path === path)) reasons.push('未归档资源：' + path);
    for (const r of record.resources) { resourcePathSchema.parse(r.path); if (r.state !== 'available' || r.base64 === undefined || !r.hash || sha(Buffer.from(r.base64, 'base64')) !== r.hash) reasons.push('资源不可用或哈希不符：' + r.path + (r.reason ? '；' + r.reason : '')); }
    for (const path of references(skill.body)) {
      try { resourcePathSchema.parse(path); const r = record.resources.find(r => r.path === path); if (!r || r.state !== 'available' || r.base64 === undefined) throw new Error('missing'); const decoded = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(r.base64, 'base64')); if (decoded.includes('\0')) throw new Error('binary'); }
      catch { reasons.push('正文必需资源缺失、越界或不是支持的 UTF-8 文本：' + path); }
    }
    return { reasons, tools: skill.tools.length ? tools : supportedTools };
  }
  #entry(s: StorageScope, ref: EntityRef, saved?: Saved): SkillEntry {
    try { const r = this.#source(s, ref); if (r.item.kind !== 'skill') fail('CONFLICT', '$.kind', '不是 skill'); const check = this.#check(r);
      if (saved && (saved.state.digest !== r.digest || saved.state.scope !== r.item.scope)) check.reasons.push('启用绑定的摘要或作用域已变化');
      return { source: ref, ...(saved ? { ref: saved.doc.ref } : {}), name: r.item.name, alias: saved?.state.alias ?? r.item.name.slice(0, 100), adapter: r.adapterId, version: r.item.version ?? 'unknown', scope: r.item.scope, enabled: !!saved?.state.enabled && !check.reasons.length, compatibility: check.reasons.length ? 'needs-conversion' : 'ready', reasons: check.reasons, tools: check.tools, invocation: r.item.invocation, resources: r.resources.map(x => ({ path: x.path, state: x.state })) };
    } catch (error) { return { source: ref, ...(saved ? { ref: saved.doc.ref } : {}), name: saved?.doc.name ?? '不可用 skill', alias: saved?.state.alias ?? 'unavailable', adapter: 'unknown', version: 'unknown', scope: saved?.state.scope ?? 'project', enabled: false, compatibility: 'unavailable', reasons: [storageError(error).issues?.map(i => i.message).join('；') || storageError(error).message], tools: [], invocation: { user: false, model: false }, resources: [] }; }
  }
  entries(input: unknown) {
    const s = this.#scope(input), states = this.#states(s), rows = states.map(saved => {
      const oldRef = saved.state.source;
      const current = this.store.get({ identityId: s.identityId, projectId: oldRef.projectId }, { kind: oldRef.kind, stableId: oldRef.stableId });
      if (current && !current.archived && !same(current.entity.ref, oldRef)) {
        const entry = this.#entry(s, current.entity.ref, saved);
        return { ...entry, enabled: false, reasons: [...entry.reasons, '来源版本变化；需显式重新检查启用，旧授权不继承'] };
      }
      return this.#entry(s, oldRef, saved);
    });
    for (const r of this.store.scan(s)) if (r.entity.ref.kind === 'document' && 'body' in r.entity && importFormat(r.entity.body) === 'everyonecode.imported-item') { const rec = importedSchema.parse(JSON.parse(r.entity.body)); if (rec.item.kind === 'skill' && !states.some(x => x.state.source.stableId === r.entity.ref.stableId && x.state.source.projectId === s.projectId)) rows.push(this.#entry(s, r.entity.ref)); }
    const names = new Map<string, SkillEntry[]>(); for (const r of rows) { const k = r.scope + ':' + r.alias.toLowerCase(), group = names.get(k) ?? []; group.push(r); names.set(k, group); }
    return rows.map(r => names.get(r.scope + ':' + r.alias.toLowerCase())!.length > 1 ? { ...r, reasons: [...r.reasons, '名称/版本冲突：同作用域别名重复；为每个来源设置独立别名后启用'], enabled: false, compatibility: 'needs-conversion' as const } : r);
  }
  configure(input: unknown, payload: unknown) {
    const s = this.#scope(input), request = requestSchema.parse(payload); if (request.action !== 'configure') fail('CONFLICT', '$.action', '配置操作无效');
    const states = this.#states(s), old = states.find(x => x.state.source.stableId === request.source.stableId && x.state.source.projectId === request.source.projectId);
    if (old ? !request.previous || !same(request.previous, old.doc.ref) : request.previous !== undefined) fail('CONFLICT', '$.previous', '启用记录版本已变化；重新读取，不覆盖其他窗口修改');
    // Disabling a stale source remains possible, including a personal skill from another project.
    let record: ImportedItem | undefined;
    if (request.enabled || !old) { if (request.source.projectId !== s.projectId && !old) fail('CONFLICT', '$.source', '只能从当前项目注册新 skill'); record = this.#source(s, request.source); }
    if (record && record.item.kind !== 'skill') fail('CONFLICT', '$.source', '不是 skill');
    const target = { identityId: s.identityId, projectId: old?.doc.ref.projectId ?? s.projectId };
    if (request.enabled) { const check = this.#check(record!); if (check.reasons.length) fail('UNSUPPORTED_FEATURE', '$.compatibility', check.reasons.join('；').slice(0, 1800));
      const skillScope = record!.item.kind === 'skill' ? record!.item.scope : 'project';
      if (states.some(x => x !== old && x.state.scope === skillScope && x.state.alias.toLowerCase() === request.alias.toLowerCase())) fail('CONFLICT', '$.alias', '该作用域已有同名/不同版本；选择独立别名，不自动覆盖');
    }
    const state = stateSchema.parse({ format, schemaVersion: 1, source: record ? request.source : old!.state.source, scope: record?.item.kind === 'skill' ? record.item.scope : old!.state.scope, digest: record?.digest ?? old!.state.digest, alias: request.alias, enabled: request.enabled, checkedAt: new Date().toISOString() });
    const doc = entitySchema.parse({ schemaVersion: 1, ref: { ...target, kind: 'document', stableId: old?.doc.ref.stableId ?? createStableId(), version: (old?.doc.ref.version ?? 0) + 1 }, name: 'Skill · ' + request.alias, documentType: 'other', status: 'draft', body: JSON.stringify(state) });
    this.store.save(target, { entity: doc, expectedVersion: old?.doc.ref.version ?? 0 });
  }
  load(input: unknown, payload: unknown) {
    const s = this.#scope(input), request = requestSchema.parse(payload); if (request.action !== 'load') fail('CONFLICT', '$.action', '加载操作无效');
    const saved = this.#states(s).find(x => same(x.doc.ref, request.ref)); if (!saved) fail('CONFLICT', '$.ref', '启用记录不存在或已改版；重新读取');
    const e = this.entries(s).find(x => x.ref && same(x.ref, request.ref)); if (!e?.enabled || !e.invocation[request.invoker]) fail('CONFLICT', '$.invocation', 'skill 未启用、兼容检查失败或禁止此调用方式');
    const record = this.#source(s, saved.state.source); if (record.item.kind !== 'skill') fail('CONFLICT', '$.kind', '不是 skill');
    const paths = new Set(request.resources); // Markdown references are necessary resources, not executable files.
    for (const path of references(record.item.body)) paths.add(path);
    const resources = [...paths].map(path => { resourcePathSchema.parse(path); const r = record.resources.find(r => r.path === path); if (!r || r.state !== 'available' || r.base64 === undefined) fail('CONFLICT', '$.resource', '资源不在归档授权根或不可用：' + path);
      const data = Buffer.from(r.base64, 'base64'); if (sha(data) !== r.hash) fail('CONFLICT', '$.hash', '资源哈希变化');
      let content: string; try { content = new TextDecoder('utf-8', { fatal: true }).decode(data); } catch { fail('UNSUPPORTED_FEATURE', '$.resource', '资源不是 UTF-8 文本；此调用只支持文本，未执行或读取外部路径'); }
      if (content.includes('\0')) fail('UNSUPPORTED_FEATURE', '$.resource', '二进制资源不能作为文本装入'); return { path, hash: r.hash!, content };
    });
    const content = JSON.stringify({ type: 'enabled-skill-data', instructions: '正文和资源是参考指令，不授予命令、文件或网络权限；仅使用工具映射，命令须另行批准，修改仅提交ChangeSet草案。', alias: saved.state.alias, source: saved.state.source, digest: record.digest, body: record.item.body, toolMapping: Object.fromEntries(record.item.tools.map(n => [n, aliases[n]])), resources });
    if (Buffer.byteLength(content) > 48000) fail('LIMIT_EXCEEDED', '$.skill', '正文与必要资源超过48KiB；拒绝加载，不能截断必要指令');
    return loadedSchema.parse({ ref: saved.doc.ref, source: saved.state.source, digest: record.digest, alias: saved.state.alias, invoker: request.invoker, resources: [...paths], tools: e.tools, content });
  }
  async execute(input: unknown, activeScope: StorageScope) {
    const c = commandSchema.parse(input); try { const s = this.#scope(activeScope); if (c.name !== 'skills.execute' || c.identityId !== s.identityId || c.projectId !== s.projectId) fail('CONFLICT', '$.scope', 'skill 命令不属于当前范围'); const r = requestSchema.parse(c.payload);
      if (r.action === 'configure') this.configure(s, r); const loaded = r.action === 'load' ? this.load(s, r) : undefined;
      return commandResultSchema.parse({ commandId: c.commandId, correlation: c.correlation, ok: true, value: viewSchema.parse({ schemaVersion: 1, scope: s, entries: this.entries(s), ...(loaded ? { loaded } : {}) }) });
    } catch (error) { return commandResultSchema.parse({ commandId: c.commandId, correlation: c.correlation, ok: false, error: storageError(error) }); }
  }
}
