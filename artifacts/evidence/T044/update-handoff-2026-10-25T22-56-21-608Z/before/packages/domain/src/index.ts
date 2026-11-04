import { commandResultSchema, commandSchema, correlationSchema, entitySchema, fail, inspectContract, modelRefSchema, object, protocolVersion, stableIdSchema, text, toContractError,
  type Command, type CommandResult, type Entity, type EntityOf, type EntityRef, type ModelRef, type StableId } from '@everyonecode/contracts';
export function createStableId(): StableId { return stableIdSchema.parse(globalThis.crypto.randomUUID()); }
export function renameEntity(entity: Entity, name: string, expectedVersion: number): Entity {
  const current = entitySchema.parse(entity);
  if (current.ref.version !== expectedVersion) fail('CONFLICT', '$.ref.version', 'Entity version changed; reload before renaming');
  return entitySchema.parse({ ...current, name, ref: { ...current.ref, version: expectedVersion + 1 } });
}
export function modelKey(model: ModelRef): string {
  const value = modelRefSchema.parse(model);
  // Tuple encoding prevents delimiter collisions; endpoint/configVersion are invocation configuration.
  return JSON.stringify([value.providerId, value.modelId]);
}
export function linkFeaturePage(feature: EntityOf<'feature'>, page: EntityOf<'page'>): EntityOf<'relation'> {
  const from = entitySchema.parse(feature); const to = entitySchema.parse(page);
  if (from.ref.kind !== 'feature' || to.ref.kind !== 'page') fail('INVALID_VALUE', '$', 'Expected feature and page');
  return entitySchema.parse({ schemaVersion: 1, name: '功能与页面关联', ref: { ...from.ref, kind: 'relation', stableId: createStableId(), version: 1 }, relationType: 'feature_page', from: from.ref, to: to.ref }) as EntityOf<'relation'>;
}
export function createInspectionCommand(source: string): Command {
  return commandSchema.parse({ protocolVersion, commandId: createStableId(), name: 'contract.inspect', identityId: createStableId(), projectId: null,
    correlation: { requestId: createStableId() }, issuedAt: new Date().toISOString(), payload: { source } });
}
export function executeInspectionCommand(input: unknown): CommandResult {
  const command = commandSchema.parse(input);
  try {
    if (command.name !== 'contract.inspect') fail('INVALID_VALUE', '$.name', 'This boundary only supports contract.inspect');
    const { source } = object({ source: text(0, 1000000) }).parse(command.payload);
    const inspection = inspectContract(source);
    return commandResultSchema.parse(inspection.valid ? { commandId: command.commandId, correlation: command.correlation, ok: true, value: inspection } :
      { commandId: command.commandId, correlation: command.correlation, ok: false, error: inspection.error });
  } catch (error) { return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: toContractError(error) }); }
}
export function readInspectionResult(input: unknown, command: Command) {
  const result = commandResultSchema.parse(input);
  const expected = commandSchema.parse(command);
  if (result.commandId !== expected.commandId || JSON.stringify(correlationSchema.parse(result.correlation)) !== JSON.stringify(expected.correlation)) fail('CONFLICT', '$.correlation', 'Response does not belong to this command/request');
  return result;
}
// Persisted references pin a historical version; names and file paths are not keys.
export function entityReferences(entity: Entity): EntityRef[] {
  const value = entitySchema.parse(entity); const refs: EntityRef[] = [];
  if ('documentInfo' in value && value.documentInfo) refs.push(...value.documentInfo.objects, ...value.documentInfo.reviews.map(review => review.object));
  if ('memoryInfo' in value && value.memoryInfo) refs.push(...value.memoryInfo.links.map(link => link.document), ...value.memoryInfo.provenance.flatMap(p => [...(p.source ? [p.source] : []), ...(p.related ? [p.related] : []), ...(p.extraction?.conflicts ?? [])]));
  if ('annotationInfo' in value && value.annotationInfo) { const info = value.annotationInfo; refs.push(...info.problems, ...(info.design ? [info.design] : []), ...info.provenance.flatMap(p => [...p.previous, ...(p.design ? [p.design] : [])])); }
  if ('page' in value) refs.push(value.page);
  if ('designOrigin' in value && value.designOrigin) refs.push(value.designOrigin);
  if ('objects' in value) refs.push(...value.objects);
  if ('dependencies' in value) refs.push(...value.dependencies);
  if (value.ref.kind === 'memory' && 'source' in value && value.source) refs.push(value.source as EntityRef);
  if ('from' in value) refs.push(value.from, value.to);
  if ('impacts' in value) refs.push(...value.impacts);
  // ChangeSet after references describe planned states, not objects that must already exist.
  return refs;
}
export function advanceSavedEntity(entity: Entity, nextVersion: number): Entity {
  const value = entitySchema.parse(entity);
  const next = { ...value, ref: { ...value.ref, version: nextVersion } };
  if ('documentType' in next && next.status === 'confirmed') next.status = 'review_required';
  return entitySchema.parse(next);
}
