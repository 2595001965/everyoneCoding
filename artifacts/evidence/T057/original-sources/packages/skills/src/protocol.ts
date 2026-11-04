import { array, boolean, commandSchema, entityRefSchema, enumeration, literal, object, optional, text, timestampSchema, union, type Infer } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { scopeSchema, type StorageScope } from '@everyonecode/storage/protocol';
import { digestSchema, resourcePathSchema } from '@everyonecode/importers-core/protocol';
export const format = 'everyonecode.import-skill-state';
export const stateSchema = object({ format: literal(format), schemaVersion: literal(1), source: entityRefSchema, scope: enumeration(['personal', 'project']), digest: digestSchema, alias: text(1, 100, /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/), enabled: boolean, checkedAt: timestampSchema });
export const entrySchema = object({ source: entityRefSchema, ref: optional(entityRefSchema), name: text(1, 200), alias: text(1, 100), adapter: text(1, 80), version: text(1, 100), scope: enumeration(['personal', 'project']), enabled: boolean,
  compatibility: enumeration(['ready', 'needs-conversion', 'unavailable']), reasons: array(text(1, 1000), 100), tools: array(text(1, 100), 100), invocation: object({ user: boolean, model: boolean }), resources: array(object({ path: resourcePathSchema, state: text(1, 30) }), 30) });
export type SkillEntry = Infer<typeof entrySchema>;
export const selectionSchema = object({ ref: entityRefSchema, resources: array(resourcePathSchema, 30) });
export const loadedSchema = object({ ref: entityRefSchema, source: entityRefSchema, digest: digestSchema, alias: text(1, 100), invoker: enumeration(['user', 'model']), resources: array(resourcePathSchema, 30), tools: array(text(1, 100), 100), content: text(1, 60000) });
export const requestSchema = union(object({ action: literal('read') }), object({ action: literal('configure'), source: entityRefSchema, previous: optional(entityRefSchema), alias: text(1, 100, /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/), enabled: boolean }), object({ action: literal('load'), ref: entityRefSchema, resources: array(resourcePathSchema, 30), invoker: enumeration(['user', 'model']) }));
export const viewSchema = object({ schemaVersion: literal(1), scope: scopeSchema, entries: array(entrySchema, 500), loaded: optional(loadedSchema) });
export type SkillView = Infer<typeof viewSchema>;
export function skillCommand(scope: StorageScope, payload: unknown) { return commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name: 'skills.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, ...scope, issuedAt: new Date().toISOString(), payload: requestSchema.parse(payload) }); }
