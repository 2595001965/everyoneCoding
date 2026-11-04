import { array, boolean, enumeration, fail, integer, jsonValue, literal, object, optional, refine, schema, text, union, type Infer, type Schema } from './validation.js';
import { providerSettingsSchema, modelSettingsSchema } from './provider-settings.js';

declare const stableIdBrand: unique symbol;
export type StableId = string & { readonly [stableIdBrand]: true };
export const stableIdSchema = text(36, 36, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/) as Schema<StableId>;
export const versionSchema = integer(1);
export const timestampSchema = refine(text(20, 30, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/), (value, path) => {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== value.replace(/Z$/, value.includes('.') ? 'Z' : '.000Z')) fail('INVALID_VALUE', path, 'Expected valid UTC timestamp');
});
export const entityKinds = ['identity', 'project', 'feature', 'page', 'element', 'document', 'memory', 'relation', 'annotation', 'agent', 'task', 'changeset', 'provider', 'model', 'usage', 'interface', 'symbol'] as const;
const refFields = { identityId: stableIdSchema, projectId: union(stableIdSchema, literal(null)), stableId: stableIdSchema, version: versionSchema };
export const entityRefSchema = object({ ...refFields, kind: enumeration(entityKinds) });
export type EntityRef = Infer<typeof entityRefSchema>;
export function refSchema<const K extends EntityRef['kind']>(kind: K) { return object({ ...refFields, kind: literal(kind) }); }
export const targetSchema = enumeration(['web', 'android', 'ios']);
export const endpointTypeSchema = enumeration(['openai-chat', 'openai-responses', 'anthropic-messages']);
export const modelRefSchema = object({ providerId: stableIdSchema, modelId: text(1, 200), endpointType: endpointTypeSchema, configVersion: versionSchema });
export type ModelRef = Infer<typeof modelRefSchema>;

export const sourceLocationSchema = refine(object({ adapter: text(1, 80), adapterVersion: text(1, 80), path: text(1, 2000), revision: text(1, 200),
  symbolId: optional(stableIdSchema), anchor: optional(text(1, 1000)), confidence: enumeration(['exact', 'ambiguous', 'stale', 'unavailable']),
  displayLine: optional(integer(1)), reason: optional(text(1, 500)) }), (value, path) => {
  if (/^(?:[a-z]:|\/|\\)/i.test(value.path) || value.path.split(/[\\/]/).some(part => part === '..')) fail('INVALID_VALUE', `${path}.path`, 'Expected project-relative source path');
  if (value.confidence === 'exact' && !value.symbolId && !value.anchor) fail('MISSING_FIELD', path, 'Exact mapping requires symbolId or anchor; a line is display-only');
  if (value.confidence !== 'exact' && !value.reason) fail('MISSING_FIELD', `${path}.reason`, 'Unreliable source mapping requires a reason');
});
export type SourceLocation = Infer<typeof sourceLocationSchema>;
export const capabilitySchema = refine(object({ name: enumeration(['detect', 'render', 'select', 'locate', 'edit', 'run', 'build']), target: targetSchema,
  adapter: text(1, 80), adapterVersion: text(1, 80), status: enumeration(['supported', 'limited', 'unavailable', 'unknown']), reason: optional(text(1, 500)) }), (value, path) => {
  if (value.status !== 'supported' && !value.reason) fail('MISSING_FIELD', `${path}.reason`, 'Incomplete capability requires a reason');
});
export type Capability = Infer<typeof capabilitySchema>;
export const elementSelectionSchema = refine(object({ identityId: stableIdSchema, projectId: stableIdSchema, page: refSchema('page'),
  stableId: optional(stableIdSchema), runtimeId: optional(text(1, 200)), componentId: optional(stableIdSchema), instanceId: optional(text(1, 200)),
  target: targetSchema, confidence: enumeration(['exact', 'ambiguous', 'stale', 'unavailable']), sources: array(sourceLocationSchema, 100), reason: optional(text(1, 500)) }), (value, path) => {
  if (!value.stableId && !value.runtimeId) fail('MISSING_FIELD', path, 'Selection requires stableId or temporary runtimeId');
  if (value.page.identityId !== value.identityId || value.page.projectId !== value.projectId) fail('CONFLICT', `${path}.page`, 'Selection page is outside identity/project scope');
  if (value.confidence === 'exact' && (!value.stableId || !value.sources.length || value.sources.some(source => source.confidence !== 'exact'))) fail('CONFLICT', path, 'Exact selection requires stable identity and exact source mapping');
  if (value.confidence !== 'exact' && !value.reason) fail('MISSING_FIELD', `${path}.reason`, 'Unreliable selection requires a reason');
});
export type ElementSelection = Infer<typeof elementSelectionSchema>;

