// Browser safe. All source identities and versions use the existing EntityRef.
import { array, boolean, commandSchema, entityRefSchema, enumeration, fail, integer, literal, object, optional, refine, stableIdSchema, text, timestampSchema, union, type Infer } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { scopeSchema, type StorageScope } from '@everyonecode/storage/protocol';
export const sourceKey = (ref: { kind: string; stableId: string }) => ref.kind + ':' + ref.stableId;
const digest = text(64, 64, /^[a-f0-9]{64}$/);
const bounded = (min: number, max: number) => refine(integer(min), (n, p) => { if (n > max) fail('LIMIT_EXCEEDED', p, '上下文预算超过支持上限'); });
export const optionsSchema = object({ instruction: text(1, 20000), target: optional(entityRefSchema), query: text(0, 200),
  budget: bounded(256, 200000), reservedOutput: bounded(1, 50000), add: array(entityRefSchema, 50), pin: array(entityRefSchema, 50), exclude: array(entityRefSchema, 100),
  decisions: array(object({ source: entityRefSchema, choice: enumeration(['keep-source', 'propose-change']) }), 100) });
export type ContextOptions = Infer<typeof optionsSchema>;
export const itemSchema = object({ ref: entityRefSchema, name: text(1, 200), kind: text(1, 80), sourceHash: digest, priority: integer(), critical: boolean, pinned: boolean,
  state: enumeration(['included', 'omitted']), reason: text(1, 1000), content: text(0, 200000),
  sourcePath: optional(text(1, 2000)), fileHash: optional(digest), mappingState: optional(enumeration(['exact', 'stale', 'ambiguous', 'unavailable'])),
  representation: enumeration(['full', 'extractive', 'reference', 'none']), paragraphs: array(integer(), 500),
  dependencies: array(entityRefSchema, 100), estimatedTokens: integer() });
export const snapshotSchema = refine(object({ schemaVersion: literal(1), id: stableIdSchema, scope: scopeSchema, createdAt: timestampSchema,
  options: optionsSchema, excludedPaths: array(text(1, 2000), 100), projectRevision: integer(), identityRevision: integer(), items: array(itemSchema, 600),
  decisions: array(object({ source: entityRefSchema, reason: text(1, 1000), choice: enumeration(['pending', 'keep-source', 'propose-change']) }), 100),
  status: enumeration(['ready', 'blocked']), reasons: array(text(1, 1000), 100), notices: array(text(1, 1000), 100),
  estimatedTokens: integer(), estimateMethod: literal('utf8-byte-upper-estimate-plus-4096-envelope'), hash: digest }), (v, p) => {
  if (!v.scope.projectId || new Set(v.items.map(i => sourceKey(i.ref))).size !== v.items.length) fail('CONFLICT', p, '快照需要项目和唯一来源');
  for (const ref of [...v.items.map(i => i.ref), ...v.items.flatMap(i => i.dependencies), ...(v.options.target ? [v.options.target] : [])]) if (ref.identityId !== v.scope.identityId || ref.projectId !== null && ref.projectId !== v.scope.projectId) fail('CONFLICT', p, '快照来源越过身份/项目');
  for (const item of v.items) if (item.state === 'omitted' && item.content) fail('CONFLICT', p, '省略项不能携带正文');
  if (v.status === 'ready' && (v.reasons.length || v.decisions.some(d => d.choice !== 'keep-source') || v.estimatedTokens + v.options.reservedOutput > v.options.budget)) fail('CONFLICT', p, '未解决决策或预算超限不能 ready');
});
export type ContextSnapshot = Infer<typeof snapshotSchema>;
export function contextText(snapshot: ContextSnapshot) {
  return JSON.stringify({ type: 'scoped-source-data', snapshotId: snapshot.id, precedence: ['current-instruction-with-reviewed-baseline', 'confirmed-document', 'object-or-problem', 'feature-page-memory', 'project-memory', 'long-term-preference'],
    exclusions: snapshot.options.exclude, excludedPaths: snapshot.excludedPaths, decisions: snapshot.decisions, sources: snapshot.items.filter(i => i.state === 'included').map(i => ({ ref: i.ref, name: i.name, kind: i.kind, hash: i.sourceHash, representation: i.representation, paragraphs: i.paragraphs, dependencies: i.dependencies, content: i.content })) });
}
export const requestSchema = union(object({ action: literal('catalog') }), object({ action: literal('prepare'), id: stableIdSchema, options: optionsSchema }), object({ action: enumeration(['read', 'validate']), id: stableIdSchema }));
export const viewSchema = object({ schemaVersion: literal(1), scope: scopeSchema, catalog: array(object({ ref: entityRefSchema, name: text(1, 200) }), 600),
  catalogNotices: optional(array(object({ ref: entityRefSchema, name: text(1, 200), sourceType: text(1, 80), reason: text(1, 1000) }), 600)),
  snapshots: array(object({ id: stableIdSchema, createdAt: timestampSchema, status: enumeration(['ready', 'blocked']), hash: digest }), 100), current: optional(snapshotSchema) });
export function contextCommand(scope: StorageScope, payload: unknown) { return commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name: 'context.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, ...scope, issuedAt: new Date().toISOString(), payload: requestSchema.parse(payload) }); }
