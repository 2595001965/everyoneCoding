import { array, boolean, commandSchema, enumeration, entitySchemas, fail, integer, literal, modelRefSchema, object, optional, providerSettingsSchema, modelSettingsSchema, measurementSchema, refine, stableIdSchema, text, timestampSchema, union, type Infer } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { scopeSchema, type StorageScope } from '@everyonecode/storage/protocol';
import { catalogViewSchema, catalogPinSchema, providerUrlSchema } from '@everyonecode/contracts';
export const requestSchema = union(object({ action: literal('read') }),
  object({ action: literal('configure-catalog'), source: union(providerUrlSchema, literal(null)) }), object({ action: literal('refresh-catalog') }), object({ action: literal('cancel-catalog') }),
  object({ action: literal('save-provider'), id: optional(stableIdSchema), expectedVersion: integer(), name: text(1, 200), source: enumeration(['official', 'direct', 'relay']), endpointTypes: array(enumeration(['openai-chat', 'openai-responses', 'anthropic-messages']), 3), settings: providerSettingsSchema }),
  object({ action: literal('save-model'), id: optional(stableIdSchema), expectedVersion: integer(), providerId: stableIdSchema, modelId: text(1, 200), name: text(1, 200), endpointType: enumeration(['openai-chat', 'openai-responses', 'anthropic-messages']), contextLimit: measurementSchema, settings: modelSettingsSchema }),
  object({ action: literal('archive-provider'), providerId: stableIdSchema, expectedVersion: integer(1) }),
  object({ action: literal('set-default'), layer: enumeration(['user', 'project']), model: union(modelRefSchema, literal(null)), expectedVersion: integer(1) }),
  object({ action: literal('resolve'), explicit: optional(modelRefSchema) }),
  object({ action: literal('write-credential'), providerId: stableIdSchema, expectedVersion: integer(1), secret: text(1, 8192, /^[\x21-\x7e]+$/) }),
  object({ action: literal('clear-credential'), providerId: stableIdSchema, expectedVersion: integer(1) }),
  object({ action: literal('diagnose'), providerId: stableIdSchema }), object({ action: literal('cancel-diagnostic') }));
export const attachCredentialSchema = object({ action: literal('attach-credential'), providerId: stableIdSchema, expectedVersion: integer(1), credentialRef: union(stableIdSchema, literal(null)) });
export const remoteDefaultsSchema = refine(object({ schemaVersion: literal(1), state: enumeration(['not-configured', 'unavailable', 'cached', 'ready']),
  source: optional(text(1, 2000)), version: optional(text(1, 200)), updatedAt: optional(timestampSchema), expiresAt: optional(timestampSchema), defaultModel: optional(modelRefSchema) }), (value, path) => {
  if (value.state === 'not-configured' && Object.keys(value).length !== 2) fail('CONFLICT', path, '未配置远程服务不能包含虚构默认或缓存');
  if ((value.defaultModel || ['cached', 'ready'].includes(value.state)) && (!value.source || !value.version || !value.updatedAt || !value.expiresAt)) fail('MISSING_FIELD', path, '远程配置/缓存须提供来源、版本、更新时间和有效期');
});
export type RemoteDefaults = Infer<typeof remoteDefaultsSchema>;
export const resolvedSchema = object({ schemaVersion: literal(1), layer: enumeration(['session', 'project', 'user', 'remote']), model: entitySchemas.model, provider: entitySchemas.provider, remoteStale: boolean, pinnedAt: timestampSchema, catalog: optional(catalogPinSchema) });
export type ResolvedModel = Infer<typeof resolvedSchema>;
export const viewSchema = object({ schemaVersion: literal(1), scope: scopeSchema, providers: array(entitySchemas.provider, 200), models: array(entitySchemas.model, 200),
      userVersion: integer(1), projectVersion: optional(integer(1)), userDefault: optional(modelRefSchema), projectDefault: optional(modelRefSchema), remote: remoteDefaultsSchema, catalog: optional(catalogViewSchema), resolved: optional(resolvedSchema) });
export type ProviderView = Infer<typeof viewSchema>;
export const diagnosticSchema = object({ schemaVersion: literal(1), providerId: stableIdSchema, configVersion: integer(1), address: text(1, 2000), timestamp: timestampSchema,
  result: enumeration(['passed', 'failed', 'cancelled']), layer: enumeration(['address', 'authentication', 'protocol', 'availability', 'cancelled']), message: text(1, 1000), httpStatus: optional(integer(100)), models: array(text(1, 200), 200),
  partial: boolean, capabilities: object({ streaming: literal('unknown'), tools: literal('unknown'), usage: literal('unknown'), cache: literal('unknown') }) });
export type Diagnostic = Infer<typeof diagnosticSchema>;
export const responseSchema = object({ schemaVersion: literal(1), view: viewSchema, vaultAvailable: boolean, diagnostic: optional(diagnosticSchema) });
export function providerCommand(scope: StorageScope, payload: unknown) {
  return commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name: 'providers.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, ...scope, issuedAt: new Date().toISOString(), payload: requestSchema.parse(payload) });
}
