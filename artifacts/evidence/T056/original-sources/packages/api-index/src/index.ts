import { createHash } from 'node:crypto';
import { array, commandSchema, commandResultSchema, entitySchema, fail, integer, object, text, timestampSchema, type EntityOf } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { LocalStore, scopeSchema, type StorageScope } from '@everyonecode/storage';
import { storageError } from '@everyonecode/storage/service';
import { checkMemoryContent } from '@everyonecode/memory';
import { recordSchema as structureRecordSchema } from '@everyonecode/structure-index/protocol';
import { StructureCenter } from '@everyonecode/structure-index';
import { scan, checkedFile, boundedRead } from '@everyonecode/project-adapters/react';
import { reportSchema } from '@everyonecode/project-adapters/protocol';
import { bridge } from '@everyonecode/codegen-flutter/bridge';
import { CodegenUnavailable } from '@everyonecode/codegen-core';
import { analyzeTypescript } from './typescript.js';
import { routeIntroduction } from './history.js';
import { analysisSchema, indexSchema, observationSchema, requestSchema, settingsSchema, viewSchema, type ApiView, type Analysis, type Entry } from './protocol.js';
export * from './protocol.js';
export { analyzeTypescript, typescriptImports } from './typescript.js';
const hash = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');
const format = 'everyonecode.api-index';
const secretPath = (p: string) => p.split('/').some(x => /^(?:\.env(?:\..*)?|\.ssh|\.aws|\.codex|\.agents|secrets?|credentials?|.*\.(?:pem|key|p12|pfx))$/i.test(x));
const emptySettings = { backendOrigin: '', backendFile: '', frontendOrigin: '' };
const dartSchema = object({ calls: array(object({ owner: text(1, 200), event: text(0, 200), method: text(1, 30), url: text(0, 2000), kind: text(1, 100), start: integer(), end: integer(1), line: integer(1) }), 2000), diagnostics: array(text(1, 1000), 2000) });
export async function analyzeDartApi(path: string, content: string): Promise<Analysis> {
  try {
    const r = dartSchema.parse(await bridge({ action: 'api', content }));
    return analysisSchema.parse({ routes: [], calls: r.calls.map(c => ({ key: path + ':' + c.start, platform: 'mobile', owner: c.owner, event: c.event, method: c.method, url: safeUrl(c.url), kind: c.kind,
      source: { adapter: 'dart-api', adapterVersion: '14.5.0', path, revision: hash(content), anchor: `ast:${c.start}:${c.end}`, displayLine: c.line, confidence: 'exact' }, request: '未知；http 导入前缀/Uri.parse 字面量 AST 子集', response: '未知；未推断运行响应' })), diagnostics: r.diagnostics.map(d => path + ': ' + d) });
  } catch (error) { if (error instanceof CodegenUnavailable) fail('UNSUPPORTED_FEATURE', '$.sdk', error.message); throw error; }
}
export function safeUrl(input: string) {
  if (!input || input !== input.trim() || /^https?:/i.test(input) && !/^https?:\/\//i.test(input)) return '';
  try { const u = new URL(input, 'http://ec-relative.invalid'); if (u.username || u.password) return '';
    // Keep network-path references scheme-relative; their actual protocol depends on the page origin.
    if (/^[\\/]{2}/.test(input)) return '//' + u.host + u.pathname;
    if (/^[a-z][a-z0-9+.-]*:/i.test(input)) return u.origin === 'null' ? u.protocol : u.origin + u.pathname;
    // Bare/path-relative URLs require the current page base, which a static owner cannot prove.
    return input.startsWith('/') ? u.pathname : '';
  } catch { return ''; }
}
function origin(input: string) { if (!input) return ''; let u: URL; try { u = new URL(input); } catch { fail('INVALID_VALUE', '$.origin', '地址必须是完整 HTTP(S) origin'); } if (!['http:', 'https:'].includes(u!.protocol) || u!.username || u!.password || u!.pathname !== '/' || u!.search || u!.hash) fail('INVALID_VALUE', '$.origin', '只填 HTTP(S) origin，不含路径、凭据、查询或片段'); return u!.origin; }
export function pathMatches(route: string, path: string) { const a = route.split('/'), b = path.split('/'); return a.length === b.length && a.every((x, i) => /^:[A-Za-z_][A-Za-z0-9_]*$/.test(x) ? !!b[i] : x === b[i]); }
type Index = ReturnType<typeof indexSchema.parse>;
type Saved = { document: EntityOf<'document'>; index: Index } | undefined;
export class ApiIndex {
  #active = new Map<string, AbortController>();
  #progress = new Map<string, string>();
  constructor(readonly store: LocalStore) {}
  #scope(input: unknown) { const s = scopeSchema.parse(input); this.store.revision(s); if (!s.projectId || !this.store.get(s, { kind: 'project', stableId: s.projectId }) || this.store.get(s, { kind: 'project', stableId: s.projectId })!.archived) fail('CONFLICT', '$.scope', '先选择已绑定且活动的项目'); return s; }
  #root(scope: StorageScope) { const m = this.store.projectManagement(scope).value as { root?: string; removed?: boolean } | undefined; if (!m?.root || m.removed) fail('CONFLICT', '$.root', '源码目录不可用；在项目控制台重新绑定原目录'); return m.root; }
  #read(scope: StorageScope) { const docs = this.store.scan(scope).flatMap(r => { if (r.entity.ref.kind !== 'document') return []; const d = r.entity as EntityOf<'document'>; let v; try { v = JSON.parse(d.body); } catch { return []; } return v?.format === format ? [{ document: d, index: indexSchema.parse(v) }] : []; }); if (docs.length > 1) fail('CONFLICT', '$.index', '重复接口索引；保留资料并核对历史'); const found = docs[0]; if (found && (found.index.root !== this.#root(scope) || found.index.entries.some(e => e.ref.identityId !== scope.identityId || e.ref.projectId !== scope.projectId || e.ref.kind !== 'interface') || found.index.observations.some(o => o.object && (o.object.identityId !== scope.identityId || o.object.projectId !== scope.projectId)))) fail('CONFLICT', '$.index', '索引范围/原源码根不一致，恢复原绑定再读取'); if (found) checkMemoryContent(found.index); return found; }
  #save(scope: StorageScope, previous: Saved, index: Index, revision: ReturnType<LocalStore['revision']>, writes: { entity: unknown; expectedVersion: number; archived?: boolean }[] = []) {
    const body = JSON.stringify(indexSchema.parse(index)); checkMemoryContent(index); if (body.length > 900000) fail('LIMIT_EXCEEDED', '$.index', '接口索引超过900000字符；旧版本保留，请拆分项目');
    if (writes.length > 199) fail('LIMIT_EXCEEDED', '$.index', '本次接口实体更新超过199项原子事务上限；旧索引保留，选择较小项目');
    const document = previous?.document, version = document?.ref.version ?? 0;
    this.store.saveBatchAtRevision(scope, [...writes, { entity: entitySchema.parse({ schemaVersion: 1, ref: { ...scope, kind: 'document', stableId: document?.ref.stableId ?? createStableId(), version: version + 1 }, name: '接口识别与调用依赖索引', documentType: 'other', body, status: 'draft' }), expectedVersion: version }], revision);
  }
  async #files(scope: StorageScope, signal = new AbortController().signal) { return scan(this.#root(scope), signal, message => { if (this.#active.has(JSON.stringify(scope))) this.#progress.set(JSON.stringify(scope), message); }, secretPath); }
  async autoRefresh(scope: StorageScope) { if (this.#active.has(JSON.stringify(scope)) || this.store.scan(scope).some(r=>r.entity.ref.kind==='changeset'&&'status'in r.entity&&['applying','recovering','failed'].includes(r.entity.status))) return; try { if (this.#read(scope)&&!await new StructureCenter(this.store).deferAutoRefresh(scope)) await this.refresh(scope); } catch (error) { this.#progress.set(JSON.stringify(scope), '自动刷新失败，旧索引保留。点击增量扫描查看错误：' + storageError(error).message); } }
  cancel(scope: StorageScope) { this.#active.get(JSON.stringify(scope))?.abort(new Error('用户取消接口扫描；旧索引保留')); }
  async refresh(input: unknown, force = false) {
    const checked=this.#scope(input);if(this.store.scan(checked).some(r=>r.entity.ref.kind==='changeset'&&'status'in r.entity&&['applying','recovering','failed'].includes(r.entity.status)))fail('CONFLICT','$.changeset','变更集正在应用或恢复；保留旧接口索引，完成事务后再扫描');
    const scope = this.#scope(input), key = JSON.stringify(scope); if (this.#active.has(key)) fail('CONFLICT', '$.job', '接口扫描已在运行，读取进度或取消'); const abort = new AbortController(); this.#active.set(key, abort); this.#progress.set(key, '读取真实源码与符号绑定…');
    try {
      const baseline = this.store.revision(scope), previous = this.#read(scope), root = this.#root(scope), raw = await this.#files(scope, abort.signal), files = raw.map(f => ({ path: f.path, hash: hash(f.bytes) }));
      if (!force && previous && JSON.stringify(files) === JSON.stringify(previous.index.files)) { this.#progress.set(key, '源码哈希未变化；接口与人工补充保持'); return { updated: 0, unchanged: files.length }; }
      const {index,writes,updated,unchanged}=await this.stageSources(scope,raw,force,abort);
      abort.signal.throwIfAborted(); const second = await this.#files(scope, abort.signal); if (this.#root(scope) !== root || JSON.stringify(second.map(f => ({ path: f.path, hash: hash(f.bytes) }))) !== JSON.stringify(files)) fail('CONFLICT', '$.source', '扫描期间源码变化；取消本次提交，重新扫描');
 this.#save(scope, previous, index, baseline, writes); this.#progress.set(key, `扫描完成：更新${updated}个文件，保持${unchanged}个；${index.entries.filter(e => e.state === 'current').length}个接口，未知项请核对`); return { updated, unchanged };
    } catch (error) { this.#progress.set(key, '扫描失败/取消；旧索引与人工补充保留，修正原因后重试'); throw error; }
    finally { this.#active.delete(key); }
  }
  // Trusted virtual source staging: no disk or database writes. Used by ChangeSet consumers.
  async stageSources(input: unknown, raw: {path:string; bytes:Buffer}[], force = false, abort = new AbortController()) {
    const scope=this.#scope(input), previous=this.#read(scope), root=this.#root(scope), files=raw.map(f=>({path:f.path,hash:hash(f.bytes)}));
      const relevant = raw.filter(f => /\.(?:[cm]?[jt]sx?|dart)$/.test(f.path));
      const tsFiles = relevant.filter(f => !f.path.endsWith('.dart')).map(f => ({ path: f.path, content: new TextDecoder('utf-8', { fatal: true }).decode(f.bytes) }));
      const parsed = analyzeTypescript(tsFiles), analyses: { path: string; hash: string; analysis: Analysis }[] = []; let updated = 0, unchanged = 0;
      for (const f of relevant) { abort.signal.throwIfAborted(); const h = hash(f.bytes), old = previous?.index.analyses.find(a => a.path === f.path && a.hash === h); let analysis = parsed.get(f.path);
        if (f.path.endsWith('.dart')) { if (old && !force) analysis = old.analysis; else { const r = dartSchema.parse(await bridge({ action: 'api', content: new TextDecoder('utf-8', { fatal: true }).decode(f.bytes) })); analysis = analysisSchema.parse({ routes: [], calls: r.calls.map(c => ({ key: f.path + ':' + c.start, platform: 'mobile', owner: c.owner, event: c.event, method: c.method, url: c.url, kind: c.kind, source: { adapter: 'dart-api', adapterVersion: '14.5.0', path: f.path, revision: h, anchor: `ast:${c.start}:${c.end}`, displayLine: c.line, confidence: 'exact' }, request: '未知；http 导入前缀/Uri.parse 字面量 AST 子集', response: '未知；未推断运行响应' })), diagnostics: r.diagnostics.map(d => f.path + ': ' + d) }); } }
        analysis ??= { routes: [], calls: [], diagnostics: [] }; analysis = analysisSchema.parse({ ...analysis, calls: analysis.calls.map(c => ({ ...c, url: safeUrl(c.url), kind: c.method === 'UNKNOWN' || c.kind === 'static' && !safeUrl(c.url) ? 'dynamic' : /^[a-z][a-z0-9+.-]*:/i.test(c.url) && !/^https?:/i.test(c.url) ? 'unsupported' : c.kind })) }); checkMemoryContent(analysis);
        if (old && JSON.stringify(analysis) === JSON.stringify(old.analysis)) unchanged++; else updated++; analyses.push({ path: f.path, hash: h, analysis });
      }
      const definitions = analyses.flatMap(a => a.analysis.routes), keys = new Set<string>(), entries: Entry[] = [], writes: { entity: unknown; expectedVersion: number; archived?: boolean }[] = [];
      const now = new Date().toISOString();
      const seeds = this.store.scan(scope).flatMap(r => { if (r.entity.ref.kind !== 'document') return []; let raw; try { raw = JSON.parse((r.entity as EntityOf<'document'>).body); } catch { return []; } const report = raw?.format === 'everyonecode.source-import' ? raw.report : raw?.format === 'everyonecode.structure-sources' && raw.root === root ? raw.react : undefined; return report ? reportSchema.parse(report).interfaces : []; });
      // A byte-identical, uniquely moved declaration can retain its identity. Edited or
      // ambiguous moves stay separate and require explicit reassociation; names are insufficient.
      const relocated = new Set<string>();
      const moveEqual = (a: Entry['definition'], b: Entry['definition']) => a.method === b.method && a.route === b.route && a.source.revision === b.source.revision && a.source.anchor === b.source.anchor && a.server.slice(a.server.indexOf('#')) === b.server.slice(b.server.indexOf('#'));
      for (const definition of definitions) { if (keys.has(definition.key)) fail('CONFLICT', '$.route', '同一服务重复路由声明，拒绝覆盖：' + definition.method + ' ' + definition.route); keys.add(definition.key);
        const moved = previous?.index.entries.filter(e => e.state === 'current' && !relocated.has(e.ref.stableId) && !definitions.some(d => d.key === e.definition.key) && !files.some(f => f.path === e.definition.source.path) && moveEqual(e.definition, definition)) ?? [];
        const old = previous?.index.entries.find(e => e.definition.key === definition.key) ?? (moved.length === 1 && definitions.filter(d => moveEqual(d, definition)).length === 1 ? moved[0] : undefined), actual = old && this.store.get(scope, { kind: 'interface', stableId: old.ref.stableId });
        if (old && old.definition.key !== definition.key) relocated.add(old.ref.stableId);
        if (old && (!actual || actual.archived !== (old.state === 'removed') || actual.entity.ref.kind !== 'interface' || actual.entity.ref.version !== old.ref.version)) fail('CONFLICT', '$.entry', '接口被外部编辑/归档；保留人工资料并核对历史，不自动接管');
        const candidates = [...new Map(seeds.filter(s => s.method === definition.method && s.route === definition.route && s.source.path === definition.source.path && s.source.revision === definition.source.revision && s.source.displayLine === definition.source.displayLine).map(s => [s.id, s])).values()];
        const seed = candidates.length === 1 ? candidates[0] : undefined;
        if (!old && seed && this.store.get(scope, { kind: 'interface', stableId: seed.id })) fail('CONFLICT', '$.seed', '源码接口种子已有实体，先核对现存关联，不覆盖或创建第二身份');
        const changed = !old || old.state !== 'current' || JSON.stringify(old.definition) !== JSON.stringify(definition), version = old ? old.ref.version + Number(changed) : 1, ref = { ...scope, kind: 'interface' as const, stableId: old?.ref.stableId ?? seed?.id ?? createStableId(), version };
        const e: Entry = { ref, definition, discoveredAt: old?.discoveredAt ?? seed?.discoveredAt ?? now, time: old?.time ?? seed?.discoveredAt ?? now, timeSource: old?.timeSource ?? 'first_discovery', timeEvidence: old?.timeEvidence ?? '无可靠项目/Git引入记录；此时间仅是首次发现，绝不是文件修改时间', manual: old?.manual ?? { request: '', response: '', auth: '', note: '' }, state: 'current' }; entries.push(e);
        if (changed) writes.push({ entity: entitySchema.parse({ schemaVersion: 1, ref, name: definition.method + ' ' + definition.route, method: definition.method, route: definition.route, source: definition.source }), expectedVersion: old?.ref.version ?? 0, archived: false });
      }
      for (const old of previous?.index.entries ?? []) if (!keys.has(old.definition.key) && !relocated.has(old.ref.stableId)) {
        if (old.state === 'removed') { entries.push(old); continue; }
        const actual = this.store.get(scope, { kind: 'interface', stableId: old.ref.stableId }); if (!actual || actual.archived || actual.entity.ref.version !== old.ref.version) fail('CONFLICT', '$.entry', '被移除接口的实体已被外部修改，拒绝归档');
        const ref = { ...old.ref, version: old.ref.version + 1 }; entries.push({ ...old, ref, state: 'removed' }); writes.push({ entity: { ...actual.entity, ref }, expectedVersion: old.ref.version, archived: true });
      }
      let settings = previous?.index.settings ?? emptySettings;
      if (settings.backendFile && !files.some(f => f.path === settings.backendFile)) {
        const bound = previous?.index.entries.filter(e => e.state === 'current' && e.definition.source.path === settings.backendFile) ?? [];
        const moved = bound.map(e => relocated.has(e.ref.stableId) ? entries.find(n => n.ref.stableId === e.ref.stableId)?.definition.source.path : undefined);
        if (moved.length && moved.every(Boolean) && new Set(moved).size === 1) settings = { ...settings, backendFile: moved[0]! };
      }
      const index = indexSchema.parse({ format, schemaVersion: 1, root, generation: (previous?.index.generation ?? 0) + 1, settings, files, analyses, entries, observations: previous?.index.observations ?? [], diagnostics: analyses.flatMap(a => a.analysis.diagnostics), updatedAt: now });
    return {index, previous, writes, updated, unchanged};
  }
  #match(index: Index, method: string, url: string) {
    if (!url || !['GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS'].includes(method)) return { candidates: [] as string[], state: 'unmatched' as const };
    let parsed: URL; try { parsed = new URL(url, index.settings.frontendOrigin || 'http://ec-unbound.invalid'); } catch { return { candidates: [] as string[], state: 'unmatched' as const }; }
    if (!['http:', 'https:'].includes(parsed.protocol)) return { candidates: [] as string[], state: 'unmatched' as const };
    const external = parsed.origin !== 'http://ec-unbound.invalid' && (!index.settings.backendOrigin || parsed.origin !== index.settings.backendOrigin);
    if (external) return { candidates: [] as string[], state: 'external' as const };
    const entries = index.entries.filter(e => e.state === 'current' && e.definition.method === method && pathMatches(e.definition.route, parsed.pathname) && (!index.settings.backendFile || e.definition.source.path === index.settings.backendFile));
    const candidates = entries.map(e => e.ref.stableId);
    const knownBase = !url.startsWith('//') || !!index.settings.frontendOrigin;
    return { candidates, state: candidates.length > 1 ? 'ambiguous' as const : candidates.length === 1 && knownBase && parsed.origin === index.settings.backendOrigin && entries[0]!.definition.confidence === 'static' ? 'matched' as const : 'unmatched' as const };
  }
  async view(input: unknown, updated = 0, unchanged = 0): Promise<ApiView> {
    const scope = this.#scope(input), saved = this.#read(scope), index = saved?.index, key = JSON.stringify(scope); let stale = false;
    if (index) { try { const raw = await this.#files(scope); stale = JSON.stringify(raw.map(f => ({ path: f.path, hash: hash(f.bytes) }))) !== JSON.stringify(index.files); } catch { stale = true; } }
    const structures = this.store.scan(scope).flatMap(r => { if (r.entity.ref.kind !== 'document') return []; let v; try { v = JSON.parse((r.entity as EntityOf<'document'>).body); } catch { return []; } return v?.format === 'everyonecode.structure' ? [structureRecordSchema.parse(v).generated] : []; });
    const calls = index?.analyses.flatMap(a => a.analysis.calls).map(call => { const match = this.#match(index, call.method, call.url); const state = call.kind === 'dynamic' ? 'dynamic' : call.kind === 'unsupported' ? 'unsupported' : match.state === 'unmatched' && match.candidates.length ? 'candidate' : match.state;
      const objects = structures.flatMap(g => g.facts.filter(f => f.source?.path === call.source.path && f.source?.revision === call.source.revision && f.source?.anchor === call.source.anchor).flatMap(f => [g.owner, ...(f.object ? [f.object] : [])])).filter(r => r.identityId === scope.identityId && r.projectId === scope.projectId).flatMap(r => { const actual = this.store.get(scope, { kind: r.kind, stableId: r.stableId }); return actual && !actual.archived ? [actual.entity.ref] : []; });
      return { call, ...match, state: stale && state === 'matched' ? 'candidate' : state, objects: [...new Map(objects.map(r => [JSON.stringify(r), r])).values()] }; }) ?? [];
    const observations = index?.observations.map(observation => { const m = this.#match(index, observation.method, observation.url); return { observation, ...m, state: stale && m.state === 'matched' ? 'unmatched' : m.state }; }) ?? [];
    return viewSchema.parse({ schemaVersion: 1, scope, generation: index?.generation ?? 0, settings: index?.settings ?? emptySettings, entries: index?.entries ?? [], calls, observations, diagnostics: index?.diagnostics ?? [], stale, busy: this.#active.has(key), progress: this.#progress.get(key) ?? '读取接口索引；先扫描真实源码。静态匹配不代表联调通过', updated, unchanged });
  }
  observe(input: unknown, raw: unknown) { const scope = this.#scope(input), obs = observationSchema.parse(raw), previous = this.#read(scope); if (!previous) return; if (obs.object && (obs.object.identityId !== scope.identityId || obs.object.projectId !== scope.projectId)) fail('CONFLICT', '$.observation', '请求对象不可越过范围'); const url = safeUrl(obs.url); if (!url) return;
    const { object: requestedObject, ...rest } = obs, actual = requestedObject && this.store.get(scope, {kind:requestedObject.kind,stableId:requestedObject.stableId});
    const observation = { ...rest, url, ...(actual && !actual.archived ? {object:actual.entity.ref} : {}) }; checkMemoryContent(observation); const observations = [...previous.index.observations.filter(o => o.id !== obs.id), observation].slice(-200); this.#save(scope, previous, { ...previous.index, generation: previous.index.generation + 1, observations }, this.store.revision(scope)); }
  async execute(input: unknown, activeScope: StorageScope) {
    const command = commandSchema.parse(input);
    try { const scope = this.#scope(activeScope); if (command.name !== 'api.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId) fail('CONFLICT', '$.scope', '接口命令须匹配当前窗口身份与项目'); const r = requestSchema.parse(command.payload); let result = { updated: 0, unchanged: 0 }, located;
      if (r.action === 'cancel') this.cancel(scope);
      if (r.action === 'refresh') result = await this.refresh(scope, r.force);
      if (r.action === 'observe') this.observe(scope, r.observation);
      if (r.action === 'git-time') {
        const previous = this.#read(scope), e = previous?.index.entries.find(e => e.ref.stableId === r.id), key = JSON.stringify(scope), baseline = this.store.revision(scope);
        if (!previous || !e || e.ref.version !== r.expectedVersion || e.state !== 'current' || this.#active.has(key)) fail('CONFLICT', '$.entry', '接口版本变化/不可用或扫描运行中；保留原时间，读取后重试');
        const abort = new AbortController(); this.#active.set(key, abort); this.#progress.set(key, '正在核验真实Git完整线性历史…');
        try { const result = await routeIntroduction(this.#root(scope), e!.definition, abort.signal); if (hash(await boundedRead(await checkedFile(this.#root(scope), e!.definition.source.path), 4 * 1048576)) !== e!.definition.source.revision) fail('CONFLICT', '$.source', '历史核验期间源码变化，原时间保留'); const next = { ...e!, ref: { ...e!.ref, version: e!.ref.version + 1 }, time: result.time, timeSource: 'git_introduction' as const, timeEvidence: result.evidence }, actual = this.store.get(scope, { kind: 'interface', stableId: r.id });
          if (!actual || actual.archived || actual.entity.ref.version !== r.expectedVersion) fail('CONFLICT', '$.entry', '接口实体已变化，拒绝覆盖');
          this.#save(scope, previous, { ...previous!.index, generation: previous!.index.generation + 1, entries: previous!.index.entries.map(e => e.ref.stableId === r.id ? next : e) }, baseline, [{ entity: { ...actual!.entity, ref: next.ref }, expectedVersion: r.expectedVersion }]); this.#progress.set(key, 'Git语义引入时间已核验；原首次发现时间保留');
        } finally { this.#active.delete(key); }
      }
      if (r.action === 'settings') { const previous = this.#read(scope); if (!previous || previous.index.generation !== r.expectedGeneration) fail('CONFLICT', '$.generation', '设置基线变化；保留草稿，读取最新版本'); const settings = settingsSchema.parse({ ...r.settings, backendOrigin: origin(r.settings.backendOrigin), frontendOrigin: origin(r.settings.frontendOrigin) }); if (settings.backendFile && !previous.index.entries.some(e => e.state === 'current' && e.definition.source.path === settings.backendFile)) fail('INVALID_VALUE', '$.backend', '选择当前已识别的后端文件'); this.#save(scope, previous, { ...previous.index, generation: previous.index.generation + 1, settings }, this.store.revision(scope)); }
      if (r.action === 'manual') { const previous = this.#read(scope), entry = previous?.index.entries.find(e => e.ref.stableId === r.id); if (!previous || !entry || entry.ref.version !== r.expectedVersion) fail('CONFLICT', '$.version', '接口版本变化；保留人工草稿，读取最新版本继续编辑'); if (r.time && (!r.evidence || !Number.isFinite(Date.parse(r.time)))) fail('INVALID_VALUE', '$.time', '可靠项目时间必须附实际来源说明和有效ISO时间'); if (r.time) timestampSchema.parse(r.time); const e = { ...entry!, ref: { ...entry!.ref, version: r.expectedVersion + 1 }, manual: { request: r.request, response: r.response, auth: r.auth, note: r.note }, ...(r.time ? { time: new Date(r.time).toISOString(), timeSource: 'project_record' as const, timeEvidence: '用户补全的项目记录（未独立验证）：' + r.evidence } : {}) };
        const actual = this.store.get(scope, { kind: 'interface', stableId: r.id }); if (!actual || actual.archived || actual.entity.ref.version !== r.expectedVersion) fail('CONFLICT', '$.entry', '接口实体基线变化，拒绝覆盖'); this.#save(scope, previous!, { ...previous!.index, generation: previous!.index.generation + 1, entries: previous!.index.entries.map(x => x.ref.stableId === r.id ? e : x) }, this.store.revision(scope), [{ entity: { ...actual!.entity, ref: e.ref }, expectedVersion: r.expectedVersion }]); }
      if (r.action === 'locate') {
        const saved = this.#read(scope), sources = saved?.index.analyses.flatMap(a => [...a.analysis.routes.flatMap(r => [r.source, ...(r.handler ? [r.handler] : []), ...r.dependencies.map(d => d.source)]), ...a.analysis.calls.map(c => c.source)]) ?? [];
        if (r.source.confidence !== 'exact' || secretPath(r.source.path) || !sources.some(s => JSON.stringify(s) === JSON.stringify(r.source))) fail('CONFLICT', '$.source', '只允许定位当前索引已登记的可靠源码');
        const bytes = await boundedRead(await checkedFile(this.#root(scope), r.source.path), 4 * 1048576); if (hash(bytes) !== r.source.revision) fail('CONFLICT', '$.source', '源码已变化，旧定位失效；重新扫描');
        const lines = new TextDecoder('utf-8', { fatal: true }).decode(bytes).split('\n'), line = r.source.displayLine ?? 1, excerpt = lines.slice(Math.max(0, line - 3), line + 5).join('\n').slice(0, 12000); checkMemoryContent(excerpt); located = { source: r.source, excerpt };
      }
      const value = viewSchema.parse({ ...await this.view(scope, result.updated, result.unchanged), ...(located ? { located } : {}) }); return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: true, value });
    } catch (error) { return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: error instanceof CodegenUnavailable ? { code: 'UNAVAILABLE', message: error.message, retryable: true } : storageError(error) }); }
  }
}