// Each normalized token category has its own measurement. Missing is never filled with zero.
export const measurementSchema = union(object({ status: enumeration(['actual', 'estimated']), value: integer(), source: text(1, 200) }), object({ status: literal('unknown'), reason: text(1, 500) }));
export type Measurement = Infer<typeof measurementSchema>;
// Optional v1 metadata keeps legacy UsageRecord JSON readable. New records use
// normalized.input/output as disjoint categories; totals live in usageInfo.
export const usageAccountingSchema = refine(object({ sessionId: stableIdSchema, parentSessionId: optional(stableIdSchema), agentId: optional(stableIdSchema) }), (value, path) => {
  if (value.sessionId === value.parentSessionId) fail('CONFLICT', path, 'Session cannot parent itself');
});
export const usageContextSchema = object({ accounting: usageAccountingSchema, inputEstimate: measurementSchema, contextLimit: measurementSchema, reservedOutput: measurementSchema });
export const usageInfoSchema = object({ schemaVersion: literal(1), origin: enumeration(['live', 'historical']), accounting: usageAccountingSchema,
  state: enumeration(['sending', 'rejected', 'completed', 'unknown']), totalInput: measurementSchema, totalOutput: measurementSchema, reasoning: measurementSchema,
  outputEstimate: measurementSchema, context: usageContextSchema, startedAt: timestampSchema, firstOutputAt: optional(timestampSchema), lastOutputAt: optional(timestampSchema),
  observedAt: timestampSchema, sourceSequence: integer(), issues: array(text(1, 500), 20) });
// A supplier consumption log is separate from the model's original stream.
// New API serializes these cache-write counters only when positive. The
// adapter records that convention explicitly; generic missing usage stays unknown.
export const supplierLogUsageSchema = object({ schemaVersion: literal(1),
  source: literal('heju-newapi-consumption-log'), serialization: literal('positive-cache-write-fields-v1'),
  requestId: text(1, 128, /^[A-Za-z0-9_-]+$/), modelId: text(1, 200),
  observedAt: timestampSchema, createdAtUnixSeconds: integer(),
  inputTokens: integer(), outputTokens: integer(), cacheReadTokens: integer(), cacheWriteTokens: integer(),
  omittedWriteFields: array(enumeration(['cache_write_tokens', 'cache_creation_tokens', 'cache_creation_tokens_5m', 'cache_creation_tokens_1h']), 4),
  evidenceHash: text(64, 64, /^[a-f0-9]{64}$/) });
export const correlationSchema = object({ requestId: stableIdSchema, causationId: optional(stableIdSchema), jobId: optional(stableIdSchema), taskId: optional(stableIdSchema), agentId: optional(stableIdSchema), toolExecutionId: optional(stableIdSchema), changeSetId: optional(stableIdSchema), logicalRequestId: optional(stableIdSchema), attemptId: optional(stableIdSchema) });
export type Correlation = Infer<typeof correlationSchema>;
export const contractErrorSchema = object({ code: enumeration(['INVALID_JSON', 'INVALID_VALUE', 'MISSING_FIELD', 'UNKNOWN_FIELD', 'UNSUPPORTED_VERSION', 'UNSUPPORTED_FEATURE', 'LIMIT_EXCEEDED', 'CONFLICT', 'CANCELLED', 'UNAVAILABLE', 'INTERNAL']), message: text(1, 1000),
  retryable: boolean, correlation: optional(correlationSchema), issues: optional(array(object({ code: text(1, 80), path: text(1, 1000), message: text(1, 1000) }), 100)) });
export type ContractError = Infer<typeof contractErrorSchema>;

