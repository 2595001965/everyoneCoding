import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, symlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { JobRunner } from '../../packages/runtime/dist/index.js';
import { ProjectService, findTools } from '../../packages/projects/dist/index.js';
import { AndroidService } from '../../packages/mobile-runtime/dist/android/service.js';
import { discover, parseDevices, discoveryEnvironment } from '../../packages/mobile-runtime/dist/android/environment.js';
import { widgetTree, httpTraces, locateWidget, processTraces } from '../../packages/mobile-runtime/dist/android/inspector.js';
import { vmAddress } from '../../packages/mobile-runtime/dist/android/vm.js';
import { androidPages } from '../../packages/mobile-runtime/dist/android/pages.js';
import { inspectionContext, mergeTraces, declaredTraceSource } from '../../packages/mobile-runtime/dist/android/context.js';
import { requestSchema, environmentSchema } from '../../packages/mobile-runtime/dist/protocol.js';
import { generateFlutter, nodeFile } from '../../packages/codegen-flutter/dist/index.js';
import { DesignEngine } from '../../packages/design-engine/dist/index.js';
import { createStableId } from '../../packages/domain/dist/index.js';
import { redactLog } from '../../packages/runtime/dist/redact.js';
import { flutterDesign } from '../fixtures/flutter-design.mjs';
import { hash } from '../../packages/project-adapters/dist/react/files.js';
import { root } from '../../tooling/process.mjs';
import { configureAndroidEnvironment } from '../../tooling/android/environment.mjs';
process.env.EVERYONECODE_FLUTTER_SDK ??= resolve(root, 'artifacts/tools/flutter-3.47.7/flutter');
const evidence = resolve(process.env.EVERYONECODE_TEST_EVIDENCE_DIR ?? 'artifacts/evidence/T028/contracts'); await mkdir(evidence, { recursive: true }); await mkdir(resolve(root, 'artifacts/runtime'), { recursive: true });
const directory = await mkdtemp(resolve(root, 'artifacts/runtime/T028-contract-中文 空格-')); const source = resolve(directory, 'source'); await mkdir(resolve(source, 'lib'), { recursive: true }); await mkdir(resolve(source, 'android/app'), { recursive: true });
const imported = "import 'package:flutter/material.dart';\nvoid main() => runApp(const MaterialApp(home: Text('ordinary imported')));\n";
await writeFile(resolve(source, 'lib/main.dart'), imported); await writeFile(resolve(source, 'pubspec.yaml'), 'name: ordinary\ndependencies:\n  flutter:\n    sdk: flutter\n');
const database = resolve(directory, 'local.sqlite'); const local = new LocalStore(database); const identity = local.createIdentity('Android contract');
const project = local.createProject(identity.ref.stableId, 'ordinary Android', { schemaVersion: 1, root: source, removed: false, lastOpenedAt: new Date().toISOString(), config: { schemaVersion: 1, services: [] } }); const scope = { identityId: identity.ref.stableId, projectId: project.ref.stableId };
const tools = await findTools(); const runner = new JobRunner(database, { roots: [source], tools }); const projects = new ProjectService(database, runner);
// Protocol fixture only: never reported as an SDK, device, build or run success.
let attached = true; const fixtureEnvironment = () => Promise.resolve(environmentSchema.parse({ sdk: source, adb: process.execPath, java: process.execPath, devices: attached ? [{ serial: 'protocol-fixture', state: 'device', model: 'contract-only-not-Android', emulator: false }] : [], avds: [], diagnostics: ['PROTOCOL FIXTURE ONLY; native Android not_run'] }));
const service = new AndroidService(projects, fixtureEnvironment); const checks = [];
function command(payload, target = scope) { return { protocolVersion: { major: 1, minor: 0 }, name: 'android.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, ...target, issuedAt: new Date().toISOString(), payload }; }
const call = payload => service.execute(command(payload), scope);
test('actual Android discovery reports missing conditions and adb states are distinct; invalid controls rejected', async () => {
  const environment = await discover(); await writeFile(resolve(evidence, 'actual-environment.json'), JSON.stringify(environment, null, 2));
  const probeEnv = discoveryEnvironment(process.execPath, { ...process.env, EVERYONECODE_PROVIDER_KEY: 'never-forward-test-key', NODE_OPTIONS: '--require=never-load.cjs' }); assert.equal(probeEnv.EVERYONECODE_PROVIDER_KEY, undefined); assert.equal(probeEnv.NODE_OPTIONS, undefined); assert.equal(probeEnv.USERPROFILE, process.env.USERPROFILE);
  const rows = parseDevices('List of devices attached\nemulator-5554 device product:sdk model:Pixel\nphone unauthorized\nbroken offline\nusb no permissions (user unknown)\n'); assert.deepEqual(rows.map(row => row.state), ['device', 'unauthorized', 'offline', 'no-permissions']); assert.equal(rows[0].emulator, true);
  assert.throws(() => requestSchema.parse({ action: 'prepare', kind: 'run', appPath: '.', shell: 'never execute' })); assert.throws(() => requestSchema.parse({ action: 'attach', url: 'ws://example.com' }));
  for (const url of ['ws://example.com:1234/a=/ws', 'ws://user:secret@127.0.0.1:1234/a=/ws', 'wss://127.0.0.1:1234/a=/ws', 'ws://127.0.0.1:1234/a=/ws?token=secret']) assert.throws(() => vmAddress(url));
  assert.equal(vmAddress('http://127.0.0.1:1234/opaque-code=/'), 'ws://127.0.0.1:1234/opaque-code=/ws'); assert.ok(!redactLog('ws://127.0.0.1:1234/opaque-code=/ws').includes('opaque-code'));
  checks.push({ name: 'actual-environment-and-strict-ADB-VM-controls', result: 'passed', nativeAndroid: false });
});
test('isolated emulator configuration survives SDK discovery and reviewed launcher without forwarding unrelated environment', async () => {
  const userHome = resolve(directory, 'sdk-user'), emulatorHome = resolve(directory, 'emulator-user');
  await mkdir(userHome); await mkdir(emulatorHome);
  const configured = { ANDROID_USER_HOME: userHome, EVERYONECODE_PROVIDER_KEY: 'never-forward-test-key', NODE_OPTIONS: '--require=never-load.cjs' };
  assert.equal(discoveryEnvironment(process.execPath, configured).ANDROID_EMULATOR_HOME, userHome);
  const explicit = discoveryEnvironment(process.execPath, { ...configured, ANDROID_EMULATOR_HOME: emulatorHome });
  assert.equal(explicit.ANDROID_EMULATOR_HOME, emulatorHome); assert.equal(explicit.ANDROID_USER_HOME, userHome);
  assert.equal(explicit.EVERYONECODE_PROVIDER_KEY, undefined); assert.equal(explicit.NODE_OPTIONS, undefined);
  const config = resolve(directory, 'sdk-environment'); await mkdir(config);
  await writeFile(resolve(config, '.env'), `ANDROID_EMULATOR_HOME="${emulatorHome.replaceAll('\\', '/')}"\nEVERYONECODE_PROVIDER_KEY=never-forward-test-key\n`);
  const loaded = {}; configureAndroidEnvironment(config, loaded); assert.equal(loaded.ANDROID_EMULATOR_HOME, emulatorHome.replaceAll('\\', '/')); assert.equal(loaded.EVERYONECODE_PROVIDER_KEY, undefined);
  const preserved = { ANDROID_EMULATOR_HOME: userHome }; configureAndroidEnvironment(config, preserved); assert.equal(preserved.ANDROID_EMULATOR_HOME, userHome);
  const before = { user: process.env.ANDROID_USER_HOME, emulator: process.env.ANDROID_EMULATOR_HOME };
  try {
    process.env.ANDROID_USER_HOME = userHome; delete process.env.ANDROID_EMULATOR_HOME;
    const fallback = await call({ action: 'prepare', kind: 'build-debug', appPath: '.' }); assert.equal(fallback.ok, true, JSON.stringify(fallback));
    const fallbackArgs = fallback.value.plan.commands[0].argv; assert.equal(fallbackArgs[fallbackArgs.indexOf('-EmulatorUserRoot') + 1], userHome);
    process.env.ANDROID_EMULATOR_HOME = emulatorHome;
    const overridden = await call({ action: 'prepare', kind: 'build-debug', appPath: '.' }); assert.equal(overridden.ok, true, JSON.stringify(overridden));
    const args = overridden.value.plan.commands[0].argv; assert.equal(args[args.indexOf('-EmulatorUserRoot') + 1], emulatorHome); assert.equal(args[args.indexOf('-AndroidUserRoot') + 1], userHome);
  } finally {
    for (const [key, value] of [['ANDROID_USER_HOME', before.user], ['ANDROID_EMULATOR_HOME', before.emulator]]) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }
  checks.push({ name: 'isolated-emulator-user-config-explicit-override-fallback-and-reviewed-launch-path', result: 'passed', nativeAndroid: false });
});

test('reviewed run plans preserve app source, expire after changes, cannot cross identity, and release uses original entry', async () => {
  const planned = await call({ action: 'prepare', kind: 'run', appPath: '.', device: 'protocol-fixture' }); assert.equal(planned.ok, true, JSON.stringify(planned)); const id = planned.value.plan.spec.jobId;
  const args = JSON.parse(Buffer.from(planned.value.plan.commands[0].argv.at(-1), 'base64').toString()); assert.ok(args.includes('--debug')); assert.ok(args.some(arg => arg.startsWith('--target=.dart_tool/everyonecode-android/'))); assert.equal(await readFile(resolve(source, 'lib/main.dart'), 'utf8'), imported);
  assert.deepEqual(planned.value.operation.argv, args); assert.equal(planned.value.operation.device, 'protocol-fixture'); assert.equal(planned.value.operation.appPath, '.');
  const other = local.createIdentity('other'); const denied = await service.execute(command({ action: 'authorize', jobId: id }, { identityId: other.ref.stableId, projectId: project.ref.stableId }), scope); assert.equal(denied.ok, false);
  await writeFile(resolve(source, 'lib/main.dart'), imported + '// user edit\n'); const stale = await call({ action: 'authorize', jobId: id }); assert.equal(stale.ok, false); assert.match(stale.error.message, /变化/); assert.equal(runner.list(scope).length, 0); await writeFile(resolve(source, 'lib/main.dart'), imported);
  const release = await call({ action: 'prepare', kind: 'build-release', appPath: '.' }); assert.equal(release.ok, true); const releaseArgs = JSON.parse(Buffer.from(release.value.plan.commands[0].argv.at(-1), 'base64').toString()); assert.ok(releaseArgs.includes('--release')); assert.ok(releaseArgs.includes('--target=lib/main.dart')); assert.ok(!releaseArgs.join(' ').includes('bridge'));
  const restarted = new AndroidService(projects, fixtureEnvironment); assert.equal((await restarted.execute(command({ action: 'authorize', jobId: id }), scope)).ok, false); restarted.close();
  checks.push({ name: 'protocol-only-plans-source-CAS-scope-and-debug-release-separation', result: 'passed', nativeAndroid: false });
});
test('disconnected devices, tampered debug entry and linked paths are refused before execution', async () => {
  const planned = await call({ action: 'prepare', kind: 'run', appPath: '.', device: 'protocol-fixture' }); assert.equal(planned.ok, true); attached = false;
  const detached = await call({ action: 'authorize', jobId: planned.value.plan.spec.jobId }); assert.equal(detached.ok, false); assert.match(detached.error.message, /断开/); attached = true;
  const args = JSON.parse(Buffer.from(planned.value.plan.commands[0].argv.at(-1), 'base64').toString()); const target = args.find(arg => arg.startsWith('--target=')).slice(9); await writeFile(resolve(source, target), '// tampered'); const tampered = await call({ action: 'authorize', jobId: planned.value.plan.spec.jobId }); assert.equal(tampered.ok, false); assert.match(tampered.error.message, /入口变化/);
  await symlink(directory, resolve(source, 'escape'), 'junction'); const linked = await call({ action: 'prepare', kind: 'build-debug', appPath: 'escape' }); assert.equal(linked.ok, false); assert.equal(runner.list(scope).length, 0);
  checks.push({ name: 'contract-device-disconnection-tampered-entry-and-source-link-rejection', result: 'passed', nativeAndroid: false });
});
test('real Dart AST locates ordinary imported and generated widgets, rejects stale/foreign mappings and separates instances', async () => {
  const importedNode = { runtimeId: 'instance-1', label: 'Text', location: { file: pathToFileURL(resolve(source, 'lib/main.dart')).href, line: 2, column: imported.split('\n')[1].indexOf('Text') + 1 } };
  const ordinary = await locateWidget(source, importedNode, [{ path: 'lib/main.dart', hash: hash(imported) }]); assert.equal(ordinary.source.confidence, 'exact'); assert.ok(ordinary.source.anchor.includes('Text')); assert.equal(ordinary.stableId, undefined);
  const engine = new DesignEngine(local); const created = engine.create(scope, 'Android generated', 'android'); const { design, ids } = flutterDesign(created.design.ref); const generated = await generateFlutter(design); assert.deepEqual(generated.diagnostics, []); assert.ok(!Object.keys(generated.files).some(path => path.startsWith('dev-bridge/')), 'development tooling must not enter generated or release app'); const path = nodeFile(ids.submit); const content = generated.files[path]; await mkdir(resolve(source, path, '..'), { recursive: true }); await writeFile(resolve(source, path), content);
  const prefix = content.slice(0, content.indexOf('EcNode(')); const node = { runtimeId: 'generated-instance', label: 'EcNode', location: { file: pathToFileURL(resolve(source, path)).href, line: prefix.split('\n').length, column: prefix.split('\n').at(-1).length + 1 } };
  const mapped = await locateWidget(source, node, [{ path, hash: hash(content) }]); assert.equal(mapped.source.confidence, 'exact'); assert.equal(mapped.stableId, ids.submit); await writeFile(resolve(source, path), content + '// manual edit\n'); assert.equal((await locateWidget(source, node, [{ path, hash: hash(content) }])).source.confidence, 'stale');
  const foreign = await locateWidget(source, { ...node, location: { ...node.location, file: pathToFileURL(resolve(directory, 'not-allowed.dart')).href } }, []); assert.equal(foreign.source, undefined);
  const tree = widgetTree({ valueId: 'parent', description: 'List', children: [{ valueId: 'one', description: 'Same' }, { valueId: 'two', description: 'Same' }] }); assert.equal(tree.nodes.length, 3); assert.notEqual(tree.nodes[1].runtimeId, tree.nodes[2].runtimeId); assert.equal(widgetTree({ valueId: 'parent', hasChildren: true }).truncated, true);
  const traces = httpTraces({ requests: [{ id: 'request-1', method: 'POST', uri: 'https://user:secret@example.com/items?token=bad', response: { statusCode: 403, error: 'never persist private body' } }] }, { runtimeId: 'one' }); assert.equal(traces[0].kind, 'error'); assert.equal(traces[0].dataSource, 'unknown'); assert.ok(!JSON.stringify(traces).includes('secret')); assert.ok(!JSON.stringify(traces).includes('private body')); assert.match(traces[0].message, /403/);
  const logged = processTraces([{ jobId: createStableId(), sequence: 1, kind: 'log', timestamp: new Date().toISOString(), payload: { text: '[{"event":"app.log","params":{"log":"Error with Bearer private-token","error":true}}]\n' } }], { runtimeId: 'one' }); assert.equal(logged[0].kind, 'error'); assert.equal(logged[0].runtimeId, 'one'); assert.ok(!logged[0].message.includes('private-token'));
  checks.push({ name: 'actual-analyzer-imported-generated-UUID-stale-and-foreign-paths-instance-network-boundaries', result: 'passed', nativeAndroid: false });
});
test('generated design page identity requires current source evidence and membership in the selected page', () => {
  const engine = new DesignEngine(local); const created = engine.create(scope, 'Native page selection', 'android'); const { design, ids } = flutterDesign(created.design.ref);
  engine.commit(scope, design.ref.stableId, 1, design);
  const source = { adapter: 'flutter-inspector', adapterVersion: '1', path: nodeFile(ids.submit), revision: hash('verified creation source'), symbolId: ids.submit, confidence: 'exact', displayLine: 1 };
  engine.recordSources(scope, design.ref.stableId, 2, [{ nodeId: ids.submit, target: 'android', location: source }]);
  const pages = androidPages(local, scope); const page = pages.find(item => item.id === ids.page); assert.ok(page); assert.equal(page.ref.stableId, ids.page); assert.equal(page.matches(ids.submit, source), true);
  assert.equal(pages.find(item => item.id === ids.detailPage).matches(ids.submit, source), false); assert.equal(page.matches(ids.submit, { ...source, revision: hash('old source') }), false);
  const current = engine.read(scope, design.ref.stableId).state.design; engine.commit(scope, design.ref.stableId, current.ref.version, current);
  assert.equal(androidPages(local, scope).find(item => item.id === ids.page).matches(ids.submit, source), false);
  checks.push({ name: 'actual-design-page-identity-current-source-and-cross-page-invalidation', result: 'passed', nativeAndroid: false });
});
test('returning to real interaction retains explicit selection scope without retroactively attributing requests', () => {
  const pageId = createStableId(); const elementId = createStableId(); const previous = { pageId, runtimeId: 'selected-before-interaction', elementId };
  assert.deepEqual(inspectionContext(previous, 'run', pageId), previous);
  assert.deepEqual(inspectionContext(previous, 'run', createStableId()).runtimeId, undefined);
  assert.equal(inspectionContext(previous, 'select', pageId).runtimeId, undefined);
  assert.equal(inspectionContext(previous, 'run', pageId, 'new-framework-widget').elementId, undefined);
  const trace = { id: 'observed-before-selection', timestamp: new Date().toISOString(), kind: 'request', message: 'POST http://localhost/items · HTTP pending', transport: 'dart-io', dataSource: 'unknown' };
  const updated = mergeTraces([trace], [{ ...trace, ...previous, message: 'POST http://localhost/items · HTTP 201' }])[0];
  assert.equal(updated.runtimeId, undefined); assert.equal(updated.elementId, undefined); assert.match(updated.message, /201/);
  assert.equal(mergeTraces([], [{ ...trace, ...previous }])[0].elementId, elementId);
  checks.push({ name: 'interaction-retains-explicit-context-and-first-observation-is-not-retrofitted', result: 'passed', nativeAndroid: false });
});
test('data source declarations require an active scoped run and evidence; durable labels never rewrite observed history', async () => {
  const jobId = createStableId(); runner.policy.tools['node-source-metadata-test'] = process.execPath;
  const spec = { schemaVersion: 1, jobId, name: 'Source declaration protocol only (real Node, not Android)', scope, correlation: { requestId: createStableId(), jobId }, steps: [{ id: createStableId(), name: 'Actual contained Node metadata protocol process', tool: 'node-source-metadata-test', argv: ['-e', 'console.log("metadata protocol ready");setInterval(()=>{},1000)'], cwd: source, timeoutMs: 30000, recovery: 'manual' }] };
  const original = { id: 'before-declaration', timestamp: new Date().toISOString(), kind: 'request', message: 'GET http://localhost/items · HTTP 200', transport: 'dart-io', dataSource: 'unknown' };
  service.save(scope, { format: 'everyonecode.android-session', schemaVersion: 1, jobId, root: source, appPath: '.', kind: 'run', sourceRevision: hash('explicit metadata protocol fixture'), sources: [], traces: [original] });
  const plan = runner.prepare(spec); runner.submit(spec, runner.authorize(spec, plan.digest));
  try {
    for (let i = 0; i < 200 && !runner.events(scope, jobId, 0).some(event => event.kind === 'log' && event.payload.text?.includes('metadata protocol ready')); i++) await new Promise(accept => setTimeout(accept, 50));
    assert.ok(runner.events(scope, jobId, 0).some(event => event.kind === 'log' && event.payload.text?.includes('metadata protocol ready')));
    const invalid = await call({ action: 'declare-data-source', jobId, dataSource: 'real', reason: ' ' }); assert.equal(invalid.ok, false); assert.equal(service.saved(scope, jobId).session.dataSourceDeclaration, undefined);
    const saved = await call({ action: 'declare-data-source', jobId, dataSource: 'real', reason: '已核对事务记录；Bearer must-not-persist' }); assert.equal(saved.ok, true); assert.equal(saved.value.dataSourceDeclaration.dataSource, 'real'); assert.equal(saved.value.dataSourceDeclaration.declaredBy, scope.identityId); assert.ok(!JSON.stringify(saved).includes('must-not-persist')); assert.equal(saved.value.traces[0].dataSource, 'unknown');
    const other = local.createIdentity('source metadata scope'); assert.equal((await service.execute(command({ action: 'declare-data-source', jobId, dataSource: 'mock', reason: 'not accepted' }, { identityId: other.ref.stableId, projectId: project.ref.stableId }), scope)).ok, false);
    const observer = new AndroidService(projects, fixtureEnvironment); const persistent = await observer.view(scope, jobId); assert.equal(persistent.dataSourceDeclaration.dataSource, 'real'); observer.close();
    const first = declaredTraceSource([{ ...original, id: 'after-declaration' }], saved.value.dataSourceDeclaration)[0]; assert.equal(first.sourceEvidence, 'user-declared'); assert.equal(first.dataSource, 'real');
    for (const dataSource of ['mock', 'mixed', 'unknown']) { const changed = await call({ action: 'declare-data-source', jobId, dataSource, reason: '协议声明切换；没有发送模拟业务请求' }); assert.equal(changed.ok, true); assert.equal(changed.value.dataSourceDeclaration.dataSource, dataSource); assert.equal(mergeTraces([first], declaredTraceSource([{ ...first, message: 'GET http://localhost/items · HTTP 201' }], changed.value.dataSourceDeclaration))[0].dataSource, 'real'); }
    assert.equal(mergeTraces([original], declaredTraceSource([original], saved.value.dataSourceDeclaration))[0].sourceEvidence, undefined);
  } finally { await runner.cancel(scope, jobId); }
  for (let i = 0; i < 200 && ['running', 'queued'].includes(runner.list(scope).find(job => job.spec.jobId === jobId).state); i++) await new Promise(accept => setTimeout(accept, 50));
  assert.equal((await call({ action: 'declare-data-source', jobId, dataSource: 'real', reason: 'stopped run cannot change declaration' })).ok, false);
  checks.push({ name: 'scoped-durable-audited-source-declarations-unknown-real-mock-mixed-and-immutable-history', result: 'passed', nativeAndroid: false });
});
test('real contained process failure and redacted logs survive service restart without replaying a job', async () => {
  const jobId = createStableId(); runner.policy.tools['node-mobile-test'] = process.execPath;
  const spec = { schemaVersion: 1, jobId, name: 'Android failure protocol fixture (native Node)', scope, correlation: { requestId: createStableId(), jobId }, steps: [{ id: createStableId(), name: 'Real process exit 42', tool: 'node-mobile-test', argv: ['-e', 'console.error("SDK failure protocol fixture ws://127.0.0.1:1234/private-auth-code=/ws");process.exit(42)'], cwd: source, timeoutMs: 20000, recovery: 'manual' }] };
  service.save(scope, { format: 'everyonecode.android-session', schemaVersion: 1, jobId, root: source, appPath: '.', kind: 'build-debug', sourceRevision: hash('protocol fixture'), sources: [], traces: [] }); const plan = runner.prepare(spec); runner.submit(spec, runner.authorize(spec, plan.digest));
  for (let attempt = 0; attempt < 200 && ['running', 'queued'].includes(runner.list(scope).find(job => job.spec.jobId === jobId).state); attempt++) await new Promise(accept => setTimeout(accept, 100));
  const result = runner.list(scope).find(job => job.spec.jobId === jobId); assert.equal(result.state, 'failed'); assert.equal(result.steps[0].exitCode, 42); assert.ok(!JSON.stringify(runner.events(scope, jobId, 0)).includes('private-auth-code'));
  const restarted = new AndroidService(projects, fixtureEnvironment); const view = await restarted.view(scope, jobId); assert.equal(view.job.state, 'failed'); assert.equal(view.sessions.filter(session => session.jobId === jobId).length, 1); assert.match(view.message, /失败/); assert.equal(view.connection, 'idle'); assert.equal(view.artifact, undefined); restarted.close();
  checks.push({ name: 'real-Node-process-not-Android-failure-exit42-redaction-and-durable-no-replay', result: 'passed', nativeAndroid: false });
});
after(async () => { service.close(); await projects.close(); await runner.close(); local.close(); await writeFile(resolve(evidence, 'android-contracts.json'), JSON.stringify({ recordedAt: new Date().toISOString(), nativeAndroid: false, directory, checks }, null, 2)); });
