import { quoteInputSchema, syncInputSchema, sourceSchema } from '@everyonecode/pricing/protocol';
import { calculateQuote } from '@everyonecode/pricing';
import { fetchOfficialPrice } from '@everyonecode/pricing/official';
import { effectivePrice, sameCatalogModel } from '@everyonecode/contracts';
import { createHash } from 'node:crypto';
import { AccountError, type Principal } from '../../accounts/service.js';
import type { CatalogService } from '../catalog/service.js';
export class PricingService {
  constructor(readonly catalog: CatalogService) {}
  async quote(input: unknown) {
    const { usage } = quoteInputSchema.parse(input), snapshot = await this.catalog.read(), price = effectivePrice(snapshot, usage.model, Date.parse(usage.timestamp));
    if (!snapshot.directory.models.some(model => sameCatalogModel(model.model, usage.model))) throw new Error('模型不在目录');
    const source = price ? sourceSchema.parse({ kind: 'server', price, capturedAt: snapshot.fetchedAt, evidence: price.source }) : undefined;
    // User-submitted usage is a calculation preview, never an authoritative settlement.
    return { schemaVersion: 1 as const, purpose: 'preview' as const, quote: calculateQuote(usage, source, createHash('sha256').update(JSON.stringify(usage)).digest('hex')) };
  }
  async sync(input: unknown, principal: Principal, signal?: AbortSignal) {
    if (principal.account.role !== 'operator') throw new AccountError('FORBIDDEN'); const { origin } = syncInputSchema.parse(input), snapshot = await this.catalog.read();
    if (!snapshot.directory.models.some(model => JSON.stringify(model.model) === JSON.stringify(origin.model))) throw new Error('模型配置不在当前目录');
    const { source } = await fetchOfficialPrice(origin, origin.model, snapshot.prices.filter(price => sameCatalogModel(price.model, origin.model)).length + 1, signal);
    return { schemaVersion: 1 as const, expectedCatalogVersion: snapshot.version, proposal: source };
  }
}
