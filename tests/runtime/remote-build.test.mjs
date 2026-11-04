import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, symlink, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createStableId } from '../../packages/domain/dist/index.js';
import { buildParamsSchema, snapshotSchema } from '../../packages/remote-build/dist/protocol.js';
import { redactBuildText } from '../../packages/remote-build/dist/redact.js';
import { RemoteBuildClient, nodeTransport, runnerUrl, downloadArtifact } from '../../packages/remote-build/dist/client.js';
import { DesktopBuildService, snapshotDirectory, snapshotHash } from '../../packages/remote-build/dist/desktop.js';
import { commandFor } from '../../apps/build-runner/dist/execute.js';
import { BuildStore } from '../../apps/build-runner/dist/store.js';
import { BuildRunnerService } from '../../apps/build-runner/dist/service.js';
import { createRunnerServer, runnerConfigFromEnv } from '../fixtures/historical-runner-protocol.mjs';
const evidence = resolve(process.env.EVERYONECODE_TEST_EVIDENCE_DIR || 'artifacts/evidence/current/remote-build'); await mkdir(evidence, { recursive: true });
const results = []; const token = 'protocol-test-token-12345678';
const params = (patch = {}) => ({ schemaVersion: 1, clientJobId: createStableId(), kind: 'flutter-ios-release', projectDir: '.', ...patch });
// This executable protocol fixture is Node, not Flutter/iOS. Its bytes never count as an Apple artifact.
const script = `const fs = require('node:fs'); const cp = require('node:child_process');
const mode = fs.readFileSync('mode.txt','utf8');
console.log('fixture operatingSystem=' + process.platform);
process.stdout.write('Bearer protocol-test-'); setTimeout(()=>console.log('token-12345678'),10);
console.log('-----BEGIN PRIVATE KEY-----'); console.log('PRIVATE-BODY-NEVER-PERSIST'); console.log('-----END PRIVATE KEY-----');
console.log('runner-token-inherited=' + Boolean(process.env.BUILD_RUNNER_TOKEN));
if(mode==='hold') { const child=cp.spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'}); console.log('descendant=' + child.pid); setInterval(()=>{},1000); }
else if(mode==='fail') setTimeout(()=>process.exit(19),50);
else if(mode==='missing') setTimeout(()=>process.exit(0),50);
else { fs.unlinkSync('build'); fs.mkdirSync('build/ios/ipa',{recursive:true}); fs.writeFileSync('build/ios/ipa/protocol-fixture.ipa','LOCAL NODE PROTOCOL FIXTURE; NOT AN IOS BUILD'); setTimeout(()=>process.exit(0),50); }
`;
const snapshot = (mode = 'success') => ({ files: [{ path: 'build', encoding: 'utf8', content: script }, { path: 'mode.txt', encoding: 'utf8', content: mode }] });
async function fixture(patch = {}) {
  const directory = await mkdtemp(resolve(tmpdir(), 'T029-runner-'));
  const config = { runnerId: 'protocol-fixture', workspaceRoot: directory, token, macOSOnly: false, flutterBin: process.execPath, xcodebuildBin: process.execPath, maxConcurrent: 2, pollIntervalMs: 50, ...patch };
  const store = new BuildStore(directory); const service = new BuildRunnerService(store, config); return { directory, config, store, service };
}
async function httpFixture(patch = {}) {
  const value = await fixture(patch); const server = createRunnerServer(value.service); await new Promise(r => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}`; const client = new RemoteBuildClient(nodeTransport(url, token));
  return { ...value, url, client, server, async close() { server.closeAllConnections(); await new Promise(r => server.close(r)); value.service.close(); } };
}
async function waitLog(service, id, pattern) { for (let i = 0; i < 200; i++) { const log = service.logs(id).text; if (pattern.test(log)) return log; await new Promise(r => setTimeout(r, 25)); } throw new Error('Expected live process log'); }
function passed(name) { results.push({ name, result: 'passed', nativeApple: false }); }

test('strict snapshot paths, aliases, sensitive paths, budget and argv reject untrusted parameters', () => {
  for (const path of ['/abs/x', '../escape', 'a/../b', 'a\\b', 'a//b', 'A:relative', '.', '.env.local', 'keys/sign.p12']) assert.throws(() => snapshotSchema.parse({ files: [{ path, encoding: 'utf8', content: '' }] }));
  assert.throws(() => snapshotSchema.parse({ files: [{ path: 'A', encoding: 'utf8', content: '' }, { path: 'a', encoding: 'utf8', content: '' }] }), /duplicate/);
  assert.throws(() => snapshotSchema.parse({ files: [{ path: 'x', encoding: 'base64', content: '***' }] }), /base64/);
  assert.throws(() => buildParamsSchema.parse(params({ extraArgs: ['--output=/outside'] })));
  assert.throws(() => buildParamsSchema.parse(params({ kind: 'android-apk' })));
  passed('runtime-input-and-snapshot-credential-boundaries');
});
test('fixed tool plans distinguish simulator, signed IPA and Xcode archive', async () => {
  const { config, service } = await fixture();
  try {
    assert.deepEqual(commandFor('flutter-ios', params({ kind: 'flutter-ios' }), config).argv, ['build', 'ios', '--simulator', '--debug']);
    assert.deepEqual(commandFor('flutter-ios-release', params(), config).argv, ['build', 'ipa', '--release', '--export-method', 'development']);
    const archive = commandFor('xcode-archive', params({ projectDir: 'ios/Runner.xcworkspace', scheme: 'Runner', extraArgs: ['-quiet'] }), config);
    assert.deepEqual(archive.argv.slice(0, 4), ['archive', '-workspace', 'ios/Runner.xcworkspace', '-scheme']);
    assert.ok(!archive.argv.includes('-exportMethod')); assert.throws(() => commandFor('xcode-archive', params(), config), /MISSING_SCHEME/);
    assert.throws(() => commandFor('flutter-ios', params({ extraArgs: ['-quiet'] }), config), /INVALID_FLUTTER/);
    assert.ok(!JSON.stringify(archive).includes(token)); passed('reviewed-build-target-command-plans');
  } finally { service.close(); }
});
test('real HTTP authenticates every route and reports absent macOS capability truthfully', async () => {
  const f = await httpFixture();
  try {
    for (const path of ['/v1/capabilities', `/v1/builds/${createStableId()}`, `/v1/builds/${createStableId()}/logs`]) assert.equal((await fetch(f.url + path)).status, 401);
    const caps = await f.client.capabilities(); if (process.platform !== 'darwin') assert.deepEqual(caps.kinds, []);
    const secure = await fixture({ macOSOnly: true });
    try { if (process.platform !== 'darwin') { const p = params(); await secure.service.submit(p, snapshot()); await secure.service.settled(p.clientJobId); assert.equal(secure.service.status(p.clientJobId).error.code, 'UNSUPPORTED_PLATFORM'); } } finally { secure.service.close(); }
    assert.throws(() => runnerUrl('http://runner.example.com'), /HTTPS/); assert.throws(() => runnerUrl('https://user:pass@example.com')); assert.throws(() => runnerUrl('https://example.com?token=x'));
    const old = process.env.BUILD_RUNNER_TOKEN; delete process.env.BUILD_RUNNER_TOKEN; try { assert.throws(runnerConfigFromEnv, /no default credential/); } finally { if (old !== undefined) process.env.BUILD_RUNNER_TOKEN = old; }
    passed('authenticated-real-HTTP-and-production-macOS-guard');
  } finally { await f.close(); }
});
test('one idempotency key executes once; conflicting content is rejected before a second execution', async () => {
  const f = await httpFixture();
  try {
    const p = params(); const answers = await Promise.all([f.client.submit(p, snapshot()), f.client.submit(p, snapshot())]);
    assert.equal(answers[0].runnerJobId, answers[1].runnerJobId); assert.equal(f.service.knownBuilds().length, 1);
    assert.equal((await f.client.submit(p, { files: snapshot().files.reverse() })).runnerJobId, answers[0].runnerJobId);
    await assert.rejects(f.client.submit(p, snapshot('fail')), /Idempotency/);
    await f.service.settled(p.clientJobId); const done = await f.client.status(p.clientJobId); assert.equal(done.state, 'succeeded'); assert.equal(done.artifacts.length, 1);
    const artifact = done.artifacts[0]; const bytes = await downloadArtifact(f.url, token, p.clientJobId, artifact); assert.match(bytes.toString(), /NOT AN IOS BUILD/);
    await assert.rejects(downloadArtifact(f.url, token, p.clientJobId, { ...artifact, sha256: '0'.repeat(64) }), /mismatch/);
    await writeFile(f.service.artifactPath(p.clientJobId, artifact.name), 'tampered'); await assert.rejects(downloadArtifact(f.url, token, p.clientJobId, artifact), /409/);
    passed('idempotent-process-execution-artifact-download-and-tamper-rejection');
  } finally { await f.close(); }
});
test('nonzero exit and zero-exit missing output both fail without a publishable artifact', async () => {
  const f = await fixture();
  try { for (const mode of ['fail', 'missing']) { const p = params(); await f.service.submit(p, snapshot(mode)); await f.service.settled(p.clientJobId); const status = f.service.status(p.clientJobId); assert.equal(status.state, 'failed'); assert.equal(status.artifacts.length, 0); assert.equal(status.error.code, mode === 'fail' ? 'BUILD_FAILED' : 'MISSING_ARTIFACT'); } passed('actual-nonzero-and-missing-artifact-failures'); } finally { f.service.close(); }
});
test('cancel and timeout terminate a live process tree; capacity and terminal states remain consistent', async () => {
  const f = await fixture({ maxConcurrent: 1 });
  try {
    for (const timed of [false, true]) {
      const p = params(timed ? { timeoutMs: 1500 } : {}); await f.service.submit(p, snapshot('hold')); const log = await waitLog(f.service, p.clientJobId, /descendant=\d+/); const pid = Number(log.match(/descendant=(\d+)/)[1]);
      await assert.rejects(f.service.submit(params(), snapshot()), /capacity/); if (!timed) f.service.cancel(p.clientJobId);
      await f.service.settled(p.clientJobId); const status = f.service.status(p.clientJobId); assert.equal(status.state, timed ? 'failed' : 'cancelled'); if (timed) assert.equal(status.error.code, 'TIMEOUT'); assert.equal(status.artifacts.length, 0);
      for (let i = 0; i < 100; i++) { try { process.kill(pid, 0); await new Promise(r => setTimeout(r, 25)); } catch { break; } }
      assert.throws(() => process.kill(pid, 0));
    }
    passed('live-process-tree-cancel-timeout-and-capacity');
  } finally { f.service.close(); }
});
test('runner restart preserves running intent as unknown and never re-executes it', async () => {
  const f = await fixture(); const p = params();
  f.store.create(p, 'original-digest', 'interrupted-runner'); f.store.transition(p.clientJobId, 'running');
  assert.throws(() => new BuildStore(f.directory), /RUNNER_ALREADY_ACTIVE/); f.service.close();
  const second = new BuildStore(f.directory); const restored = new BuildRunnerService(second, f.config);
  try {
    assert.equal(restored.status(p.clientJobId).state, 'unknown'); assert.equal(restored.status(p.clientJobId).attempt, 1);
    await assert.rejects(restored.submit(p, snapshot()), /Idempotency/); assert.throws(() => restored.cancel(p.clientJobId), /unknown/);
    assert.equal(restored.knownBuilds().length, 1); passed('durable-unknown-recovery-and-exclusive-runner-lock');
  } finally { restored.close(); }
});
test('corrupt dedupe row stops startup instead of silently forgetting an execution', async () => {
  const f = await fixture(); f.service.close(); await writeFile(resolve(f.directory, createStableId() + '.json'), '{invalid'); assert.throws(() => new BuildStore(f.directory)); passed('corrupt-journal-fails-closed');
});
test('snapshot source bytes are preserved, credential files omitted and symbolic/hard links refused', async () => {
  const dir = await mkdtemp(resolve(tmpdir(), 'T029-snapshot-')); await mkdir(resolve(dir, 'lib')); await writeFile(resolve(dir, 'lib/raw.dat'), Buffer.from([0, 255, 128, 13, 10])); await writeFile(resolve(dir, '.env'), 'PRIVATE'); await writeFile(resolve(dir, 'sign.p12'), 'PRIVATE');
  const shot = snapshotDirectory(dir); assert.equal(shot.files.length, 1); assert.deepEqual(Buffer.from(shot.files[0].content, 'base64'), await readFile(resolve(dir, 'lib/raw.dat'))); assert.match(snapshotHash(shot), /^[0-9a-f]{64}$/);
  assert.throws(() => snapshotDirectory(dir, 0), /budget/);
  const other = await mkdtemp(resolve(tmpdir(), 'T029-outside-')); await symlink(other, resolve(dir, 'outside'), process.platform === 'win32' ? 'junction' : 'dir'); assert.throws(() => snapshotDirectory(dir), /link/);
  passed('snapshot-byte-preservation-credential-filter-and-link-boundary');
});
test('streamed secrets and split bearer tokens do not reach durable logs or child environment', async () => {
  const f = await fixture(); const p = params(); const old = process.env.BUILD_RUNNER_TOKEN; process.env.BUILD_RUNNER_TOKEN = token;
  try {
    await f.service.submit(p, snapshot()); await f.service.settled(p.clientJobId); const log = f.service.logs(p.clientJobId).text;
    assert.ok(!log.includes(token) && !log.includes('PRIVATE-BODY-NEVER-PERSIST')); assert.match(log, /runner-token-inherited=false/);
    const raw = await readFile(resolve(f.directory, p.clientJobId + '.json'), 'utf8'); assert.ok(!raw.includes(token) && !raw.includes('PRIVATE-BODY-NEVER-PERSIST'));
    assert.ok(!redactBuildText('password=hunter2').includes('hunter2')); passed('streamed-and-durable-credential-redaction');
  } finally { if (old === undefined) delete process.env.BUILD_RUNNER_TOKEN; else process.env.BUILD_RUNNER_TOKEN = old; f.service.close(); }
});
test('desktop restart queries the same scoped job and downloads verified bytes', async () => {
  const f = await httpFixture(); const directory = await mkdtemp(resolve(tmpdir(), 'T029-desktop-')); const journal = resolve(directory, 'journal'); const source = resolve(directory, 'source'); await mkdir(source); for (const file of snapshot().files) await writeFile(resolve(source, file.path), file.content);
  const scope = { identityId: createStableId(), projectId: createStableId() }; const p = params();
  const configure = { action: 'configure', runnerUrl: f.url, workspace: '.', token };
  try {
    const desktop = new DesktopBuildService(() => source, journal); await desktop.execute(scope, configure); const submitted = await desktop.execute(scope, { action: 'submit', params: p }); assert.equal(submitted.history.length, 1);
    await assert.rejects(desktop.execute(scope, { action: 'submit', params: p }), /saved intent/); await f.service.settled(p.clientJobId);
    const restarted = new DesktopBuildService(() => source, journal); const read = await restarted.execute(scope, { action: 'read' }); assert.equal(read.config.hasToken, false); assert.equal(read.history[0].clientJobId, p.clientJobId);
    assert.ok(!(await readFile(resolve(journal, (await readdir(journal))[0]), 'utf8')).includes(token));
    await restarted.execute(scope, configure); const recovered = await restarted.execute(scope, { action: 'recover', clientJobId: p.clientJobId }); assert.equal(recovered.status.state, 'succeeded');
    const download = await restarted.execute(scope, { action: 'download', clientJobId: p.clientJobId, artifactName: recovered.status.artifacts[0].name }); assert.match(await readFile(download.downloaded, 'utf8'), /NOT AN IOS BUILD/);
    const foreign = { ...scope, projectId: createStableId() }; await restarted.execute(foreign, configure); await assert.rejects(restarted.execute(foreign, { action: 'status', clientJobId: p.clientJobId }), /does not belong/);
    assert.equal(f.service.knownBuilds().length, 1);
    f.server.closeAllConnections(); await new Promise(r => f.server.close(r)); await assert.rejects(restarted.execute(scope, { action: 'status', clientJobId: p.clientJobId }), { name: 'RemoteBuildUnknown' }); assert.equal((await restarted.execute(scope, { action: 'read' })).history[0].state, 'succeeded');
    passed('desktop-restart-scoped-history-and-verified-download');
  } finally { await f.close(); }
});
test('lost submit response leaves a durable unknown intent and recovery never submits twice', async () => {
  const f = await httpFixture(); const source = await mkdtemp(resolve(tmpdir(), 'T029-loss-source-')); for (const file of snapshot().files) await writeFile(resolve(source, file.path), file.content);
  const journal = await mkdtemp(resolve(tmpdir(), 'T029-loss-journal-')); const scope = { identityId: createStableId(), projectId: createStableId() }; const p = params(); let submissions = 0;
  const loss = createServer(async (req, res) => {
    if (req.method === 'POST') { const chunks = []; for await (const chunk of req) chunks.push(chunk); const body = JSON.parse(Buffer.concat(chunks)); submissions++; await f.service.submit(body.params, body.snapshot); req.socket.destroy(); }
    else f.server.emit('request', req, res);
  });
  await new Promise(r => loss.listen(0, '127.0.0.1', r)); const config = { action: 'configure', runnerUrl: `http://127.0.0.1:${loss.address().port}`, workspace: '.', token };
  try {
    const first = new DesktopBuildService(() => source, journal); await first.execute(scope, config); await assert.rejects(first.execute(scope, { action: 'submit', params: p }), /result unknown/);
    const reopened = new DesktopBuildService(() => source, journal); const history = await reopened.execute(scope, { action: 'read' }); assert.equal(history.history[0].state, 'unknown'); assert.equal(history.history[0].clientJobId, p.clientJobId);
    await assert.rejects(reopened.execute(scope, { action: 'submit', params: p })); await reopened.execute(scope, config); await f.service.settled(p.clientJobId);
    assert.equal((await reopened.execute(scope, { action: 'recover', clientJobId: p.clientJobId })).status.state, 'succeeded'); assert.equal(submissions, 1); assert.equal(f.service.knownBuilds().length, 1); passed('actual-socket-loss-persistent-intent-query-only-recovery');
  } finally { loss.closeAllConnections(); await new Promise(r => loss.close(r)); await f.close(); }
});
test('durable intent write failure prevents execution and blocks further builds until inspected', async () => {
  const f = await fixture({ maxConcurrent: 1 }); const p = params(); await mkdir(resolve(f.directory, p.clientJobId + '.json.tmp'));
  try {
    await assert.rejects(f.service.submit(p, snapshot()), /PERSISTENCE_FAILED/); assert.equal(f.service.status(p.clientJobId).state, 'unknown'); assert.equal(f.service.status(p.clientJobId).error.code, 'PERSISTENCE_FAILED');
    await assert.rejects(stat(f.store.snapshotDir(p.clientJobId)), { code: 'ENOENT' }); await assert.rejects(f.service.submit(params(), snapshot()), /capacity/); passed('actual-journal-write-failure-prevents-process-execution');
  } finally { f.service.close(); }
});
test('definitive authentication rejection is saved as failed, while malformed acceptance stays unknown', async () => {
  const f = await httpFixture(); const source = await mkdtemp(resolve(tmpdir(), 'T029-rejected-')); for (const file of snapshot().files) await writeFile(resolve(source, file.path), file.content);
  const scope = { identityId: createStableId(), projectId: createStableId() }; const desktop = new DesktopBuildService(() => source); const p = params();
  try {
    await desktop.execute(scope, { action: 'configure', runnerUrl: f.url, workspace: '.', token: 'incorrect-credential-for-test' }); await assert.rejects(desktop.execute(scope, { action: 'submit', params: p }), /401/);
    const read = await desktop.execute(scope, { action: 'read' }); assert.equal(read.history[0].state, 'failed'); assert.equal(read.history[0].error.code, 'REQUEST_REJECTED'); assert.equal(f.service.knownBuilds().length, 0);
    const invalid = new RemoteBuildClient(async () => ({ invalid: 'unverified response' })); await assert.rejects(invalid.submit(params(), snapshot()), { name: 'RemoteBuildUnknown' }); passed('rejected-versus-unknown-submit-outcomes');
  } finally { await f.close(); }
});
test.after(async () => { await writeFile(resolve(evidence, 'remote-build-tests.json'), JSON.stringify({ recordedAt: new Date().toISOString(), nativeApple: false, result: results.length === 14 ? 'passed' : 'failed', results }, null, 2)); });
