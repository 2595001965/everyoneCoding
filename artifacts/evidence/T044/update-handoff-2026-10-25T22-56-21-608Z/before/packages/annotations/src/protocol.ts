// Browser safe: this boundary never exposes filesystem or arbitrary IPC.
import { array, boolean, commandSchema, elementSelectionSchema, entityRefSchema, entitySchema, enumeration, integer, literal, object, optional, refSchema, stableIdSchema, text, union, type Infer } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { scopeSchema, type StorageScope } from '@everyonecode/storage/protocol';
export const objectKey = (r: { kind: string; stableId: string }) => r.kind + ':' + r.stableId;
export const targetSchema = object({ ref: entityRefSchema, design: optional(refSchema('document')) });
export type AnnotationTarget = Infer<typeof targetSchema>;
export const requestSchema = union(object({ action: literal('read'), target: optional(targetSchema), id: optional(stableIdSchema) }),
  object({ action: literal('create-page'), id: stableIdSchema, name: text(1, 200), route: text(1, 500), target: enumeration(['web', 'android', 'ios']) }),
  object({ action: literal('create-runtime'), id: stableIdSchema, page: targetSchema, selection: elementSelectionSchema, body: text(1, 20000), source: text(1, 500), status: optional(enumeration(['open', 'applied', 'dismissed'])) }),
  object({ action: literal('create'), id: stableIdSchema, target: targetSchema, selection: optional(elementSelectionSchema), body: text(1, 20000), source: text(1, 500), status: optional(enumeration(['open', 'applied', 'dismissed'])) }),
  object({ action: literal('edit'), id: stableIdSchema, expectedVersion: integer(1), body: text(1, 20000), status: enumeration(['open', 'applied', 'dismissed']) }),
  object({ action: literal('rebind'), id: stableIdSchema, expectedVersion: integer(1), target: targetSchema, selection: optional(elementSelectionSchema), reason: text(1, 1000) }),
  object({ action: literal('problems'), id: stableIdSchema, expectedVersion: integer(1), problems: array(refSchema('memory'), 50) }),
  object({ action: literal('feature-page'), feature: targetSchema, page: targetSchema, linked: boolean }));
export const viewSchema = object({ schemaVersion: literal(1), scope: scopeSchema,
  catalog: array(object({ target: targetSchema, name: text(1, 500), targetPlatform: optional(enumeration(['web', 'android', 'ios'])) }), 1000),
  notes: array(object({ annotation: entitySchema, state: enumeration(['associated', 'pending']), reasons: array(text(1, 1000), 50) }), 400),
  current: optional(entitySchema), history: array(entitySchema, 200),
  related: array(entitySchema, 600), edges: array(object({ from: entityRefSchema, to: entityRefSchema, label: text(1, 100), available: boolean }), 2000),
  problems: array(entitySchema, 400),
  instances: array(object({ design: refSchema('document'), pageId: stableIdSchema, instanceId: stableIdSchema, instancePath: array(stableIdSchema, 30) }), 1000),
  message: text(1, 2000) });
export type AnnotationView = Infer<typeof viewSchema>;
export function annotationCommand(scope: StorageScope, payload: unknown) { return commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name: 'annotations.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, ...scope, issuedAt: new Date().toISOString(), payload: requestSchema.parse(payload) }); }
