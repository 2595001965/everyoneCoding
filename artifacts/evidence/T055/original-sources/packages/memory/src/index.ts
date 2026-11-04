import { entitySchema, entityRefSchema, fail, memoryInfoSchema, memoryPolicySchema, stableIdSchema, text, array, type EntityRef, type Identity, type Memory, type Infer } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { LocalStore, scopeSchema, type StorageScope } from '@everyonecode/storage';
import { DocumentCenter, hash } from '@everyonecode/documents';
import { paragraphs } from '@everyonecode/documents/text';
import { memoryRequestSchema, memoryViewSchema, type MemoryView } from './protocol.js';
import { checkMemoryContent } from './content.js';
export { checkMemoryContent } from './content.js';
type Info = Infer<typeof memoryInfoSchema>;
type Link = Info['links'][number];
const now = () => new Date().toISOString();
const globalScope = (scope: StorageScope) => ({ identityId: scope.identityId, projectId: null });
const key = (ref: EntityRef) => ({ kind: ref.kind, stableId: ref.stableId });
const visible = (scope: StorageScope, ref: EntityRef) => ref.identityId === scope.identityId && (ref.projectId === null || ref.projectId === scope.projectId);
const defaultInfo = (): Info => ({ schemaVersion: 1, deleted: false, included: true, excludedProjects: [], links: [], provenance: [] });

