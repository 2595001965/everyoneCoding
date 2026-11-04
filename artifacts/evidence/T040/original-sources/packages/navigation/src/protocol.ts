// Browser-safe, shared with the worker and both IPC boundaries.
import { array, boolean, commandSchema, entityRefSchema, enumeration, integer, literal, object, optional, sourceLocationSchema, stableIdSchema, text, timestampSchema, union, type Infer } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { scopeSchema, type StorageScope } from '@everyonecode/storage/protocol';
import { targetSchema } from '@everyonecode/annotations/protocol';
import { observationSchema, viewSchema as apiViewSchema } from '@everyonecode/api-index/protocol';
export const categorySchema = object({ interfaceId: stableIdSchema, features: array(entityRefSchema, 100) });
export const linkSchema = object({ id: stableIdSchema, target: targetSchema, interfaceId: stableIdSchema, event: text(1, 200), reason: text(1, 1000), createdAt: timestampSchema });
export const recordSchema = object({ format: literal('everyonecode.backend-navigation'), schemaVersion: literal(1), root: text(1, 2000), generation: integer(1), categories: array(categorySchema, 1000), links: array(linkSchema, 1000) });
export const candidateSchema = object({ interfaceId: stableIdSchema, reliable: boolean, reasons: array(text(1, 1000), 100), events: array(text(1, 200), 100) });
export const resolutionSchema = object({ target: targetSchema, branch: enumeration(['direct', 'candidates', 'unmapped']), candidates: array(candidateSchema, 1000), diagnostics: array(text(1, 1000), 1000) });
export const requestSchema = union(
  object({ action: literal('read') }),
  object({ action: literal('resolve'), target: targetSchema }),
  object({ action: literal('open'), id: stableIdSchema, expectedVersion: integer(1) }),
  object({ action: literal('classify'), id: stableIdSchema, expectedGeneration: integer(), expectedVersion: integer(1), features: array(entityRefSchema, 100), automatic: boolean }),
  object({ action: literal('link'), id: stableIdSchema, expectedGeneration: integer(), expectedVersion: integer(1), target: targetSchema, interfaceId: stableIdSchema, event: text(1, 200), reason: text(1, 1000) }),
  object({ action: literal('unlink'), id: stableIdSchema, expectedGeneration: integer(1) })
);
export const viewSchema = object({ schemaVersion: literal(1), scope: scopeSchema, generation: integer(), api: apiViewSchema,
  catalog: array(object({ target: targetSchema, name: text(1, 500), platform: optional(enumeration(['web', 'android', 'ios'])) }), 1000),
  categories: array(object({ interfaceId: stableIdSchema, features: array(object({ ref: entityRefSchema, name: text(1, 500) }), 100), mode: enumeration(['manual', 'automatic']), unavailable: integer() }), 1000),
  links: array(object({ link: linkSchema, state: enumeration(['current', 'pending']), reason: text(1, 1000) }), 1000),
  message: text(1, 2000), resolution: optional(resolutionSchema),
  opened: optional(object({ interfaceId: stableIdSchema, source: sourceLocationSchema, excerpt: text(0, 12000) })),
  traces: array(object({ observation: observationSchema, interfaceIds: array(stableIdSchema, 100) }), 200)
});
export type NavigationView = Infer<typeof viewSchema>;
export type Resolution = Infer<typeof resolutionSchema>;
export function navigationCommand(scope: StorageScope, payload: unknown) { return commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name: 'navigation.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, ...scope, issuedAt: new Date().toISOString(), payload: requestSchema.parse(payload) }); }
