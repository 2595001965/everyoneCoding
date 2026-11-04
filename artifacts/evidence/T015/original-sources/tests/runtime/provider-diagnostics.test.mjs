import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { diagnoseProvider } from '../../packages/providers/dist/diagnostics.js';
import { createStableId } from '../../packages/domain/dist/index.js';
const identityId = createStableId();
function provider(url, authentication = 'none', timeoutMs = 1000) { const id = createStableId(); return { schemaVersion: 1, ref: { identityId, projectId: null, kind: 'provider', stableId: id, version: 1 }, name: '协议诊断样本', source: 'direct', endpointTypes: ['openai-chat'], configVersion: 1, settings: { schemaVersion: 1, baseUrl: url, authentication, timeoutMs, retries: 3, parameters: {} } }; }
test('actual HTTP diagnostics classify authentication, protocol, redirect, truncation, timeout and cancellation without asserting model capabilities', async () => {
  let mode = 'valid'; let auth; let count = 0; let forwarded = 0;
  const target = createServer((_req, res) => { forwarded++; res.end('{}'); }); await new Promise(r => target.listen(0, '127.0.0.1', r));
  const server = createServer((req, res) => { count++; auth = req.headers.authorization ?? req.headers['x-api-key'];
    if (mode === 'wait') return;
    if (mode === 'unauthorized') { res.writeHead(401); return res.end('private echoed body'); }
    if (mode === 'redirect') { res.writeHead(302, { location: 'http://127.0.0.1:' + target.address().port }); return res.end(); }
    if (mode === 'html') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<h1>login</h1>'); }
    res.writeHead(200, { 'content-type': 'application/json' });
    if (mode === 'partial-stream') { res.flushHeaders(); return res.write('{'); }
    if (mode === 'bad') return res.end('{invalid');
    if (mode === 'duplicate') return res.end(JSON.stringify({ data: [{ id: 'same' }, { id: 'same' }] }));
    if (mode === 'large') return res.end(' '.repeat(262145));
    if (mode === 'echo-key') return res.end(JSON.stringify({ data: [{ id: 'test-secret' }] }));
    res.end(JSON.stringify({ data: [{ id: 'same-model', object: 'model' }], has_more: mode === 'paginated' }));
  }); await new Promise(r => server.listen(0, '127.0.0.1', r)); const url = 'http://127.0.0.1:' + server.address().port + '/v1';
  try {
    const good = await diagnoseProvider(provider(url, 'bearer'), 'test-secret', new AbortController().signal); assert.equal(good.result, 'passed'); assert.equal(auth, 'Bearer test-secret'); assert.deepEqual(good.models, ['same-model']); assert.equal(good.capabilities.tools, 'unknown');
    mode = 'paginated'; assert.equal((await diagnoseProvider(provider(url), undefined, new AbortController().signal)).partial, true);
    const n = count; assert.equal((await diagnoseProvider(provider(url, 'bearer'), undefined, new AbortController().signal)).layer, 'authentication'); assert.equal(count, n);
    assert.equal((await diagnoseProvider(provider(url, 'api-key'), 'test-secret', new AbortController().signal)).result, 'passed'); assert.equal(auth, 'test-secret');
    mode = 'unauthorized'; const unauthorized = await diagnoseProvider(provider(url), undefined, new AbortController().signal); assert.equal(unauthorized.layer, 'authentication'); assert.ok(!JSON.stringify(unauthorized).includes('private echoed'));
    for (mode of ['redirect', 'html', 'bad', 'duplicate', 'large', 'echo-key']) { const result = await diagnoseProvider(provider(url), 'test-secret', new AbortController().signal); assert.equal(result.result, 'failed', mode); assert.equal(result.layer, 'protocol', mode); } assert.equal(forwarded, 0);
    for (mode of ['wait', 'partial-stream']) { const before = count; const result = await diagnoseProvider(provider(url, 'none', 100), undefined, new AbortController().signal); assert.equal(result.layer, 'address'); assert.match(result.message, /超时/); assert.equal(count, before + 1); }
    mode = 'wait'; const controller = new AbortController(); const pending = diagnoseProvider(provider(url), undefined, controller.signal); setTimeout(() => controller.abort(), 50); assert.equal((await pending).result, 'cancelled');
    server.closeAllConnections(); await new Promise(r => server.close(r)); const unavailable = await diagnoseProvider(provider(url), undefined, new AbortController().signal); assert.equal(unavailable.layer, 'address');
  } finally { server.closeAllConnections(); if (server.listening) await new Promise(r => server.close(r)); target.closeAllConnections(); await new Promise(r => target.close(r)); }
});
