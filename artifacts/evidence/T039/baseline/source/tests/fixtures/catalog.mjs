import { randomUUID } from 'node:crypto';
import { defaultModelSettings } from '../../packages/contracts/dist/index.js';
import { migrateAccounts } from '../../apps/platform-api/dist/accounts/migration.js';
import { migrateEmail } from '../../apps/platform-api/dist/auth/migration.js';
import { migrateCatalog } from '../../apps/platform-api/dist/modules/catalog/migration.js';
import { CatalogService } from '../../apps/platform-api/dist/modules/catalog/service.js';
import { AccountService } from '../../apps/platform-api/dist/accounts/service.js';
export const settings = (baseUrl = 'http://127.0.0.1:43199/v1') => ({ schemaVersion: 1, baseUrl, authentication: 'none', timeoutMs: 1000, retries: 0, parameters: {} });
export const rules = (amount = '1.000001') => ({ currency: 'USD', input: { status: 'priced', unitTokens: 1000000, mode: 'graduated', tiers: [{ fromTokens: 0, amount }, { fromTokens: 200000, amount: '0.000000000001' }] }, output: { status: 'priced', unitTokens: 1000000, mode: 'graduated', tiers: [{ fromTokens: 0, amount: '4' }] }, cacheRead: { status: 'unknown', reason: '未公布缓存读取价格' }, cacheWrite: { status: 'unknown', reason: '未公布缓存写入价格' } });
export async function seedCatalog(db) {
  await migrateAccounts(db.pool); await migrateEmail(db.pool); await migrateCatalog(db.pool);
  const accounts = new AccountService(db.pool), catalog = new CatalogService(db.pool);
  const operator = await accounts.acceptVerifiedLogin({ provider: 'email', subject: 'catalog-operator', displayName: '目录运营验收' });
  await db.pool.query("UPDATE platform_users SET role='operator' WHERE id=$1", [operator.account.userId]);
  const principal = await accounts.authenticate(operator.accessToken); let snapshot = await catalog.read();
  const mutate = async payload => { snapshot = await catalog.mutate({ schemaVersion: 1, expectedVersion: snapshot.version, ...payload }, principal, randomUUID()); return snapshot; };
  const providers = [0,1].map(i => ({ id: randomUUID(), name: '远程渠道 ' + (i ? 'B' : 'A'), enabled: true, configVersion: 1, endpointTypes: ['openai-chat'], settings: settings() }));
  for (const provider of providers) await mutate({ action: 'save-provider', provider });
  const models = providers.map(p => ({ id: randomUUID(), name: '同名远程模型', enabled: true, model: { providerId: p.id, modelId: 'shared-model', endpointType: 'openai-chat', configVersion: 1 }, contextLimit: { status: 'unknown', reason: '尚未声明' }, settings: defaultModelSettings() }));
  for (const model of models) await mutate({ action: 'save-model', model });
  const priceA = randomUUID(), priceB = randomUUID();
  await mutate({ action: 'publish-price', id: priceA, model: models[0].model, effectiveFrom: new Date().toISOString(), source: '验收运营公布 A（非真实厂商价格）', rules: rules() });
  await mutate({ action: 'publish-price', id: priceB, model: models[1].model, effectiveFrom: new Date().toISOString(), source: '验收运营公布 B（非真实厂商价格）', rules: rules('2.000002') });
  await mutate({ action: 'set-default', model: models[0].model });
  return { accounts, catalog, operator, principal, providers, models, priceA, priceB, mutate, snapshot };
}
