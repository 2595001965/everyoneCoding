import { array, boolean, commandSchema, entityRefSchema, entitySchema, enumeration, integer, literal, object, optional, stableIdSchema, text, union, type Infer } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { scopeSchema, type StorageScope } from '@everyonecode/storage/protocol';
import { checkSchema, viewSchema as changeViewSchema } from '@everyonecode/changesets/protocol';
import { viewSchema as usageViewSchema } from '@everyonecode/usage/protocol';
export const selectionSchema = object({ assignmentId: stableIdSchema, changeSetId: stableIdSchema });
export const conflictSchema = object({ key: text(1, 2300), kind: enumeration(['file', 'entity', 'interface', 'shared', 'duplicate-memory', 'unknown']), owners: array(text(1, 100), 20), evidence: text(1, 8000), suggestion: text(1, 2000) });
export const resolutionSchema = object({ key: text(1, 2300), choice: enumeration(['agent', 'keep-main', 'manual', 'reviewed']), assignmentId: optional(stableIdSchema), content: optional(union(text(0, 700000), literal(null))), entity: optional(entitySchema), archived: optional(boolean), reason: text(1, 2000) });
export const recordSchema = object({ format: literal('everyonecode.agent-merge'), schemaVersion: literal(1), id: stableIdSchema, attempt: stableIdSchema, resultId: stableIdSchema, root: text(1, 3000), name: text(1, 200),
  products: array(object({ selection: selectionSchema, hash: text(64, 64), taskId: stableIdSchema, agentId: stableIdSchema, planId: stableIdSchema }), 10), order: array(stableIdSchema, 10),
  manifest: array(object({ path: text(1, 2000), hash: text(64, 64) }), 5000), guards: array(object({ ref: entityRefSchema, hash: text(64, 64), archived: boolean }), 2000),
  conflicts: array(conflictSchema, 1000), resolutions: array(resolutionSchema, 1000), checks: array(checkSchema, 10), state: enumeration(['reviewing', 'verified']) });
export type MergeRecord = Infer<typeof recordSchema>;
export const requestSchema = union(object({ action: literal('read'), id: optional(stableIdSchema) }),
  object({ action: literal('analyze'), name: text(1, 200), products: array(selectionSchema, 10) }),
  object({ action: literal('resolve'), id: stableIdSchema, expectedVersion: integer(1), resolutions: array(resolutionSchema, 1000), checks: array(checkSchema, 10) }),
  object({ action: literal('plan'), id: stableIdSchema, expectedVersion: integer(1) }),
  object({ action: enumeration(['apply', 'recover', 'cancel', 'undo']), id: stableIdSchema }));
export const viewSchema = object({ schemaVersion: literal(1), scope: scopeSchema, catalog: array(object({ id: stableIdSchema, name: text(1, 200), version: integer(1) }), 100),
  current: optional(object({ version: integer(1), record: recordSchema })), change: optional(changeViewSchema),
  candidates: array(object({ selection: selectionSchema, name: text(1, 200), agentId: stableIdSchema, taskId: stableIdSchema }), 100),
  items: array(object({ key: text(1, 2300), owner: stableIdSchema, before: text(0, 1000000), after: text(0, 1000000) }), 1500),
  usage: usageViewSchema, state: enumeration(['none', 'reviewing', 'ready', 'applying', 'needs-repair', 'verified', 'recovered', 'blocked']), message: text(1, 2000) });
export type MergeView = Infer<typeof viewSchema>;
export function mergeCommand(scope: StorageScope, payload: unknown) { return commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name: 'agentmerge.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, ...scope, issuedAt: new Date().toISOString(), payload: requestSchema.parse(payload) }); }
