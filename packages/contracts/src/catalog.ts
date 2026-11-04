import { array, boolean, fail, integer, literal, object, optional, refine, text, union, type Infer } from './validation.js';
import { endpointTypeSchema, measurementSchema, modelRefSchema, stableIdSchema, timestampSchema } from './models.js';
import { modelSettingsSchema, providerSettingsSchema, providerUrlSchema } from './provider-settings.js';

// Public directory: no upstream credentials or arbitrary request headers.
export const catalogProviderSchema = refine(object({ id: stableIdSchema, name: text(1, 200), enabled: boolean, configVersion: integer(1),
  endpointTypes: array(endpointTypeSchema, 3), settings: providerSettingsSchema }), (value, path) => {
  if (!value.endpointTypes.length || new Set(value.endpointTypes).size !== value.endpointTypes.length) fail('CONFLICT', path, '渠道必须声明不重复的端点');
});
export const catalogModelSchema = refine(object({ id: stableIdSchema, name: text(1, 200), enabled: boolean, model: modelRefSchema, contextLimit: measurementSchema, settings: modelSettingsSchema }), (value, path) => {
  if (value.settings.capabilities.source === 'unknown' && ['streaming', 'tools', 'usage', 'cache'].some(key => value.settings.capabilities[key as 'streaming'] !== 'unknown')) fail('CONFLICT', path, '声明能力必须注明来源，不能以 unknown 冒充已知能力');
});
export const priceAmountSchema = text(1, 32, /^(?:0|[1-9]\d{0,17})(?:\.\d{1,12})?$/);
export const priceRateSchema = union(object({ status: literal('unknown'), reason: text(1, 500) }), refine(object({ status: literal('priced'),
  unitTokens: integer(1), tiers: array(object({ fromTokens: integer(), amount: priceAmountSchema }), 20), mode: literal('graduated') }), (value, path) => {
  if (!value.tiers.length || value.tiers[0]!.fromTokens !== 0 || value.tiers.some((tier, index) => index > 0 && tier.fromTokens <= value.tiers[index - 1]!.fromTokens)) fail('CONFLICT', path, '阶梯从 0 开始并严格递增；按各类别 Token 分段计价');
}));
const tokenRatesSchema = object({ input: priceRateSchema, output: priceRateSchema, cacheRead: priceRateSchema, cacheWrite: priceRateSchema });
// Optional versioned billing extension. Existing v1 prices remain readable.
export const billingExtensionSchema = refine(object({ schemaVersion: literal(1),
  rounding: object({ decimalPlaces: refine(integer(), (value, path) => { if (value > 12) fail('INVALID_VALUE', path, '金额最多保留 12 位小数'); }), mode: union(literal('half-up'), literal('ceil'), literal('floor')) }),
  tokenMultiplier: optional(priceAmountSchema), requestFee: optional(priceAmountSchema),
  cacheWriteTtl: optional(object({ fiveMinutes: priceRateSchema, oneHour: priceRateSchema })),
  contextBands: optional(array(object({ aboveInputTokens: integer(), rates: tokenRatesSchema,
    cacheWriteTtl: optional(object({ fiveMinutes: priceRateSchema, oneHour: priceRateSchema })) }), 20)),
  extras: array(object({ name: text(1, 100, /^[a-z][a-z0-9_-]*$/), unitQuantity: integer(1), amount: priceAmountSchema }), 20)
}), (value, path) => {
  if (new Set(value.extras.map(item => item.name)).size !== value.extras.length) fail('CONFLICT', path, '附加费名称重复');
  if (value.contextBands?.some((band, i, bands) => i > 0 && band.aboveInputTokens <= bands[i - 1]!.aboveInputTokens)) fail('CONFLICT', path, '上下文全量阶梯阈值必须递增');
});
export const priceRulesSchema = object({ currency: text(3, 3, /^[A-Z]{3}$/), input: priceRateSchema, output: priceRateSchema, cacheRead: priceRateSchema, cacheWrite: priceRateSchema, billing: optional(billingExtensionSchema) });
export const priceVersionSchema = object({ schemaVersion: literal(1), id: stableIdSchema, model: modelRefSchema, version: integer(1), effectiveFrom: timestampSchema,
  publishedAt: timestampSchema, source: text(1, 2000), rules: priceRulesSchema });
