import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

// Local synthetic HTTP/CLI audit only. It must never access the real supplier.
const dir = dirname(fileURLToPath(import.meta.url)), root = resolve(dir, '../../../../..');
const key = 'synthetic-log-fixture-key', privateMarker = 'DO_NOT_KEEP_PRIVATE_FIXTURE_CONTENT';
const expected = { requestId: 'fixture-exact-request', modelId: 'fixture-only-model' };
const row = { request_id: expected.requestId, model_name: expected.modelId, type: 2, prompt_tokens: 90, completion_tokens: 43, other: '{}' };
const requests = [];
const server = createServer((req, res) => {
  requests.push({ path: req.url, method: req.method, syntheticAuthorizationMatched: req.headers.authorization === 'Bearer ' + key });
  if (req.url === '/redirect') { res.writeHead(302, { location: address + '/unexpected-redirect-target' }); res.end(); return; }
  if (req.url === '/unavailable') { res.writeHead(503); res.end(privateMarker); return; }
  res.setHeader('content-type', 'application/json');
  if (req.url === '/found') res.end(JSON.stringify({ success: true, data: [{ ...row, request_id: 'neighbor-request', content: privateMarker }, { ...row, username: privateMarker, content: privateMarker, ip: privateMarker }] }));
  else if (req.url === '/ambiguous') res.end(JSON.stringify({ success: true, data: [row, row] }));
  else { res.writeHead(500); res.end(privateMarker); }
});
await new Promise(accept => server.listen(0, '127.0.0.1', accept));
const address = 'http://127.0.0.1:' + server.address().port;
const bootstrap = resolve(dir, 'synthetic-transport.mjs');
await writeFile(bootstrap, `// Synthetic local audit, never installed in product or real verification.\nconst original = globalThis.fetch;\nglobalThis.fetch = async (url, options) => {\n  if (String(url) !== 'https://www.hejuapi.com/api/log/token' || options?.method !== 'GET') throw new Error('FIXTURE_UNEXPECTED_TARGET');\n  return original(process.env.EVERYONECODE_LOG_FIXTURE_URL, options);\n};\n`);
const config = JSON.parse(await readFile(resolve(root, 'artifacts/evidence/T055/authorized-channels.platform-chat.json'), 'utf8'));
for (const channel of config) { channel.modelId = expected.modelId; channel.keyEnvironment = 'EVERYONECODE_LOG_FIXTURE_KEY'; channel.price.source = 'Synthetic loopback log inspection fixture; never supplier acceptance'; }
const configPath = resolve(dir, 'synthetic-config.json');
await writeFile(configPath, JSON.stringify(config, null, 2) + '\n');

const checks = [];
try {
  for (const scenario of ['found', 'ambiguous', 'redirect', 'unavailable', 'invalid-options']) {
    const cwd = resolve(dir, 'local-cli', scenario); await mkdir(cwd, { recursive: true });
    const start = requests.length;
    const args = ['--import', pathToFileURL(bootstrap).href, resolve(root, 'tooling/inspect-gateway-provider-usage.mjs'), '--config', configPath, '--request-id', expected.requestId];
    if (scenario === 'invalid-options') args.push('--url', 'https://other.invalid');
    const child = spawn(process.execPath, args, { cwd, env: { ...process.env, EVERYONECODE_HEJU_VERIFY_KEY: '', EVERYONECODE_LOG_FIXTURE_KEY: key, EVERYONECODE_LOG_FIXTURE_URL: address + '/' + scenario }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; }); child.stderr.on('data', chunk => { stderr += chunk; });
    const timeout = setTimeout(() => child.kill(), 30000);
    const code = await new Promise((accept, reject) => { child.on('error', reject); child.on('close', accept); }).finally(() => clearTimeout(timeout));
    assert.equal(stderr, '');
    assert.ok(!stdout.includes(privateMarker) && !stdout.includes(key));
    const result = JSON.parse(stdout.trim());
    const persistedText = await readFile(resolve(result.directory, 'provider-usage.json'), 'utf8');
    const persisted = JSON.parse(persistedText);
    assert.ok(!persistedText.includes(privateMarker) && !persistedText.includes(key));
    assert.equal(persisted.settlementEligible, false); assert.equal(persisted.inferredCounters, false);
    assert.equal(persisted.preflight.modelInvocations, 0); assert.equal(persisted.preflight.ledgerWrites, 0); assert.equal(persisted.preflight.credentialPrompts, 0);
    const seen = requests.slice(start);
    assert.equal(seen.length, scenario === 'invalid-options' ? 0 : 1);
    assert.ok(seen.every(item => item.method === 'GET' && item.syntheticAuthorizationMatched && item.path === '/' + scenario));
    if (scenario === 'found') {
      assert.equal(code, 0); assert.equal(persisted.result, 'found');
      assert.deepEqual(persisted.counters, [{ path: 'prompt_tokens', value: 90 }, { path: 'completion_tokens', value: 43 }]);
    } else {
      assert.equal(code, 1); assert.equal(persisted.result, 'rejected');
      assert.equal(persisted.code, { ambiguous: 'AMBIGUOUS_REQUEST_ID', redirect: 'SUPPLIER_LOG_QUERY_FAILED', unavailable: 'SUPPLIER_HTTP_ERROR', 'invalid-options': 'INVALID_CONFIGURATION' }[scenario]);
    }
    checks.push({ scenario, result: 'passed', childExitCode: code, fixtureHttpRequests: seen.length, providerRequests: 0, modelInvocations: 0, ledgerWrites: 0, artifact: resolve(result.directory, 'provider-usage.json') });
  }
  assert.equal(requests.length, 4); assert.ok(!requests.some(item => item.path === '/unexpected-redirect-target'));
  await writeFile(resolve(dir, 'cli-http-audit.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: 'passed', scope: 'Synthetic local HTTP/real CLI audit only; not Heju acceptance', checks, fixtureHttpRequests: requests.length, providerRequests: 0, modelInvocations: 0, ledgerWrites: 0, noRetriesOrRedirects: true, missingCacheCountersKeptAbsent: true, noPrivateBodyOrCredentialPersisted: true }, null, 2) + '\n');
  console.log(JSON.stringify({ result: 'passed', checks: checks.length, fixtureHttpRequests: requests.length, supplierRequests: 0, modelInvocations: 0, ledgerWrites: 0 }));
} finally { await new Promise(accept => server.close(accept)); server.closeAllConnections(); }
