import { array, entityRefSchema, entitySchema, enumeration, integer, literal, object, optional, stableIdSchema, text, union, refine, fail, type Infer } from '@everyonecode/contracts';
import { scopeSchema } from '@everyonecode/storage/protocol';
export const documentTypeSchema = enumeration(['requirements', 'technical', 'other']);
const base = { id: stableIdSchema, expectedVersion: integer(1) };
export const documentRequestSchema = union(
  object({ action: literal('list'), query: optional(text(0, 200)) }), object({ action: literal('read'), id: stableIdSchema }),
  object({ action: literal('create'), name: text(1, 200), documentType: documentTypeSchema, format: enumeration(['markdown', 'text']), body: text(0, 200000) }),
  object({ action: literal('pick-import'), documentType: documentTypeSchema }),
  object({ action: literal('import'), name: text(1, 200), documentType: documentTypeSchema, bytes: text(0, 350000) }),
  object({ action: literal('edit'), ...base, name: text(1, 200), body: text(0, 200000), reason: text(1, 1000) }),
  object({ action: literal('confirm'), ...base }), object({ action: literal('history'), id: stableIdSchema, version: integer(1) }),
  object({ action: literal('restore'), ...base, version: integer(1), reason: text(1, 1000) }),
  object({ action: literal('associate'), ...base, object: entityRefSchema }),
  object({ action: literal('comment'), ...base, anchorId: optional(stableIdSchema), body: text(1, 20000) }),
  object({ action: literal('review'), ...base, object: entityRefSchema }), object({ action: literal('resolve'), id: stableIdSchema, anchorId: stableIdSchema }),
  object({ action: literal('open-object'), object: entityRefSchema })
);
const docSchema = refine(entitySchema, (entity, path) => { if (entity.ref.kind !== 'document') fail('CONFLICT', path, 'Expected a document'); });
export const documentViewSchema = object({ schemaVersion: literal(1), scope: scopeSchema, documents: array(docSchema, 200), objects: array(entitySchema, 200), objectCount: integer(),
  current: optional(docSchema), historical: optional(docSchema), openedObject: optional(entitySchema),
  history: optional(array(object({ version: integer(1), status: text(1, 30), contentHash: text(0, 64) }), 200)),
  resolution: optional(object({ state: enumeration(['exact', 'ambiguous', 'stale']), message: text(1, 500), index: optional(integer()) })) });
export type DocumentView = Infer<typeof documentViewSchema>;