export type PriceVersion = Infer<typeof priceVersionSchema>;
export const catalogStateSchema = refine(object({ providers: array(catalogProviderSchema, 100), models: array(catalogModelSchema, 200), defaultModel: union(modelRefSchema, literal(null)) }), (value, path) => {
  if (new Set(value.providers.map(p => p.id)).size !== value.providers.length || new Set(value.models.map(m => m.id)).size !== value.models.length || new Set(value.models.map(m => JSON.stringify([m.model.providerId, m.model.modelId]))).size !== value.models.length) fail('CONFLICT', path, '重复渠道或模型身份');
  for (const model of value.models) { const provider = value.providers.find(p => p.id === model.model.providerId);
    if (!provider || !provider.endpointTypes.includes(model.model.endpointType) || provider.configVersion !== model.model.configVersion) fail('CONFLICT', path, '模型必须引用当前渠道与端点版本');
  }
  if (value.defaultModel && !value.models.some(m => m.enabled && JSON.stringify(m.model) === JSON.stringify(value.defaultModel) && value.providers.some(p => p.id === m.model.providerId && p.enabled))) fail('CONFLICT', path, '推荐默认必须引用已启用的当前模型');
});
export const catalogSnapshotSchema = refine(object({ schemaVersion: literal(1), catalogId: stableIdSchema, version: integer(1), updatedAt: timestampSchema, fetchedAt: timestampSchema,
  expiresAt: timestampSchema, directory: catalogStateSchema, prices: array(priceVersionSchema, 1000) }), (value, path) => {
  if (Date.parse(value.expiresAt) <= Date.parse(value.fetchedAt) || Date.parse(value.updatedAt) > Date.parse(value.fetchedAt)) fail('CONFLICT', path, '目录时间无效');
  if (new Set(value.prices.map(p => p.id)).size !== value.prices.length) fail('CONFLICT', path, '重复价格 ID');
  for (const price of value.prices) if (!value.directory.models.some(m => sameCatalogModel(m.model, price.model))) fail('CONFLICT', path, '价格引用的模型不存在');
});
export type CatalogSnapshot = Infer<typeof catalogSnapshotSchema>;
export type CatalogProvider = Infer<typeof catalogProviderSchema>;
export type CatalogModel = Infer<typeof catalogModelSchema>;
export const catalogMutationSchema = union(
  object({ schemaVersion: literal(1), expectedVersion: integer(1), action: literal('save-provider'), provider: catalogProviderSchema }),
  object({ schemaVersion: literal(1), expectedVersion: integer(1), action: literal('save-model'), model: catalogModelSchema }),
  object({ schemaVersion: literal(1), expectedVersion: integer(1), action: literal('set-default'), model: union(modelRefSchema, literal(null)) }),
  object({ schemaVersion: literal(1), expectedVersion: integer(1), action: literal('publish-price'), id: stableIdSchema, model: modelRefSchema, effectiveFrom: timestampSchema, source: text(1, 2000), rules: priceRulesSchema })
);
export const catalogCacheSchema = object({ schemaVersion: literal(1), identityId: stableIdSchema, source: providerUrlSchema, snapshot: optional(catalogSnapshotSchema) });
export const catalogViewSchema = object({ source: providerUrlSchema, state: union(literal('ready'), literal('cached'), literal('unavailable')), stale: boolean,
  message: text(1, 1000), snapshot: optional(catalogSnapshotSchema) });
export type CatalogView = Infer<typeof catalogViewSchema>;
export const catalogPinSchema = object({ source: providerUrlSchema, catalogId: stableIdSchema, catalogVersion: integer(1), expiresAt: timestampSchema, price: optional(priceVersionSchema) });
// Same tuple as domain.modelKey; endpoint/configVersion are invocation configuration.
export function sameCatalogModel(a: Infer<typeof modelRefSchema>, b: Infer<typeof modelRefSchema>) { return a.providerId === b.providerId && a.modelId === b.modelId; }
export function effectivePrice(snapshot: CatalogSnapshot, model: Infer<typeof modelRefSchema>, now = Date.now()) {
  return snapshot.prices.filter(p => sameCatalogModel(p.model, model) && Date.parse(p.effectiveFrom) <= now).sort((a, b) => Date.parse(b.effectiveFrom) - Date.parse(a.effectiveFrom) || b.version - a.version)[0];
}
