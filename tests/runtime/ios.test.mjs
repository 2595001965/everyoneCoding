import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { createServer } from 'node:http';
import { createStableId } from '../../packages/domain/dist/index.js';
import { IosRuntimeService } from '../../apps/build-runner/dist/ios.js';
import { BuildStore } from '../../apps/build-runner/dist/store.js';
import { BuildRunnerService } from '../../apps/build-runner/dist/service.js';
import { createRunnerServer } from '../fixtures/historical-runner-protocol.mjs';
import { DesktopIosService } from '../../packages/mobile-runtime/dist/ios/desktop.js';
import { iosStartSchema, iosActionSchema } from '../../packages/mobile-runtime/dist/ios/protocol.js';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { ProjectService } from '../../packages/projects/dist/index.js';
import { JobRunner } from '../../packages/runtime/dist/index.js';
import { configureAndroidEnvironment } from '../../tooling/android/environment.mjs';
import { snapshotHash } from '../../packages/remote-build/dist/index.js';
import { DesignEngine } from '../../packages/design-engine/dist/index.js';
import { mobilePages } from '../../packages/mobile-runtime/dist/android/pages.js';
import { generateFlutter, nodeFile } from '../../packages/codegen-flutter/dist/index.js';
import { locateWidget } from '../../packages/mobile-runtime/dist/android/inspector.js';
import { hash } from '../../packages/project-adapters/dist/react/files.js';
import { pathToFileURL } from 'node:url';
import { flutterDesign } from '../fixtures/flutter-design.mjs';
configureAndroidEnvironment(resolve('.'));
const token = 'T030-local-protocol-only-12345678';
const config = root => ({ runnerId: 'protocol-only-not-Apple', workspaceRoot: root, token, macOSOnly: true, flutterBin: 'flutter', xcodebuildBin: 'xcodebuild', maxConcurrent: 1, pollIntervalMs: 50 });
const snapshot = { files: [{ path: 'pubspec.yaml', encoding: 'utf8', content: 'name: ios_protocol\n' }, { path: 'lib/main.dart', encoding: 'utf8', content: 'void main() {}\n' }, { path: 'ios/Runner/Info.plist', encoding: 'utf8', content: '<plist/>\n' }] };
const start = () => ({ schemaVersion: 1, sessionId: createStableId(), projectDir: '.', deviceId: 'TEST-DEVICE', timeoutMs: 10000, snapshot });
const envelope = operation => ({ operationId: createStableId(), operation });
async function close(server) { server.closeAllConnections(); if (server.listening) await new Promise(r => server.close(r)); }
async function bound(server) { await new Promise(r => server.listen(0, '127.0.0.1', r)); return 'http://127.0.0.1:' + server.address().port; }
async function terminal(service, id) { for (let n = 0; n < 100; n++) { if (service.status(id).state === 'failed') return; await new Promise(r => setTimeout(r, 20)); } throw new Error('No failed state'); }

