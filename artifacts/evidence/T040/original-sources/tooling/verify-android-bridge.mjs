import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { start, stop, root } from './process.mjs';
import { VmService } from '../packages/mobile-runtime/dist/android/vm.js';
import { widgetTree, httpTraces } from '../packages/mobile-runtime/dist/android/inspector.js';
import { redactLog } from '../packages/runtime/dist/redact.js';
import { LocalStore } from '../packages/storage/dist/index.js';
import { ProjectService } from '../packages/projects/dist/index.js';
import { JobRunner } from '../packages/runtime/dist/index.js';
import { AndroidService } from '../packages/mobile-runtime/dist/android/service.js';
import { createStableId } from '../packages/domain/dist/index.js';
import { hash } from '../packages/project-adapters/dist/react/files.js';
const evidence = resolve(process.env.EVERYONECODE_EVIDENCE_DIR ?? 'artifacts/evidence/T028/bridge'); await mkdir(evidence, { recursive: true }); await mkdir(resolve(root, 'artifacts/runtime'), { recursive: true });
const probe = await mkdtemp(resolve(root, 'artifacts/runtime/T028-vm-')); const sdk = process.env.EVERYONECODE_FLUTTER_SDK ?? resolve(root, 'artifacts/tools/flutter-3.47.7/flutter');
process.env.EVERYONECODE_FLUTTER_SDK = sdk;
const dart = resolve(sdk, 'bin/cache/dart-sdk/bin/dart.exe'); const checks = []; let vm; let service; let projects; let runner; let local; let output = '';
const child = start(dart, ['--packages=' + resolve(sdk, 'packages/flutter_tools/.dart_tool/package_config.json'), resolve(sdk, 'bin/cache/flutter_tools.snapshot'), '--suppress-analytics', 'test', '--no-pub', '--enable-vmservice', '--track-widget-creation', '--dart-define=EVERYONECODE_PROBE_DIR=' + probe, resolve(root, 'tests/fixtures/android-bridge-test.dart')], { cwd: resolve(root, 'templates/flutter-app'), env: { ...process.env, TEMP: probe, TMP: probe, FLUTTER_ROOT: sdk, PUB_CACHE: resolve(root, 'artifacts/tools/dart-pub-cache'), FLUTTER_SUPPRESS_ANALYTICS: 'true', DASH__SUPPRESS_ANALYTICS: 'true' } });
for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output += chunk; });
const finished = new Promise(accept => child.once('close', code => accept(code))); let failure;
try {
  let address;
  for (let attempt = 0; attempt < 600; attempt++) { try { address = await readFile(resolve(probe, 'vm-uri.txt'), 'utf8'); break; } catch { if (child.exitCode !== null) throw new Error('Flutter fixture exited: ' + redactLog(output)); await new Promise(accept => setTimeout(accept, 200)); } }
  assert.ok(address, 'Flutter VM URI not reported'); vm = await VmService.connect(address); const originalCall = vm.call.bind(vm); vm.call = async (method, params) => { console.log('Actual VM call: ' + method); return originalCall(method, params); }; const isolates = (await vm.call('getVM')).isolates; let isolate;
  for (const candidate of isolates) { const info = await vm.call('getIsolate', { isolateId: candidate.id }); if (info.extensionRPCs?.includes('ext.everyonecode.version')) { isolate = candidate.id; break; } }
  assert.ok(isolate, 'actual custom debug extension must be registered'); assert.equal((await vm.call('ext.everyonecode.version', { isolateId: isolate })).debugOnly, true);
  const params = { isolateId: isolate, objectGroup: 'T028-real-flutter-tester' }; const raw = await vm.call('ext.flutter.inspector.getRootWidgetSummaryTree', params); const tree = widgetTree(raw.result);
  assert.ok(tree.nodes.length >= 3, JSON.stringify(raw).slice(0, 1000)); assert.ok(tree.nodes.some(node => node.label.includes('Text'))); assert.equal(new Set(tree.nodes.map(node => node.runtimeId)).size, tree.nodes.length);
  const selected = tree.nodes.find(node => node.label.includes('Text')); await vm.call('ext.flutter.inspector.setSelectionById', { ...params, arg: selected.runtimeId }); const selection = await vm.call('ext.flutter.inspector.getSelectedSummaryWidget', params); assert.equal(widgetTree(selection.result).nodes[0].runtimeId, selected.runtimeId);
  const profile = await vm.call('ext.dart.io.getHttpProfile', { isolateId: isolate }); const traces = httpTraces(profile, { runtimeId: selected.runtimeId }); assert.ok(traces.some(trace => trace.message.includes('POST') && trace.message.includes('HTTP 201')), JSON.stringify(profile).slice(0, 1000)); assert.ok(!JSON.stringify(traces).includes('must-not-persist'));
  checks.push({ name: 'real-flutter-tester-vm-inspector-selection-independent-instances-and-real-HTTP-201', result: 'passed', nativeAndroid: false, tree: tree.nodes, traces });
  const database = resolve(probe, 'probe.sqlite'); local = new LocalStore(database); const identity = local.createIdentity('Flutter tester only'); const project = local.createProject(identity.ref.stableId, 'Flutter inspector integration', { schemaVersion: 1, root, removed: false, lastOpenedAt: new Date().toISOString(), config: { schemaVersion: 1, services: [] } }); const scope = { identityId: identity.ref.stableId, projectId: project.ref.stableId }; const pageId = createStableId(); local.save(scope, { entity: { schemaVersion: 1, ref: { ...scope, kind: 'page', stableId: pageId, version: 1 }, name: 'Tester probe (not native Android)', target: 'android', route: '/' }, expectedVersion: 0 });
  runner = new JobRunner(database, { roots: [root], tools: {} }); projects = new ProjectService(database, runner); service = new AndroidService(projects);
  const session = { format: 'everyonecode.android-session', schemaVersion: 1, jobId: createStableId(), root, appPath: '.', kind: 'run', sourceRevision: hash('tester-only'), sources: [{ path: 'tests/fixtures/android-bridge-test.dart', hash: hash(await readFile(resolve(root, 'tests/fixtures/android-bridge-test.dart'))) }], wrapper: { path: relative(root, probe).replaceAll('\\', '/'), entryHash: hash('tester-only'), bridgeHash: hash('tester-only') }, traces: [] };
  const first = await service.inspect(scope, session, { action: 'inspect', jobId: session.jobId, mode: 'run', pageId }); const textNode = first.nodes.find(node => node.label.includes('Text') && node.location?.file.endsWith('android-bridge-test.dart')); assert.ok(textNode, 'inspector exposes original Dart creation source');
  const mapped = await service.inspect(scope, service.saved(scope, session.jobId).session, { action: 'inspect', jobId: session.jobId, mode: 'run', runtimeId: textNode.runtimeId, pageId }); assert.equal(mapped.source.confidence, 'exact'); assert.equal(mapped.source.path, 'tests/fixtures/android-bridge-test.dart'); assert.equal(mapped.selection.confidence, 'unavailable'); assert.ok(mapped.excerpt.includes('Text')); assert.ok(service.saved(scope, session.jobId).session.traces.some(trace => trace.message.includes('HTTP 201')));
  checks.push({ name: 'actual-AndroidService-with-Flutter-tester-only-source-AST-page-context-and-durable-HTTP-profile', result: 'passed', nativeAndroid: false, source: mapped.source, selection: mapped.selection });
  await vm.call('ext.flutter.inspector.disposeGroup', params); vm.close(); await assert.rejects(() => vm.call('getVM'), /断开/); checks.push({ name: 'closed-VM-fails-with-recovery-message', result: 'passed' });
} catch (error) { failure = error; }
finally { await writeFile(resolve(probe, 'complete'), 'done'); vm?.close(); service?.close(); await projects?.close(); await runner?.close(); local?.close(); const timed = await Promise.race([finished, new Promise(accept => { const timer = setTimeout(() => accept('timeout'), 30000); timer.unref(); })]); if (timed !== 0 && !failure) failure = new Error('Flutter fixture did not pass: ' + timed); await stop(child); await writeFile(resolve(evidence, 'flutter-bridge.log'), redactLog(output)); await writeFile(resolve(evidence, 'flutter-bridge.json'), JSON.stringify({ recordedAt: new Date().toISOString(), nativeAndroid: false, result: failure ? 'failed' : 'passed', checks, error: failure ? String(failure) : undefined }, null, 2)); }
if (failure) throw failure;
console.log('Real Flutter tester VM/Inspector/HTTP bridge passed; native Android not_run');
