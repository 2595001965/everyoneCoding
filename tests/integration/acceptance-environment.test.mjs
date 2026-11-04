import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { authorizedCheckEnvironment, generatedProcessEnvironment, withoutAcceptanceSecrets } from '../../tooling/acceptance-environment.mjs';

test('each real check receives only its required model credentials, never stale shell secrets', () => {
  const baseline = { PATH: process.env.PATH, EVERYONECODE_ANTHROPIC_KEY: 'old', T048_MODEL_KEY: 'old', CLOUD_TOKEN: 'old', EVERYONECODE_WORKFLOW_ENDPOINT: 'anthropic-messages' };
  const expected = { 'provider.openai': 2, 'provider.anthropic': 1, 'agent.tools': 3, 'memory.extraction': 1, 'skills.real': 1, 'workflow.model': 1, 'agents.real': 1, 'implementation.model': 1, 'api.model': 1, 'debug.model': 1 };
  for (const [check, count] of Object.entries(expected)) {
    const env = authorizedCheckEnvironment(baseline, check, { key: 'sentinel-only', baseUrl: 'https://example.invalid/v1' }, { chat: 'chat', responses: 'responses', anthropic: 'messages' });
    assert.equal(Object.values(env).filter(value => value === 'sentinel-only').length, count, check);
    assert.ok(!Object.values(env).includes('old'));
    assert.equal(env.EVERYONECODE_WORKFLOW_ENDPOINT, undefined);
    if (check === 'implementation.model') assert.equal(env.T038_MODEL_KEY, 'sentinel-only');
    if (check === 'api.model') assert.equal(env.T048_MODEL_KEY, 'sentinel-only');
  }
});

test('a real generated Node child has SDK/PATH but no model, cloud, npm, tracing or preload credentials', () => {
  const source = { ...process.env, T038_MODEL_KEY: 'sentinel-only', EVERYONECODE_OPENAI_CHAT_KEY: 'sentinel-only', NPM_TOKEN: 'sentinel-only', CUSTOM_SECRET: 'sentinel-only', AWS_ACCESS_KEY_ID: 'sentinel-only', NODE_OPTIONS: '--require missing-secret-preload', NODE_DEBUG: 'http', ANDROID_SDK_ROOT: 'C:/sdk' };
  const env = generatedProcessEnvironment(source, { VITE_API_URL: 'http://127.0.0.1:43138' });
  const result = spawnSync(process.execPath, ['-e', 'console.log(JSON.stringify(process.env))'], { env, encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, result.stderr);
  const inherited = JSON.parse(result.stdout);
  assert.ok(!Object.values(inherited).includes('sentinel-only'));
  assert.equal(inherited.ANDROID_SDK_ROOT, 'C:/sdk');
  assert.equal(inherited.VITE_API_URL, 'http://127.0.0.1:43138');
  assert.equal(inherited.NODE_OPTIONS, undefined);
  assert.throws(() => generatedProcessEnvironment(source, { T038_MODEL_KEY: 'sentinel-only' }));
  assert.equal(withoutAcceptanceSecrets({ t038_model_key: 'x', NORMAL: 'ok' }).NORMAL, 'ok');
});
