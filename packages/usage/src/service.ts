import { array, commandResultSchema, commandSchema, entitySchemas, fail, literal, object, optional, stableIdSchema, toContractError, type UsageRecord } from '@everyonecode/contracts';
import { LocalStore } from '@everyonecode/storage';
import { scopeSchema, type StorageScope } from '@everyonecode/storage/protocol';
import { usageView } from './index.js';
// Private worker boundary. Renderer can request a read, but cannot supply usage.
const reconcileSchema = object({ action: literal('usage-reconcile'), records: array(entitySchemas.usage, 1200), sessionId: optional(stableIdSchema) });
export class UsageRepository {
  constructor(readonly store: LocalStore) {}
  reconcile(input: StorageScope, records: UsageRecord[], sessionId?: string) {
    const scope = scopeSchema.parse(input); this.store.revision(scope);
    const parsed = records.map(record => entitySchemas.usage.parse(record));
    for (const item of parsed) if (item.ref.identityId !== scope.identityId || item.ref.projectId !== scope.projectId || item.ref.stableId !== item.attemptId || item.usageInfo?.origin !== 'live') fail('CONFLICT', '$.usage', '用量不属于当前范围或不是实时请求');
    // Check identity and aggregation conflicts before changing a persisted projection.
    usageView(scope, parsed, sessionId);
    for (const item of parsed) {
      const previous = this.store.get(scope, { kind: 'usage', stableId: item.attemptId }); const entity = previous ? entitySchemas.usage.parse(previous.entity) : undefined;
      if (entity && (entity.logicalRequestId !== item.logicalRequestId || JSON.stringify(entity.model) !== JSON.stringify(item.model))) fail('CONFLICT', '$.attemptId', 'attempt 已绑定其他请求或模型');
      if (entity?.usageInfo && item.usageInfo && (entity.usageInfo.observedAt > item.usageInfo.observedAt || entity.usageInfo.sourceSequence > item.usageInfo.sourceSequence || entity.usageInfo.state !== 'sending' && item.usageInfo.state === 'sending')) continue;
      const comparable = entity && { ...entity, ref: { ...entity.ref, version: 1 } };
      if (JSON.stringify(comparable) === JSON.stringify(item) && !previous?.archived) continue;
      if (previous?.archived) fail('CONFLICT', '$.usage', '实时用量被归档；保留原始调用记录并核对后恢复');
      this.store.save(scope, { expectedVersion: entity?.ref.version ?? 0, entity: { ...item, ref: { ...item.ref, version: (entity?.ref.version ?? 0) + 1 } } });
    }
    const saved = this.store.scan(scope).map(row => row.entity).filter((entity): entity is UsageRecord => entity.ref.kind === 'usage');
    return usageView(scope, saved, sessionId);
  }
}
export function executeUsage(repository: UsageRepository, active: StorageScope, input: unknown) {
  const command = commandSchema.parse(input);
  try {
    if (command.name !== 'usage.execute' || command.identityId !== active.identityId || command.projectId !== active.projectId) fail('CONFLICT', '$.scope', '用量范围已变化；重新读取');
    const request = reconcileSchema.parse(command.payload); const value = repository.reconcile(active, request.records, request.sessionId);
    return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: true, value });
  } catch (error) { return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: toContractError(error) }); }
}
