import { commandSchema, commandResultSchema, entitySchemas, fail, modelRefSchema, toContractError, effectivePrice, type CatalogView, type EntityOf, type ModelRef } from '@everyonecode/contracts';
import { advanceSavedEntity, createStableId, modelKey } from '@everyonecode/domain';
import { type LocalStore } from '@everyonecode/storage';
import { scopeSchema, type StorageScope } from '@everyonecode/storage/protocol';
import { attachCredentialSchema, remoteDefaultsSchema, requestSchema, resolvedSchema, viewSchema, type RemoteDefaults, type ResolvedModel } from './protocol.js';
export class ProviderRepository {
  constructor(readonly store: LocalStore, readonly remote: RemoteDefaults = { schemaVersion: 1, state: 'not-configured' }, readonly catalog?: CatalogView) { remoteDefaultsSchema.parse(remote); }
  remoteEntities(scope: StorageScope) {
    const snapshot = this.catalog?.snapshot;
    const ref = (kind: 'provider' | 'model', stableId: string) => ({ ...this.#identity(scope), kind, stableId, version: snapshot!.version });
    const providers = snapshot?.directory.providers.filter(p => p.enabled).map(p => entitySchemas.provider.parse({ schemaVersion: 1, ref: ref('provider', p.id), name: p.name, source: 'official', endpointTypes: p.endpointTypes, settings: p.settings, configVersion: p.configVersion })) ?? [];
    const models = snapshot?.directory.models.filter(m => m.enabled && providers.some(p => p.ref.stableId === m.model.providerId)).map(m => entitySchemas.model.parse({ schemaVersion: 1, ref: ref('model', m.id), name: m.name, model: m.model, contextLimit: m.contextLimit, settings: m.settings })) ?? [];
    return { providers, models };
  }
  private writable(scope: StorageScope, id: string) { if (this.catalog?.snapshot?.directory.providers.some(p => p.id === id) || this.catalog?.snapshot?.directory.models.some(m => m.id === id)) fail('CONFLICT', '$.catalog', '远程目录只读；请在运营后台编辑或新建本地渠道'); this.#identity(scope); }
  #identity(scope: StorageScope) { const parsed = scopeSchema.parse(scope); this.store.revision(parsed); return { identityId: parsed.identityId, projectId: null }; }
  provider(scope: StorageScope, id: string) {
    const record = this.store.get(this.#identity(scope), { kind: 'provider', stableId: id });
    if (!record || record.archived) { const remote = this.remoteEntities(scope).providers.find(p => p.ref.stableId === id); if (remote) return remote; fail('CONFLICT', '$.provider', 'Provider 不存在、已停用或不属于当前身份'); }
    return entitySchemas.provider.parse(record.entity);
  }
  view(scope: StorageScope, resolved?: ResolvedModel) {
    const identity = this.#identity(scope); const records = this.store.scan(identity);
    const user = entitySchemas.identity.parse(this.store.get(identity, { kind: 'identity', stableId: identity.identityId })!.entity);
    const project = scope.projectId ? entitySchemas.project.parse(this.store.get(scope, { kind: 'project', stableId: scope.projectId })!.entity) : undefined;
    const remote = this.remoteEntities(scope);
    if ([...remote.providers, ...remote.models].some(e => records.some(r => r.entity.ref.stableId === e.ref.stableId))) fail('CONFLICT', '$.catalog', '远程 ID 与本地对象冲突，保留原配置并更换目录');
    return viewSchema.parse({ schemaVersion: 1, scope, providers: [...records.filter(r => r.entity.ref.kind === 'provider').map(r => r.entity), ...remote.providers], models: [...records.filter(r => r.entity.ref.kind === 'model').map(r => r.entity), ...remote.models],
      userVersion: user.ref.version, ...(user.defaultModel ? { userDefault: user.defaultModel } : {}), ...(project ? { projectVersion: project.ref.version, ...(project.defaultModel ? { projectDefault: project.defaultModel } : {}) } : {}),
      remote: this.remote, ...(this.catalog ? { catalog: this.catalog } : {}), ...(resolved ? { resolved } : {}) });
  }
  pin(scope: StorageScope, requested: ModelRef, layer: ResolvedModel['layer']): ResolvedModel {
    const ref = modelRefSchema.parse(requested); const provider = this.provider(scope, ref.providerId);
    if (!provider.settings) fail('CONFLICT', '$.provider.settings', 'Provider 尚未配置 Base URL；先保存配置');
    const model = this.view(scope).models.find(m => modelKey(m.model) === modelKey(ref));
    if (!model) fail('CONFLICT', '$.model', '默认模型已失效；请明确选择其他模型，禁止静默换渠道');
    if (!provider.endpointTypes.includes(ref.endpointType) || model.model.endpointType !== ref.endpointType) fail('CONFLICT', '$.endpointType', '默认端点已变化；请明确重新选择');
    const snapshot = this.catalog?.snapshot, remoteModel = snapshot?.directory.models.some(m => m.id === model.ref.stableId);
    const price = snapshot && remoteModel ? effectivePrice(snapshot, model.model) : undefined;
    return resolvedSchema.parse({ schemaVersion: 1, layer, provider, model: { ...model, model: { ...model.model, configVersion: provider.configVersion } }, remoteStale: remoteModel ? this.catalog!.stale : layer === 'remote' && (this.remote.state !== 'ready' || Boolean(this.remote.expiresAt && Date.parse(this.remote.expiresAt) < Date.now())), pinnedAt: new Date().toISOString(),
      ...(snapshot && remoteModel ? { catalog: { source: this.catalog!.source, catalogId: snapshot.catalogId, catalogVersion: snapshot.version, expiresAt: snapshot.expiresAt, ...(price ? { price } : {}) } } : {}) });
  }
  resolve(scope: StorageScope, explicit?: ModelRef) {
    const view = this.view(scope);
    const chosen = explicit ? ['session', explicit] as const : view.projectDefault ? ['project', view.projectDefault] as const : view.userDefault ? ['user', view.userDefault] as const : this.remote.defaultModel ? ['remote', this.remote.defaultModel] as const : undefined;
    return chosen ? this.pin(scope, chosen[1], chosen[0]) : undefined;
  }
  execute(scope: StorageScope, input: unknown) {
    const request = input && typeof input === 'object' && 'action' in input && input.action === 'attach-credential' ? attachCredentialSchema.parse(input) : requestSchema.parse(input);
    const identity = this.#identity(scope);
    switch (request.action) {
      case 'read': break;
      case 'save-provider': {
        if (request.id) this.writable(scope, request.id);
        if (!request.endpointTypes.length || new Set(request.endpointTypes).size !== request.endpointTypes.length) fail('INVALID_VALUE', '$.endpointTypes', '选择至少一个不重复端点');
        const current = request.id ? this.provider(scope, request.id) : undefined;
        if (!current && request.expectedVersion !== 0) fail('CONFLICT', '$.expectedVersion', '新 Provider 的基线版本须为 0');
        const provider = entitySchemas.provider.parse({ schemaVersion: 1, ref: { ...identity, kind: 'provider', stableId: current?.ref.stableId ?? createStableId(), version: request.expectedVersion + 1 },
          name: request.name, source: request.source, settings: request.settings, endpointTypes: request.endpointTypes, configVersion: (current?.configVersion ?? 0) + 1, ...(current?.credentialRef ? { credentialRef: current.credentialRef } : {}) });
        const models = this.view(scope).models.filter(m => m.model.providerId === provider.ref.stableId);
        if (models.some(m => !provider.endpointTypes.includes(m.model.endpointType))) fail('CONFLICT', '$.endpointTypes', '已有模型使用待移除端点；先修改模型');
        this.store.saveBatch(identity, [{ entity: provider, expectedVersion: request.expectedVersion }, ...models.map(model => ({ entity: { ...advanceSavedEntity(model, model.ref.version + 1), model: { ...model.model, configVersion: provider.configVersion } }, expectedVersion: model.ref.version }))]); break;
      }
      case 'save-model': {
        this.writable(scope, request.providerId); if (request.id) this.writable(scope, request.id);
        const provider = this.provider(scope, request.providerId);
        if (!provider.endpointTypes.includes(request.endpointType)) fail('CONFLICT', '$.endpointType', 'Provider 未配置此端点');
        if (request.settings.capabilities.source === 'verified-adapter') fail('INVALID_VALUE', '$.capabilities', '手动配置不能冒充已验证适配器');
        if (request.settings.capabilities.source === 'unknown' && Object.values(request.settings.capabilities).some(v => v !== 'unknown')) fail('CONFLICT', '$.capabilities', '已声明能力须标明 user-declared 来源');
        const model = { providerId: request.providerId, modelId: request.modelId, endpointType: request.endpointType, configVersion: provider.configVersion };
        const duplicate = this.view(scope).models.find(m => modelKey(m.model) === modelKey(model));
        if (duplicate && duplicate.ref.stableId !== request.id) fail('CONFLICT', '$.modelId', '当前 Provider 已有此模型；读取原配置后编辑');
        const current = request.id ? this.store.get(identity, { kind: 'model', stableId: request.id }) : undefined;
        if (request.id && (!current || current.archived)) fail('CONFLICT', '$.id', '模型基线不可用');
        if (current && modelKey(entitySchemas.model.parse(current.entity).model) !== modelKey(model)) fail('CONFLICT', '$.modelId', '模型组合身份不可更改；请新建模型');
        const entity = entitySchemas.model.parse({ schemaVersion: 1, ref: { ...identity, kind: 'model', stableId: request.id ?? createStableId(), version: request.expectedVersion + 1 }, name: request.name, model, contextLimit: request.contextLimit, settings: request.settings });
        this.store.save(identity, { entity, expectedVersion: request.expectedVersion }); break;
      }
      case 'attach-credential': {
        this.writable(scope, request.providerId);
        const provider = this.provider(scope, request.providerId); const without = { ...provider }; delete without.credentialRef;
        const entity = { ...without, ref: { ...provider.ref, version: request.expectedVersion + 1 }, configVersion: provider.configVersion + 1, ...(request.credentialRef ? { credentialRef: request.credentialRef } : {}) };
        const models = this.view(scope).models.filter(model => model.model.providerId === request.providerId);
        this.store.saveBatch(identity, [{ entity, expectedVersion: request.expectedVersion }, ...models.map(model => ({ entity: { ...advanceSavedEntity(model, model.ref.version + 1), model: { ...model.model, configVersion: entity.configVersion } }, expectedVersion: model.ref.version }))]); break;
      }
      case 'archive-provider': this.writable(scope, request.providerId); this.store.archive(identity, { kind: 'provider', stableId: request.providerId }, request.expectedVersion, true); break;
      case 'set-default': {
        if (request.layer === 'project' && !scope.projectId) fail('CONFLICT', '$.project', '选择项目后设置项目默认');
        const targetScope = request.layer === 'user' ? identity : scope;
        const current = this.store.get(targetScope, { kind: request.layer === 'user' ? 'identity' : 'project', stableId: request.layer === 'user' ? identity.identityId : scope.projectId! })!.entity as EntityOf<'identity'> | EntityOf<'project'>;
        if (request.model) this.pin(scope, request.model, request.layer);
        const without = { ...current }; delete without.defaultModel;
        this.store.save(targetScope, { entity: { ...without, ref: { ...current.ref, version: request.expectedVersion + 1 }, ...(request.model ? { defaultModel: request.model } : {}) }, expectedVersion: request.expectedVersion }); break;
      }
      case 'resolve': return this.view(scope, this.resolve(scope, request.explicit));
      default: fail('INVALID_VALUE', '$.action', '网络诊断和凭据只能通过受控主进程调用');
    }
    return this.view(scope);
  }
}
export function executeProviders(repository: ProviderRepository, scope: StorageScope, input: unknown) {
  const command = commandSchema.parse(input);
  try { if (command.name !== 'providers.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId) fail('CONFLICT', '$.scope', '模型请求不属于当前身份或项目；重新读取');
    return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: true, value: repository.execute(scope, command.payload) });
  } catch (error) { return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: toContractError(error) }); }
}
