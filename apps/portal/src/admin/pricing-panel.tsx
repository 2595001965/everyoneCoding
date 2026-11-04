import { usePortalSession } from '../session.js';
import { useEffect, useRef, useState } from 'react';
import { catalogSnapshotSchema, catalogMutationSchema, priceRulesSchema, type CatalogSnapshot } from '@everyonecode/contracts';
import { sourceSchema, type PricingSource } from '@everyonecode/pricing/protocol';
export function PricingAdminPanel() {
  const { session } = usePortalSession();
  const [diagnosticToken, setAccess] = useState(''), [snapshot, setSnapshot] = useState<CatalogSnapshot>(), [selected, setSelected] = useState(''), [upstream, setUpstream] = useState(''), [evidence, setEvidence] = useState(''), [rules, setRules] = useState(''), [proposal, setProposal] = useState<PricingSource>(), [status, setStatus] = useState('尚未读取价格核验目录'), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const access = session?.accessToken ?? diagnosticToken;
  const controller = useRef<AbortController | undefined>(undefined), pending = useRef(false);
  useEffect(() => () => controller.current?.abort(), []);
  const model = snapshot?.directory.models.find(model => model.id === selected);
  async function run(action: 'read' | 'sync' | 'publish') {
    if (pending.current) return; pending.current = true; const control = new AbortController(); controller.current = control; setBusy(true); setError(''); setStatus(action === 'sync' ? '正在抓取官网，可取消' : '正在核对价格资料');
    try {
      let body: unknown; const path = action === 'sync' ? '/v1/admin/pricing/sync' : '/v1/admin/catalog';
      if (action === 'sync') body = { schemaVersion: 1, origin: { model: model!.model, vendor: 'anthropic', upstreamModelId: upstream, confirmedAt: new Date().toISOString(), evidence } };
      if (action === 'publish') body = catalogMutationSchema.parse({ schemaVersion: 1, action: 'publish-price', id: crypto.randomUUID(), expectedVersion: snapshot!.version, model: model!.model, effectiveFrom: new Date().toISOString(),
        source: proposal ? `${proposal.evidence}; SHA256=${proposal.contentHash}; fetchedAt=${proposal.capturedAt}; upstream=${proposal.origin?.upstreamModelId}; 核验=${evidence}` : evidence, rules: priceRulesSchema.parse(JSON.parse(rules)) });
      const response = await fetch('/api' + path, { method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer ' + access, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: control.signal });
      if (!response.ok) throw new Error('HTTP ' + response.status + '：核对运营权限、目录版本或官网格式；保留草稿，重新读取后重试');
      const result = await response.json();
      if (action === 'sync') { const source = sourceSchema.parse(result.proposal); setProposal(source); setRules(JSON.stringify(source.price.rules, null, 2)); setStatus('官网价格提案已取得，请核对原文和规则后发布；当前目录未改变'); }
      else { setSnapshot(catalogSnapshotSchema.parse(result)); if (action === 'publish') setProposal(undefined); setStatus(action === 'publish' ? '新价格版本已发布，历史版本保持' : '价格核验目录已读取；草稿保留'); }
    } catch (error) { setError(String(error)); setStatus(control.signal.aborted ? '已取消等待；先读取版本核对实际结果' : '价格核验失败；原价格保持'); }
    finally { pending.current = false; controller.current = undefined; setBusy(false); }
  }
  return <section className="panel account-panel" aria-label="官网价格同步与人工核验"><h2>官网价格同步与人工核验</h2><p>同步取得官网规则提案，核验后追加价格版本。原厂身份须来自可核验渠道，不按同名或兼容协议推断；本文本 Token 适配不覆盖其他厂商或未声明收费方式。</p>
    {!session && <label>价格核验运营凭据<input aria-label="价格核验运营凭据" readOnly={Boolean(session)} type="password" value={access} onChange={e => setAccess(e.target.value)} autoComplete="off" /></label>}
    <button disabled={busy || !access} onClick={() => void run('read')}>读取价格核验目录</button>
    <label>价格核验目标模型<select aria-label="价格核验目标模型" value={selected} disabled={busy} onChange={e => { setSelected(e.target.value); setProposal(undefined); setRules(''); }}><option value="">选择渠道 / 模型</option>{snapshot?.directory.models.map(model => <option key={model.id} value={model.id}>{snapshot.directory.providers.find(p => p.id === model.model.providerId)?.name} / {model.model.modelId}</option>)}</select></label>
    <label>核验原厂模型 ID<input aria-label="核验原厂模型 ID" value={upstream} onChange={e => setUpstream(e.target.value)} /></label><label>人工核验依据<input aria-label="人工核验依据" value={evidence} onChange={e => setEvidence(e.target.value)} /></label>
    <button disabled={busy || !model || model.model.endpointType !== 'anthropic-messages' || !upstream || !evidence} onClick={() => void run('sync')}>同步官网价格提案</button>
    {proposal && <p aria-label="官网提案来源">{proposal.evidence} · 抓取 {proposal.capturedAt} · SHA256 {proposal.contentHash}</p>}
    <label>人工核验价格规则<textarea aria-label="人工核验价格规则" rows={12} value={rules} onChange={e => setRules(e.target.value)} placeholder="严格 JSON：currency、input/output/cacheRead/cacheWrite；可选 billing 的缓存期限、上下文阶梯、附加费与舍入" /></label>
    <button disabled={busy || !model || !rules || !evidence} onClick={() => void run('publish')}>发布核验后的新价格版本</button>{busy && <button onClick={() => controller.current?.abort()}>取消价格核验请求</button>}
    <p role="status">{status}</p>{error && <p role="alert">{error}</p>}
  </section>;
}
