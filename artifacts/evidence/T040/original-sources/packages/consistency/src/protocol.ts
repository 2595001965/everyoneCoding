import { array, boolean, commandSchema, entityRefSchema, entitySchema, enumeration, integer, literal, object, optional, stableIdSchema, text, union, type Infer } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { scopeSchema, type StorageScope } from '@everyonecode/storage/protocol';
import { checkSchema, viewSchema as changeViewSchema } from '@everyonecode/changesets/protocol';
import { fileSchema } from '@everyonecode/refactor/protocol';
// A binding is explicit evidence for ONE current UTF-16 occurrence, never a global replacement.
export const bindingSchema = object({ material: entityRefSchema, offset: integer(), before: text(1, 200) });
export const issueSchema = object({ material: optional(entityRefSchema), reason: text(1, 1000), suggestion: text(1, 2000), kind: enumeration(['ambiguous', 'attachment', 'external', 'stale', 'historical', 'scope']) });
export const auditSchema = object({ format: literal('everyonecode.rename'), schemaVersion: literal(1), id: stableIdSchema, target: entityRefSchema,
  oldName: text(1, 200), newName: text(1, 200), mode: enumeration(['business', 'display']), semanticPlanId: optional(stableIdSchema), oldCodeName: optional(text(1, 200)), newCodeName: optional(text(1, 200)),
  issues: array(issueSchema, 2000), reliable: integer(), complete: boolean, autoEligible: boolean, timestamp: text(20, 30), sourceBaseline: array(fileSchema,5000), guardObjects: array(entityRefSchema,2000),
  aliases: array(object({ ref: entityRefSchema, name: text(1, 200), version: integer(1) }), 2) });
export const requestSchema = union(object({ action: literal('read'), id: optional(stableIdSchema) }),
  object({ action: literal('plan'), target: entityRefSchema, newName: text(1, 200), mode: enumeration(['business', 'display']), semanticPlanId: optional(stableIdSchema), bindings: array(bindingSchema, 200), checks: array(checkSchema, 10) }),
  object({ action: literal('apply'), id: stableIdSchema, policy: enumeration(['safe-auto', 'preview']), reviewedPending: boolean }),
  object({ action: enumeration(['undo', 'recover', 'cancel']), id: stableIdSchema }));
export const viewSchema = object({ schemaVersion: literal(1), scope: scopeSchema, objects: array(entitySchema, 200), materials: array(entitySchema, 500),
  catalog: array(object({ id: stableIdSchema, name: text(1, 200), status: text(1, 30) }), 200), audit: optional(auditSchema), change: optional(changeViewSchema), message: text(1, 2000) });
export type RenameAudit = Infer<typeof auditSchema>;
export type Binding = Infer<typeof bindingSchema>;
export type Issue = Infer<typeof issueSchema>;
export type ConsistencyView = Infer<typeof viewSchema>;
export function consistencyCommand(scope: StorageScope, payload: unknown) { return commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name: 'consistency.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, ...scope, issuedAt: new Date().toISOString(), payload: requestSchema.parse(payload) }); }
