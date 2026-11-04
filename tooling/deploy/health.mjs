import { parseHealth } from '../../packages/engineering/dist/index.js';
import { poolFor, databaseReadiness, reconcile } from './database.mjs';
import { loadScope } from '../release/scope.mjs';

async function boundedJson(response) {
  let bytes = 0; const chunks = [];
  for await (const chunk of response.body) { bytes += chunk.length; if (bytes > 65536) throw Error('Health response too large'); chunks.push(chunk); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
export async function platformHealth(profile) {
  const checks = [];
  for (const [name, url] of [
    ['api-live', profile.apiOrigin + '/health/live'], ['api-account-ready', profile.apiOrigin + '/health/ready'],
    ['portal-live', profile.portalOrigin + '/health/live'], ['portal-api-proxy', profile.portalOrigin + '/api/health/ready']
  ]) {
    try {
      const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(8000) });
      const body = await boundedJson(response);
      // A generic HTTP 200, SPA fallback or malformed JSON is not a health signal.
      const passed = response.status === 200 && (name === 'portal-live' ? body.service === 'portal-static' && body.result === 'passed' :
        parseHealth(body).service === 'platform-api' && body.readiness === 'ready');
      checks.push({ name, result: passed ? 'passed' : 'failed', httpStatus: response.status });
    } catch { checks.push({ name, result: 'failed', recovery: '检查本环境服务、端口、迁移及代理；不会自动重启或重发模型请求。' }); }
  }
  return { result: checks.every(c => c.result === 'passed') ? 'passed' : 'failed', checks };
}
export async function deploymentHealth(profile, env = process.env) {
  const http = await platformHealth(profile); const checks = [...http.checks];
  const pool = poolFor(env.PLATFORM_DATABASE_URL);
  try {
    const ready = await databaseReadiness(pool); checks.push(...ready.checks);
    if (ready.result === 'passed') checks.push({ name: 'ledger-reconciliation', ...await reconcile(pool) });
  } catch { checks.push({ name: 'database', result: 'failed', recovery: '检查数据库连接、权限和完整迁移；连接参数不会输出。' }); }
  finally { await pool.end(); }
  const scope = await loadScope();
  const suspendedChecks = [{ name: 'Apple-Runner', result: 'not_run', disposition: 'suspended', scopeId: scope.id, reason: scope.resumeCondition }];
  return { schemaVersion: 1, environment: profile.environment,
    result: checks.some(c => c.result === 'failed') ? 'failed' : checks.some(c => c.result === 'not_run') ? 'incomplete' : 'passed',
    checks, suspendedChecks, scopeId: scope.id, releaseReady: false, nativeBuildVerified: false };
}