export const filePatchSchema = refine(object({ path: text(1, 2000), operation: enumeration(['create', 'update', 'delete']), baseHash: optional(text(64, 64, /^[0-9a-f]{64}$/)), content: optional(text(0, 1000000)), encoding: optional(enumeration(['utf8', 'base64'])) }), (value, path) => {
  if (/^(?:[a-z]:|\/|\\)/i.test(value.path) || value.path.split(/[\\/]/).some(part => part === '..')) fail('INVALID_VALUE', `${path}.path`, 'Expected project-relative patch path');
  if (value.operation !== 'create' && !value.baseHash) fail('MISSING_FIELD', `${path}.baseHash`, 'Update/delete requires base hash');
  if (value.operation !== 'delete' && value.content === undefined) fail('MISSING_FIELD', `${path}.content`, 'Create/update requires content');
  if (value.operation === 'delete' && value.content !== undefined) fail('CONFLICT', `${path}.content`, 'Delete must not contain replacement content');
  if (value.encoding === 'base64' && value.content !== undefined && !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value.content)) fail('INVALID_VALUE', `${path}.content`, 'Expected canonical base64 bytes');
});
export const validationResultSchema = refine(object({ name: text(1, 200), result: enumeration(['passed', 'failed', 'not_run']), evidence: optional(text(1, 2000)), reason: optional(text(1, 500)) }), (value, path) => {
  if (value.result !== 'passed' && !value.reason) fail('MISSING_FIELD', `${path}.reason`, 'Unpassed validation requires a reason');
});
export const entityUpdateSchema = refine(object({ before: optional(entityRefSchema), after: optional(entityRefSchema), operation: enumeration(['create', 'update', 'delete']) }), (value, path) => {
  if (value.operation === 'create' && (!value.after || value.before) || value.operation === 'delete' && (!value.before || value.after) || value.operation === 'update' && (!value.before || !value.after)) fail('CONFLICT', path, 'Entity update references contradict operation');
  if (value.operation === 'create' && value.after?.version !== 1) fail('CONFLICT', path, 'Created entity must start at version 1');
  if (value.before && value.after && (value.before.stableId !== value.after.stableId || value.before.kind !== value.after.kind || value.before.identityId !== value.after.identityId || value.before.projectId !== value.after.projectId || value.after.version !== value.before.version + 1)) fail('CONFLICT', path, 'Update must retain identity and advance one version');
});

export const documentHashSchema = text(64, 64, /^[a-f0-9]{64}$/);
export const paragraphAnchorSchema = object({ id: stableIdSchema, hash: documentHashSchema,
  state: enumeration(['exact', 'ambiguous', 'stale']), index: optional(integer()), reason: optional(text(1, 500)) });
export const documentInfoSchema = refine(object({ schemaVersion: literal(1), format: enumeration(['markdown', 'text', 'attachment']), contentHash: documentHashSchema,
  anchors: array(paragraphAnchorSchema, 500), objects: array(entityRefSchema, 100),
  confirmation: optional(object({ version: integer(1), contentHash: documentHashSchema, timestamp: timestampSchema })),
  provenance: array(object({ operation: enumeration(['create', 'import', 'edit', 'confirm', 'restore', 'associate', 'comment', 'review']), reason: text(1, 1000), timestamp: timestampSchema,
    sourceName: optional(text(1, 200)), sourceHash: optional(documentHashSchema), restoredVersion: optional(integer(1)) }), 100),
  notes: array(object({ id: stableIdSchema, anchorId: optional(stableIdSchema), body: text(1, 20000), timestamp: timestampSchema }), 100),
  reviews: array(object({ object: entityRefSchema, sourceVersion: integer(1), reason: text(1, 1000), state: enumeration(['needs-review', 'reviewed']) }), 100),
  attachment: optional(object({ name: text(1, 200), bytes: text(0, 350000), hash: documentHashSchema, byteLength: integer(), reason: text(1, 500) }))
}), (value, path) => {
  if (new Set(value.anchors.map(a => a.id)).size !== value.anchors.length) fail('CONFLICT', path + '.anchors', 'Duplicate paragraph identity');
  const active = value.anchors.filter(a => a.state !== 'stale');
  if (new Set(active.map(a => a.index)).size !== active.length) fail('CONFLICT', path + '.anchors', 'Multiple anchors claim the same current paragraph');
  if (new Set(value.objects.map(ref => ref.kind + ':' + ref.stableId)).size !== value.objects.length) fail('CONFLICT', path + '.objects', 'Duplicate associated object');
  for (const note of value.notes) if (note.anchorId && !value.anchors.some(a => a.id === note.anchorId)) fail('CONFLICT', path + '.notes', 'Note must retain an existing current or invalidated anchor');
  for (const anchor of value.anchors) if (anchor.state === 'stale' ? anchor.index !== undefined : anchor.index === undefined) fail('CONFLICT', path + '.anchors', 'Anchor index contradicts its state');
  if ((value.format === 'attachment') !== Boolean(value.attachment)) fail('CONFLICT', path + '.attachment', 'Attachment format requires retained bytes and reason');
});

