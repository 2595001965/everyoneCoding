import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { frame } from '../fixtures/anthropic-sse.mjs';
import { root, run } from '../../tooling/process.mjs';

test('Anthropic external acceptance requires a fresh post-tool receipt and truthful cache usage', async () => {
  let mode = 'prompt-echo'; const seen = [];
  const server = createServer(async (req, res) => {
    let source = ''; for await (const chunk of req) source += chunk;
    const body = JSON.parse(source); seen.push(body);
    const proof = body.messages[0].content[0].text.match(/EveryoneCode-[a-f0-9-]+/)?.[0] ?? 'EveryoneCode';
    const result = body.messages.at(-1).content.find(block => block.type === 'tool_result');
    const usage = { input_tokens: 12, output_tokens: 1, cache_creation_input_tokens: 7, cache_read_input_tokens: 5, cache_creation: mode === 'bad-cache' ? { ephemeral_5m_input_tokens: 8 } : { ephemeral_5m_input_tokens: 3, ephemeral_1h_input_tokens: 4 } };
    let response = frame('message_start', { message: { id: 'msg-' + randomUUID(), type: 'message', role: 'assistant', content: [], stop_reason: null, ...(mode === 'missing-usage' ? {} : { usage }) } });
    if (!result) {
      response += frame('content_block_start', { index: 0, content_block: { type: 'tool_use', id: 'echo-call', name: 'echo', input: {} } });
      response += frame('content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify({ value: mode === 'bad-arguments' ? 'wrong' : proof }) } });
    } else {
      const receipt = mode === 'prompt-echo' ? proof : JSON.parse(result.content).executionReceipt;
      assert.ok(!body.messages[0].content[0].text.includes(receipt) || mode === 'prompt-echo');
      response += frame('content_block_start', { index: 0, content_block: { type: 'text', text: receipt } });
    }
    response += frame('content_block_stop', { index: 0 });
    response += frame('message_delta', { delta: { stop_reason: result ? 'end_turn' : 'tool_use' }, ...(mode === 'missing-usage' ? {} : { usage: { output_tokens: 8 } }) });
    if (mode !== 'unfinished') response += frame('message_stop');
    res.writeHead(200, { 'content-type': 'text/event-stream', 'request-id': 'req-' + randomUUID() }); res.end(response);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  await mkdir(resolve(root, 'artifacts/runtime'), { recursive: true });
  const directory = await mkdtemp(resolve(root, 'artifacts/runtime/T014-verifier-'));
  const secret = 'protocol-only-' + randomUUID();
  const env = { ...process.env, EVERYONECODE_ANTHROPIC_BASE_URL: 'http://127.0.0.1:' + server.address().port + '/v1', EVERYONECODE_ANTHROPIC_MODEL: 'fixture-model', EVERYONECODE_ANTHROPIC_KEY: secret, EVERYONECODE_ANTHROPIC_TOOLS_SUPPORTED: '1' };
  try {
    for (const scenario of ['prompt-echo', 'receipt', 'unfinished', 'bad-arguments', 'missing-usage', 'bad-cache']) {
      mode = scenario; const before = seen.length;
      const evidence = resolve(directory, scenario);
      const result = await run(process.execPath, ['tooling/verify-anthropic-external.mjs', '--strict'], { echo: false, timeout: 30000, env: { ...env, EVERYONECODE_TEST_EVIDENCE_DIR: evidence } });
      const summary = JSON.parse(await readFile(resolve(evidence, 'anthropic-external.json'), 'utf8'));
      assert.equal(result.exitCode, scenario === 'receipt' ? 0 : 1, scenario + ': ' + result.output);
      const record = summary.results[0]; assert.equal(record.result, scenario === 'receipt' ? 'passed' : 'failed');
      assert.equal(seen.length - before, ['prompt-echo', 'receipt'].includes(scenario) ? 2 : 1, scenario);
      assert.ok(!JSON.stringify(summary).includes(secret)); assert.ok(!result.output.includes(secret));
      if (scenario === 'receipt') {
        assert.equal(record.calls.length, 2); assert.notEqual(record.calls[0].logicalRequestId, record.calls[1].logicalRequestId);
        const receipt = JSON.parse(await readFile(resolve(summary.evidence, record.toolReceipt), 'utf8'));
        assert.equal(record.calls[1].outcome.text, receipt.result.executionReceipt);
        assert.notEqual(record.calls[0].attempts[0].id, record.calls[1].attempts[0].id);
      }
    }
    const before = seen.length;
    const invalid = await run(process.execPath, ['tooling/verify-anthropic-external.mjs', '--unknown'], { echo: false, env });
    assert.notEqual(invalid.exitCode, 0); assert.equal(seen.length, before);
    delete env.EVERYONECODE_ANTHROPIC_KEY;
    const evidence = resolve(directory, 'unconfigured');
    const missing = await run(process.execPath, ['tooling/verify-anthropic-external.mjs', '--strict'], { echo: false, env: { ...env, EVERYONECODE_TEST_EVIDENCE_DIR: evidence } });
    assert.equal(missing.exitCode, 2); assert.equal(seen.length, before);
    assert.equal(JSON.parse(await readFile(resolve(evidence, 'anthropic-external.json'), 'utf8')).results[0].result, 'not_run');
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});
