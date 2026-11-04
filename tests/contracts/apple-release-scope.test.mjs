import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { createStableId } from '../../packages/domain/dist/index.js';
import { ACTIVE_PROJECT_TARGETS, appleCommandPaused } from '../../packages/engineering/dist/index.js';
import { DesktopBuildService } from '../../packages/remote-build/dist/desktop.js';
import { DesktopIosService } from '../../packages/mobile-runtime/dist/ios/desktop.js';
import { createRunnerServer } from '../../apps/build-runner/dist/server.js';
import { DesignEngine } from '../../packages/design-engine/dist/index.js';
import { executeDesign, designCommand } from '../../packages/design-engine/dist/service.js';
import { interfaceSchema, stateSchema } from '../../packages/workflows/dist/protocol.js';
import { workflowFixture } from '../fixtures/workflow.mjs';

test('production Apple entries reject execution before source access, upload, credentials or process work; Android stays active', async () => {
  assert.deepEqual(ACTIVE_PROJECT_TARGETS, ['web', 'android']);
  assert.equal(appleCommandPaused('android.execute', 'start'), false);
  assert.equal(appleCommandPaused('builds.execute', 'cancel'), false);
  const scope = { identityId: createStableId(), projectId: createStableId() };
  const directory = await mkdtemp(resolve(tmpdir(), 'everyonecode-apple-paused-'));
  const builds = new DesktopBuildService(() => { throw new Error('SOURCE_WAS_ACCESSED'); }, directory);
  await assert.rejects(builds.executeCurrentRelease(scope, { action: 'submit', params: { schemaVersion: 1, clientJobId: createStableId(), kind: 'flutter-ios', projectDir: '.' } }), /暂停/);
  assert.equal((await builds.executeCurrentRelease(scope, { action: 'read' })).history.length, 0);
  const ios = new DesktopIosService({}, () => { throw new Error('CREDENTIAL_WAS_ACCESSED'); }, resolve(directory, 'ios'));
  const command = payload => ({ protocolVersion: { major: 1, minor: 0 }, name: 'ios.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, ...scope, issuedAt: new Date().toISOString(), payload });
  const denied = await ios.executeCurrentRelease(command({ action: 'discover' }), scope);
  assert.equal(denied.ok, false); assert.equal(denied.error.code, 'UNSUPPORTED_FEATURE');
  const history = await ios.executeCurrentRelease(command({ action: 'read' }), scope);
  assert.equal(history.ok, true); assert.equal(history.value.configured, false); assert.match(history.value.message, /暂停/);
  const worker = await readFile(new URL('../../apps/desktop/src/node/runtime-worker.ts', import.meta.url), 'utf8');
  assert.match(worker, /ios!\.executeCurrentRelease\(command, scope\)/);
  const host = await readFile(new URL('../../apps/desktop/src/node/builds-host.ts', import.meta.url), 'utf8');
  assert.match(host, /service\.executeCurrentRelease\(scope, command\.payload\)/);
});

test('production authenticated Runner rejects Apple work without invoking the execution service', async () => {
  let submitted = 0;
  const service = { authorize: value => { if (value !== 'Bearer test-auth') throw new Error('Runner token is missing or invalid'); }, submit: () => { submitted++; throw new Error('EXECUTED'); } };
  const server = createRunnerServer(service);
  await new Promise(resolveListening => server.listen(0, '127.0.0.1', resolveListening));
  const address = 'http://127.0.0.1:' + server.address().port;
  try {
    for (const path of ['/v1/builds', '/v1/ios/sessions', '/v1/ios/devices']) {
      const response = await fetch(address + path, { method: path.endsWith('devices') ? 'GET' : 'POST', headers: { Authorization: 'Bearer test-auth', 'Content-Type': 'application/json' }, ...(!path.endsWith('devices') ? { body: '{}' } : {}) });
      assert.equal(response.status, 409); assert.match((await response.json()).error.message, /暂停/);
    }
    assert.equal(submitted, 0);
    assert.equal((await fetch(address + '/v1/builds', { method: 'POST', body: '{}' })).status, 401);
  } finally { await new Promise(resolveClosed => server.close(resolveClosed)); }
});

test('new workflow completes Web and Android while old three-target artifacts and iOS design remain readable and exportable', async () => {
  const f = await workflowFixture();
  try {
    const engine = new DesignEngine(f.store), legacy = engine.create(f.scope, '历史 iOS 设计', 'ios');
    const read = executeDesign(engine, f.scope, designCommand(f.scope, { action: 'read', id: legacy.design.ref.stableId }));
    assert.equal(read.ok, true); assert.equal(read.value.state.design.target, 'ios');
    const denied = executeDesign(engine, f.scope, designCommand(f.scope, { action: 'create', name: '误触', target: 'ios' }));
    assert.equal(denied.ok, false); assert.equal(denied.error.code, 'UNSUPPORTED_FEATURE');
    let v = await f.call({ action: 'create', name: '当前两端流程', mode: 'new' }), id = v.current.ref.stableId;
    for (const stage of ['requirements', 'interface', 'technical']) { await f.finish(id, stage); v = await f.confirm(id, stage); }
    assert.ok(v.current.stages.every(stage => stage.status === 'confirmed'));
    const current = v.current.state.stages[1].output;
    assert.deepEqual(current.designs.map(design => design.target), ['web', 'android']);
    const historical = { ...current, designs: [...current.designs, legacy.design] };
    assert.equal(interfaceSchema.parse(historical).designs.length, 3);
    const saved = structuredClone(v.current.state); saved.stages[1].output = historical;
    assert.equal(stateSchema.parse(saved).stages[1].output.designs.length, 3);
    const exported = JSON.stringify(f.store.get(f.scope, { kind: 'document', stableId: legacy.design.ref.stableId }).entity);
    assert.match(exported, /ios/);
  } finally { f.store.close(); }
});

test.after(async () => {
  const directory = resolve('artifacts/evidence/current/apple-release-scope'); await mkdir(directory, { recursive: true });
  await writeFile(resolve(directory, 'boundary.json'), JSON.stringify({ scopeId: 'windows-web-android-v1', recordedAt: new Date().toISOString(), nativeAppleAcceptance: 'not_run', description: 'Production pause boundary and historical/shared protocol coverage only; test runner records individual results.' }, null, 2));
});
