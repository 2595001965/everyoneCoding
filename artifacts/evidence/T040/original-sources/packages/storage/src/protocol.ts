// Browser-safe schemas. SQLite and filesystem modules never enter a renderer bundle.
import { array, boolean, entityKinds, entityRefSchema, entitySchema, enumeration, integer, literal, object, optional, stableIdSchema, text, timestampSchema, union, type Infer } from '@everyonecode/contracts';
export const scopeSchema = object({ identityId: stableIdSchema, projectId: union(stableIdSchema, literal(null)) });
export type StorageScope = Infer<typeof scopeSchema>;
export const keySchema = object({ kind: enumeration(entityKinds), stableId: stableIdSchema });
export type StorageKey = Infer<typeof keySchema>;
export const recordSchema = object({ entity: entitySchema, archived: boolean });
export type StoredRecord = Infer<typeof recordSchema>;
// Public portable history; no SQL, credential store or machine settings.
export const archiveSchema = object({ schemaVersion: literal(1), scope: scopeSchema, revision: integer(), globalRevision: integer(),
  history: array(recordSchema, 20000), paths: array(locationSchemaForArchive(), 2000) });
function locationSchemaForArchive() { return object({ key: keySchema, path: text(1, 2000), version: integer(1) }); }
export type StorageArchive = Infer<typeof archiveSchema>;
export const saveSchema = object({ entity: entitySchema, expectedVersion: integer() });
export const locationSchema = object({ key: keySchema, path: text(1, 2000), version: integer(1) });
export const snapshotSchema = object({ id: stableIdSchema, label: text(1, 200), revision: integer(), createdAt: timestampSchema });
export const storageRequestSchema = union(
  object({ action: literal('status') }),
  object({ action: literal('create-identity'), name: text(1, 200) }),
  object({ action: literal('select-scope'), scope: scopeSchema }),
  object({ action: literal('create-project'), name: text(1, 200) }),
  object({ action: literal('list'), archived: optional(boolean), query: optional(text(1, 200)) }),
  object({ action: literal('save'), entity: entitySchema, expectedVersion: integer() }),
  object({ action: literal('archive'), key: keySchema, expectedVersion: integer(1), archived: boolean }),
  object({ action: literal('history'), key: keySchema }),
  object({ action: literal('restore-version'), key: keySchema, version: integer(1), expectedVersion: integer(1) }),
  object({ action: literal('snapshot'), label: text(1, 200) }),
  object({ action: literal('restore-snapshot'), id: stableIdSchema, expectedRevision: integer() })
);
export type StorageRequest = Infer<typeof storageRequestSchema>;
export const storageViewSchema = object({ schemaVersion: literal(1), scope: scopeSchema, revision: integer(),
  filter: object({ archived: boolean, query: optional(text(1, 200)) }),
  identities: array(object({ id: stableIdSchema, name: text(1, 200) })), projects: array(object({ id: stableIdSchema, name: text(1, 200) })),
  records: array(recordSchema, 200), snapshots: array(snapshotSchema, 200),
  history: optional(array(recordSchema, 200)), migration: object({ state: enumeration(['ready', 'migrating', 'failed', 'recovered']), from: integer(), to: integer(1), message: text(1, 1000), backup: optional(text(1, 3000)) }) });
export type StorageView = Infer<typeof storageViewSchema>;
export const scopedRefSchema = entityRefSchema;
