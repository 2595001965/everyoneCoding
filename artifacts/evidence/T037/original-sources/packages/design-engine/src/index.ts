import { entitySchema, fail, parseJson, type EntityOf } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { designSchema, migrateDesign, type DesignDocument } from '@everyonecode/design-schema';
import { LocalStore, type StorageScope } from '@everyonecode/storage';
import { stateSchema, type DesignState } from './protocol.js';
export { planConversion, componentInstances, componentReferences } from './conversion.js';

export class DesignEngine {
  constructor(readonly store: LocalStore) {}
  #scope(scope: StorageScope) { this.store.revision(scope); if (!scope.projectId) fail('CONFLICT', '$.scope', 'Select or create a project before editing designs'); }
  list(scope: StorageScope) {
    this.#scope(scope);
    return this.store.list(scope, { kind: 'document', limit: 200 }).flatMap(record => {
      const document = record.entity as EntityOf<'document'>;
      let body; try { body = JSON.parse(document.body); } catch { return []; }
      if (body?.format !== 'everyonecode.design') return [];
      const state = this.read(scope, document.ref.stableId).state;
      return [{ id: document.ref.stableId, name: state.design.name, version: document.ref.version, target: state.design.target }];
    });
  }
  read(scope: StorageScope, id: string) {
    this.#scope(scope); const record = this.store.get(scope, { kind: 'document', stableId: id });
    if (!record || record.archived || record.entity.ref.kind !== 'document') fail('CONFLICT', '$.id', 'Design is unavailable in this project; reload the catalog');
    const document = record.entity as EntityOf<'document'>;
    const body = parseJson(document.body);
    if (!body || typeof body !== 'object' || Array.isArray(body)) fail('INVALID_VALUE', '$.body', 'Invalid design state');
    const state = stateSchema.parse({ ...body, design: migrateDesign(body.design) });
    if (JSON.stringify({ ...state.design.ref, version: document.ref.version }) !== JSON.stringify(document.ref)) fail('CONFLICT', '$.ref', 'Design body and stored document identity differ; preserve history and recover a compatible version');
    // Generic T003 document/scope restoration advances the outer entity version; retain that authoritative CAS version.
    state.design.ref = document.ref;
    return { document, state };
  }
  #save(scope: StorageScope, document: EntityOf<'document'>, state: DesignState, expectedVersion: number) {
    const next = expectedVersion + 1;
    const parsed = stateSchema.parse({ ...state, design: { ...state.design, ref: { ...document.ref, version: next } } });
    const entity = entitySchema.parse({ ...document, ref: { ...document.ref, version: next }, name: parsed.design.name, body: JSON.stringify(parsed), status: 'draft' });
    this.store.save(scope, { entity, expectedVersion }); return parsed;
  }
  create(scope: StorageScope, name: string, target: DesignDocument['target']) {
    this.#scope(scope); const id = createStableId(); const pageId = createStableId(); const rootId = createStableId();
    const ref = { identityId: scope.identityId, projectId: scope.projectId, kind: 'document' as const, stableId: id, version: 1 };
    const design = designSchema.parse({ schemaVersion: 2, ref, name, target, pages: [{ id: pageId, name: '首页', route: '/', rootNodeId: rootId }],
      nodes: [{ id: rootId, name: '页面容器', kind: 'container', children: [], layout: { mode: 'flow', axis: 'vertical', gap: 12, align: 'start' }, props: {}, platformExtensions: {}, events: [], bindings: [] }], components: [], states: [], platformExtensions: {}, sources: [] });
    const state = stateSchema.parse({ format: 'everyonecode.design', schemaVersion: 1, design, undo: [], redo: [], snapshots: [] });
    const document = entitySchema.parse({ schemaVersion: 1, ref, name, documentType: 'other', body: JSON.stringify(state), status: 'draft' });
    this.store.save(scope, { entity: document, expectedVersion: 0 }); return state;
  }
  #current(scope: StorageScope, id: string, expected: number) { const current = this.read(scope, id); if (current.document.ref.version !== expected) fail('CONFLICT', '$.expectedVersion', 'Design was changed by another writer; retain the draft and reload saved state'); return current; }
  commit(scope: StorageScope, id: string, expected: number, input: unknown) {
    const { document, state } = this.#current(scope, id, expected); const design = migrateDesign(input);
    if (JSON.stringify(design.ref) !== JSON.stringify(document.ref) || design.target !== state.design.target) fail('CONFLICT', '$.ref', 'Transaction must retain its identity, project, version and target');
    // Any design edit invalidates previous mapping confidence; new generator/analyzer mappings are registered separately.
    design.sources = design.sources.map(source => ({ ...source, location: { ...source.location, confidence: 'stale', reason: 'Design changed; regenerate or reanalyze before source editing' } }));
    return this.#save(scope, document, { ...state, design, undo: [...state.undo, expected].slice(-100), redo: [] }, expected);
  }
  #historical(scope: StorageScope, id: string, version: number) {
    const record = this.store.historyVersion(scope, { kind: 'document', stableId: id }, version);
    if (!record || record.entity.ref.kind !== 'document') fail('CONFLICT', '$.version', 'Design history is unavailable; preserve the database and recovery copy');
    const body = parseJson((record.entity as EntityOf<'document'>).body);
    if (!body || typeof body !== 'object' || Array.isArray(body)) fail('INVALID_VALUE', '$.body', 'Invalid historical design state');
    return stateSchema.parse({ ...body, design: migrateDesign(body.design) }).design;
  }
  // Trusted generator/analyzer entry point. Metadata describes evidence; it grants no filesystem edit capability.
  recordSources(scope: StorageScope, id: string, expected: number, sources: DesignDocument['sources']) {
    const { document, state } = this.#current(scope, id, expected);
    const design = designSchema.parse({ ...state.design, sources });
    return this.#save(scope, document, { ...state, design }, expected);
  }
  move(scope: StorageScope, id: string, expected: number, action: 'undo' | 'redo') {
    const { document, state } = this.#current(scope, id, expected); const source = state[action]; const version = source.at(-1);
    if (!version) fail('CONFLICT', '$.' + action, 'No available design step; read saved history');
    const design = this.#historical(scope, id, version); design.sources = design.sources.map(source => ({ ...source, location: { ...source.location, confidence: 'stale', reason: 'History restored; reanalyze source revision before editing' } }));
    const other = action === 'undo' ? 'redo' : 'undo';
    return this.#save(scope, document, { ...state, design, [action]: source.slice(0, -1), [other]: [...state[other], expected].slice(-100) }, expected);
  }
  snapshot(scope: StorageScope, id: string, expected: number, label: string) {
    const { document, state } = this.#current(scope, id, expected);
    if (state.snapshots.length >= 100) fail('LIMIT_EXCEEDED', '$.snapshots', 'Snapshot limit reached; preserve/export design history before making a new design');
    return this.#save(scope, document, { ...state, snapshots: [...state.snapshots, { id: createStableId(), label, version: expected, createdAt: new Date().toISOString() }] }, expected);
  }
  restore(scope: StorageScope, id: string, expected: number, snapshotId: string) {
    const { document, state } = this.#current(scope, id, expected); const snapshot = state.snapshots.find(snapshot => snapshot.id === snapshotId);
    if (!snapshot) fail('CONFLICT', '$.snapshotId', 'Snapshot is unavailable in this design');
    const design = this.#historical(scope, id, snapshot.version);
    design.sources = design.sources.map(source => ({ ...source, location: { ...source.location, confidence: 'stale', reason: 'Snapshot restored; reanalyze source revision before editing' } }));
    return this.#save(scope, document, { ...state, design, undo: [...state.undo, expected].slice(-100), redo: [] }, expected);
  }
}