test('iOS versioned input rejects arbitrary RPC, unknown fields, secrets and execution-free inspect', () => {
  assert.throws(() => iosActionSchema.parse({ action: 'rpc', method: 'evaluate' }));
  assert.throws(() => iosActionSchema.parse({ action: 'inspect', mode: 'select', value: 'must-not-execute' }));
  assert.throws(() => iosStartSchema.parse({ ...start(), schemaVersion: 2 }));
  assert.throws(() => iosStartSchema.parse({ ...start(), snapshot: { files: [{ path: '.env', encoding: 'utf8', content: 'secret' }] } }));
  assert.throws(() => iosStartSchema.parse({ ...start(), deviceId: '--arbitrary-flag;command' }));
});
test('production Runner refuses Windows as iOS, saves failure and dedupes/rejects conflicting original ID', async () => {
  assert.equal(process.platform, 'win32', 'This evidence deliberately verifies Windows rejection, not Apple success');
  const root = await mkdtemp(resolve(tmpdir(), 'T030-runner-')); const service = new IosRuntimeService(config(root));
  const input = start();
  try {
    assert.deepEqual((await service.discover()).devices, []);
    await assert.rejects(() => service.start({ ...input, projectDir: '../escape' }), /相对目录/);
    await service.start(input); await terminal(service, input.sessionId);
    const original = service.status(input.sessionId); assert.match(original.message, /UNSUPPORTED_PLATFORM/); assert.equal(original.connection, 'disconnected');
    assert.deepEqual(await service.start(input), original);
    await assert.rejects(() => service.start({ ...input, deviceId: 'OTHER' }), /不同内容/);
    await assert.rejects(() => service.control(input.sessionId, envelope({ action: 'inspect', mode: 'run' })), /DEBUG_NOT_READY/);
    const saved = await readFile(resolve(root, 'ios-runtime', input.sessionId + '.session'), 'utf8'); assert.ok(!saved.includes(token));
  } finally { service.close(); }
  const reopened = new IosRuntimeService(config(root)); try { assert.equal(reopened.status(input.sessionId).state, 'failed'); } finally { reopened.close(); }
});
test('interrupted Runner records become unknown, block new runs and never kill old PID/replay pending interactions', async () => {
  const root = await mkdtemp(resolve(tmpdir(), 'T030-recovery-')); const directory = resolve(root, 'ios-runtime'); await mkdir(directory);
  const input = start(); const now = new Date().toISOString(); const operationId = createStableId();
  await writeFile(resolve(directory, input.sessionId + '.session'), JSON.stringify({ status: { schemaVersion: 1, sessionId: input.sessionId, deviceId: input.deviceId, simulator: true, state: 'running', createdAt: now, updatedAt: now, snapshotHash: 'a'.repeat(64), log: '', message: 'Interrupted protocol fixture, not native Apple', connection: 'connected' }, projectDir: '.', digest: 'b'.repeat(64), operations: [{ id: operationId, digest: 'c'.repeat(64), state: 'pending' }] }));
  const service = new IosRuntimeService(config(root));
  try { assert.equal(service.status(input.sessionId).state, 'unknown'); await assert.rejects(() => service.start(start()), /活动\/未知/); await assert.rejects(() => service.control(input.sessionId, envelope({ action: 'stop' })), /RESULT_UNKNOWN/); const row = JSON.parse(await readFile(resolve(directory, input.sessionId + '.session'), 'utf8')); assert.equal(row.operations[0].state, 'unknown'); }
  finally { service.close(); }
});
test('explicit completed-interaction journal fixture dedupes exact operation and rejects altered/unknown operations without opening a VM', async () => {
  const { createHash } = await import('node:crypto'); const root = await mkdtemp(resolve(tmpdir(), 'T030-interaction-contract-')); const directory = resolve(root, 'ios-runtime'); await mkdir(directory);
  const input = start(); const now = new Date().toISOString(); const operationId = createStableId(); const operation = { action: 'tap', runtimeId: 'fixture-only-NOT-native' };
  await writeFile(resolve(directory, input.sessionId + '.session'), JSON.stringify({ status: { schemaVersion: 1, sessionId: input.sessionId, deviceId: input.deviceId, simulator: true, state: 'stopped', createdAt: now, updatedAt: now, snapshotHash: 'a'.repeat(64), log: '', message: 'Explicit deterministic journal fixture', connection: 'disconnected' }, projectDir: '.', digest: 'b'.repeat(64), operations: [{ id: operationId, digest: createHash('sha256').update(JSON.stringify(operation)).digest('hex'), state: 'completed' }] }));
  const service = new IosRuntimeService(config(root));
  try { assert.equal((await service.control(input.sessionId, { operationId, operation })).state, 'stopped'); await assert.rejects(() => service.control(input.sessionId, { operationId, operation: { ...operation, runtimeId: 'changed' } }), /UNKNOWN_OR_CONFLICT/); await assert.rejects(() => service.control(input.sessionId, envelope(operation)), /STALE_WIDGET/); }
  finally { service.close(); }
});
test('authenticated HTTP rejects unauthenticated access and arbitrary control, keeps actual failure queryable', async () => {
  const root = await mkdtemp(resolve(tmpdir(), 'T030-http-')); const ios = new IosRuntimeService(config(root)); const builds = new BuildRunnerService(new BuildStore(root), config(root)); const server = createRunnerServer(builds, ios); const url = await bound(server);
  try {
    assert.equal((await fetch(url + '/v1/ios/devices')).status, 401);
    const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
    const input = start(); assert.equal((await fetch(url + '/v1/ios/sessions', { method: 'POST', headers, body: JSON.stringify(input) })).status, 200); await terminal(ios, input.sessionId);
    const status = await (await fetch(url + '/v1/ios/sessions/' + input.sessionId, { headers })).json(); assert.equal(status.state, 'failed'); assert.match(status.message, /UNSUPPORTED_PLATFORM/);
    assert.equal((await fetch(url + '/v1/ios/sessions/' + input.sessionId + '/control', { method: 'POST', headers, body: JSON.stringify(envelope({ action: 'rpc', method: 'evaluate' })) })).status, 400);
  } finally { await close(server); ios.close(); builds.close(); }
});
test('real lost HTTP start response persists one intent, blocks duplicate run, recovers by original ID across desktop restart and scope changes', async () => {
  const dir = await mkdtemp(resolve(tmpdir(), 'T030-desktop-')); const source = resolve(dir, 'source');
  for (const file of snapshot.files) { await mkdir(resolve(source, file.path, '..'), { recursive: true }); await writeFile(resolve(source, file.path), file.content); }
  const db = resolve(dir, 'local.sqlite'); const local = new LocalStore(db); const identity = local.createIdentity('iOS local contracts'); const project = local.createProject(identity.ref.stableId, 'iOS source', { schemaVersion: 1, root: source, removed: false, lastOpenedAt: new Date().toISOString(), config: { schemaVersion: 1, services: [] } });
  const scope = { identityId: identity.ref.stableId, projectId: project.ref.stableId }; const runner = new JobRunner(db, { roots: [source], tools: {} }); const projects = new ProjectService(db, runner);
  const root = resolve(dir, 'runner'); const ios = new IosRuntimeService(config(root)); const builds = new BuildRunnerService(new BuildStore(root), config(root)); const api = createRunnerServer(builds, ios); let submissions = 0;
  const server = createServer(async (req, res) => {
    if (req.method === 'POST' && req.url === '/v1/ios/sessions') { const chunks = []; for await (const chunk of req) chunks.push(chunk); await ios.start(JSON.parse(Buffer.concat(chunks))); submissions++; req.socket.destroy(); }
    else api.emit('request', req, res);
  });
  const url = await bound(server); let settings = { runnerUrl: url, workspace: '.', token, timeoutMs: 30000 }; let desktop = new DesktopIosService(projects, () => settings, resolve(dir, 'journal'));
  const command = payload => ({ protocolVersion: { major: 1, minor: 0 }, commandId: createStableId(), correlation: { requestId: createStableId() }, name: 'ios.execute', ...scope, issuedAt: new Date().toISOString(), payload });
  const execute = payload => desktop.execute(command(payload), scope);
  try {
    const result = await execute({ action: 'start', projectDir: '.', deviceId: 'TEST-DEVICE', authorized: true }); assert.equal(result.ok, false);
    const read = await execute({ action: 'read' }); assert.equal(read.ok, true); assert.equal(read.value.history.length, 1); assert.equal(read.value.history[0].state, 'unknown'); const id = read.value.history[0].sessionId;
    assert.equal((await execute({ action: 'start', projectDir: '.', deviceId: 'TEST-DEVICE', authorized: true })).ok, false); assert.equal(submissions, 1);
    desktop = new DesktopIosService(projects, () => settings, resolve(dir, 'journal')); settings = { ...settings, token: '' };
    assert.equal((await execute({ action: 'read' })).value.configured, false); assert.equal((await execute({ action: 'read', sessionId: id })).ok, false);
    settings = { ...settings, token }; const recovered = await execute({ action: 'read', sessionId: id }); assert.equal(recovered.ok, true); assert.equal(recovered.value.status.state, 'failed'); assert.equal(submissions, 1);
    assert.equal((await desktop.execute({ ...command({ action: 'read' }), identityId: createStableId() }, scope)).ok, false);
    const foreign = { ...scope, projectId: createStableId() }; assert.equal((await desktop.execute({ ...command({ action: 'read', sessionId: id }), ...foreign }, foreign)).ok, false);
    const journal = await readFile(resolve(dir, 'journal', (await import('node:crypto')).createHash('sha256').update(JSON.stringify(scope)).digest('hex') + '.json'), 'utf8'); assert.ok(!journal.includes(token));
    await close(server); const failed = await execute({ action: 'read', sessionId: id }); assert.equal(failed.ok, false); assert.equal(submissions, 1);
  } finally { await close(server); api.closeAllConnections(); ios.close(); builds.close(); await projects.close(); await runner.close(); local.close(); }
});
test('explicit non-native HTTP protocol fixture verifies desktop Dart AST mapping, manifest/path bounds, stale source and unknown instance rejection', async () => {
  const dir = await mkdtemp(resolve(tmpdir(), 'T030-mapping-contract-')); const source = resolve(dir, 'source'); const content = 'void main() {}\nWidget buildView() => Text("hello");\n';
  for (const file of snapshot.files) { await mkdir(resolve(source, file.path, '..'), { recursive: true }); await writeFile(resolve(source, file.path), file.path === 'lib/main.dart' ? content : file.content); }
  const local = new LocalStore(resolve(dir, 'local.sqlite')); const identity = local.createIdentity('Protocol fixture, NOT native Apple'); const project = local.createProject(identity.ref.stableId, 'AST contract', { schemaVersion: 1, root: source, removed: false, lastOpenedAt: new Date().toISOString(), config: { schemaVersion: 1, services: [] } }); const scope = { identityId: identity.ref.stableId, projectId: project.ref.stableId };
  const runner = new JobRunner(resolve(dir, 'local.sqlite'), { roots: [source], tools: {} }); const projects = new ProjectService(resolve(dir, 'local.sqlite'), runner);
  let status; let location = 'lib/main.dart'; let mutations = 0;
  const server = createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk); const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : undefined; let result;
    if (req.url === '/v1/ios/sessions') { const now = new Date().toISOString(); status = { schemaVersion: 1, sessionId: body.sessionId, deviceId: body.deviceId, simulator: true, state: 'running', createdAt: now, updatedAt: now, snapshotHash: snapshotHash(body.snapshot), log: 'DETERMINISTIC PROTOCOL FIXTURE, NOT NATIVE IOS', message: 'Protocol fixture only', connection: 'connected' }; result = status; }
    else if (req.method === 'GET') result = status;
    else if (body.operation.action === 'inspect') result = { schemaVersion: 1, sessionId: status.sessionId, nodes: [{ runtimeId: 'fixture-instance', label: 'Text', location: { file: location, line: 2, column: content.split('\n')[1].indexOf('Text') + 1 } }], truncated: false, selected: 'fixture-instance', mode: body.operation.mode, traces: [] };
    else { mutations++; req.socket.destroy(); return; }
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(result));
  }); const url = await bound(server); const desktop = new DesktopIosService(projects, () => ({ runnerUrl: url, workspace: '.', token, timeoutMs: 30000 }), resolve(dir, 'journal'));
  const execute = payload => desktop.execute({ protocolVersion: { major: 1, minor: 0 }, commandId: createStableId(), correlation: { requestId: createStableId() }, name: 'ios.execute', ...scope, issuedAt: new Date().toISOString(), payload }, scope);
  try {
    const started = await execute({ action: 'start', projectDir: '.', deviceId: 'FIXTURE-NOT-IOS', authorized: true }); assert.equal(started.ok, true); const sessionId = started.value.status.sessionId;
    assert.equal((await execute({ action: 'control', sessionId, operation: { action: 'inspect', mode: 'run' } })).ok, true);
    const mapped = await execute({ action: 'locate', sessionId, runtimeId: 'fixture-instance' }); assert.equal(mapped.ok, true); assert.equal(mapped.value.source.confidence, 'exact'); assert.equal(mapped.value.source.path, 'lib/main.dart'); assert.match(mapped.value.excerpt, /Text\("hello"\)/);
    assert.equal((await execute({ action: 'locate', sessionId, runtimeId: 'unknown-instance' })).ok, false);
    location = '../escape.dart'; await execute({ action: 'control', sessionId, operation: { action: 'inspect', mode: 'run' } }); assert.equal((await execute({ action: 'locate', sessionId, runtimeId: 'fixture-instance' })).ok, false);
    location = 'lib/main.dart'; await execute({ action: 'control', sessionId, operation: { action: 'inspect', mode: 'run' } }); await writeFile(resolve(source, 'lib/main.dart'), content.replace('hello', 'changed')); const stale = await execute({ action: 'locate', sessionId, runtimeId: 'fixture-instance' }); assert.equal(stale.ok, false); assert.match(stale.error.message, /运行后本地源码/);
    const unknown = await execute({ action: 'control', sessionId, operation: { action: 'tap', runtimeId: 'fixture-instance' } }); assert.equal(unknown.ok, false); const saved = await execute({ action: 'read' }); assert.equal(saved.value.history[0].state, 'unknown'); assert.equal(mutations, 1);
  } finally { await close(server); await projects.close(); await runner.close(); local.close(); }
});
test('generated iOS widget identity requires actual Dart AST plus current iOS page membership/revision; Android pages do not satisfy it', async () => {
  const dir = await mkdtemp(resolve(tmpdir(), 'T030-ios-identity-')); const db = new LocalStore(resolve(dir, 'local.sqlite')); const identity = db.createIdentity('iOS identity contract'); const project = db.createProject(identity.ref.stableId, 'iOS sources'); const scope = { identityId: identity.ref.stableId, projectId: project.ref.stableId };
  try {
    const engine = new DesignEngine(db); const created = engine.create(scope, 'iOS generated', 'ios'); const { design, ids } = flutterDesign(created.design.ref, 'http://127.0.0.1:4311/', 'ios'); engine.commit(scope, design.ref.stableId, 1, design);
    const output = await generateFlutter(design); const path = nodeFile(ids.submit); const content = output.files[path]; assert.equal(output.diagnostics.length, 0); await mkdir(resolve(dir, path, '..'), { recursive: true }); await writeFile(resolve(dir, path), content);
    const prefix = content.slice(0, content.indexOf('EcNode(')); const mapped = await locateWidget(dir, { runtimeId: 'iOS-contract-instance', label: 'EcNode', location: { file: pathToFileURL(resolve(dir, path)).href, line: prefix.split('\n').length, column: prefix.split('\n').at(-1).length + 1 } }, [{ path, hash: hash(content) }]); assert.equal(mapped.stableId, ids.submit); assert.equal(mapped.source.confidence, 'exact');
    engine.recordSources(scope, design.ref.stableId, 2, [{ nodeId: ids.submit, target: 'ios', location: mapped.source }]);
    const pages = mobilePages(db, scope, 'ios'); assert.equal(pages.find(page => page.id === ids.page).matches(ids.submit, mapped.source), true); assert.equal(pages.find(page => page.id === ids.detailPage).matches(ids.submit, mapped.source), false); assert.equal(mobilePages(db, scope, 'android').some(page => page.id === ids.page), false);
    assert.equal(pages.find(page => page.id === ids.page).matches(ids.submit, { ...mapped.source, revision: hash('old revision') }), false);
    const current = engine.read(scope, design.ref.stableId).state.design; engine.commit(scope, design.ref.stableId, current.ref.version, current); assert.equal(mobilePages(db, scope, 'ios').find(page => page.id === ids.page).matches(ids.submit, mapped.source), false);
  } finally { db.close(); }
});
