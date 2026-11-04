import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { serverFixture, send, hasResult } from '../fixtures/agent.mjs';
import { root, run } from '../../tooling/process.mjs';

test('external acceptance requires the post-call receipt; prompt echo and unfinished tools cannot pass', async () => {
  let mode = 'receipt';
  const f = await serverFixture(({ response, endpoint, body }) => {
    const messages = endpoint === 'openai-chat' ? body.messages : body.input;
    const proof = messages[0].content.match(/EveryoneCode-[a-f0-9-]+/)[0];
    if (!hasResult(body, endpoint)) {
      send(response, endpoint, { text: '', calls: [{ id: 'echo-call', name: 'echo', args: { value: mode === 'bad-arguments' ? 'wrong' : proof } }], complete: mode !== 'unfinished' });
    } else {
      const tool = endpoint === 'openai-chat' ? messages.find(m => m.role === 'tool').content : messages.find(m => m.type === 'function_call_output').output;
      const receipt = JSON.parse(tool).executionReceipt;
      assert.ok(!messages[0].content.includes(receipt));
      send(response, endpoint, { text: mode === 'prompt-echo' ? proof : receipt });
    }
  });
  await mkdir(resolve(root, 'artifacts/runtime'), { recursive: true });
  const directory = await mkdtemp(resolve(root, 'artifacts/runtime/T013-verifier-'));
  const env = { ...process.env };
  const secret = 'protocol-only-' + randomUUID();
  for (const prefix of ['EVERYONECODE_OPENAI_CHAT', 'EVERYONECODE_OPENAI_RESPONSES']) {
    env[prefix + '_BASE_URL'] = f.address; env[prefix + '_MODEL'] = 'fixture-model';
    env[prefix + '_KEY'] = secret; env[prefix + '_TOOLS_SUPPORTED'] = '1';
  }
  try {
    for (const scenario of ['receipt', 'prompt-echo', 'unfinished', 'bad-arguments']) {
      mode = scenario; const before = f.seen.length;
      const evidence = resolve(directory, scenario);
      const result = await run(process.execPath, ['tooling/verify-openai-external.mjs', '--strict'], { echo: false, timeout: 30000, env: { ...env, EVERYONECODE_TEST_EVIDENCE_DIR: evidence } });
      const summary = JSON.parse(await readFile(resolve(evidence, 'openai-external.json'), 'utf8'));
      assert.equal(result.exitCode, scenario === 'receipt' ? 0 : 1, result.output);
      assert.ok(summary.results.every(r => r.result === (scenario === 'receipt' ? 'passed' : 'failed')));
      assert.equal(f.seen.length - before, ['receipt', 'prompt-echo'].includes(scenario) ? 4 : 2);
      assert.ok(!JSON.stringify(summary).includes(secret)); assert.ok(!result.output.includes(secret));
      if (scenario === 'receipt') for (const record of summary.results) {
        assert.equal(record.calls.length, 2); assert.notEqual(record.calls[0].logicalRequestId, record.calls[1].logicalRequestId);
        const receipt = JSON.parse(await readFile(resolve(summary.evidence, record.toolReceipt), 'utf8'));
        assert.ok(record.calls[1].outcome.text.includes(receipt.result.executionReceipt));
      }
    }
    const before = f.seen.length;
    const invalid = await run(process.execPath, ['tooling/verify-openai-external.mjs', '--unknown'], { echo: false, env });
    assert.notEqual(invalid.exitCode, 0); assert.equal(f.seen.length, before);
    for (const prefix of ['EVERYONECODE_OPENAI_CHAT', 'EVERYONECODE_OPENAI_RESPONSES']) delete env[prefix + '_KEY'];
    const evidence = resolve(directory, 'unconfigured');
    const missing = await run(process.execPath, ['tooling/verify-openai-external.mjs', '--strict'], { echo: false, env: { ...env, EVERYONECODE_TEST_EVIDENCE_DIR: evidence } });
    assert.equal(missing.exitCode, 2); assert.equal(f.seen.length, before);
    const summary = JSON.parse(await readFile(resolve(evidence, 'openai-external.json'), 'utf8'));
    assert.ok(summary.results.every(r => r.result === 'not_run'));
  } finally { await f.close(); }
});
