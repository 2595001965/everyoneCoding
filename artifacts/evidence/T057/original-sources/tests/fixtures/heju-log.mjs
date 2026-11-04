// Explicit synthetic supplier: real loopback POST/SSE and log GET. The fetch
// mapping exists only in this test process; no real supplier call is made.
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
export async function hejuLogFixture(g) {
  const originalFetch = globalThis.fetch, rows = [], seen = { modelRequests: 0, logRequests: 0 };
  let mode = 'available';
  const logs = createServer((req, res) => {
    seen.logRequests++;
    if (req.method !== 'GET' || req.url !== '/api/log/token' || req.headers.authorization !== 'Bearer ' + g.credential) { res.writeHead(401); res.end(); return; }
    if (mode === 'unavailable') { res.writeHead(503); res.end('synthetic private error'); return; }
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ success: true, data: rows }));
  });
  await new Promise(r => logs.listen(0, '127.0.0.1', r));
  const logAddress = 'http://127.0.0.1:' + logs.address().port;
  globalThis.fetch = async (url, init) => {
    if (String(url) === 'https://www.hejuapi.com/v1/chat/completions') {
      seen.modelRequests++;
      const response = await originalFetch(g.address + '/chat/completions', init);
      rows.push({ request_id: response.headers.get('x-oneapi-request-id'), model_name: JSON.parse(init.body).model, type: 2, created_at: Math.floor(Date.now() / 1000), prompt_tokens: 12, completion_tokens: 8, other: { cache_tokens: 4 }, content: 'synthetic private body' });
      return response;
    }
    if (String(url) === 'https://www.hejuapi.com/api/log/token') return originalFetch(logAddress + '/api/log/token', init);
    return originalFetch(url, init);
  };
  try {
    const directory = (await g.f.catalog.read()).directory;
    const current = directory.providers.find(p => p.id === g.f.providers[0].id);
    const provider = { ...current, enabled: true, configVersion: current.configVersion + 1, settings: { ...current.settings, baseUrl: 'https://www.hejuapi.com/v1' } };
    const model = { ...g.f.models[0], model: { ...g.f.models[0].model, configVersion: provider.configVersion } };
    await g.f.mutate({ action: 'save-provider', provider }); await g.f.mutate({ action: 'save-model', model });
    g.f.providers[0] = provider; g.f.models[0] = model;
    const rate = amount => ({ status: 'priced', unitTokens: 1000000, mode: 'graduated', tiers: [{ fromTokens: 0, amount }] });
    await g.f.mutate({ action: 'publish-price', id: randomUUID(), model: model.model, effectiveFrom: new Date().toISOString(), source: 'Synthetic per-category price; real supplier acceptance is separate', rules: { currency: 'USD', input: rate('0.1'), output: rate('0.5'), cacheRead: rate('0.01'), cacheWrite: rate('0.125') } });
    return { seen, setMode(value) { mode = value; }, async close() { globalThis.fetch = originalFetch; logs.closeAllConnections(); await new Promise(r => logs.close(r)); } };
  } catch (error) { globalThis.fetch = originalFetch; logs.closeAllConnections(); await new Promise(r => logs.close(r)); throw error; }
}
