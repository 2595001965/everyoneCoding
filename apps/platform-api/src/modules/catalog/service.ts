import type { Pool, PoolClient } from 'pg';
import { catalogMutationSchema, catalogSnapshotSchema, catalogStateSchema, priceVersionSchema, sameCatalogModel, type CatalogSnapshot } from '@everyonecode/contracts';
import { AccountError, AccountService, type Principal } from '../../accounts/service.js';
import { catalogReady } from './migration.js';
export class CatalogConflict extends Error {}
export class CatalogService {
  constructor(readonly pool: Pool) {}
  private async snapshot(client: PoolClient): Promise<CatalogSnapshot> {
    const state = (await client.query('SELECT * FROM platform_catalog_state WHERE singleton=true')).rows[0];
    const prices = await client.query('SELECT payload FROM platform_catalog_prices ORDER BY model_key,version');
    // PostgreSQL's clock can be a few milliseconds ahead of the Node host.
    // A snapshot fetched after the row was updated must remain valid under the
    // contract's updatedAt <= fetchedAt invariant; retain the database update
    // timestamp and advance only the observation timestamp when necessary.
    const updatedAt = state.updated_at.toISOString();
    const fetchedAtMs = Math.max(Date.now(), state.updated_at.getTime());
    return catalogSnapshotSchema.parse({ schemaVersion: 1, catalogId: state.id, version: state.version, updatedAt, fetchedAt: new Date(fetchedAtMs).toISOString(), expiresAt: new Date(fetchedAtMs + 300000).toISOString(), directory: state.directory, prices: prices.rows.map(r => r.payload) });
  }
  async read() {
    const client = await this.pool.connect();
    try { await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'); if (!await catalogReady(client)) throw new AccountError('UNAVAILABLE'); const result = await this.snapshot(client); await client.query('COMMIT'); return result; }
    catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  }
  async mutate(input: unknown, principal: Principal, requestId: string) {
    if (principal.account.role !== 'operator') throw new AccountError('FORBIDDEN');
    const request = catalogMutationSchema.parse(input), client = await this.pool.connect();
    try {
      await client.query('BEGIN'); if (!await catalogReady(client)) throw new AccountError('UNAVAILABLE');
      // Recheck the live operator inside the transaction, after authentication.
      const actor = await client.query('SELECT role,status FROM platform_users WHERE id=$1 FOR SHARE', [principal.account.userId]);
      if (actor.rows[0]?.role !== 'operator' || actor.rows[0]?.status !== 'active') throw new AccountError('FORBIDDEN');
      const state = (await client.query('SELECT * FROM platform_catalog_state WHERE singleton=true FOR UPDATE')).rows[0];
      if (state.version !== request.expectedVersion) throw new CatalogConflict('目录已更新；重新读取后核对草稿，不要重复发布未知结果。');
      const directory = { ...catalogStateSchema.parse(state.directory) };
      if (request.action === 'save-provider') {
        const old = directory.providers.find(p => p.id === request.provider.id);
        if (request.provider.configVersion !== (old?.configVersion ?? 0) + 1) throw new CatalogConflict('渠道配置须递增一个版本。');
        directory.providers = [...directory.providers.filter(p => p.id !== request.provider.id), request.provider];
        directory.models = directory.models.map(m => m.model.providerId === request.provider.id ? { ...m, model: { ...m.model, configVersion: request.provider.configVersion } } : m);
        if (directory.defaultModel?.providerId === request.provider.id) directory.defaultModel = request.provider.enabled ? { ...directory.defaultModel, configVersion: request.provider.configVersion } : null;
      } else if (request.action === 'save-model') {
        if (request.model.settings.capabilities.source === 'verified-adapter') throw new CatalogConflict('运营声明不能冒充适配器实测能力；请标为 user-declared 或 unknown。');
        const old = directory.models.find(m => m.id === request.model.id);
        if (old && !sameCatalogModel(old.model, request.model.model)) throw new CatalogConflict('组合身份不可修改；新建模型以保留原价格引用。');
        directory.models = [...directory.models.filter(m => m.id !== request.model.id), request.model];
        if (!request.model.enabled && directory.defaultModel && sameCatalogModel(directory.defaultModel, request.model.model)) directory.defaultModel = null;
      } else if (request.action === 'set-default') directory.defaultModel = request.model;
      else {
        if (!directory.models.some(m => m.enabled && JSON.stringify(m.model) === JSON.stringify(request.model) && directory.providers.some(p => p.id === m.model.providerId && p.enabled))) throw new CatalogConflict('只能为当前已启用模型发布价格。');
        // No backdating: previously started requests keep their published effective rules.
        if (Date.parse(request.effectiveFrom) < Date.now() - 5000) throw new CatalogConflict('生效时间不可追溯到过去；请设置当前或未来时间。');
        const key = JSON.stringify([request.model.providerId, request.model.modelId]);
        const existing = await client.query('SELECT payload FROM platform_catalog_prices WHERE model_key=$1 ORDER BY version', [key]);
        if (existing.rows.some(r => Date.parse(r.payload.effectiveFrom) === Date.parse(request.effectiveFrom))) throw new CatalogConflict('同一模型生效时间不可重复。');
        if ((await client.query('SELECT count(*) FROM platform_catalog_prices')).rows[0].count >= 1000) throw new CatalogConflict('价格版本目录已达 1000 项上限，需升级分页协议；不能截断历史。');
        const price = priceVersionSchema.parse({ schemaVersion: 1, id: request.id, model: request.model, effectiveFrom: request.effectiveFrom, source: request.source, rules: request.rules, version: existing.rows.length + 1, publishedAt: new Date().toISOString() });
        await client.query('INSERT INTO platform_catalog_prices VALUES($1,$2,$3,$4)', [price.id, key, price.version, price]);
      }
      const parsed = catalogStateSchema.parse(directory), version = state.version + 1;
      await client.query('UPDATE platform_catalog_state SET version=$1,directory=$2,updated_at=clock_timestamp() WHERE singleton=true', [version, parsed]);
      await client.query('INSERT INTO platform_catalog_history(version,directory,actor_id,request_id) VALUES($1,$2,$3,$4)', [version, parsed, principal.account.userId, requestId]);
      await new AccountService(this.pool).audit('catalog.' + request.action, 'allowed', 'OK', requestId, principal, client);
      const result = await this.snapshot(client); await client.query('COMMIT'); return result;
    } catch (error) { await client.query('ROLLBACK'); if ((error as { code?: string }).code === '23505') throw new CatalogConflict('发布身份已存在，先读取目录核对，禁止重复写入。'); throw error; }
    finally { client.release(); }
  }
}