export const memoryCategorySchema = enumeration(['long_term', 'project', 'feature', 'page', 'problem']);
export const memoryPolicySchema = object({ schemaVersion: literal(1), autoLongTerm: boolean, excludedProjects: array(stableIdSchema, 200) });
export const memoryExtractionSchema = refine(object({ schemaVersion: literal(1), sessionId: stableIdSchema, messageIndex: integer(), messageHash: documentHashSchema,
  quote: text(1, 4000), start: integer(), end: integer(1), classification: enumeration(['long_term', 'project', 'feature', 'page', 'review']),
  intent: enumeration(['cross_project', 'scoped', 'ambiguous']), conflicts: array(refSchema('memory'), 20) }), (value, path) => { if (value.end - value.start !== value.quote.length) fail('CONFLICT', path, 'Extraction range must match the exact UTF-16 quote length'); });
export const memoryInfoSchema = refine(object({ schemaVersion: literal(1), deleted: boolean, included: boolean, excludedProjects: array(stableIdSchema, 200),
  links: array(object({ id: stableIdSchema, document: refSchema('document'), anchorId: optional(stableIdSchema), contentHash: documentHashSchema,
    path: optional(text(1, 2000)), excerpt: text(0, 2000), generatedAt: timestampSchema }), 100),
  provenance: array(object({ operation: enumeration(['create', 'automatic', 'edit', 'confirm', 'archive', 'delete', 'recover', 'restore', 'link', 'unlink', 'refresh', 'keep', 'overwrite', 'merge', 'exclude']),
    reason: text(1, 1000), timestamp: timestampSchema, source: optional(entityRefSchema), related: optional(refSchema('memory')), restoredVersion: optional(integer(1)), extraction: optional(memoryExtractionSchema) }), 100)
}), (value, path) => {
  if (new Set(value.links.map(link => link.id)).size !== value.links.length) fail('CONFLICT', path + '.links', 'Duplicate memory link identity');
  const keys = value.links.map(link => JSON.stringify([link.document.identityId, link.document.projectId, link.document.stableId, link.anchorId ?? null]));
  if (new Set(keys).size !== keys.length) fail('CONFLICT', path + '.links', 'Duplicate document/paragraph link');
  if (new Set(value.excludedProjects).size !== value.excludedProjects.length) fail('CONFLICT', path + '.excludedProjects', 'Duplicate excluded project');
});
export const annotationInfoSchema = object({ schemaVersion: literal(1),
  design: optional(refSchema('document')), selection: optional(elementSelectionSchema),
  problems: array(refSchema('memory'), 50),
  provenance: array(object({ operation: enumeration(['create', 'edit', 'rebind', 'status', 'problems']), timestamp: timestampSchema,
    reason: text(1, 1000), previous: array(entityRefSchema, 20), design: optional(refSchema('document')), selection: optional(elementSelectionSchema) }), 100) });
