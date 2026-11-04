import { createHash } from 'node:crypto';
import { get } from 'node:https';
import { getCACertificates } from 'node:tls';
import { Readable } from 'node:stream';
import { createStableId } from '@everyonecode/domain';
import { priceRulesSchema, type ModelRef } from '@everyonecode/contracts';
import { originSchema, sourceSchema, type PricingSource } from './protocol.js';
export const officialURL = 'https://platform.claude.com/docs/en/about-claude/pricing';
export const officialExportURL = 'https://platform.claude.com/llms-full.txt';
// The official public documentation export is an alternative representation of
// the same canonical page. TLS uses bundled and OS trust; never disable validation.
const officialFetch: typeof fetch = async (url, init) => new Promise((accept, reject) => {
  if (url !== officialExportURL) return reject(new Error('仅允许固定的官方文档导出地址'));
  const request = get(officialExportURL, { ca: [...getCACertificates('default'), ...getCACertificates('system')], ...(init?.signal ? { signal: init.signal } : {}), headers: { accept: 'text/plain' } }, response => {
    accept(new Response(Readable.toWeb(response) as ReadableStream<Uint8Array>, { status: response.statusCode ?? 503, headers: { 'content-type': response.headers['content-type'] ?? '' } }));
  }); request.on('error', reject);
});
export const supportedOfficialModels = Object.freeze({ 'claude-haiku-4-5': 'Claude Haiku 4.5', 'claude-sonnet-4-6': 'Claude Sonnet 4.6', 'claude-opus-4-6': 'Claude Opus 4.6', 'claude-opus-5-5': 'Claude Opus 5.5', 'claude-sonnet-5-5': 'Claude Sonnet 5.5', 'claude-fable-5-1': 'Claude Fable 5.1' });
const plain = (value: string) => value.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '').replace(/<sup\b[^>]*>[\s\S]*?<\/sup>/gi, '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
// Exact first-party row, five explicit USD/MTok rates. Never infer rates from model names/multipliers.
export function parseOfficialPage(html: string, upstreamModelId: string) {
  const label = supportedOfficialModels[upstreamModelId as keyof typeof supportedOfficialModels]; if (!label) throw new Error('该原厂模型版本尚无已验证同步适配；请人工核验，不能按相似名称套价');
  const markdown = !html.includes('<table'), section = markdown ? html.slice(html.indexOf('## Model pricing'), html.indexOf('## Cloud platform pricing')) : html;
  const rows = markdown ? section.split('\n').filter(line => line.trim().startsWith('|')).map(line => line.split('|').slice(1, -1).map(plain)) : [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(match => [...match[1]!.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(cell => plain(cell[1]!)));
  const candidates = rows.filter(row => row.length === 6 && row[0] === label && row.slice(1).every(cell => /^\$\d+(?:\.\d+)?\s*\/\s*MTok$/.test(cell)));
  if (candidates.length !== 1 || !plain(html).includes('All prices are in USD')) throw new Error('官网价格表格式/单位/唯一性变化；自动同步已拒绝，请人工核验原文');
  const amounts = candidates[0]!.slice(1).map(cell => cell.match(/^\$(\d+(?:\.\d+)?)/)![1]!);
  const rate = (amount: string) => ({ status: 'priced' as const, unitTokens: 1000000, mode: 'graduated' as const, tiers: [{ fromTokens: 0, amount }] });
  if (markdown && !rows.some(row => row.join('|') === 'Model|Base input tokens|5m cache writes|1h cache writes|Cache hits and refreshes|Output tokens')) throw new Error('官网导出表头变化；自动同步已拒绝');
  const [input, output, five, hour, read] = markdown ? [amounts[0], amounts[4], amounts[1], amounts[2], amounts[3]] : amounts;
  // All supported IDs have one standard full-context row. Tiered/partner/fast models remain unsupported.
  const extras = /Web search is available on the Claude API at \$10 per 1,000 searches/.test(plain(html)) ? [{ name: 'web_search_requests', unitQuantity: 1000, amount: '10' }] : [];
  return priceRulesSchema.parse({ currency: 'USD', input: rate(input!), output: rate(output!), cacheRead: rate(read!), cacheWrite: { status: 'unknown', reason: '缓存创建必须按实际 5m/1h 期限拆分' },
    billing: { schemaVersion: 1, rounding: { decimalPlaces: 12, mode: 'half-up' }, cacheWriteTtl: { fiveMinutes: rate(five!), oneHour: rate(hour!) }, extras } });
}
export async function fetchOfficialPrice(input: unknown, model: ModelRef, version: number, signal?: AbortSignal, fetcher: typeof fetch = officialFetch): Promise<{ source: PricingSource; html: string }> {
  const origin = originSchema.parse(input);
  if (JSON.stringify(origin.model) !== JSON.stringify(model)) throw new Error('原厂身份绑定不属于该模型配置');
  if (!Object.hasOwn(supportedOfficialModels, origin.upstreamModelId)) throw new Error('该原厂模型尚无已验证同步适配；请人工核验');
  const controller = new AbortController(), abort = () => controller.abort(); signal?.addEventListener('abort', abort, { once: true }); if (signal?.aborted) controller.abort();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetcher(officialExportURL, { signal: controller.signal, redirect: 'error', headers: { accept: 'text/plain' } });
    if (!response.ok || !response.headers.get('content-type')?.includes('text/plain')) throw new Error('官网不可用或响应类型变化；保留原价格');
    const reader = response.body?.getReader(); if (!reader) throw new Error('官网无可读取正文'); const decoder = new TextDecoder('utf-8', { fatal: true }), marker = '\n---\ntitle: Pricing\nurl: ' + officialURL + '\n'; let count = 0, buffer = '', found = false, html = '';
    try { while (true) { const { value, done } = await reader.read(); if (done) break; count += value.byteLength; if (count > 16000000) throw new Error('官网导出扫描超过 16 MB，保留原价格'); buffer += decoder.decode(value, { stream: true });
      if (!found) { const start = buffer.indexOf(marker); if (start >= 0) { buffer = buffer.slice(start); found = true; } else buffer = buffer.slice(-marker.length * 2); }
      if (found) { const end = buffer.indexOf('\n---\ntitle:', marker.length); if (end >= 0) { html = buffer.slice(0, end); break; } if (buffer.length > 262144) throw new Error('官网价格段落超过 256 KiB'); }
    } } finally { await reader.cancel().catch(() => {}); }
    if (!html) throw new Error('官方导出中无唯一完整 Pricing 文档；请人工核验');
    const bytes = Buffer.from(html), rules = parseOfficialPage(html, origin.upstreamModelId), now = new Date().toISOString();
    const source = sourceSchema.parse({ kind: 'official', price: { schemaVersion: 1, id: createStableId(), model, version, effectiveFrom: now, publishedAt: now, source: officialURL, rules }, capturedAt: now, evidence: officialExportURL + ' / canonical: ' + officialURL,
      contentHash: createHash('sha256').update(bytes).digest('hex'), origin });
    return { source, html };
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
}