export class MemoryCenter {
  readonly documents: DocumentCenter;
  constructor(readonly store: LocalStore) { this.documents = new DocumentCenter(store); }
  #scope(input: unknown) { const scope = scopeSchema.parse(input); this.store.revision(scope); return scope; }
  #raw(scope: StorageScope, id: string): Memory {
    stableIdSchema.parse(id);
    const record = (scope.projectId ? this.store.get(scope, { kind: 'memory', stableId: id }) : null) ?? this.store.get(globalScope(scope), { kind: 'memory', stableId: id });
    if (!record || record.archived || record.entity.ref.kind !== 'memory') fail('CONFLICT', '$.id', 'Memory is unavailable in this identity/project. Legacy storage archives must first be recovered in the storage panel');
    const memory = record.entity as Memory;
    checkMemoryContent(memory);
    return { ...memory, memoryInfo: memory.memoryInfo ?? defaultInfo() };
  }
  #current(scope: StorageScope, id: string, expected: number) {
    const current = this.#raw(scope, id);
    if (current.ref.version !== expected) fail('CONFLICT', '$.expectedVersion', 'Memory changed in another window; retain the draft and read saved version');
    return current;
  }
  #save(memory: Memory, operation: Info['provenance'][number], patch: Partial<Memory> = {}, meta: Partial<Info> = {}) {
    const value = entitySchema.parse({ ...memory, ...patch, ref: { ...memory.ref, version: memory.ref.version + 1 },
      memoryInfo: { ...memory.memoryInfo!, ...meta, provenance: [...memory.memoryInfo!.provenance, operation].slice(-100) } }) as Memory;
    checkMemoryContent(value); return value;
  }
  #write(memory: Memory, next: Memory) { this.store.save({ identityId: memory.ref.identityId, projectId: memory.ref.projectId }, { entity: next, expectedVersion: memory.ref.version }); return next; }
  #objects(scope: StorageScope, category: Memory['category'], refs: EntityRef[]) {
    if (new Set(refs.map(ref => ref.kind + ':' + ref.stableId)).size !== refs.length) fail('CONFLICT', '$.objects', 'Duplicate target object');
    for (const ref of refs) {
      entityRefSchema.parse(ref);
      if (!visible(scope, ref) || category !== 'long_term' && ref.projectId !== scope.projectId) fail('CONFLICT', '$.objects', 'Target object is outside the selected project');
      const target = this.store.get({ identityId: ref.identityId, projectId: ref.projectId }, key(ref));
      if (!target || target.archived || !this.store.historyVersion({ identityId: ref.identityId, projectId: ref.projectId }, key(ref), ref.version)) fail('CONFLICT', '$.objects', 'Target object/version is unavailable');
      if (category === 'page' && ref.kind !== 'page' || category === 'feature' && ref.kind !== 'feature') fail('CONFLICT', '$.objects', 'Page/feature memory must use a matching actual object');
      if (category === 'long_term' && ref.projectId !== null) fail('CONFLICT', '$.objects', 'Project-specific targets belong to project/feature/page memory, not global preferences');
    }
  }
  #link(scope: StorageScope, document: EntityRef, anchorId?: string, id = createStableId()): Link {
    entityRefSchema.parse(document);
    if (document.kind !== 'document' || document.identityId !== scope.identityId || document.projectId !== scope.projectId || !scope.projectId) fail('CONFLICT', '$.document', 'Select a document in the active project');
    const doc = this.documents.read(scope, document.stableId);
    if (doc.ref.version !== document.version) fail('CONFLICT', '$.document.version', 'Document version changed; read documents again before linking');
    if (doc.documentInfo!.format === 'attachment') fail('UNSUPPORTED_FEATURE', '$.document', 'Unparsed attachment has no extractable text; retain it in the document center');
    let excerpt = doc.body;
    if (anchorId) {
      const anchor = doc.documentInfo!.anchors.find(a => a.id === anchorId && a.state === 'exact');
      if (!anchor) fail('CONFLICT', '$.anchorId', 'Paragraph changed, missing or ambiguous; explicitly choose a unique current anchor');
      excerpt = paragraphs(doc.body)[anchor.index!]!;
    }
    // Check the whole selected range before truncation so credentials outside the excerpt cannot pass.
    checkMemoryContent(excerpt);
    const path = this.store.paths(scope).find(p => p.key.kind === 'document' && p.key.stableId === doc.ref.stableId)?.path;
    return { id, document: doc.ref, contentHash: hash(doc.body), excerpt: excerpt.slice(0, 2000), generatedAt: now(), ...(anchorId ? { anchorId: stableIdSchema.parse(anchorId) } : {}), ...(path ? { path } : {}) };
  }
  #linkState(scope: StorageScope, link: Link): Infer<typeof import('./protocol.js').linkViewSchema> {
    try {
      const docScope = { identityId: scope.identityId, projectId: link.document.projectId };
      if (!visible(scope, link.document)) fail('CONFLICT', '$.link', 'Source is outside active project');
      const doc = this.documents.read(docScope, link.document.stableId);
      const path = this.store.paths(docScope).find(p => p.key.kind === 'document' && p.key.stableId === doc.ref.stableId)?.path;
      const anchor = link.anchorId && doc.documentInfo!.anchors.find(a => a.id === link.anchorId);
      const fields = { id: link.id, documentName: doc.name, currentVersion: doc.ref.version };
      if (link.anchorId && (!anchor || anchor.state !== 'exact')) return { ...fields, state: anchor && anchor.state === 'ambiguous' ? 'ambiguous' : 'stale', reason: 'Paragraph changed, removed or became ambiguous; old excerpt retained. Choose a new paragraph' };
      if (doc.ref.version !== link.document.version || doc.documentInfo!.contentHash !== link.contentHash || path !== link.path) return { ...fields, state: 'stale', reason: 'Document version/content/path changed; excerpt is expired. Refresh explicitly; manual memory text is preserved' };
      return { ...fields, state: 'current', reason: 'Pinned document version, content and location match; extractive excerpt, not an AI conclusion' };
    } catch { return { id: link.id, state: 'unavailable', reason: 'Document is archived, unavailable or has invalid metadata; old excerpt retained. Recover the source in the document/storage center' }; }
  }
  #project(scope: StorageScope, memory: Memory) {
    const meta = memory.memoryInfo ?? defaultInfo();
    // Global preference text is shared within the identity. Project document excerpts and source refs are not.
    const projected = { ...memory, objects: memory.objects.filter(ref => visible(scope, ref)), memoryInfo: { ...meta, links: meta.links.filter(link => visible(scope, link.document)),
      provenance: meta.provenance.map(p => { const copy = { ...p }; if (copy.source && !visible(scope, copy.source)) { delete copy.source; delete copy.extraction; } return copy; }) } };
    if (projected.source && !visible(scope, projected.source)) delete projected.source;
    return entitySchema.parse(projected) as Memory;
  }
  read(input: unknown, id: string) {
    const scope = this.#scope(input); const raw = this.#raw(scope, id); const memory = this.#project(scope, raw);
    const automatic = raw.source?.kind === 'agent' || raw.source?.kind === 'task' || raw.memoryInfo!.provenance.some(p => p.operation === 'automatic');
    const links = memory.memoryInfo!.links.map(link => this.#linkState(scope, link));
    const unavailable = memory.objects.some(ref => { const target = this.store.get({ identityId: ref.identityId, projectId: ref.projectId }, key(ref)); return !target || target.archived; });
    const state = memory.memoryInfo!.deleted ? 'deleted' : memory.status === 'archived' ? 'archived' : unavailable || links.some(l => l.state !== 'current') ? 'stale' : memory.status === 'candidate' ? 'candidate' : 'confirmed';
    return { memory, state, links, automatic, ...(unavailable ? { targetReason: 'Associated target is unavailable or archived; recover or explicitly change the target scope before use' } : {}) } as MemoryView['memories'][number];
  }
  policy(input: unknown) {
    const scope = this.#scope(input); const identity = this.store.get(globalScope(scope), { kind: 'identity', stableId: scope.identityId })!.entity as Identity;
    return { policy: identity.memoryPolicy ?? { schemaVersion: 1 as const, autoLongTerm: true, excludedProjects: [] }, policyVersion: identity.ref.version };
  }
  #catalog(scope: StorageScope) {
    const records = [...this.store.scan(globalScope(scope)), ...(scope.projectId ? this.store.scan(scope) : [])].filter(r => r.entity.ref.kind === 'memory');
    if (records.length > 400) fail('LIMIT_EXCEEDED', '$.memories', 'More than 400 memories in the active scopes; no partial catalog is returned');
    return records.map(r => this.read(scope, r.entity.ref.stableId));
  }
  applicable(input: unknown, objects: EntityRef[] = [], query = '') {
    const scope = this.#scope(input); objects = array(entityRefSchema, 100).parse(objects); text(0, 200).parse(query); this.#objects(scope, 'project', objects);
    const policy = this.policy(scope).policy;
    return this.#catalog(scope).filter(r => {
      const m = r.memory as Memory; const meta = m.memoryInfo!;
      return r.state === 'confirmed' && meta.included && !meta.excludedProjects.includes(scope.projectId!) &&
        (!r.automatic || !policy.excludedProjects.includes(scope.projectId!) && (m.category !== 'long_term' || policy.autoLongTerm)) &&
        (!['page', 'feature', 'problem'].includes(m.category) || m.objects.some(ref => objects.some(o => ref.kind === o.kind && ref.stableId === o.stableId))) &&
        (!query || (m.name + '\n' + m.body + '\n' + meta.links.map(l => l.excerpt).join('\n')).toLocaleLowerCase().includes(query.toLocaleLowerCase()));
    });
  }
  execute(input: unknown, payload: unknown): MemoryView {
    const scope = this.#scope(input); const request = memoryRequestSchema.parse(payload); checkMemoryContent(request);
    // Fail complete catalogs/target choices before any mutation; never report a partial catalog as complete.
    this.#catalog(scope);
    const objects = scope.projectId ? this.store.scan(scope).map(r => r.entity).filter(e => ['page', 'feature', 'element', 'interface'].includes(e.ref.kind)) : [];
    if (objects.length > 200) fail('LIMIT_EXCEEDED', '$.objects', 'More than 200 target objects; no partial choices returned');
    const documents = scope.projectId ? this.documents.catalog(scope) : [];
    let current: Memory | undefined; let historical: Memory | undefined; let exported: string | undefined;
    if (request.action === 'create' || request.action === 'automatic') {
      if (request.category !== 'long_term' && !scope.projectId) fail('CONFLICT', '$.category', 'Select a project for project/function/page/problem memory');
      this.#objects(scope, request.category, request.objects);
      const targetScope = request.category === 'long_term' ? globalScope(scope) : scope;
      if (this.#catalog(scope).length >= 400) fail('LIMIT_EXCEEDED', '$.memories', 'Memory catalog limit reached');
      if (request.action === 'automatic') {
        if (!['task', 'agent'].includes(request.source.kind) || request.source.identityId !== scope.identityId || request.source.projectId !== scope.projectId) fail('CONFLICT', '$.source', 'Automatic writes require a real task/session source in the active project');
        this.#objects(scope, 'project', [request.source]);
        const settings = this.policy(scope).policy;
        if (settings.excludedProjects.includes(scope.projectId!) || request.category === 'long_term' && !settings.autoLongTerm) fail('CONFLICT', '$.policy', 'Automatic memory writing is disabled for this identity or project; nothing was saved');
      }
      current = entitySchema.parse({ schemaVersion: 1, ref: { ...targetScope, kind: 'memory', stableId: createStableId(), version: 1 }, name: request.name, category: request.category, body: request.body, objects: request.objects, status: 'candidate',
        ...(request.action === 'automatic' ? { source: request.source } : {}), memoryInfo: { ...defaultInfo(), provenance: [{ operation: request.action === 'automatic' ? 'automatic' : 'create', reason: request.action === 'automatic' ? 'Automatic proposal; user review required' : 'Manual memory', timestamp: now(), ...(request.action === 'automatic' ? { source: request.source } : {}) }] } }) as Memory;
      this.store.save(targetScope, { entity: current, expectedVersion: 0 });
    } else if (request.action === 'policy') {
      const identity = this.store.get(globalScope(scope), { kind: 'identity', stableId: scope.identityId })!.entity as Identity;
      for (const id of request.policy.excludedProjects) this.store.revision({ identityId: scope.identityId, projectId: id });
      if (new Set(request.policy.excludedProjects).size !== request.policy.excludedProjects.length) fail('CONFLICT', '$.policy', 'Duplicate excluded project');
      this.store.save(globalScope(scope), { expectedVersion: request.expectedVersion, entity: { ...identity, memoryPolicy: memoryPolicySchema.parse(request.policy), ref: { ...identity.ref, version: request.expectedVersion + 1 } } });
    } else if (request.action === 'export') {
      if (!request.ids.length || new Set(request.ids).size !== request.ids.length) fail('INVALID_VALUE', '$.ids', 'Select unique memories to export');
      const selected = request.ids.map(id => this.read(scope, id)); checkMemoryContent(selected);
      exported = JSON.stringify({ format: 'everyonecode.memories', schemaVersion: 1, scope, exportedAt: now(), memories: selected }, null, 2);
      if (exported.length > 1000000) fail('LIMIT_EXCEEDED', '$.export', 'Export exceeds 1 million characters; choose a smaller batch');
    } else if (request.action !== 'list') {
      const memory = 'expectedVersion' in request ? this.#current(scope, request.id, request.expectedVersion) : this.#raw(scope, request.id);
      const meta = memory.memoryInfo!; current = memory;
      const active = () => { if (memory.status === 'archived' || meta.deleted) fail('CONFLICT', '$.status', 'Recover archived/deleted memory before editing'); };
      if (request.action === 'read') { /* projection only */ }
      else if (request.action === 'history') {
        const record = this.store.historyVersion({ identityId: memory.ref.identityId, projectId: memory.ref.projectId }, key(memory.ref), request.version);
        if (!record) fail('CONFLICT', '$.version', 'Historical version unavailable');
        historical = this.#project(scope, record.entity as Memory); checkMemoryContent(historical);
      } else if (request.action === 'restore') {
        const record = this.store.historyVersion({ identityId: memory.ref.identityId, projectId: memory.ref.projectId }, key(memory.ref), request.version);
        if (!record) fail('CONFLICT', '$.version', 'Historical version unavailable');
        const saved = record.entity as Memory; checkMemoryContent(saved);
        current = this.#write(memory, this.#save(memory, { operation: 'restore', reason: request.reason, restoredVersion: request.version, timestamp: now() }, { name: saved.name, body: saved.body, objects: saved.objects, status: 'candidate' }, { ...saved.memoryInfo, deleted: false, provenance: meta.provenance }));
      } else if (request.action === 'archive' || request.action === 'delete' || request.action === 'recover') {
        if (request.action !== 'recover') active();
        current = this.#write(memory, this.#save(memory, { operation: request.action, reason: request.reason, timestamp: now() }, { status: request.action === 'recover' ? 'candidate' : 'archived' }, { deleted: request.action === 'delete' }));
      } else if (request.action === 'edit') {
        active(); this.#objects(scope, memory.category, request.objects);
        current = this.#write(memory, this.#save(memory, { operation: 'edit', reason: request.reason, timestamp: now() }, { name: request.name, body: request.body, objects: request.objects, status: 'candidate' }));
      } else if (request.action === 'confirm') {
        active(); this.#objects(scope, memory.category, memory.objects);
        if (meta.provenance.some(p => p.extraction?.conflicts.some(ref => { const other = this.store.get({ identityId: ref.identityId, projectId: ref.projectId }, key(ref)); return other && !other.archived && other.entity.ref.kind === 'memory' && (other.entity as Memory).category === memory.category && other.entity.ref.projectId === memory.ref.projectId && (other.entity as Memory).status !== 'archived' && !(other.entity as Memory).memoryInfo?.deleted; }))) fail('CONFLICT', '$.conflicts', '先保留/覆盖/合并冲突，或限定作用域；不能直接确认相互矛盾的规则');
        if (!memory.body.trim() && !meta.links.length) fail('CONFLICT', '$.body', 'Empty memory cannot be confirmed');
        if (['page', 'feature'].includes(memory.category) && !memory.objects.length) fail('CONFLICT', '$.objects', 'Select actual page/feature before confirming; candidate content is retained');
        if (meta.links.some(l => this.#linkState({ identityId: scope.identityId, projectId: l.document.projectId }, l).state !== 'current')) fail('CONFLICT', '$.links', 'Refresh or unlink stale/unavailable excerpts in their source projects before confirmation');
        current = this.#write(memory, this.#save(memory, { operation: 'confirm', reason: 'Explicit user confirmation', timestamp: now() }, { status: 'active' }));
      } else if (request.action === 'link') {
        active(); const link = this.#link(scope, request.document, request.anchorId);
        current = this.#write(memory, this.#save(memory, { operation: 'link', reason: 'Pinned document/paragraph with extractive excerpt', timestamp: now() }, { status: 'candidate' }, { links: [...meta.links, link] }));
      } else if (request.action === 'unlink' || request.action === 'refresh') {
        active(); const link = meta.links.find(l => l.id === request.linkId);
        if (!link || !visible(scope, link.document)) fail('CONFLICT', '$.linkId', 'Select a link visible in the active project');
        const refreshed = request.action === 'refresh' ? this.#link(scope, this.documents.read({ identityId: scope.identityId, projectId: link.document.projectId }, link.document.stableId).ref, link.anchorId, link.id) : undefined;
        const links = meta.links.flatMap(l => l.id === link.id ? refreshed ? [refreshed] : [] : [l]);
        current = this.#write(memory, this.#save(memory, { operation: request.action, reason: request.action === 'refresh' ? 'Explicitly regenerated extractive excerpt; manual text preserved' : 'User removed document link', timestamp: now() }, { status: 'candidate' }, { links }));
      } else if (request.action === 'exclude') {
        active(); for (const id of request.excludedProjects) this.store.revision({ identityId: scope.identityId, projectId: id });
        current = this.#write(memory, this.#save(memory, { operation: 'exclude', reason: 'User changed inclusion/scope policy', timestamp: now() }, {}, { included: request.included, excludedProjects: request.excludedProjects }));
      } else if (request.action === 'limit-scope') {
        active(); if (memory.category !== 'long_term' || !scope.projectId) fail('CONFLICT', '$.category', '仅长期规则可限定到当前项目/功能/页面'); this.#objects(scope, request.category, request.objects);
        const limited = entitySchema.parse({ ...memory, ref: { ...scope, kind: 'memory', stableId: createStableId(), version: 1 }, category: request.category, objects: request.objects, status: 'candidate',
          memoryInfo: { ...meta, provenance: [...meta.provenance, { operation: 'create', reason: request.reason, timestamp: now(), related: memory.ref }].slice(-100) } }) as Memory;
        // Archive the global rule first; a partial scope move never continues to apply globally.
        this.#write(memory, this.#save(memory, { operation: 'archive', reason: request.reason, timestamp: now() }, { status: 'archived' }));
        this.store.save(scope, { entity: limited, expectedVersion: 0 }); current = limited;
      } else if (request.action === 'resolve-conflict') {
        active(); const other = this.#current(scope, request.otherId, request.otherVersion);
        if (other.ref.stableId === memory.ref.stableId || other.category !== memory.category || other.ref.projectId !== memory.ref.projectId || other.status === 'archived' || other.memoryInfo!.deleted) fail('CONFLICT', '$.otherId', 'Conflict resolution requires two active memories of the same category/scope');
        if (['page', 'feature'].includes(memory.category) && JSON.stringify(memory.objects.map(r => r.kind + ':' + r.stableId).sort()) !== JSON.stringify(other.objects.map(r => r.kind + ':' + r.stableId).sort())) fail('CONFLICT', '$.objects', 'Different page/feature targets are separate scopes; align target scope explicitly before resolving a conflict');
        const body = request.choice === 'keep' ? memory.body : request.choice === 'overwrite' ? other.body : request.body;
        if (!body.trim()) fail('CONFLICT', '$.body', 'Merged text must be supplied explicitly');
        // Page/feature scopes stay with the winner. The candidate's history and references remain intact.
        const mergedLinks = request.choice === 'merge' ? [...meta.links, ...other.memoryInfo!.links.filter(l => !meta.links.some(existing => existing.document.stableId === l.document.stableId && existing.document.projectId === l.document.projectId && existing.anchorId === l.anchorId))] : meta.links;
        const winner = this.#save(memory, { operation: request.choice, reason: request.reason, timestamp: now(), related: other.ref }, { body, status: 'candidate' }, { links: mergedLinks });
        const loser = this.#save(other, { operation: 'archive', reason: request.reason, timestamp: now(), related: memory.ref }, { status: 'archived' });
        this.store.saveBatch({ identityId: memory.ref.identityId, projectId: memory.ref.projectId }, [{ entity: winner, expectedVersion: memory.ref.version }, { entity: loser, expectedVersion: other.ref.version }]); current = winner;
      }
    }
    const catalog = this.#catalog(scope); const query = request.action === 'list' ? request.query ?? '' : ''; const show = request.action === 'list' ? request.show ?? 'current' : 'all';
    const indexed = query ? new Set([...this.store.search(globalScope(scope), query), ...(scope.projectId ? this.store.search(scope, query) : [])].filter(r => r.entity.ref.kind === 'memory').map(r => r.entity.ref.stableId)) : new Set<string>();
    const memories = catalog.filter(r => (show === 'all' || show === 'current' && !['archived', 'deleted'].includes(r.state) || r.state === show) &&
      (!query || indexed.has(r.memory.ref.stableId) || ((r.memory as Memory).name + '\n' + (r.memory as Memory).body + '\n' + (r.memory as Memory).memoryInfo!.links.map(l => l.excerpt).join('\n')).toLocaleLowerCase().includes(query.toLocaleLowerCase())));
    const history = current ? this.store.history({ identityId: current.ref.identityId, projectId: current.ref.projectId }, key(current.ref)).map(r => { const m = r.entity as Memory; return { version: m.ref.version, status: m.status, operation: m.memoryInfo?.provenance.at(-1)?.operation ?? '' }; }) : undefined;
    return memoryViewSchema.parse({ schemaVersion: 1, scope, memories, ...this.policy(scope), objects, documents, ...(current ? { current: this.read(scope, current.ref.stableId), history } : {}), ...(historical ? { historical } : {}), ...(exported ? { exported } : {}) });
  }
}