const base = <const K extends EntityRef['kind']>(kind: K) => ({ schemaVersion: literal(1), ref: refSchema(kind), name: text(1, 200) });
export const entitySchemas = {
  identity: object({ ...base('identity'), mode: enumeration(['local', 'platform']), accountId: optional(text(1, 200)), memoryPolicy: optional(memoryPolicySchema), defaultModel: optional(modelRefSchema) }),
  project: object({ ...base('project'), targets: array(targetSchema, 3), status: enumeration(['new', 'requirements', 'design', 'technical', 'implementing', 'validating', 'completed', 'maintaining', 'archived']), defaultModel: optional(modelRefSchema) }),
  feature: object({ ...base('feature'), description: text(0, 20000) }),
  page: object({ ...base('page'), target: targetSchema, route: text(1, 500), designOrigin: optional(refSchema('document')) }),
  element: object({ ...base('element'), page: refSchema('page'), displayText: optional(text(0, 20000)), source: optional(sourceLocationSchema), designOrigin: optional(refSchema('document')) }),
  document: object({ ...base('document'), documentType: enumeration(['requirements', 'technical', 'other']), body: text(0, 1000000), status: enumeration(['draft', 'pending', 'confirmed', 'review_required']), confirmedVersion: optional(versionSchema), documentInfo: optional(documentInfoSchema) }),
  memory: object({ ...base('memory'), category: memoryCategorySchema, body: text(0, 1000000), objects: array(entityRefSchema), source: optional(entityRefSchema), status: enumeration(['candidate', 'active', 'archived']), memoryInfo: optional(memoryInfoSchema) }),
  relation: object({ ...base('relation'), relationType: enumeration(['feature_page', 'references', 'depends_on', 'annotates', 'implements']), from: entityRefSchema, to: entityRefSchema }),
  annotation: object({ ...base('annotation'), objects: array(entityRefSchema), body: text(1, 20000), authorId: stableIdSchema, source: text(1, 500), createdAt: timestampSchema, status: enumeration(['open', 'applied', 'dismissed']), annotationInfo: optional(annotationInfoSchema) }),
  agent: object({ ...base('agent'), model: modelRefSchema, status: enumeration(['idle', 'running', 'waiting', 'completed', 'failed', 'cancelled']) }),
  task: object({ ...base('task'), dependencies: array(refSchema('task')), objects: array(entityRefSchema), status: enumeration(['pending', 'running', 'waiting', 'validating', 'conflict', 'completed', 'failed', 'cancelled']) }),
  changeset: object({ ...base('changeset'), baseRevision: text(1, 200), filePatches: array(filePatchSchema), entityUpdates: array(entityUpdateSchema),
    impacts: array(entityRefSchema), validations: array(validationResultSchema), externalEffects: array(object({ id: stableIdSchema, description: text(1, 1000), state: enumeration(['planned', 'completed', 'failed', 'unknown']), recovery: text(1, 2000) })),
    recoveryLog: array(object({ sequence: integer(1), timestamp: timestampSchema, action: text(1, 1000), result: enumeration(['completed', 'failed', 'unknown']) })), status: enumeration(['draft', 'validated', 'applying', 'applied', 'failed', 'recovering', 'recovered']) }),
  provider: object({ ...base('provider'), source: enumeration(['official', 'direct', 'relay']), endpointTypes: array(endpointTypeSchema, 3), credentialRef: optional(stableIdSchema), configVersion: versionSchema, settings: optional(providerSettingsSchema) }),
  model: object({ ...base('model'), model: modelRefSchema, contextLimit: measurementSchema, settings: optional(modelSettingsSchema) }),
  usage: refine(object({ ...base('usage'), model: modelRefSchema, logicalRequestId: stableIdSchema, attemptId: stableIdSchema, upstreamRequestId: optional(text(1, 200)),
    upstreamReference: optional(object({ schemaVersion: literal(1), kind: enumeration(['http-request', 'response']), id: text(1, 200) })), correlation: correlationSchema,
    rawUsage: optional(jsonValue), supplierUsage: optional(supplierLogUsageSchema), normalized: object({ input: measurementSchema, output: measurementSchema, cacheRead: optional(measurementSchema), cacheWrite: optional(measurementSchema), total: optional(measurementSchema) }), timestamp: timestampSchema, usageInfo: optional(usageInfoSchema) }), (usage, path) => {
    if (usage.upstreamReference && usage.upstreamRequestId !== usage.upstreamReference.id) fail('CONFLICT', path, '上游账单关联标识与类型化来源不一致');
    if (usage.supplierUsage && (usage.model.endpointType !== 'openai-chat' || usage.upstreamReference?.kind !== 'http-request' || usage.supplierUsage.requestId !== usage.upstreamRequestId || usage.supplierUsage.modelId !== usage.model.modelId || usage.usageInfo?.origin !== 'live' || usage.usageInfo.state !== 'completed')) fail('CONFLICT', path, '供应商逐笔计量必须对应同一完整实时请求及 HTTP 请求标识');
  }),
  interface: object({ ...base('interface'), method: enumeration(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']), route: text(1, 1000), source: optional(sourceLocationSchema) }),
  symbol: object({ ...base('symbol'), source: sourceLocationSchema })
} as const;
export type EntityKind = keyof typeof entitySchemas;
export type EntityOf<K extends EntityKind> = Infer<(typeof entitySchemas)[K]>;
export type Entity = { [K in EntityKind]: EntityOf<K> }[EntityKind];
export type Identity = EntityOf<'identity'>;
export type Project = EntityOf<'project'>;
export type Feature = EntityOf<'feature'>;
export type Page = EntityOf<'page'>;
export type Element = EntityOf<'element'>;
export type Document = EntityOf<'document'>;
export type Memory = EntityOf<'memory'>;
export type Relation = EntityOf<'relation'>;
export type Annotation = EntityOf<'annotation'>;
export type Agent = EntityOf<'agent'>;
export type Task = EntityOf<'task'>;
export type ChangeSet = EntityOf<'changeset'>;
export type Provider = EntityOf<'provider'>;
export type Model = EntityOf<'model'>;
export type UsageRecord = EntityOf<'usage'>;
export type ApiInterface = EntityOf<'interface'>;
export type LogicalSymbol = EntityOf<'symbol'>;
export const entitySchema = refine(schema((value: unknown, path: string): Entity => {
    const candidate = value as { ref?: { kind?: unknown } } | null;
    const kind = candidate?.ref?.kind;
    if (typeof kind !== 'string' || !Object.hasOwn(entitySchemas, kind)) fail('INVALID_VALUE', `${path}.ref.kind`, 'Unknown entity kind');
    return entitySchemas[kind as EntityKind].read(value, path);
}), (value, path) => {
  const { ref } = value;
  const global = ['identity', 'provider', 'model'].includes(ref.kind) || ref.kind === 'memory' && 'category' in value && value.category === 'long_term';
  if (global && ref.projectId !== null || !global && ref.kind !== 'usage' && ref.projectId === null) fail('CONFLICT', `${path}.ref.projectId`, 'Entity scope does not match its kind/category');
  if (ref.kind === 'identity' && ref.identityId !== ref.stableId) fail('CONFLICT', `${path}.ref`, 'Identity owns its own stable ID');
  if (ref.kind === 'project' && ref.projectId !== ref.stableId) fail('CONFLICT', `${path}.ref`, 'Project scope must equal its stable ID');
  const refs: EntityRef[] = [];
  if ('documentInfo' in value && value.documentInfo) { refs.push(...value.documentInfo.objects, ...value.documentInfo.reviews.map(review => review.object)); }
  if ('memoryInfo' in value && value.memoryInfo) { refs.push(...value.memoryInfo.links.map(link => link.document), ...value.memoryInfo.provenance.flatMap(p => [...(p.source ? [p.source] : []), ...(p.related ? [p.related] : [])])); }
  if ('annotationInfo' in value && value.annotationInfo) { const info = value.annotationInfo; refs.push(...info.problems, ...(info.design ? [info.design] : []), ...info.provenance.flatMap(p => [...p.previous, ...(p.design ? [p.design] : [])]));
    for (const selection of [info.selection, ...info.provenance.map(p => p.selection)]) if (selection && (selection.identityId !== ref.identityId || selection.projectId !== ref.projectId)) fail('CONFLICT', path, 'Annotation selection is outside its scope'); }
  if ('page' in value) refs.push(value.page);
  if ('designOrigin' in value && value.designOrigin) refs.push(value.designOrigin);
  if ('objects' in value) refs.push(...value.objects);
  if ('dependencies' in value) refs.push(...value.dependencies);
  if ('source' in value && value.ref.kind === 'memory' && value.source) refs.push(value.source as EntityRef);
  if ('from' in value) refs.push(value.from, value.to);
  if ('impacts' in value) refs.push(...value.impacts);
  if ('entityUpdates' in value) for (const update of value.entityUpdates) { if (update.before) refs.push(update.before); if (update.after) refs.push(update.after); }
  const longTerm = 'category' in value && value.category === 'long_term';
  if ('memoryInfo' in value && value.memoryInfo?.deleted && value.status !== 'archived') fail('CONFLICT', path + '.status', 'Deleted memory must retain archived status and immutable history');
  for (const other of refs) if (other.identityId !== ref.identityId || !longTerm && other.projectId !== ref.projectId && other.projectId !== null) fail('CONFLICT', path, 'Reference is outside identity/project scope');
  if ('relationType' in value && value.relationType === 'feature_page' && (value.from.kind !== 'feature' || value.to.kind !== 'page')) fail('CONFLICT', path, 'feature_page relation requires feature -> page');
  if ('targets' in value && (!value.targets.length || new Set(value.targets).size !== value.targets.length)) fail('INVALID_VALUE', `${path}.targets`, 'Project needs unique target platforms');
  if ('confirmedVersion' in value && value.confirmedVersion !== undefined && value.confirmedVersion > ref.version) fail('CONFLICT', `${path}.confirmedVersion`, 'Cannot confirm a future document version');
  if ('documentType' in value && value.status === 'confirmed' && value.confirmedVersion !== ref.version) fail('CONFLICT', path, 'Confirmed document must bind its current version');
  if ('documentInfo' in value && value.documentInfo && 'status' in value && value.status === 'confirmed' &&
    (value.documentInfo.confirmation?.version !== ref.version || value.documentInfo.confirmation.contentHash !== value.documentInfo.contentHash || value.documentInfo.format === 'attachment')) fail('CONFLICT', path, 'Confirmation requires parsed content with matching version and hash');
});
