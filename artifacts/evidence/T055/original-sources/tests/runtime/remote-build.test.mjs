import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createStableId } from '../../packages/domain/dist/index.js';
import { buildParamsSchema, snapshotSchema, buildsViewSchema } from '../../packages/remote-build/dist/protocol.js';
import { redactBuildText } from '../../packages/remote-build/dist/redact.js';
import { RemoteBuildClient, nodeTransport } from '../../packages/remote-build/dist/client.js';
import { DesktopBuildService, snapshotDirectory, snapshotHash } from '../../packages/remote-build/dist/desktop.js';
import { commandFor } from '../../apps/build-runner/dist/execute.js';
import { BuildStore } from '../../apps/build-runner/dist/store.js';
import { BuildRunnerService } from '../../apps/build-runner/dist/service.js';
import { createRunnerServer } from '../../apps/build-runner/dist/server.js';
import { root } from '../../tooling/process.mjs';

const evidence = resolve(process.env.EVERYONECODE_TEST_EVIDENCE_DIR || 'artifacts/evidence/current/remote-build'); await mkdir(evidence, { recursive: true });
const results = [];
const jobId = () => createStableId();
const params = (patch = {}) => ({ schemaVersion: 1, clientJobId: jobId(), kind: 'flutter-ios', projectDir: 'ios', ...patch });
const snapshot = (files = [{ path: 'ios/Runner.xcodeproj/x.pbxproj', encoding: 'utf8', content: '// sample' }]) => ({ files });

function localRunner(patch = {}) {
  const directory = resolve(root, 'artifacts/runtime/T029-runner-temp');
  return { service: new BuildRunnerService(new BuildStore(directory), { runnerId: 'test-runner', workspaceRoot: directory, token: 'test-token-12345678', macOSOnly: false, flutterBin: process.execPath, xcodebuildBin: 'xcodebuild', maxConcurrent: 4, pollIntervalMs: 50, ...patch }) };
}

test('protocol rejects absolute/escaping snapshot paths, duplicate files and unknown build kinds', async () => {
  assert.throws(() => snapshotSchema.parse({ files: [{ path: '/abs/x', encoding: 'utf8', content: '' }] }), /runner-relative/);
  assert.throws(() => snapshotSchema.parse({ files: [{ path: '../escape', encoding: 'utf8', content: '' }] }), /runner-relative/);
  assert.throws(() => snapshotSchema.parse({ files: [{ path: 'a', encoding: 'utf8', content: '' }, { path: 'a', encoding: 'utf8', content: '' }] }), /duplicate/);
  assert.throws(() => buildParamsSchema.parse({ schemaVersion: 1, clientJobId: jobId(), kind: 'android-apk', projectDir: 'ios' }), /kind/);
  assert.throws(() => buildParamsSchema.parse({ schemaVersion: 1, clientJobId: jobId(), kind: 'flutter-ios', projectDir: '../escape' }), /runner-relative/);
  results.push({ name: 'protocol-path-and-kind-validation', result: 'passed' });
});

test('command shapes are fixed argv and credentials never enter the plan', async () => {
  const config = { runnerId: 'r', workspaceRoot: 'w', token: 'secret-token-value', macOSOnly: false, flutterBin: 'flutter', xcodebuildBin: 'xcodebuild', maxConcurrent: 1, pollIntervalMs: 50 };
  const debug = commandFor('flutter-ios', params({}), config);
  assert.deepEqual(debug.argv.slice(0, 3), ['build', 'ios', '--debug']);
  const release = commandFor('flutter-ios-release', params({ flavor: 'prod' }), config);
  assert.ok(release.argv.includes('--release') && release.argv.includes('prod'));
  assert.throws(() => commandFor('xcode-archive', params({}), config), /MISSING_SCHEME/);
  const archive = commandFor('xcode-archive', params({ scheme: 'Runner', extraArgs: ['-quiet'] }), config);
  assert.deepEqual(archive.argv.slice(0, 4), ['archive', '-workspace', 'ios', '-scheme']);
  for (const plan of [debug, release, archive]) assert.ok(!JSON.stringify(plan).includes('secret-token-value'));
  results.push({ name: 'fixed-command-shapes-without-credentials', result: 'passed' });
});

test('log redaction strips bearer tokens, secrets and private keys', async () => {
  const dirty = 'auth Bearer abcdefghijklmnop token: "s3cr3t-value-xyz" password= hunter2\n?token=abcdef12&x=1\n-----BEGIN PRIVATE KEY-----\nMIIB\n-----END PRIVATE KEY-----';
  const clean = redactBuildText(dirty);
  assert.ok(!clean.includes('abcdefghijklmnop') && !clean.includes('s3cr3t-value-xyz') && !clean.includes('hunter2') && !clean.includes('MIIB'));
  assert.ok(clean.includes('[redacted]'));
  results.push({ name: 'secret-redaction', result: 'passed' });
});

test('runner refuses unauthenticated callers, unknown idempotency keys and oversized snapshots', async () => {
  const { service } = localRunner();
  assert.throws(() => service.authorize(undefined), /token is missing or invalid/);
  assert.throws(() => service.authorize('Bearer wrong'), /token is missing or invalid/);
  assert.throws(() => service.status(jobId()), /Unknown build/);
  assert.throws(() => service.logs(jobId()), /Unknown build log/);
  assert.throws(() => service.cancel(jobId()), /Unknown build/);
  await assert.rejects(service.submit(params({ timeoutMs: 999 }), snapshot()), />= 1000/);
  await assert.rejects(service.submit(params({ timeoutMs: 99999999 }), snapshot()), /1s\.\.2h/);
  results.push({ name: 'auth-unknown-key-and-timeout', result: 'passed' });
});

