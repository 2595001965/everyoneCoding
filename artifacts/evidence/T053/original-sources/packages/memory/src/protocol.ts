import { array, boolean, entityRefSchema, entitySchema, enumeration, integer, literal, memoryCategorySchema, memoryPolicySchema, object, optional, stableIdSchema, text, union, refine, fail, type Infer } from '@everyonecode/contracts';
import { scopeSchema } from '@everyonecode/storage/protocol';
const base = { id: stableIdSchema, expectedVersion: integer(1) };
export const memoryRequestSchema = union(
  object({ action: literal('list'), query: optional(text(0, 200)), show: optional(enumeration(['current', 'archived', 'deleted', 'all'])) }),
  object({ action: literal('read'), id: stableIdSchema }),
  object({ action: literal('create'), name: text(1, 200), category: memoryCategorySchema, body: text(0, 200000), objects: array(entityRefSchema, 100) }),
  object({ action: literal('automatic'), name: text(1, 200), category: memoryCategorySchema, body: text(1, 200000), objects: array(entityRefSchema, 100), source: entityRefSchema }),
  object({ action: literal('edit'), ...base, name: text(1, 200), body: text(0, 200000), objects: array(entityRefSchema, 100), reason: text(1, 1000) }),
  object({ action: literal('confirm'), ...base }),
  object({ action: enumeration(['archive', 'delete', 'recover']), ...base, reason: text(1, 1000) }),
  object({ action: literal('restore'), ...base, version: integer(1), reason: text(1, 1000) }),
  object({ action: literal('history'), id: stableIdSchema, version: integer(1) }),
  object({ action: literal('link'), ...base, document: entityRefSchema, anchorId: optional(stableIdSchema) }),
  object({ action: enumeration(['unlink', 'refresh']), ...base, linkId: stableIdSchema }),
  object({ action: literal('resolve-conflict'), ...base, otherId: stableIdSchema, otherVersion: integer(1), choice: enumeration(['keep', 'overwrite', 'merge']), body: text(0, 200000), reason: text(1, 1000) }),
  object({ action: literal('exclude'), ...base, included: boolean, excludedProjects: array(stableIdSchema, 200) }),
  object({ action: literal('limit-scope'), ...base, category: enumeration(['project', 'feature', 'page']), objects: array(entityRefSchema, 100), reason: text(1, 1000) }),
  object({ action: literal('policy'), expectedVersion: integer(1), policy: memoryPolicySchema }),
  object({ action: literal('export'), ids: array(stableIdSchema, 200) })
);
export const linkViewSchema = object({ id: stableIdSchema, state: enumeration(['current', 'stale', 'unavailable', 'ambiguous']), reason: text(1, 1000), documentName: optional(text(1, 200)), currentVersion: optional(integer(1)) });
const memoryEntitySchema = refine(entitySchema, (value, path) => { if (value.ref.kind !== 'memory') fail('CONFLICT', path, 'Expected memory entity'); });
const documentEntitySchema = refine(entitySchema, (value, path) => { if (value.ref.kind !== 'document') fail('CONFLICT', path, 'Expected document entity'); });
export const memoryRecordSchema = object({ memory: memoryEntitySchema, state: enumeration(['candidate', 'confirmed', 'stale', 'archived', 'deleted']), links: array(linkViewSchema, 100), targetReason: optional(text(1, 1000)), automatic: optional(boolean) });
export const memoryViewSchema = object({ schemaVersion: literal(1), scope: scopeSchema, memories: array(memoryRecordSchema, 400),
  policy: memoryPolicySchema, policyVersion: integer(1), objects: array(entitySchema, 200), documents: array(documentEntitySchema, 200), current: optional(memoryRecordSchema), historical: optional(memoryEntitySchema),
  history: optional(array(object({ version: integer(1), status: text(1, 30), operation: text(0, 30) }), 200)), exported: optional(text(1, 1000000)) });
export type MemoryView = Infer<typeof memoryViewSchema>;
