import { createHash } from 'node:crypto';
import { stableIdSchema, type PlatformAccount } from '@everyonecode/contracts';
import type { LocalStore } from '@everyonecode/storage';
import { inventorySchema } from './protocol.js';
// Lives in the storage worker. Account ownership uses the existing identity entity.
export class IdentityDirectory {
  constructor(readonly store: LocalStore) {}
  identity(id: string) {
    const entity = this.store.get({ identityId: id, projectId: null }, { kind: 'identity', stableId: id })?.entity;
    if (entity?.ref.kind !== 'identity') throw new Error('身份不存在');
    return entity as Extract<typeof entity, { mode: unknown }>;
  }
  local() { return this.store.identities().find(i => this.identity(i.id).mode === 'local')?.id ?? this.store.createIdentity('本地身份').ref.stableId; }
  allowed(id: string, authenticated?: string) { return this.identity(id).mode === 'local' || id === authenticated; }
  inventory(id: string) {
    stableIdSchema.parse(id);
    const projects = this.store.projects(id, true);
    if (projects.length >= 200) throw new Error('迁移清单达到项目上限；请先导出资料，不能确认部分清单');
    const records = this.store.identityManifest(id);
    return inventorySchema.parse({ identityId: id, fingerprint: createHash('sha256').update(JSON.stringify(records)).digest('hex'), projects: projects.map(p => ({ id: p.ref.stableId, name: p.name, records: records.filter(r => r.projectId === p.ref.stableId).length })),
      identityRecords: records.filter(r => r.projectId === null).length, records: records.map(({ version: _version, revision: _revision, ...r }) => r) });
  }
  activate(origin: string, account: PlatformAccount, source: string, migrate: boolean, fingerprint?: string) {
    const accountId = 'platform:' + createHash('sha256').update(JSON.stringify([new URL(origin).origin, account.tenantId, account.userId])).digest('hex');
    const existing = this.store.identities().find(i => this.identity(i.id).accountId === accountId);
    if (existing) { if (migrate && existing.id !== source) throw new Error('账户已有独立资料；请使用公开导出/恢复合并，不能重绑另一身份'); return existing.id; }
    if (migrate && (this.identity(source).mode !== 'local' || this.inventory(source).fingerprint !== fingerprint)) throw new Error('本地清单已变化或已归属账户；重新读取并确认');
    const id = migrate ? source : this.store.createIdentity(account.displayName).ref.stableId;
    this.store.claimIdentity(id, accountId, migrate ? fingerprint : undefined);
    return id;
  }
}