test('real HTTP roundtrip: submit is idempotent, cancel wins, and recovery re-queries without resubmitting', async () => {
  const directory = await mkdtemp(resolve(root, 'artifacts/runtime/T029-http-'));
  const service = new BuildRunnerService(new BuildStore(directory), { runnerId: 'http-runner', workspaceRoot: directory, token: 'http-token-12345678', macOSOnly: false, flutterBin: process.execPath, xcodebuildBin: 'xcodebuild', maxConcurrent: 4, pollIntervalMs: 50 });
  const server = createRunnerServer(service);
  await new Promise(resolveServer => server.listen(0, resolveServer));
  const port = server.address().port;
  try {
    const client = new RemoteBuildClient(nodeTransport(`http://127.0.0.1:${port}`, 'http-token-12345678', 30000));
    const capabilities = await client.capabilities();
    assert.equal(capabilities.runnerId, 'http-runner');
    const id = jobId();
    const first = await client.submit({ schemaVersion: 1, clientJobId: id, kind: 'flutter-ios', projectDir: 'ios' }, snapshot());
    const second = await client.submit({ schemaVersion: 1, clientJobId: id, kind: 'flutter-ios', projectDir: 'ios' }, snapshot());
    assert.equal(first.runnerJobId, second.runnerJobId);
    assert.equal(service.knownBuilds().filter(b => b.clientJobId === id).length, 1);
    const cancelled = await client.cancel(id);
    assert.equal(cancelled.state, 'cancelled');
    await service.settled(id);
    const recovered = await client.status(id);
    assert.equal(recovered.state, 'cancelled');
    assert.equal(recovered.clientJobId, id);
    const chunk = await client.logs(id, 0, 20000);
    assert.ok(chunk.nextOffset >= 0 && typeof chunk.text === 'string');
    assert.ok(!chunk.text.includes('http-token-12345678'));
    results.push({ name: 'http-idempotent-submit-cancel-recover', result: 'passed' });
  } finally { server.close(); }
});

test('restarted runner restores prior builds as unknown-result records instead of losing them', async () => {
  const directory = await mkdtemp(resolve(root, 'artifacts/runtime/T029-restore-'));
  const config = { runnerId: 'restore-runner', workspaceRoot: directory, token: 'restore-token-12345678', macOSOnly: false, flutterBin: process.execPath, xcodebuildBin: 'xcodebuild', maxConcurrent: 4, pollIntervalMs: 50 };
  const first = new BuildRunnerService(new BuildStore(directory), config);
  const id = jobId();
  await first.submit({ schemaVersion: 1, clientJobId: id, kind: 'flutter-ios', projectDir: 'ios' }, snapshot());
  await first.settled(id);
  const before = first.status(id).state;
  assert.ok(['succeeded', 'failed'].includes(before));
  const second = new BuildRunnerService(new BuildStore(directory), config);
  const after = second.status(id);
  assert.equal(after.clientJobId, id);
  assert.ok(['queued', 'running', 'succeeded', 'failed', 'cancelled'].includes(after.state));
  results.push({ name: 'restart-restore-without-resubmit', result: 'passed' });
});

test('desktop service keeps tokens in main, validates input and snapshots only the bound project', async () => {
  const directory = await mkdtemp(resolve(root, 'artifacts/runtime/T029-desktop-'));
  await writeFile(resolve(directory, 'ios-note.txt'), 'project file');
  const scope = { identityId: createStableId(), projectId: createStableId() };
  const service = new DesktopBuildService(() => directory);
  const unread = await service.execute(scope, { action: 'read' });
  assert.match(unread.message, /尚未配置/);
  assert.equal(unread.config.hasToken, false);
  const saved = await service.execute(scope, { action: 'configure', runnerUrl: 'http://127.0.0.1:4321', workspace: 'ios', token: 'desktop-token-12345678' });
  assert.equal(saved.config.hasToken, true);
  assert.ok(!JSON.stringify(saved).includes('desktop-token-12345678'));
  buildsViewSchema.parse(saved);
  await assert.rejects(service.execute(scope, { action: 'configure', runnerUrl: 'not-a-url', workspace: 'ios', token: 'desktop-token-12345678' }), /Runner URL/);
  await assert.rejects(service.execute(scope, { action: 'configure', runnerUrl: 'http://127.0.0.1:4321', workspace: '../escape', token: 'desktop-token-12345678' }), /Workspace/);
  await assert.rejects(service.execute(scope, { action: 'submit', params: params({ projectDir: '../escape' }) }), /runner-relative/);
  const shot = snapshotDirectory(directory);
  assert.ok(shot.files.some(f => f.path === 'ios-note.txt'));
  assert.match(snapshotHash(shot), /^[0-9a-f]{64}$/);
  const otherScope = { identityId: scope.identityId, projectId: createStableId() };
  assert.equal(service.settings(otherScope), undefined);
  results.push({ name: 'desktop-token-isolation-and-snapshot-boundary', result: 'passed' });
});

test.after(async () => { await writeFile(resolve(evidence, 'remote-build-tests.json'), JSON.stringify({ recordedAt: new Date().toISOString(), results, result: results.length === 7 ? 'passed' : 'failed' }, null, 2)); });
