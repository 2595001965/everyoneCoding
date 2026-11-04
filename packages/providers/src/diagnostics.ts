import { entitySchemas } from '@everyonecode/contracts';
import { diagnosticSchema, type Diagnostic } from './protocol.js';
export async function diagnoseProvider(input: unknown, credential: string | undefined, signal: AbortSignal): Promise<Diagnostic> {
  const provider = entitySchemas.provider.parse(input); const settings = provider.settings;
  const base = { schemaVersion: 1, providerId: provider.ref.stableId, configVersion: provider.configVersion, timestamp: new Date().toISOString(),
    address: settings ? settings.baseUrl.replace(/\/$/, '') + '/models' : '未配置地址', models: [] as string[], partial: false, capabilities: { streaming: 'unknown', tools: 'unknown', usage: 'unknown', cache: 'unknown' } };
  const result = (fields: Record<string, unknown>) => diagnosticSchema.parse({ ...base, ...fields });
  if (!settings) return result({ result: 'failed', layer: 'address', message: '地址层：请先保存 Base URL' });
  if (settings.authentication !== 'none' && !credential) return result({ result: 'failed', layer: 'authentication', message: '鉴权层：尚未配置系统凭据；保存凭据后重试' });
  if (signal.aborted) return result({ result: 'cancelled', layer: 'cancelled', message: '连接诊断已取消；未自动重试' });
  const controller = new AbortController(); const cancel = () => controller.abort(); signal.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(() => controller.abort(), settings.timeoutMs); let received = false;
  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (settings.authentication === 'bearer') headers.Authorization = 'Bearer ' + credential;
    if (settings.authentication === 'api-key') { headers['x-api-key'] = credential!; headers['anthropic-version'] = settings.parameters.anthropicVersion ?? '2023-06-01'; }
    const response = await fetch(base.address, { method: 'GET', headers, redirect: 'manual', signal: controller.signal }); received = true;
    const status = response.status;
    if (status === 401 || status === 403) { await response.body?.cancel(); return result({ result: 'failed', layer: 'authentication', httpStatus: status, message: '鉴权层：服务器拒绝凭据（HTTP ' + status + '）；核对权限和渠道' }); }
    if (!response.ok) { await response.body?.cancel(); return result({ result: 'failed', layer: status === 429 || status >= 500 ? 'availability' : 'protocol', httpStatus: status, message: '协议/服务层：模型目录请求返回 HTTP ' + status + '；核对 Base URL、服务状态和目录支持。重定向未跟随，未重试。' }); }
    if (!response.headers.get('content-type')?.includes('application/json')) { await response.body?.cancel(); return result({ result: 'failed', layer: 'protocol', httpStatus: status, message: '协议层：目录未返回 JSON；未将 HTML 或代理页面判为成功' }); }
    const reader = response.body?.getReader(); if (!reader) throw new Error('No body');
    const chunks: Uint8Array[] = []; let size = 0;
    try { while (true) { const chunk = await reader.read(); if (chunk.done) break; size += chunk.value.byteLength; if (size > 262144) throw new Error('Body limit'); chunks.push(chunk.value); } }
    finally { await reader.cancel().catch(() => {}); }
    const data: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!data || typeof data !== 'object' || !('data' in data) || !Array.isArray(data.data) || data.data.length > 200) throw new Error('Invalid model list');
    const ids = data.data.map(item => { if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !item.id.length || item.id.length > 200 || /[\r\n\0]/.test(item.id) || credential && item.id.includes(credential)) throw new Error('Invalid model ID'); return item.id as string; });
    if (new Set(ids).size !== ids.length) throw new Error('Duplicate ID');
    if ('has_more' in data && typeof data.has_more !== 'boolean') throw new Error('Invalid pagination flag');
    const partial = 'has_more' in data && data.has_more === true;
    return result({ result: 'passed', layer: 'protocol', httpStatus: status, models: ids, partial, message: '模型目录实际读取成功' + (partial ? '（当前分页）' : '') + '；生成、流式、工具、用量和缓存能力仍为 unknown，由后续适配器验证' });
  } catch {
    return result(signal.aborted ? { result: 'cancelled', layer: 'cancelled', message: '连接诊断已取消；未自动重试' } : controller.signal.aborted ? { result: 'failed', layer: 'address', message: '地址层：连接或读取超时；核对网络及超时配置，未自动重试' } : received ? { result: 'failed', layer: 'protocol', message: '协议层：JSON/模型 ID 无效、重复、超限或响应中断；请核对目录协议' } : { result: 'failed', layer: 'address', message: '地址层：DNS、TLS 或连接失败；核对 Base URL、证书和服务监听' });
  } finally { clearTimeout(timer); signal.removeEventListener('abort', cancel); }
}
import './system-trust.js';
